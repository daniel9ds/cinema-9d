import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import {
  VOICE_CLONE_PROVIDER,
  VOICE_CLONE_TRANSPORT,
  VOICE_PREVIEW_MAX_MILLICREDITS,
  voicePreviewActionSchema,
  type ScopedVoicePreviewAuthorization,
  type VoicePreviewAction,
} from "./preproduction-costs.schema.js";
import type { ProjectState } from "./schema.js";
import {
  artifactAt,
  materialPath,
  requireScriptStage,
} from "./preproduction-costs.js";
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

const PENDING = ["reserved", "submitted", "unknown"] as const;
const inputSchema = voicePreviewActionSchema.shape.params;
const receiptSchema = z
  .object({
    actionId: z.uuid(),
    provider: z.literal("higgsfield"),
    kind: z.literal("voice_preview"),
    outcome: z.enum(["completed", "failed", "not_submitted"]),
    actualMillicredits: z.number().int().nonnegative().max(600),
    providerJobId: z.string().trim().min(1).max(500).optional(),
    note: z.string().trim().min(1).max(4000),
    evidence: z.string().trim().min(1).max(4000),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    if (
      receipt.outcome === "not_submitted" &&
      (receipt.actualMillicredits !== 0 || receipt.providerJobId)
    )
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "not_submitted exige custo zero e ausência de job ID.",
      });
  });

function actionOf(state: ProjectState, id: string): VoicePreviewAction {
  const action = state.voicePreviewCosts?.find((entry) => entry.id === id);
  if (!action) throw Error("Ação de preview de voz não encontrada.");
  return action;
}
function authorization(state: ProjectState): ScopedVoicePreviewAuthorization {
  const value = state.scopedVoicePreviewAuthorization;
  if (!value || value.maxMillicredits !== 600 || value.maxAttempts !== 1)
    throw Error(
      "Autorização scoped para um preview de até 0,6 crédito é obrigatória.",
    );
  return value;
}
function actionFingerprint(
  state: ProjectState,
  action: Omit<
    VoicePreviewAction,
    | "fingerprint"
    | "status"
    | "quotedAt"
    | "expiresAt"
    | "approval"
    | "claimedAt"
    | "providerJobId"
    | "actualMillicredits"
    | "reconciliationEvidence"
    | "outputArtifact"
  >,
): string {
  const person = state.people?.find(
    (entry) => entry.profile.id === action.personId,
  );
  return fingerprint({
    authorization: state.scopedVoicePreviewAuthorization,
    concept: state.stages.concept,
    script: state.stages.script,
    person: person && { profile: person.profile, artifact: person.artifact },
    action: {
      id: action.id,
      kind: action.kind,
      provider: action.provider,
      transport: action.transport,
      personId: action.personId,
      params: action.params,
      inputArtifact: action.inputArtifact,
      quoteEvidence: action.quoteEvidence,
      quotedMillicredits: action.quotedMillicredits,
      maxMillicredits: action.maxMillicredits,
    },
  });
}
async function verify(
  state: ProjectState,
  directory: string,
  action: VoicePreviewAction,
): Promise<void> {
  await verifyArtifacts(directory, state);
  authorization(state);
  for (const artifact of [action.inputArtifact, action.quoteEvidence])
    if (
      hash(await readFile(await safePath(directory, artifact.path))) !==
      artifact.sha256
    )
      throw Error(`Evidência de preview alterada: ${artifact.path}`);
  if (action.fingerprint !== actionFingerprint(state, action))
    throw Error("Cotação de preview invalidada por mudança de entradas.");
}
export function hasPendingVoicePreviewDispatch(state: ProjectState): boolean {
  return (state.voicePreviewCosts ?? []).some((a) =>
    (PENDING as readonly string[]).includes(a.status),
  );
}
export function voicePreviewTotals(state: ProjectState) {
  const actions = state.voicePreviewCosts ?? [];
  const authorized =
    state.scopedVoicePreviewAuthorization?.maxMillicredits ?? 0;
  const settled = actions
    .filter((a) => a.status === "settled")
    .reduce((n, a) => n + (a.actualMillicredits ?? 0), 0);
  const reserved = actions
    .filter((a) => (PENDING as readonly string[]).includes(a.status))
    .reduce((n, a) => n + a.quotedMillicredits, 0);
  return {
    unit: "millicredits" as const,
    authorized,
    settled,
    reserved,
    available: Math.max(0, authorized - settled - reserved),
    attemptsConsumed: actions.filter((a) => a.claimedAt).length,
  };
}
export async function authorizeVoicePreview(
  store: Store,
  projectId: string,
  by: string,
  reason: string,
) {
  if (!by.trim() || !reason.trim())
    throw Error("Autorização humana exige responsável e motivo.");
  return store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    await verifyArtifacts(directory, state);
    if (hasPendingVoicePreviewDispatch(state))
      throw Error("Concilie o preview pendente.");
    if ((state.voicePreviewCosts ?? []).some((a) => a.claimedAt))
      throw Error("A tentativa única de preview já foi consumida.");
    for (const a of state.voicePreviewCosts ?? [])
      if (["quoted", "approved"].includes(a.status)) a.status = "cancelled";
    const value: ScopedVoicePreviewAuthorization = {
      kind: "voice_preview",
      provider: VOICE_CLONE_PROVIDER,
      transport: VOICE_CLONE_TRANSPORT,
      maxMillicredits: VOICE_PREVIEW_MAX_MILLICREDITS,
      maxAttempts: 1,
      by: by.trim(),
      reason: reason.trim(),
      at: now(),
    };
    state.scopedVoicePreviewAuthorization = value;
    event(
      state,
      "voice_preview_authorized",
      `${by.trim()}: teto 600 millicredits, uma tentativa`,
    );
    return value;
  });
}
export async function quoteVoicePreview(
  store: Store,
  projectId: string,
  personId: string,
  inputPath: string,
  quoteEvidencePath: string,
  millicredits: number,
) {
  if (
    !Number.isSafeInteger(millicredits) ||
    millicredits <= 0 ||
    millicredits > 600
  )
    throw Error("Cotação exige de 1 a 600 millicredits.");
  return store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    await verifyArtifacts(directory, state);
    const auth = authorization(state);
    if (!state.people?.some((entry) => entry.profile.id === personId))
      throw Error("Pessoa do preview não está registrada.");
    if (
      (state.voicePreviewCosts ?? []).some(
        (a) =>
          a.claimedAt ||
          ["quoted", "approved", ...PENDING].includes(a.status as never),
      )
    )
      throw Error("Já existe preview aberto ou tentativa consumida.");
    const inputArtifact = await artifactAt(directory, inputPath);
    let params;
    try {
      params = inputSchema.parse(
        JSON.parse(
          await readFile(
            await safePath(directory, materialPath(inputPath)),
            "utf8",
          ),
        ),
      );
    } catch {
      throw Error(
        "JSON de entrada do preview inválido ou fora do escopo aprovado.",
      );
    }
    const base = {
      id: randomUUID(),
      kind: "voice_preview" as const,
      provider: VOICE_CLONE_PROVIDER,
      transport: VOICE_CLONE_TRANSPORT,
      personId,
      params,
      inputArtifact,
      quoteEvidence: await artifactAt(directory, quoteEvidencePath),
      quotedMillicredits: millicredits,
      maxMillicredits: auth.maxMillicredits,
    };
    const action: VoicePreviewAction = {
      ...base,
      fingerprint: actionFingerprint(state, base),
      status: "quoted",
      quotedAt: now(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    state.voicePreviewCosts = [...(state.voicePreviewCosts ?? []), action];
    event(
      state,
      "voice_preview_quoted",
      `${action.id}: ${millicredits} millicredits`,
    );
    return action;
  });
}
export async function approveVoicePreview(
  store: Store,
  projectId: string,
  id: string,
  by: string,
  reason: string,
) {
  if (!by.trim() || !reason.trim())
    throw Error("Aprovação humana exige responsável e motivo.");
  await store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    const a = actionOf(state, id);
    await verify(state, directory, a);
    if (a.status !== "quoted" || Date.parse(a.expiresAt) < Date.now())
      throw Error("Cotação indisponível ou expirada.");
    a.approval = {
      by: by.trim(),
      reason: reason.trim(),
      at: now(),
      fingerprint: a.fingerprint,
    };
    a.status = "approved";
    event(state, "voice_preview_approved", a.id);
  });
}
export async function reserveVoicePreview(
  store: Store,
  projectId: string,
  id: string,
) {
  return store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    const a = actionOf(state, id);
    await verify(state, directory, a);
    if (
      a.status !== "approved" ||
      a.approval?.fingerprint !== a.fingerprint ||
      Date.parse(a.expiresAt) < Date.now()
    )
      throw Error("Aprovação específica válida é obrigatória.");
    if (voicePreviewTotals(state).attemptsConsumed)
      throw Error("A tentativa única de preview já foi consumida.");
    if (
      (state.preproductionCosts ?? []).some((x) =>
        (PENDING as readonly string[]).includes(x.status),
      )
    )
      throw Error("Concilie a ação de pré-produção anterior.");
    a.status = "reserved";
    const packet = {
      actionId: a.id,
      provider: a.provider,
      transport: a.transport,
      path: `bridge/preproduction/${a.id}.json`,
      personId: a.personId,
      params: a.params,
      approvedMillicredits: a.quotedMillicredits,
      fingerprint: a.fingerprint,
      approval: a.approval,
      instructions:
        "Execute voice-preview-claim imediatamente antes de um único clique. O claim grava unknown e consome a tentativa.",
    };
    await exclusiveWrite(
      await safePath(directory, packet.path),
      `${JSON.stringify(packet, null, 2)}\n`,
    );
    event(state, "voice_preview_reserved", a.id);
    return packet;
  });
}
export async function claimVoicePreview(
  store: Store,
  projectId: string,
  id: string,
) {
  await store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    const a = actionOf(state, id);
    await verify(state, directory, a);
    if (a.status !== "reserved" || a.claimedAt)
      throw Error("Preview já reivindicado ou indisponível.");
    if (Date.parse(a.expiresAt) < Date.now())
      throw Error("Cotação expirou antes do claim; nenhum clique é permitido.");
    if (
      (state.preproductionCosts ?? []).some((x) =>
        (PENDING as readonly string[]).includes(x.status),
      )
    )
      throw Error("Concilie a ação de pré-produção anterior.");
    if ((state.voicePreviewCosts ?? []).some((x) => x.id !== id && x.claimedAt))
      throw Error("A tentativa única de preview já foi consumida.");
    a.status = "unknown";
    a.claimedAt = now();
    event(state, "voice_preview_claimed", `${a.id}: unknown antes do clique`);
  });
}
export async function recordVoicePreviewSubmission(
  store: Store,
  projectId: string,
  id: string,
  jobId: string,
) {
  if (!jobId.trim()) throw Error("Job ID inválido.");
  await store.transaction(projectId, (state) => {
    const a = actionOf(state, id);
    if (a.status !== "unknown" || !a.claimedAt)
      throw Error("Claim obrigatório antes do job ID.");
    a.providerJobId = jobId.trim();
    a.status = "submitted";
    event(state, "voice_preview_submitted", a.id);
  });
}
export async function reconcileVoicePreview(
  store: Store,
  projectId: string,
  id: string,
  actual: number,
  evidencePath: string,
  outputPath?: string,
  jobId?: string,
) {
  if (!Number.isSafeInteger(actual) || actual < 0 || actual > 600)
    throw Error("Custo real deve estar entre 0 e 600 millicredits.");
  await store.transaction(projectId, async (state, directory) => {
    const a = actionOf(state, id);
    const preClaimZero = a.status === "reserved" && actual === 0;
    if (
      !preClaimZero &&
      (!a.claimedAt || !["unknown", "submitted"].includes(a.status))
    )
      throw Error("Preview não está pendente de conciliação.");
    await verify(state, directory, a);
    let receipt;
    try {
      receipt = receiptSchema.parse(
        JSON.parse(
          await readFile(
            await safePath(directory, materialPath(evidencePath)),
            "utf8",
          ),
        ),
      );
    } catch {
      throw Error("Recibo JSON de preview inválido.");
    }
    if (
      receipt.outcome === "not_submitted" &&
      (a.status === "submitted" || a.providerJobId)
    )
      throw Error("Ação enviada não pode ser conciliada not_submitted.");
    if (
      receipt.actionId !== id ||
      receipt.actualMillicredits !== actual ||
      (jobId && receipt.providerJobId !== jobId) ||
      (a.providerJobId && receipt.providerJobId !== a.providerJobId)
    )
      throw Error("Recibo diverge da ação.");
    if (actual > a.quotedMillicredits)
      throw Error("Custo real excede o teto aprovado.");
    if (preClaimZero && receipt.outcome !== "not_submitted")
      throw Error("Reserva sem claim só aceita not_submitted.");
    a.reconciliationEvidence = await artifactAt(directory, evidencePath);
    if (receipt.outcome === "completed") {
      if (!outputPath) throw Error("Conclusão exige artefato de saída.");
      a.outputArtifact = await artifactAt(directory, outputPath);
    }
    a.actualMillicredits = actual;
    a.reconciliationOutcome = receipt.outcome;
    if (receipt.providerJobId) a.providerJobId = receipt.providerJobId;
    a.status = "settled";
    event(
      state,
      "voice_preview_reconciled",
      `${a.id}: ${actual} millicredits; tentativa ${a.claimedAt ? "consumida" : "não consumida"}`,
    );
  });
}
