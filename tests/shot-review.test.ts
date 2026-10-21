import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { stringify } from "yaml";
import { checkShotReview } from "../src/core/shot-review.js";
import type { ProjectConfig } from "../src/core/schema.js";
import { hash, safePath, Store } from "../src/core/storage.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-shot-qc-"),
);
after(async () => await rm(root, { recursive: true, force: true }));

const checks = [
  "identity",
  "wardrobe",
  "anatomy",
  "scale",
  "camera",
  "continuity",
  "voice",
  "lipsync",
  "brand",
  "sound",
  "technical",
  "gesture_continuity_after_cuts",
  "brand_names_and_transcription",
] as const;

function config(name: string): ProjectConfig {
  return {
    name,
    client: "9D Studio",
    objective: "Testar QC somente leitura",
    product: "Cinema 9D",
    audience: "Equipe",
    duration: 1,
    formats: ["16:9"],
    platforms: ["local"],
    language: "pt-BR",
    dialogue: false,
    voiceover: false,
    characters: "Nenhum",
    realImages: "Nenhuma",
    realVideos: "Nenhum",
    visualIdentity: "Teste",
    references: "Nenhuma",
    musicReference: "Nenhuma",
    style: "cinematográfico",
    productionMode: "advertising",
    customRules: "",
    costControl: {
      currency: "BRL",
      maxBudgetMinor: 0,
      allowPaid: false,
      maxVariationsPerShot: 1,
      autoRegenerate: false,
      upscale: false,
      premiumQc: false,
      relight: false,
    },
    approvals: { mode: "automatic", gates: [] },
    active_director: "codex",
    claude: { mode: "off", stages: [] },
    deliverables: ["MP4 H.264"],
    demo: true,
  };
}

async function fixture(name: string) {
  const store = new Store(path.join(root, name, "projects"));
  const state = await store.create(config(name));
  const directory = await store.dir(state.id);
  const takePath = "shots/SHOT_001/v001.mp4";
  const bytes = Buffer.from(`take-${name}`);
  await mkdir(path.dirname(await safePath(directory, takePath)), {
    recursive: true,
  });
  await writeFile(await safePath(directory, takePath), bytes);
  const digest = hash(bytes);
  await store.transaction(state.id, (current) => {
    current.shots.push({
      id: "SHOT_001",
      duration: 1,
      prompt: "Plano de teste",
      features: [],
      description: "",
      dialogue: "",
      takes: [
        {
          file: "v001.mp4",
          sha256: digest,
          at: new Date().toISOString(),
          source: "synthetic",
        },
      ],
      selectionHistory: [],
      options: {
        upscale: false,
        premiumQc: false,
        relight: false,
        autoRegenerate: false,
      },
    });
  });
  return { store, id: state.id, directory, takePath, digest };
}

function review(digest: string, overrides: Record<string, unknown> = {}) {
  const statuses = Object.fromEntries(checks.map((check) => [check, "pass"]));
  return {
    shot: "SHOT_001",
    take: "shots/SHOT_001/v001.mp4",
    take_sha256: digest,
    reviewer: "revisor-humano",
    reviewed_at: "2026-10-21T12:00:00-03:00",
    scope: "full_video",
    checks: statuses,
    evidence: checks.map((check) => ({
      check,
      observation: `Observação concreta: ${check}`,
    })),
    not_applicable_reasons: {},
    limitations: ["Avaliação humana registrada; não é detecção automática."],
    decision: "accept",
    correction_plan: "",
    additional_paid_action: false,
    payment_approval_reference: "",
    ...overrides,
  };
}

async function writeReview(
  directory: string,
  value: unknown,
  file = "qc/review.yaml",
) {
  await writeFile(await safePath(directory, file), stringify(value));
  return file;
}

test("rejects a review pathname that escapes the project", async () => {
  const f = await fixture("qc-path-escape");
  await assert.rejects(
    checkShotReview(f.store, f.id, "SHOT_001", "../review.yaml"),
    /Caminho fora/,
  );
});

test("reports a stale take hash", async () => {
  const f = await fixture("qc-stale-hash");
  const file = await writeReview(f.directory, review(f.digest));
  await writeFile(await safePath(f.directory, f.takePath), "take alterado");
  const result = await checkShotReview(f.store, f.id, "SHOT_001", file);
  assert.equal(result.valid, false);
  assert.match(result.issues.join("\n"), /alterado desde o registro/);
});

test("rejects accept based only on sampled frames", async () => {
  const f = await fixture("qc-sampled-accept");
  const file = await writeReview(
    f.directory,
    review(f.digest, { scope: "sampled_frames" }),
  );
  const result = await checkShotReview(f.store, f.id, "SHOT_001", file);
  assert.equal(result.valid, false);
  assert.match(result.issues.join("\n"), /vídeo completo/);
});

test("accepts a complete full-video review with evidence", async () => {
  const f = await fixture("qc-full-accept");
  const file = await writeReview(
    f.directory,
    review(f.digest),
    "qc/review.json",
  );
  await writeFile(
    await safePath(f.directory, file),
    JSON.stringify(review(f.digest)),
  );
  const result = await checkShotReview(f.store, f.id, "SHOT_001", file);
  assert.equal(result.valid, true, result.issues.join("\n"));
  assert.equal(result.ready, true);
  assert.equal(result.readonly, true);
});

test("keeps a pending review valid but not ready", async () => {
  const f = await fixture("qc-pending");
  const pendingChecks = Object.fromEntries(
    checks.map((check) => [check, "pending"]),
  );
  const file = await writeReview(
    f.directory,
    review(f.digest, {
      checks: pendingChecks,
      evidence: [],
      decision: "pending",
    }),
  );
  const result = await checkShotReview(f.store, f.id, "SHOT_001", file);
  assert.equal(result.valid, true, result.issues.join("\n"));
  assert.equal(result.ready, false);
});

test("does not change the authoritative HEAD while checking QC", async () => {
  const f = await fixture("qc-preserves-head");
  const file = await writeReview(f.directory, review(f.digest));
  const headPath = await safePath(f.directory, ".state/HEAD");
  const before = await readFile(headPath, "utf8");
  const result = await checkShotReview(f.store, f.id, "SHOT_001", file);
  const after = await readFile(headPath, "utf8");
  assert.equal(result.valid, true, result.issues.join("\n"));
  assert.equal(after, before);
});
