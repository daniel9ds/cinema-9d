import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdtemp, readFile, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, fingerprint } from "../src/core/storage.js";
import { STAGES } from "../src/core/schema.js";
import { Director } from "../src/orchestrator/director.js";
import { completeDocument, inputFingerprint } from "../src/core/workflow.js";
import { dispatchNative } from "../src/agents/runtime.js";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tsx = fileURLToPath(
  new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url),
);

test("CLI handoff across processes uses relative projects and sanitizes status", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "cinema-cli-"));
  try {
    const secret = "hf_fixture_secret_not_for_logs";
    const env: NodeJS.ProcessEnv = { ...process.env, HF_API_KEY: secret };
    delete env.CINEMA_DIRECTOR;
    delete env.CINEMA_DIRECTOR_SESSION;
    delete env.CINEMA_PROJECTS_DIR;
    const run = async (...args: string[]) =>
      (await exec(process.execPath, [tsx, cli, ...args], { cwd, env })).stdout;
    await writeFile(
      path.join(cwd, "input.yaml"),
      "name: Portable CLI\nobjective: Teste local\nduration: 8\nformats: ['16:9']\napprovals: {mode: automatic, gates: []}\n",
    );
    const created = JSON.parse(
      await run(
        "new",
        "--root",
        "productions",
        "--from",
        "input.yaml",
        "--director",
        "codex",
      ),
    );
    const base = [created.project, "--root", "productions"];
    const codex = [
      "--director",
      "codex",
      "--session",
      created.identity.session,
    ];
    await assert.rejects(run("resume", ...base));
    await assert.rejects(run("director-open", ...base, "--director", "claude"));
    await run("resume", ...base, ...codex);
    const status = await run("status", ...base);
    assert.ok(!status.includes(secret));
    assert.ok(!status.includes(created.identity.session));
    await run("director-close", ...base, ...codex);
    const opened = JSON.parse(
      await run("director-open", ...base, "--director", "claude"),
    );
    const claude = [
      "--director",
      "claude",
      "--session",
      opened.identity.session,
    ];
    await assert.rejects(run("resume", ...base, ...codex));
    const next = JSON.parse(await run("resume", ...base, ...claude));
    assert.equal(next.stage, "concept");
    await run("director-close", ...base, ...claude);
    const api = fileURLToPath(
      new URL("../src/api-environment.ts", import.meta.url),
    );
    const diagnostic = (
      await exec(process.execPath, [tsx, api, "status"], { cwd, env })
    ).stdout;
    assert.ok(!diagnostic.includes(secret));
    assert.match(diagnostic, /"generationEnabled": false/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("pending tasks migrate without overwriting and survive project relocation and host switch", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cinema-portable-"));
  try {
    const store = new Store(path.join(root, "old"));
    const director = new Director(store);
    const id = await director.create({
      name: "Movable",
      objective: "Portable",
      duration: 8,
      formats: ["16:9"],
      approvals: { mode: "automatic", gates: [] },
    });
    const first = await director.resume(id);
    const original = await store.load(id);
    const { active_director: _host, ...legacyConfig } = original.config;
    const legacyFingerprint = fingerprint({
      config: legacyConfig,
      inputs: STAGES.slice(0, STAGES.indexOf("concept")).map((k) =>
        original.stages[k].artifacts.map((a) => a.sha256),
      ),
      shots: [],
    });
    assert.equal(inputFingerprint(original, "concept"), legacyFingerprint);
    const packetFile = path.join(await store.dir(id), first.task!);
    const legacyPacket = JSON.stringify({
      projectDirectory: path.join(root, "old", id),
      execution: "Codex sequential",
    });
    await writeFile(packetFile, legacyPacket);
    await store.releaseDirector(id);
    await rename(path.join(root, "old"), path.join(root, "moved"));
    const moved = new Store(path.join(root, "moved"));
    await moved.acquireDirector(id, "claude");
    const next = await new Director(moved).resume(id);
    assert.notEqual(next.task, first.task);
    const packet = JSON.parse(
      await readFile(path.join(await moved.dir(id), next.task!), "utf8"),
    );
    assert.equal(packet.projectDirectory, "..");
    assert.equal(packet.active_director, "claude");
    assert.ok(!JSON.stringify(packet).includes(root));
    assert.equal(
      await readFile(path.join(await moved.dir(id), first.task!), "utf8"),
      legacyPacket,
    );
    assert.equal(
      inputFingerprint(await moved.load(id), "concept"),
      legacyFingerprint,
    );
    const result = path.join(root, "concept.md");
    await writeFile(
      result,
      "# Conceito\nUma cena concreta para completar após a troca de diretor.",
    );
    let selectedModel: string | undefined;
    let dispatched = 0;
    const runtime = {
      spawn: async (task: { model?: string; message: string }) => {
        dispatched++;
        selectedModel = task.model;
        const context = JSON.parse(task.message).runtimeContext;
        assert.equal(context.projectDirectory, await moved.dir(id));
        return "native";
      },
      wait: async () => ({ executor: "claude", resultFile: result }),
    };
    await assert.rejects(
      dispatchNative(runtime, path.join(await moved.dir(id), next.task!), {
        store: new Store(moved.root),
        project: id,
      }),
      /não é o Diretor ativo/,
    );
    assert.equal(dispatched, 0);
    await dispatchNative(runtime, path.join(await moved.dir(id), next.task!), {
      store: moved,
      project: id,
    });
    assert.equal(selectedModel, undefined);
    await completeDocument(moved, id, "concept", result, "claude");
    assert.equal((await moved.load(id)).stages.concept.status, "complete");
    await assert.rejects(
      dispatchNative(runtime, path.join(await moved.dir(id), next.task!), {
        store: moved,
        project: id,
      }),
      /tarefa pendente/,
    );
    assert.equal(dispatched, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Claude director requests Codex independent review and hands the pending review back safely", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cinema-review-host-"));
  try {
    const store = new Store(root);
    const director = new Director(store);
    const id = await director.create({
      name: "Review Host",
      objective: "Review",
      duration: 8,
      formats: ["16:9"],
      active_director: "claude",
      claude: { mode: "selective", stages: ["concept"] },
      approvals: { mode: "automatic", gates: [] },
    });
    const file = path.join(root, "concept.md");
    await writeFile(
      file,
      "# Conceito\nConteúdo concreto para uma revisão independente.",
    );
    await completeDocument(store, id, "concept", file, "claude");
    const review = await director.resume(id);
    assert.equal(
      (await store.load(id)).tasks.find((t) => t.path === review.task)?.agent,
      "codex-second-director",
    );
    await store.releaseDirector(id);
    const codex = new Store(root);
    await codex.acquireDirector(id, "codex");
    const after = await new Director(codex).resume(id);
    assert.notEqual(review.task, after.task);
    assert.equal(
      (await codex.load(id)).tasks.find((t) => t.path === after.task)?.agent,
      "claude-second-director",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
