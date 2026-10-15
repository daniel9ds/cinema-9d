import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store } from "../src/core/storage.js";
import { shotSchema } from "../src/core/schema.js";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tsx = fileURLToPath(
  new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url),
);
for (const scenario of [
  {
    name: "Dialogue",
    features: ["dialogue", "facial_performance", "lip_sync_critical"],
    dialogue: "Olá, este é nosso teste.",
    expected: /approved_voice/,
  },
  {
    name: "Real Person",
    features: ["real_person_identity", "realism_priority"],
    person_id: "PERSON_001",
    real_person_identity: true,
    expected: /approved_identity_reference/,
  },
  {
    name: "Seedance",
    features: ["complex_body_motion", "camera_motion"],
    expected: /model: seedance_2_0/,
  },
])
  test(`explain-route ${scenario.name} is read-only and reports prerequisites`, async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), "cinema-explain-"));
    try {
      const store = new Store(path.join(cwd, "projects"));
      const state = await store.create({
        name: scenario.name,
        objective: "Diagnóstico sem geração",
        duration: 8,
        formats: ["16:9"],
      });
      await store.transaction(state.id, (s) => {
        s.shots.push({
          ...shotSchema.parse({
            id: "SHOT_003",
            duration: 8,
            prompt: "Plano de teste",
            ...scenario,
          }),
          takes: [],
          selectionHistory: [],
          options: {
            upscale: false,
            premiumQc: false,
            relight: false,
            autoRegenerate: false,
          },
        });
      });
      const head = path.join(await store.dir(state.id), ".state/HEAD");
      const before = await readFile(head, "utf8");
      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.CINEMA_PROJECTS_DIR;
      delete env.CINEMA_DIRECTOR;
      delete env.CINEMA_DIRECTOR_SESSION;
      delete env.HF_API_KEY;
      const result = await exec(
        process.execPath,
        [tsx, cli, "explain-route", state.id, "SHOT_003"],
        { cwd, env },
      );
      assert.match(result.stdout, scenario.expected);
      assert.match(result.stdout, /confidence:/);
      assert.match(result.stdout, /Alternativas:/);
      assert.equal(await readFile(head, "utf8"), before);
      assert.equal((await store.load(state.id)).costs.length, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
