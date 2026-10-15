import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { Store } from "../src/core/storage.js";
import { Director } from "../src/orchestrator/director.js";

test("new productions receive portable pending guides without approving gates or costs", async () => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "cinema-kit-")),
  );
  const store = new Store(root);
  const director = new Director(store);
  const id = await director.create({
    name: "Kit de produção",
    objective: "Validar método genérico sem dados de cliente real",
    duration: 8,
    formats: ["9:16"],
    active_director: "claude",
    approvals: { mode: "guided", gates: [] },
  });
  const dir = await store.dir(id);
  const checklist = await readFile(
    path.join(dir, "briefing/production-process_v001.md"),
    "utf8",
  );
  const qc = parse(
    await readFile(path.join(dir, "qc/shot-review-template_v001.yaml"), "utf8"),
  );
  const cost = parse(
    await readFile(
      path.join(dir, "briefing/external-cost-template_v001.yaml"),
      "utf8",
    ),
  );
  assert.ok(checklist.includes("paralaxe"));
  assert.ok(!checklist.includes(root));
  assert.equal(qc.decision, "pending");
  assert.deepEqual(qc.evidence, []);
  assert.equal(cost.status, "pending_reconciliation");
  assert.equal(cost.confirmed_debit, null);
  const state = await store.load(id);
  assert.equal(state.config.active_director, "claude");
  assert.equal(state.config.costControl.allowPaid, false);
  assert.equal(state.costs.length, 0);
  assert.equal(state.stages.briefing.status, "awaiting_approval");
  assert.equal((await director.resume(id)).status, "gate");
  await assert.rejects(() => director.create(state.config));
  assert.equal(
    await readFile(
      path.join(dir, "briefing/production-process_v001.md"),
      "utf8",
    ),
    checklist,
  );
});

test("new specialist packets carry the production process without running it automatically", async () => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "cinema-packet-kit-")),
  );
  const store = new Store(root);
  const director = new Director(store);
  const id = await director.create({
    name: "Pacote do método",
    objective: "Reuso seguro",
    duration: 8,
    formats: ["9:16"],
    approvals: { mode: "automatic", gates: [] },
  });
  const next = await director.resume(id);
  assert.equal(next.status, "task");
  const packet = JSON.parse(
    await readFile(path.join(await store.dir(id), next.task!), "utf8"),
  );
  assert.ok(packet.instructions.includes("docs/PRODUCTION_PROCESS.md"));
  assert.equal(packet.projectDirectory, "..");
  assert.equal((await store.load(id)).costs.length, 0);
});
