import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import type { DirectorHost, ProjectState } from "../src/core/schema.js";
import {
  fingerprint,
  safePath,
  statusText,
  Store,
} from "../src/core/storage.js";

const testRoot = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-director-"),
);
after(async () => await rm(testRoot, { recursive: true, force: true }));

function input(name: string, active_director: DirectorHost = "codex") {
  return {
    name,
    active_director,
    objective: "Validar propriedade exclusiva do Diretor",
    duration: 6,
    formats: ["16:9"],
  };
}

async function create(name: string, director: DirectorHost = "codex") {
  const store = new Store(path.join(testRoot, name));
  const state = await store.create(input(name, director));
  return { store, id: state.id };
}

for (const director of ["codex", "claude", "manual"] as const) {
  test(`active_director=${director} opens an exclusive project session`, async () => {
    const { store, id } = await create(`new-${director}`, director);
    const state = await store.load(id);
    const identity = store.getIdentity(id);
    assert.equal(state.config.active_director, director);
    assert.equal(state.director_session?.director, director);
    assert.equal(state.director_session?.session, identity?.session);
    assert.doesNotMatch(statusText(state), new RegExp(identity!.session));
    await store.transaction(id, (current) => {
      current.events.push({
        at: new Date().toISOString(),
        type: "director_test",
        detail: director,
      });
    });
  });
}

test("wrong host, wrong session and a second same-host session cannot write", async () => {
  const { store, id } = await create("wrong-identities");
  const current = store.getIdentity(id)!;
  const wrongHost = new Store(store.root, {
    director: "claude",
    session: current.session,
  });
  const wrongSession = new Store(store.root, {
    director: "codex",
    session: randomUUID(),
  });
  const secondCodex = new Store(store.root);

  await assert.rejects(
    wrongHost.transaction(id, () => undefined),
    /não é o Diretor ativo/,
  );
  await assert.rejects(
    wrongSession.transaction(id, () => undefined),
    /não é o Diretor ativo/,
  );
  await assert.rejects(
    secondCodex.acquireDirector(id, "codex"),
    /já possui Diretor ativo/,
  );
});

test("returned identities are copies and cannot mutate Store authority", async () => {
  const { store, id } = await create("identity-copy");
  const exposed = store.getIdentity(id)! as {
    director: DirectorHost;
    session: string;
  };
  exposed.director = "claude";
  exposed.session = randomUUID();
  await store.transaction(id, (state) => {
    state.events.push({
      at: new Date().toISOString(),
      type: "copy_test",
      detail: "internal identity intact",
    });
  });
  assert.equal(store.getIdentity(id)?.director, "codex");
});

test("only one concurrent acquisition succeeds", async () => {
  const { store, id } = await create("concurrent-acquire");
  await store.releaseDirector(id);
  const codex = new Store(store.root);
  const claude = new Store(store.root);
  const results = await Promise.allSettled([
    codex.acquireDirector(id, "codex"),
    claude.acquireDirector(id, "claude"),
  ]);
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    results.filter((result) => result.status === "rejected").length,
    1,
  );
  const state = await store.load(id);
  assert.ok(state.director_session);
  assert.equal(
    state.director_session.director,
    results[0]!.status === "fulfilled" ? "codex" : "claude",
  );
});

test("Codex -> Claude -> Codex handoff preserves stages, approvals and costs", async () => {
  const { store: codex, id } = await create("codex-claude-codex");
  const artifactHash = "a".repeat(64);
  const approvalFingerprint = fingerprint([
    { path: "briefing/preserved.md", hash: artifactHash },
  ]);
  await codex.transaction(id, (state) => {
    state.stages.briefing = {
      status: "complete",
      artifacts: [
        {
          path: "briefing/preserved.md",
          sha256: artifactHash,
          kind: "document",
          createdAt: new Date().toISOString(),
          executor: "codex",
          demo: true,
        },
      ],
      approval: {
        by: "Humano",
        at: new Date().toISOString(),
        reason: "Aprovado para teste de persistência",
        fingerprint: approvalFingerprint,
      },
      completedAt: new Date().toISOString(),
    };
    state.costs.push({
      id: randomUUID(),
      shotId: "SHOT_001",
      kind: "generation",
      params: { model: "mock-only" },
      fingerprint: "b".repeat(64),
      amountMinor: 120,
      currency: "BRL",
      credits: 2,
      status: "quoted",
      quotedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  });
  await codex.releaseDirector(id);
  await assert.rejects(
    codex.transaction(id, () => undefined),
    /não é o Diretor ativo/,
  );

  const claude = new Store(codex.root);
  const claudeIdentity = await claude.acquireDirector(id, "claude");
  assert.equal(claudeIdentity.director, "claude");
  await claude.transaction(id, (state) => {
    state.events.push({
      at: new Date().toISOString(),
      type: "claude_write",
      detail: "handoff",
    });
  });
  await claude.releaseDirector(id);

  const resumedCodex = new Store(codex.root);
  await resumedCodex.acquireDirector(id, "codex");
  const persisted = await resumedCodex.load(id);
  assert.equal(persisted.config.active_director, "codex");
  assert.equal(persisted.stages.briefing.approval?.by, "Humano");
  assert.equal(persisted.stages.briefing.artifacts[0]?.sha256, artifactHash);
  assert.equal(persisted.costs[0]?.amountMinor, 120);
  assert.equal(
    persisted.events.some((event) => event.type === "claude_write"),
    true,
  );
});

test("Claude -> Codex handoff updates ownership without resetting pipeline data", async () => {
  const { store: claude, id } = await create("claude-codex", "claude");
  await claude.transaction(id, (state) => {
    state.events.push({
      at: new Date().toISOString(),
      type: "preserved_marker",
      detail: "written by claude",
    });
  });
  await claude.releaseDirector(id);
  const codex = new Store(claude.root);
  await codex.acquireDirector(id, "codex");
  const state = await codex.load(id);
  assert.equal(state.config.active_director, "codex");
  assert.equal(
    state.events.some((event) => event.type === "preserved_marker"),
    true,
  );
});

test("generic transactions cannot rewrite director ownership", async () => {
  const { store, id } = await create("ownership-bypass");
  await assert.rejects(
    store.transaction(id, (state) => {
      state.config.active_director = "claude";
    }),
    /só pode mudar por acquireDirector\/releaseDirector/,
  );
  await assert.rejects(
    store.transaction(id, (state) => {
      state.director_session = null;
    }),
    /só pode mudar por acquireDirector\/releaseDirector/,
  );
  const state = await store.load(id);
  assert.equal(state.config.active_director, "codex");
  assert.equal(state.director_session?.director, "codex");
});

test("schemaVersion 1 snapshots without director fields load as inactive Codex legacy state", async () => {
  const { store, id } = await create("legacy-director-state");
  const directory = await store.dir(id);
  const head = (
    await readFile(await safePath(directory, ".state/HEAD"), "utf8")
  ).trim();
  const revision = await safePath(directory, `.state/revisions/${head}.json`);
  const legacy = JSON.parse(await readFile(revision, "utf8"));
  delete legacy.config.active_director;
  delete legacy.director_session;
  await writeFile(revision, `${JSON.stringify(legacy, null, 2)}\n`);

  const restarted = new Store(store.root);
  const migrated = await restarted.load(id);
  assert.equal(migrated.config.active_director, "codex");
  assert.equal(migrated.director_session, null);
  await assert.rejects(
    restarted.transaction(id, () => undefined),
    /não é o Diretor ativo/,
  );
  const identity = await restarted.acquireDirector(id, "codex");
  assert.equal(identity.director, "codex");
});

test("foreign and hostless execution locks are preserved", async () => {
  const { store, id } = await create("foreign-lock");
  const lock = await safePath(await store.dir(id), ".state/LOCK");
  for (const entry of [
    { pid: 999_999, hostname: "another-host" },
    { pid: 999_999 },
  ]) {
    await writeFile(lock, JSON.stringify(entry));
    await assert.rejects(
      store.recoverLock(id),
      /host desconhecido ou diferente/,
    );
    assert.equal(await readFile(lock, "utf8"), JSON.stringify(entry));
    await rm(lock);
  }
});

test("release is refused while paid dispatch needs reconciliation", async () => {
  const { store, id } = await create("handoff-paid-guard");
  await store.transaction(id, (state: ProjectState) => {
    state.costs.push({
      id: randomUUID(),
      shotId: "SHOT_001",
      kind: "generation",
      params: {},
      fingerprint: "c".repeat(64),
      amountMinor: 100,
      currency: "BRL",
      credits: 1,
      status: "unknown",
      quotedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      approval: {
        by: "Humano",
        at: new Date().toISOString(),
        reason: "fixture",
        fingerprint: "c".repeat(64),
      },
    });
  });
  await assert.rejects(store.releaseDirector(id), /ação paga/);
  assert.equal((await store.load(id)).director_session?.director, "codex");
});
