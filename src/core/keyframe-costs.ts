import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Artifact, ProjectState } from "./schema.js";
import {
  KEYFRAME_PROVIDER,
  KEYFRAME_TRANSPORT,
  KEYFRAME_MODEL,
  KEYFRAME_MAX_CREDITS,
  KEYFRAME_CREDITS_PER_ACTION,
  keyframeCreditLimit,
  type KeyframeAction,
  type KeyframeAuthorization,
} from "./keyframe-costs.schema.js";
import {
  Store,
  event,
  exclusiveWrite,
  fingerprint,
  hash,
  now,
  safePath,
  verifyArtifacts,
} from "./storage.js";
import { artifactAt, materialPath } from "./preproduction-costs.js";

const PENDING = ["reserved", "submitted", "unknown"] as const;
const OPEN = ["quoted", "approved", ...PENDING] as const;
const quoteReceiptSchema = z
  .object({
    provider: z.literal(KEYFRAME_PROVIDER),
    model: z.literal(KEYFRAME_MODEL),
    resolution: z.literal("2k"),
    aspect_ratio: z.literal("9:16"),
    count: z.literal(1),
    credits_exact: z.literal(KEYFRAME_CREDITS_PER_ACTION),
    evidence: z.string().trim().min(1),
    observedAt: z.iso.datetime(),
  })
  .strict();

function currentStage(s: ProjectState) {
  return Object.entries(s.stages).find(
    ([, value]) => value.status !== "complete",
  )?.[0];
}
function requireStoryboardPending(s: ProjectState): void {
  if (
    currentStage(s) !== "storyboard" ||
    !["pending", "working", "awaiting_approval"].includes(
      s.stages.storyboard.status,
    )
  )
    throw Error(
      "Keyframes da Fase A exigem storyboard como etapa atual ainda pendente.",
    );
}
function authorization(s: ProjectState): KeyframeAuthorization {
  if (!s.keyframeAuthorization)
    throw Error("Autorização explícita da Fase A é obrigatória.");
  return s.keyframeAuthorization;
}
function action(s: ProjectState, id: string): KeyframeAction {
  const found = s.keyframeCosts?.find((entry) => entry.id === id);
  if (!found) throw Error("Ação de keyframe não encontrada.");
  return found;
}
export function hasPendingKeyframeDispatch(s: ProjectState): boolean {
  return (s.keyframeCosts ?? []).some((a) =>
    (PENDING as readonly string[]).includes(a.status),
  );
}
export function keyframeTotals(s: ProjectState) {
  const settled = (s.keyframeCosts ?? [])
    .filter((a) => a.status === "settled")
    .reduce((n, a) => n + (a.actualCredits ?? 0), 0);
  const reserved = (s.keyframeCosts ?? [])
    .filter((a) => (PENDING as readonly string[]).includes(a.status))
    .reduce((n, a) => n + a.quotedCredits, 0);
  return {
    unit: "credits" as const,
    authorized: keyframeCreditLimit(s.keyframeAuthorization),
    settled,
    reserved,
    available: Math.max(
      0,
      keyframeCreditLimit(s.keyframeAuthorization) - settled - reserved,
    ),
    actionsConsumed: (s.keyframeCosts ?? []).filter((a) => a.claimedAt).length,
  };
}
export function keyframeFingerprint(
  s: ProjectState,
  a: Pick<
    KeyframeAction,
    | "slot"
    | "provider"
    | "transport"
    | "params"
    | "sourceArtifacts"
    | "quoteEvidence"
    | "quotedCredits"
    | "retryAuthorization"
    | "variationIndex"
  >,
): string {
  const { finalFrameExtension, finalFrameVariations, ...baseAuthorization } =
    s.keyframeAuthorization ?? {};
  return fingerprint({
    authorization: baseAuthorization,
    phase: "A",
    slot: a.slot,
    provider: a.provider,
    transport: a.transport,
    params: a.params,
    sources: a.sourceArtifacts.map((x) => ({ path: x.path, sha256: x.sha256 })),
    quoteEvidence: {
      path: a.quoteEvidence.path,
      sha256: a.quoteEvidence.sha256,
    },
    quotedCredits: a.quotedCredits,
    ...(a.retryAuthorization
      ? { retryAuthorization: a.retryAuthorization }
      : {}),
    ...(a.slot === "E" && finalFrameExtension ? { finalFrameExtension } : {}),
    ...(a.variationIndex
      ? { variationIndex: a.variationIndex, finalFrameVariations }
      : {}),
  });
}
async function verify(
  s: ProjectState,
  dir: string,
  a: KeyframeAction,
): Promise<void> {
  await verifyArtifacts(dir, s);
  authorization(s);
  for (const x of [...a.sourceArtifacts, a.quoteEvidence])
    if (hash(await readFile(await safePath(dir, x.path))) !== x.sha256)
      throw Error(`Evidência de keyframe alterada: ${x.path}`);
  if (a.fingerprint !== keyframeFingerprint(s, a))
    throw Error("Cotação de keyframe invalidada por mudança de entradas.");
}
async function imageArtifactAt(
  dir: string,
  relative: string,
): Promise<Artifact> {
  const artifact = await artifactAt(dir, relative);
  if (!/\.(png|jpe?g|webp|avif)$/i.test(artifact.path))
    throw Error("Fonte ou saída de keyframe precisa ser uma imagem local.");
  return { ...artifact, kind: "media", executor: "keyframe-ledger" };
}

export async function authorizeKeyframePhase(
  store: Store,
  projectId: string,
  by: string,
  reason: string,
  evidence: string,
): Promise<KeyframeAuthorization> {
  if (![by, reason, evidence].every((x) => x.trim()))
    throw Error("Autorização exige responsável, motivo e evidência textual.");
  return store.transaction(projectId, (s) => {
    requireStoryboardPending(s);
    if (s.keyframeAuthorization)
      throw Error("A Fase A já possui autorização registrada.");
    const value: KeyframeAuthorization = {
      kind: "storyboard_keyframes",
      phase: "A",
      provider: KEYFRAME_PROVIDER,
      transport: KEYFRAME_TRANSPORT,
      model: KEYFRAME_MODEL,
      resolution: "2k",
      aspectRatio: "9:16",
      maxCredits: KEYFRAME_MAX_CREDITS,
      maxActions: 2,
      slots: ["A", "E"],
      by: by.trim(),
      reason: reason.trim(),
      evidence: evidence.trim(),
      at: now(),
    };
    s.keyframeAuthorization = value;
    event(
      s,
      "keyframe_phase_authorized",
      `Fase A: 2 keyframes, até 4 créditos; ${value.by}; ${value.reason}`,
    );
    return value;
  });
}

export async function authorizeFinalKeyframeExtension(
  store: Store,
  projectId: string,
  by: string,
  reason: string,
  evidence: string,
): Promise<void> {
  if (![by, reason, evidence].every((x) => x.trim()))
    throw Error("Extensão exige autorização humana explícita.");
  await store.transaction(projectId, (s) => {
    requireStoryboardPending(s);
    const auth = authorization(s);
    const actions = s.keyframeCosts ?? [];
    if (auth.finalFrameExtension) throw Error("Extensão já registrada.");
    if (
      actions.filter((a) => a.claimedAt).length !== 2 ||
      actions.some((a) => a.slot !== "A" || a.status !== "settled")
    )
      throw Error("Concilie as duas ações A antes de autorizar E adicional.");
    auth.finalFrameExtension = {
      by: by.trim(),
      reason: reason.trim(),
      evidence: evidence.trim(),
      at: now(),
    };
    event(
      s,
      "keyframe_final_extension_authorized",
      "Uma imagem E adicional, até2créditos; teto total6. " + evidence,
    );
  });
}

export async function authorizeFinalKeyframeVariations(
  store: Store,
  projectId: string,
  by: string,
  reason: string,
  evidence: string,
): Promise<void> {
  if (![by, reason, evidence].every((x) => x.trim()))
    throw Error("Variações exigem autorização humana explícita.");
  await store.transaction(projectId, (s) => {
    requireStoryboardPending(s);
    const auth = authorization(s);
    const actions = s.keyframeCosts ?? [];
    if (auth.finalFrameVariations) throw Error("Variações já autorizadas.");
    if (
      !auth.finalFrameExtension ||
      actions.filter((a) => a.claimedAt).length !== 3 ||
      actions.some((a) => a.status !== "settled") ||
      !actions.some((a) => a.slot === "E")
    )
      throw Error("Concilie o frame E antes das variações.");
    auth.finalFrameVariations = {
      by: by.trim(),
      reason: reason.trim(),
      evidence: evidence.trim(),
      at: now(),
      count: 3,
      maxCredits: 6,
    };
    event(
      s,
      "keyframe_variations_authorized",
      "Três variações E, até6créditos adicionais; teto total12. " + evidence,
    );
  });
}

export async function quoteKeyframe(
  store: Store,
  projectId: string,
  input: {
    slot: "A" | "E";
    prompt: string;
    sourcePaths: string[];
    medias: Array<{ role: "image"; value: string }>;
    quoteEvidencePath: string;
    retryAuthorization?: KeyframeAction["retryAuthorization"];
    variationIndex?: KeyframeAction["variationIndex"];
  },
): Promise<KeyframeAction> {
  if (!input.prompt.trim() || !input.sourcePaths.length)
    throw Error("Prompt e ao menos uma mídia fonte são obrigatórios.");
  const medias = z
    .array(z.object({ role: z.literal("image"), value: z.uuid() }).strict())
    .min(1)
    .max(14)
    .parse(input.medias);
  if (medias.length !== input.sourcePaths.length)
    throw Error(
      "Cada UUID remoto precisa corresponder a exatamente uma fonte local.",
    );
  if (new Set(medias.map((media) => media.value)).size !== medias.length)
    throw Error("UUIDs remotos de mídia precisam ser únicos.");
  return store.transaction(projectId, async (s, dir) => {
    requireStoryboardPending(s);
    authorization(s);
    await verifyArtifacts(dir, s);
    let quoteReceipt: z.infer<typeof quoteReceiptSchema>;
    try {
      quoteReceipt = quoteReceiptSchema.parse(
        JSON.parse(
          await readFile(
            await safePath(dir, materialPath(input.quoteEvidencePath)),
            "utf8",
          ),
        ),
      );
    } catch {
      throw Error(
        "Recibo JSON de custo do keyframe inválido ou sem preço exato observado.",
      );
    }
    const retry = input.retryAuthorization;
    const variation = input.variationIndex;
    if (
      variation &&
      (input.slot !== "E" ||
        !s.keyframeAuthorization?.finalFrameVariations ||
        retry ||
        ![1, 2, 3].includes(variation))
    )
      throw Error("Variação fora da autorização.");
    if (retry) {
      const prior = (s.keyframeCosts ?? []).find(
        (a) => a.id === retry.previousActionId,
      );
      if (
        !prior ||
        prior.slot !== input.slot ||
        prior.status !== "settled" ||
        !prior.claimedAt ||
        ![retry.by, retry.reason, retry.evidence].every((x) => x.trim())
      )
        throw Error(
          "Regeneração exige ação anterior conciliada e autorização humana explícita.",
        );
    }
    if (
      (s.keyframeCosts ?? []).some(
        (a) =>
          a.slot === input.slot &&
          (variation
            ? a.variationIndex === variation
            : a.id !== retry?.previousActionId) &&
          (a.claimedAt || (OPEN as readonly string[]).includes(a.status)),
      )
    )
      throw Error(`Já existe ação aberta para o keyframe ${input.slot}.`);
    if (
      (s.keyframeCosts ?? []).filter((a) => a.claimedAt).length >=
      (variation
        ? 6
        : input.slot === "E" && s.keyframeAuthorization?.finalFrameExtension
          ? 3
          : 2)
    )
      throw Error("As duas ações autorizadas já foram consumidas.");
    const a: KeyframeAction = {
      id: randomUUID(),
      kind: "storyboard_keyframe",
      phase: "A",
      slot: input.slot,
      ...(variation ? { variationIndex: variation } : {}),
      ...(retry ? { retryAuthorization: structuredClone(retry) } : {}),
      provider: KEYFRAME_PROVIDER,
      transport: KEYFRAME_TRANSPORT,
      params: {
        model: quoteReceipt.model,
        prompt: input.prompt.trim(),
        resolution: quoteReceipt.resolution,
        aspect_ratio: quoteReceipt.aspect_ratio,
        count: quoteReceipt.count,
        medias,
      },
      sourceArtifacts: await Promise.all(
        input.sourcePaths.map((p) => imageArtifactAt(dir, p)),
      ),
      quoteEvidence: await artifactAt(dir, input.quoteEvidencePath),
      quotedCredits: KEYFRAME_CREDITS_PER_ACTION,
      fingerprint: "",
      status: "quoted",
      quotedAt: now(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    a.fingerprint = keyframeFingerprint(s, a);
    s.keyframeCosts = [...(s.keyframeCosts ?? []), a];
    event(s, "keyframe_quoted", `${a.id}: ${a.slot}, 2 créditos`);
    return a;
  });
}

export async function approveKeyframePayment(
  store: Store,
  projectId: string,
  id: string,
  by: string,
  reason: string,
): Promise<void> {
  if (!by.trim() || !reason.trim())
    throw Error("Aprovação exige responsável e motivo.");
  await store.transaction(projectId, async (s, dir) => {
    requireStoryboardPending(s);
    const a = action(s, id);
    await verify(s, dir, a);
    if (a.status !== "quoted" || Date.parse(a.expiresAt) < Date.now())
      throw Error("Cotação de keyframe indisponível ou expirada.");
    a.approval = {
      by: by.trim(),
      reason: reason.trim(),
      at: now(),
      fingerprint: a.fingerprint,
    };
    a.status = "approved";
    event(
      s,
      "keyframe_payment_approved",
      `${a.id}: ${a.approval.by}; ${a.approval.reason}`,
    );
  });
}

export async function reserveKeyframe(
  store: Store,
  projectId: string,
  id: string,
) {
  return store.transaction(projectId, async (s, dir) => {
    requireStoryboardPending(s);
    const a = action(s, id);
    await verify(s, dir, a);
    if (
      a.status !== "approved" ||
      a.approval?.fingerprint !== a.fingerprint ||
      Date.parse(a.expiresAt) < Date.now()
    )
      throw Error("Aprovação específica válida é obrigatória.");
    if (
      [
        ...s.costs,
        ...(s.keyframeCosts ?? []),
        ...(s.preproductionCosts ?? []),
        ...(s.voicePreviewCosts ?? []),
      ].some(
        (x) =>
          x.id !== a.id && (PENDING as readonly string[]).includes(x.status),
      )
    )
      throw Error("Concilie a ação paga pendente anterior.");
    if (a.quotedCredits > keyframeTotals(s).available)
      throw Error("Créditos de keyframe autorizados insuficientes.");
    a.status = "reserved";
    const packet = {
      actionId: a.id,
      phase: a.phase,
      slot: a.slot,
      provider: a.provider,
      transport: a.transport,
      params: a.params,
      sourceArtifacts: a.sourceArtifacts,
      quoteEvidence: a.quoteEvidence,
      approvedCredits: a.quotedCredits,
      fingerprint: a.fingerprint,
      approval: a.approval,
      instructions:
        "Execute keyframe-claim imediatamente antes de uma única chamada MCP. O claim grava unknown; não repita automaticamente.",
    };
    await exclusiveWrite(
      await safePath(dir, `bridge/keyframes/${a.id}.json`),
      `${JSON.stringify(packet, null, 2)}\n`,
    );
    event(s, "keyframe_reserved", `${a.id}: ${a.slot}, 2 créditos`);
    return packet;
  });
}

export async function claimKeyframe(
  store: Store,
  projectId: string,
  id: string,
): Promise<KeyframeAction["params"]> {
  return store.transaction(projectId, async (s, dir) => {
    requireStoryboardPending(s);
    const a = action(s, id);
    await verify(s, dir, a);
    if (a.status !== "reserved" || a.claimedAt)
      throw Error("Keyframe já reivindicado ou indisponível. Não repetir.");
    if (Date.parse(a.expiresAt) < Date.now())
      throw Error("Cotação expirou antes do claim.");
    if (
      (s.keyframeCosts ?? []).filter((x) => x.claimedAt).length >=
      (a.variationIndex && s.keyframeAuthorization?.finalFrameVariations
        ? 6
        : a.slot === "E" && s.keyframeAuthorization?.finalFrameExtension
          ? 3
          : 2)
    )
      throw Error("As duas ações autorizadas já foram consumidas.");
    a.status = "unknown";
    a.claimedAt = now();
    event(
      s,
      "keyframe_claimed",
      `${a.id}: ${a.slot}; resultado unknown antes da chamada MCP`,
    );
    return structuredClone(a.params);
  });
}

export async function recordKeyframeSubmission(
  store: Store,
  projectId: string,
  id: string,
  providerImageId: string,
): Promise<void> {
  const imageId = z.uuid().parse(providerImageId);
  await store.transaction(projectId, (s) => {
    const a = action(s, id);
    if (a.status !== "unknown" || !a.claimedAt)
      throw Error("Claim obrigatório antes do registro do job.");
    a.status = "submitted";
    a.providerImageId = imageId;
    event(s, "keyframe_submitted", `${a.id}: image UUID registrado`);
  });
}

const receiptSchema = z
  .object({
    actionId: z.uuid(),
    provider: z.literal(KEYFRAME_PROVIDER),
    kind: z.literal("storyboard_keyframe"),
    outcome: z.enum(["completed", "failed", "not_submitted"]),
    actualCredits: z.number().int().nonnegative().max(2),
    providerImageId: z.uuid().optional(),
    note: z.string().trim().min(1),
    evidence: z.string().trim().min(1),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    if (receipt.outcome === "completed" && !receipt.providerImageId)
      ctx.addIssue({
        code: "custom",
        path: ["providerImageId"],
        message: "Resultado completed exige image UUID.",
      });
    if (
      receipt.outcome === "not_submitted" &&
      (receipt.actualCredits !== 0 || receipt.providerImageId)
    )
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "not_submitted exige zero créditos e nenhum job.",
      });
  });
export async function reconcileKeyframe(
  store: Store,
  projectId: string,
  id: string,
  actualCredits: number,
  evidencePath: string,
  outputPath?: string,
  providerImageId?: string,
): Promise<void> {
  await store.transaction(projectId, async (s, dir) => {
    const a = action(s, id);
    const preClaimZero = a.status === "reserved" && actualCredits === 0;
    if (
      !preClaimZero &&
      !(["unknown", "submitted"].includes(a.status) && a.claimedAt)
    )
      throw Error("Ação de keyframe não está pendente de conciliação.");
    await verify(s, dir, a);
    if (
      !Number.isSafeInteger(actualCredits) ||
      actualCredits < 0 ||
      actualCredits > a.quotedCredits
    )
      throw Error("Créditos reais inválidos ou acima do teto aprovado.");
    let receipt: z.infer<typeof receiptSchema>;
    try {
      receipt = receiptSchema.parse(
        JSON.parse(
          await readFile(
            await safePath(dir, materialPath(evidencePath)),
            "utf8",
          ),
        ),
      );
    } catch {
      throw Error("Recibo JSON de keyframe inválido ou incompleto.");
    }
    if (
      receipt.actionId !== a.id ||
      receipt.actualCredits !== actualCredits ||
      (providerImageId && receipt.providerImageId !== providerImageId) ||
      (a.providerImageId && receipt.providerImageId !== a.providerImageId)
    )
      throw Error("Recibo diverge da ação de keyframe.");
    if (preClaimZero && receipt.outcome !== "not_submitted")
      throw Error("Reserva sem claim só aceita not_submitted.");
    if (
      receipt.outcome === "completed" &&
      (!receipt.providerImageId || !outputPath)
    )
      throw Error("Resultado completed exige image UUID e arquivo de saída.");
    if (receipt.outcome !== "completed" && outputPath)
      throw Error("Saída só é aceita para resultado completed.");
    a.reconciliationEvidence = await artifactAt(dir, evidencePath);
    a.outputArtifact = outputPath
      ? await imageArtifactAt(dir, outputPath)
      : undefined;
    a.reconciliationOutcome = receipt.outcome;
    a.actualCredits = actualCredits;
    if (receipt.providerImageId) a.providerImageId = receipt.providerImageId;
    a.status = "settled";
    event(
      s,
      "keyframe_reconciled",
      `${a.id}: ${actualCredits} créditos; ${receipt.outcome}`,
    );
  });
}
