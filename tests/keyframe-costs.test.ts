import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  approveKeyframePayment,
  authorizeFinalKeyframeExtension,
  authorizeFinalKeyframeVariations,
  keyframeFingerprint,
  authorizeKeyframePhase,
  claimKeyframe,
  keyframeTotals,
  quoteKeyframe,
  reconcileKeyframe,
  recordKeyframeSubmission,
  reserveKeyframe,
} from "../src/core/keyframe-costs.js";
import { Store, safePath } from "../src/core/storage.js";
import { approve, completeDocument } from "../src/core/workflow.js";
import { Director } from "../src/orchestrator/director.js";

const testRoot = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-keyframes-"),
);
after(async () => await rm(testRoot, { recursive: true, force: true }));

async function source(root: string, name: string, content: string) {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}
async function local(dir: string, name: string, content: string | Buffer) {
  const file = await safePath(dir, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return name;
}
async function fixture(name: string) {
  const root = path.join(testRoot, name);
  const store = new Store(path.join(root, "projects"));
  const director = new Director(store);
  const id = await director.create({
    name,
    objective: "Validar ledger de keyframes",
    duration: 15,
    formats: ["9:16"],
    approvals: { mode: "semi", gates: [] },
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
  });
  await completeDocument(
    store,
    id,
    "concept",
    await source(root, "concept.md", "# Conceito\n\nVertical."),
    "test",
  );
  await approve(store, id, "concept", "Produtor", "Conceito aprovado");
  await completeDocument(
    store,
    id,
    "script",
    await source(root, "script.md", "# Roteiro\n\nSem fala."),
    "test",
  );
  await completeDocument(
    store,
    id,
    "shotlist",
    await source(
      root,
      "shotlist.json",
      JSON.stringify({
        shots: [
          {
            id: "SHOT_001",
            duration: 15,
            prompt: "Cena vertical",
            features: [],
          },
        ],
      }),
    ),
    "test",
  );
  await completeDocument(
    store,
    id,
    "cinematography",
    await source(root, "cinematography.md", "# Fotografia\n\nLuz natural."),
    "test",
  );
  const dir = await store.dir(id);
  const image = await local(
    dir,
    "references/source.png",
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]),
  );
  const quote = await local(
    dir,
    "references/quote.json",
    JSON.stringify({
      provider: "higgsfield",
      model: "nano_banana_pro",
      resolution: "2k",
      aspect_ratio: "9:16",
      count: 1,
      credits_exact: 2,
      evidence: "Custo exato retornado pelo provider",
      observedAt: "2026-10-11T12:00:00.000Z",
    }),
  );
  const receipt = await local(dir, "references/receipt.json", "{}");
  const output = await local(
    dir,
    "storyboard/keyframe-a.png",
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]),
  );
  await authorizeKeyframePhase(
    store,
    id,
    "Usuário",
    "Dois keyframes A e E",
    "Autorização explícita nesta conversa",
  );
  return {
    root,
    store,
    director,
    id,
    dir,
    image,
    quote,
    receipt,
    output,
    mediaId: randomUUID(),
  };
}

test("Fase A limita modelo, formato, slots e quatro créditos sem avançar storyboard", async () => {
  const f = await fixture("scope");
  const a = await quoteKeyframe(f.store, f.id, {
    slot: "A",
    prompt: "Primeiro quadro",
    sourcePaths: [f.image],
    medias: [{ role: "image", value: f.mediaId }],
    quoteEvidencePath: f.quote,
  });
  const e = await quoteKeyframe(f.store, f.id, {
    slot: "E",
    prompt: "Último quadro",
    sourcePaths: [f.image],
    medias: [{ role: "image", value: randomUUID() }],
    quoteEvidencePath: f.quote,
  });
  assert.deepEqual(a.params, {
    model: "nano_banana_pro",
    prompt: "Primeiro quadro",
    resolution: "2k",
    aspect_ratio: "9:16",
    count: 1,
    medias: [{ role: "image", value: f.mediaId }],
  });
  assert.equal(a.sourceArtifacts[0]!.kind, "media");
  assert.equal(e.quotedCredits, 2);
  assert.deepEqual(keyframeTotals(await f.store.load(f.id)), {
    unit: "credits",
    authorized: 4,
    settled: 0,
    reserved: 0,
    available: 4,
    actionsConsumed: 0,
  });
  assert.equal((await f.store.load(f.id)).stages.storyboard.status, "pending");
  await assert.rejects(
    quoteKeyframe(f.store, f.id, {
      slot: "A",
      prompt: "Duplicado",
      sourcePaths: [f.image],
      medias: [{ role: "image", value: randomUUID() }],
      quoteEvidencePath: f.quote,
    }),
    /ação aberta/,
  );
  await assert.rejects(
    quoteKeyframe(f.store, f.id, {
      slot: "A",
      prompt: "Sem vínculo",
      sourcePaths: [f.image],
      medias: [],
      quoteEvidencePath: f.quote,
    }),
  );
  await assert.rejects(
    authorizeKeyframePhase(f.store, f.id, "Outro", "Reset", "Não permitido"),
    /já possui autorização/,
  );
});

test("aceita storyboard aguardando aprovação e exige custo exato observado", async () => {
  const f = await fixture("awaiting-approval-cost-receipt");
  await completeDocument(
    f.store,
    f.id,
    "storyboard",
    await source(
      f.root,
      "storyboard.md",
      "# Storyboard\n\nVersão aguardando aprovação.",
    ),
    "test-storyboard",
  );
  assert.equal(
    (await f.store.load(f.id)).stages.storyboard.status,
    "awaiting_approval",
  );
  const action = await quoteKeyframe(f.store, f.id, {
    slot: "A",
    prompt: "Quadro compatível com o storyboard pendente",
    sourcePaths: [f.image],
    medias: [{ role: "image", value: f.mediaId }],
    quoteEvidencePath: f.quote,
  });
  assert.equal(action.quotedCredits, 2);
  assert.equal(
    (await f.store.load(f.id)).stages.storyboard.status,
    "awaiting_approval",
  );

  const invalidQuote = await local(
    f.dir,
    "references/quote-invalid.json",
    JSON.stringify({
      provider: "higgsfield",
      model: "nano_banana_pro",
      resolution: "2k",
      aspect_ratio: "9:16",
      count: 1,
      credits_exact: 3,
      evidence: "Preço divergente",
      observedAt: "2026-10-11T12:00:00.000Z",
    }),
  );
  await assert.rejects(
    quoteKeyframe(f.store, f.id, {
      slot: "E",
      prompt: "Não deve cotar",
      sourcePaths: [f.image],
      medias: [{ role: "image", value: randomUUID() }],
      quoteEvidencePath: invalidQuote,
    }),
    /preço exato observado/,
  );
});

test("claim persiste unknown uma vez, bloqueia fechamento e concilia UUID, créditos e hash da saída", async () => {
  const f = await fixture("claim-reconcile");
  const a = await quoteKeyframe(f.store, f.id, {
    slot: "A",
    prompt: "Quadro A",
    sourcePaths: [f.image],
    medias: [{ role: "image", value: f.mediaId }],
    quoteEvidencePath: f.quote,
  });
  await approveKeyframePayment(
    f.store,
    f.id,
    a.id,
    "Usuário",
    "Ação A aprovada",
  );
  await reserveKeyframe(f.store, f.id, a.id);
  const claims = await Promise.allSettled([
    claimKeyframe(f.store, f.id, a.id),
    claimKeyframe(f.store, f.id, a.id),
  ]);
  assert.equal(claims.filter((x) => x.status === "fulfilled").length, 1);
  const claimed = claims.find(
    (x): x is PromiseFulfilledResult<typeof a.params> =>
      x.status === "fulfilled",
  )!;
  assert.deepEqual(claimed.value, a.params);
  assert.equal((await f.store.load(f.id)).keyframeCosts![0]!.status, "unknown");
  await assert.rejects(f.store.releaseDirector(f.id), /ação paga/);
  const imageId = randomUUID();
  await recordKeyframeSubmission(f.store, f.id, a.id, imageId);
  await writeFile(
    await safePath(f.dir, f.receipt),
    JSON.stringify({
      actionId: a.id,
      provider: "higgsfield",
      kind: "storyboard_keyframe",
      outcome: "completed",
      actualCredits: 2,
      providerImageId: imageId,
      note: "Concluído",
      evidence: "Resultado observado",
    }),
  );
  await reconcileKeyframe(f.store, f.id, a.id, 2, f.receipt, f.output, imageId);
  const settled = (await f.store.load(f.id)).keyframeCosts![0]!;
  assert.equal(settled.status, "settled");
  assert.equal(settled.providerImageId, imageId);
  assert.match(settled.outputArtifact!.sha256, /^[a-f0-9]{64}$/);
  assert.equal((await f.store.load(f.id)).stages.storyboard.status, "pending");
});

test("job aceito que falha preserva UUID, concilia zero sem saída e libera o lock", async () => {
  const f = await fixture("submitted-failed-job");
  const action = await quoteKeyframe(f.store, f.id, {
    slot: "A",
    prompt: "Quadro cujo job pode falhar",
    sourcePaths: [f.image],
    medias: [{ role: "image", value: f.mediaId }],
    quoteEvidencePath: f.quote,
  });
  await approveKeyframePayment(
    f.store,
    f.id,
    action.id,
    "Usuário",
    "Ação A aprovada",
  );
  await reserveKeyframe(f.store, f.id, action.id);
  await claimKeyframe(f.store, f.id, action.id);
  const imageId = randomUUID();
  await recordKeyframeSubmission(f.store, f.id, action.id, imageId);
  await writeFile(
    await safePath(f.dir, f.receipt),
    JSON.stringify({
      actionId: action.id,
      provider: "higgsfield",
      kind: "storyboard_keyframe",
      outcome: "failed",
      actualCredits: 0,
      providerImageId: imageId,
      note: "Job aceito e encerrado com falha",
      evidence: "Falha observada no provider",
    }),
  );
  await reconcileKeyframe(
    f.store,
    f.id,
    action.id,
    0,
    f.receipt,
    undefined,
    imageId,
  );
  const settled = (await f.store.load(f.id)).keyframeCosts![0]!;
  assert.equal(settled.status, "settled");
  assert.equal(settled.reconciliationOutcome, "failed");
  assert.equal(settled.providerImageId, imageId);
  assert.equal(settled.outputArtifact, undefined);
  const retryInput = {
    slot: "A" as const,
    prompt: "Corrigir escala explicitamente",
    sourcePaths: [f.image],
    medias: [{ role: "image" as const, value: f.mediaId }],
    quoteEvidencePath: f.quote,
  };
  await assert.rejects(quoteKeyframe(f.store, f.id, retryInput), /ação aberta/);
  await assert.rejects(
    quoteKeyframe(f.store, f.id, {
      ...retryInput,
      retryAuthorization: {
        previousActionId: randomUUID(),
        by: "Usuário",
        reason: "Refaça",
        evidence: "Pedido explícito",
      },
    }),
    /ação anterior conciliada/,
  );
  const retry = await quoteKeyframe(f.store, f.id, {
    ...retryInput,
    retryAuthorization: {
      previousActionId: action.id,
      by: "Usuário",
      reason: "Refaça",
      evidence: "Pedido explícito",
    },
  });
  await approveKeyframePayment(
    f.store,
    f.id,
    retry.id,
    "Usuário",
    "Refação autorizada",
  );
  await reserveKeyframe(f.store, f.id, retry.id);
  await claimKeyframe(f.store, f.id, retry.id);
  await assert.rejects(
    claimKeyframe(f.store, f.id, retry.id),
    /já reivindicado/,
  );
  await assert.rejects(
    quoteKeyframe(f.store, f.id, { ...retryInput, slot: "E" }),
    /duas ações/,
  );
  const retryReceipt = await local(
    f.dir,
    "references/retry-receipt.json",
    JSON.stringify({
      actionId: retry.id,
      provider: "higgsfield",
      kind: "storyboard_keyframe",
      outcome: "not_submitted",
      actualCredits: 0,
      note: "Mock sem envio",
      evidence: "Teste local",
    }),
  );
  await reconcileKeyframe(f.store, f.id, retry.id, 0, retryReceipt);
  assert.equal(keyframeTotals(await f.store.load(f.id)).actionsConsumed, 2);
  await assert.rejects(
    authorizeFinalKeyframeExtension(f.store, f.id, "", "E", "sim"),
    /autorização humana/,
  );
  await authorizeFinalKeyframeExtension(
    f.store,
    f.id,
    "Usuário",
    "E por2créditos adicionais",
    "sim, continue",
  );
  const extended = await f.store.load(f.id);
  assert.equal(keyframeTotals(extended).authorized, 6);
  assert.equal(
    keyframeFingerprint(extended, extended.keyframeCosts![0]!),
    action.fingerprint,
  );
  assert.equal(
    keyframeFingerprint(extended, extended.keyframeCosts![1]!),
    retry.fingerprint,
  );
  await assert.rejects(
    authorizeFinalKeyframeExtension(
      f.store,
      f.id,
      "Usuário",
      "duplicar",
      "sim",
    ),
    /já registrada/,
  );
  const e = await quoteKeyframe(f.store, f.id, { ...retryInput, slot: "E" });
  await approveKeyframePayment(f.store, f.id, e.id, "Usuário", "E autorizado");
  await reserveKeyframe(f.store, f.id, e.id);
  await claimKeyframe(f.store, f.id, e.id);
  await assert.rejects(claimKeyframe(f.store, f.id, e.id), /já reivindicado/);
  await assert.rejects(f.store.releaseDirector(f.id), /ação paga/);
  const eReceipt = await local(
    f.dir,
    "references/e-receipt.json",
    JSON.stringify({
      actionId: e.id,
      provider: "higgsfield",
      kind: "storyboard_keyframe",
      outcome: "not_submitted",
      actualCredits: 0,
      note: "Mock",
      evidence: "Local",
    }),
  );
  await reconcileKeyframe(f.store, f.id, e.id, 0, eReceipt);
  assert.equal(keyframeTotals(await f.store.load(f.id)).actionsConsumed, 3);
  await assert.rejects(
    quoteKeyframe(f.store, f.id, {
      ...retryInput,
      slot: "E",
      variationIndex: 1,
    }),
    /fora da autorização/,
  );
  await authorizeFinalKeyframeVariations(
    f.store,
    f.id,
    "Usuário",
    "Três variações E,6créditos",
    "pode gerar umas3",
  );
  const withVariations = await f.store.load(f.id);
  assert.equal(keyframeTotals(withVariations).authorized, 12);
  for (const old of withVariations.keyframeCosts!)
    assert.equal(keyframeFingerprint(withVariations, old), old.fingerprint);
  await assert.rejects(
    authorizeFinalKeyframeVariations(f.store, f.id, "Usuário", "Mais", "sim"),
    /já autorizadas/,
  );
  await assert.rejects(
    quoteKeyframe(f.store, f.id, {
      ...retryInput,
      slot: "A",
      variationIndex: 1,
    }),
    /fora da autorização/,
  );
  for (const variationIndex of [1, 2, 3] as const) {
    const input = { ...retryInput, slot: "E" as const, variationIndex };
    const v = await quoteKeyframe(f.store, f.id, input);
    await assert.rejects(quoteKeyframe(f.store, f.id, input), /ação aberta/);
    await approveKeyframePayment(
      f.store,
      f.id,
      v.id,
      "Usuário",
      "Três variações autorizadas",
    );
    await reserveKeyframe(f.store, f.id, v.id);
    await claimKeyframe(f.store, f.id, v.id);
    await assert.rejects(claimKeyframe(f.store, f.id, v.id), /já reivindicado/);
    const receipt = await local(
      f.dir,
      `references/variation-${variationIndex}.json`,
      JSON.stringify({
        actionId: v.id,
        provider: "higgsfield",
        kind: "storyboard_keyframe",
        outcome: "failed",
        actualCredits: 2,
        note: "Mock",
        evidence: "Teste",
      }),
    );
    await reconcileKeyframe(f.store, f.id, v.id, 2, receipt);
  }
  assert.equal(keyframeTotals(await f.store.load(f.id)).actionsConsumed, 6);
  await f.store.releaseDirector(f.id);
  assert.equal((await f.store.load(f.id)).director_session, null);
});
