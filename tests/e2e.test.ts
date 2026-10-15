import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runDemo } from "../src/demo.js";
import { Store, safePath } from "../src/core/storage.js";
import { Director } from "../src/orchestrator/director.js";
import { addTake, completeDocument, approve } from "../src/core/workflow.js";
import { completeReview } from "../src/core/reviews.js";
import { createSynthetic, probe } from "../src/media/ffmpeg.js";

test("three-shot end-to-end demo: multi-format masters, gates, independent process resume state and zero paid actions", async () => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "cinema-e2e-")),
  );
  const result = await runDemo(root, "Demo E2E");
  assert.equal(result.masters.length, 3);
  assert.equal(result.paidCalls, 0);
  const resumedStore = new Store(root);
  await resumedStore.acquireDirector(result.id, "codex");
  const newDirector = new Director(resumedStore);
  assert.equal((await newDirector.resume(result.id)).status, "complete");
  const dimensions = await Promise.all(
    result.masters.map(async (f) => {
      const info = await probe(f);
      return [info.width, info.height];
    }),
  );
  assert.deepEqual(dimensions, [
    [640, 360],
    [360, 640],
    [360, 360],
  ]);
  const s = await newDirector.store.load(result.id);
  assert.equal(s.costs.length, 0);
  assert.equal(new Set(s.shots.map((x) => x.route?.model)).size, 3);
  assert.equal(s.stages.storyboard.approval?.by, "demo-fixture");
  assert.ok(s.stages.rough_cut.artifacts.some((a) => a.path.endsWith(".edl")));
});
test("vertical primary format keeps a 9:16 rough cut through the vertical master", async () => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "cinema-vertical-e2e-")),
  );
  const store = new Store(root);
  const director = new Director(store);
  const id = await director.create({
    name: "Vertical E2E",
    objective: "Preservar o enquadramento vertical no rough cut e master.",
    duration: 0.6,
    formats: ["9:16"],
    productionMode: "rapid",
    approvals: { mode: "automatic", gates: [] },
  });
  const projectDir = await store.dir(id);
  const fixtures = await safePath(projectDir, "references");

  for (let step = 0; step < 30; step += 1) {
    const next = await director.resume(id);
    if (next.status === "complete") break;
    if (next.status === "takes_required") {
      const source = path.join(fixtures, "vertical-source.mp4");
      await createSynthetic(source, {
        duration: 0.6,
        width: 90,
        height: 160,
      });
      await addTake(store, id, "SHOT_001", source, {
        select: true,
        source: "import",
        reason: "Fixture vertical 9:16",
      });
      continue;
    }
    assert.equal(next.status, "task");
    const file = path.join(fixtures, `fixture-${next.stage}.json`);
    const content =
      next.stage === "shotlist"
        ? {
            shots: [
              {
                id: "SHOT_001",
                duration: 0.6,
                prompt: "Plano vertical sintético para regressão.",
                features: ["cinematic_camera"],
              },
            ],
          }
        : next.stage === "sound"
          ? { layers: [] }
          : {
              stage: next.stage,
              note: "Fixture local de integração vertical.",
            };
    await writeFile(file, JSON.stringify(content, null, 2));
    await completeDocument(store, id, next.stage!, file, "vertical-fixture");
  }

  const state = await store.load(id);
  assert.equal(state.stages.master.status, "complete");
  assert.equal(state.costs.length, 0);
  const rough = state.stages.rough_cut.artifacts.find(
    (artifact) => artifact.kind === "media",
  );
  const verticalMaster = state.stages.master.artifacts.find(
    (artifact) => artifact.kind === "media",
  );
  assert.ok(rough);
  assert.ok(verticalMaster);
  const [roughInfo, masterInfo] = await Promise.all([
    probe(await safePath(projectDir, rough.path)),
    probe(await safePath(projectDir, verticalMaster.path)),
  ]);
  assert.deepEqual([roughInfo.width, roughInfo.height], [360, 640]);
  assert.deepEqual([masterInfo.width, masterInfo.height], [720, 1280]);
});
test("Claude review is persisted, blocks gate and resumes only after a recorded result", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cinema-review-")),
    store = new Store(root),
    director = new Director(store);
  const id = await director.create({
    name: "Review",
    objective: "Review test",
    duration: 5,
    formats: ["16:9"],
    claude: { mode: "selective", stages: ["concept"] },
    approvals: { mode: "semi", gates: [] },
  });
  const file = path.join(root, "concept.md");
  await writeFile(
    file,
    "# Conceito\nUma proposta concreta para revisão independente.",
  );
  await completeDocument(store, id, "concept", file, "codex");
  assert.equal((await director.resume(id)).status, "review");
  await assert.rejects(() => approve(store, id, "concept", "human", "ok"));
  const review = path.join(root, "review.md");
  await writeFile(
    review,
    "# Review fixture\nConceito avaliado; ajustar timing do encerramento.",
  );
  await completeReview(store, id, "concept", review, "test-reviewer");
  assert.equal((await director.resume(id)).status, "gate");
  await approve(store, id, "concept", "human", "Versão revisada aprovada");
  assert.equal((await director.resume(id)).stage, "script");
});
