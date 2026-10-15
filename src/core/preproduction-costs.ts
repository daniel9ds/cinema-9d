import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  VOICE_CLONE_MAX_CREDITS,
  VOICE_CLONE_PROVIDER,
  VOICE_CLONE_TRANSPORT,
  type ScopedPreproductionAuthorization,
  type VoiceCloneAction,
} from "./preproduction-costs.schema.js";
import { portableProjectPathSchema } from "./people.js";
import {
  gatesFor,
  STAGES,
  type Artifact,
  type ProjectState,
} from "./schema.js";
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

const DISPATCH_PENDING = ["reserved", "submitted", "unknown"] as const;
const OPEN = ["quoted", "approved", ...DISPATCH_PENDING] as const;
const reconciliationReceiptSchema = z
  .object({
    actionId: z.uuid(),
    provider: z.literal(VOICE_CLONE_PROVIDER),
    kind: z.literal("voice_clone"),
    outcome: z.enum(["completed", "failed", "not_submitted"]),
    actualCredits: z.number().int().nonnegative().safe(),
    providerVoiceId: z.string().trim().min(1).max(500).optional(),
    note: z.string().trim().min(1).max(4_000),
    evidence: z.string().trim().min(1).max(4_000),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    if (receipt.outcome === "completed" && !receipt.providerVoiceId)
      ctx.addIssue({
        code: "custom",
        path: ["providerVoiceId"],
        message: "Resultado completed exige providerVoiceId.",
      });
    if (
      receipt.outcome === "not_submitted" &&
      (receipt.actualCredits !== 0 || receipt.providerVoiceId)
    )
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message:
          "Resultado not_submitted exige zero créditos e ausência de voice ID.",
      });
  });

function getAction(state: ProjectState, actionId: string): VoiceCloneAction {
  const action = state.preproductionCosts?.find(
    (entry) => entry.id === actionId,
  );
  if (!action) throw Error("Ação paga de pré-produção não encontrada.");
  return action;
}

export function requireScriptStage(state: ProjectState): void {
  const current = STAGES.find(
    (stage) => state.stages[stage].status !== "complete",
  );
  if (current !== "script")
    throw Error(
      `Etapa atual: ${current ?? "produção concluída"}; voice_clone exige script.`,
    );
  if (
    state.stages.script.status === "awaiting_review" ||
    state.stages.script.status === "awaiting_approval"
  )
    throw Error(
      "A etapa script possui revisão ou Human Gate pendente; revise ou aprove antes de voice_clone.",
    );
  const concept = state.stages.concept;
  if (concept.status !== "complete")
    throw Error("Conceito precisa estar concluído antes de voice_clone.");
  if (gatesFor(state.config).includes("concept")) {
    const expected = fingerprint(
      concept.artifacts.map((artifact) => ({
        path: artifact.path,
        hash: artifact.sha256,
      })),
    );
    if (concept.approval?.fingerprint !== expected)
      throw Error("A aprovação humana vigente do conceito é obrigatória.");
  }
}

export function materialPath(value: string): string {
  const parsed = portableProjectPathSchema.parse(value);
  if (
    parsed.split("/").some((part) => part.startsWith(".")) ||
    ["project.yaml", "status.md", "selected.json"].includes(
      path.posix.basename(parsed),
    )
  )
    throw Error("Evidência precisa ser arquivo material local do projeto.");
  return parsed;
}

function kindFor(relative: string): Artifact["kind"] {
  return [".mp3", ".wav", ".m4a", ".aac", ".flac", ".mp4", ".mov"].includes(
    path.posix.extname(relative).toLowerCase(),
  )
    ? "media"
    : "document";
}

export async function artifactAt(
  directory: string,
  relative: string,
): Promise<Artifact> {
  const portable = materialPath(relative);
  let data: Buffer;
  try {
    data = await readFile(await safePath(directory, portable));
  } catch {
    throw Error("Evidência local indisponível.");
  }
  if (!data.length) throw Error("Evidência local vazia.");
  return {
    path: portable,
    sha256: hash(data),
    kind: kindFor(portable),
    createdAt: now(),
    executor: "preproduction-ledger",
    demo: false,
  };
}

function requireAuthorization(
  state: ProjectState,
): ScopedPreproductionAuthorization {
  const authorization = state.scopedPreproductionAuthorization;
  if (
    !authorization ||
    authorization.kind !== "voice_clone" ||
    authorization.provider !== VOICE_CLONE_PROVIDER ||
    authorization.transport !== VOICE_CLONE_TRANSPORT ||
    authorization.maxCredits !== VOICE_CLONE_MAX_CREDITS ||
    authorization.maxAttempts !== 1
  )
    throw Error(
      "Autorização scoped de pré-produção para uma clonagem de até 40 créditos é obrigatória.",
    );
  return authorization;
}

export function voiceCloneFingerprint(
  state: ProjectState,
  action: Pick<
    VoiceCloneAction,
    | "kind"
    | "provider"
    | "transport"
    | "personId"
    | "params"
    | "inputArtifacts"
    | "consentArtifact"
    | "quoteEvidence"
    | "quotedCredits"
    | "maxCredits"
  >,
): string {
  const person = state.people?.find(
    (entry) => entry.profile.id === action.personId,
  );
  return fingerprint({
    authorization: state.scopedPreproductionAuthorization,
    concept: {
      artifacts: state.stages.concept.artifacts.map((artifact) => ({
        path: artifact.path,
        sha256: artifact.sha256,
      })),
      approval: state.stages.concept.approval,
    },
    person: person
      ? {
          profile: person.profile,
          artifact: {
            path: person.artifact.path,
            sha256: person.artifact.sha256,
          },
          references: person.references.map((artifact) => ({
            path: artifact.path,
            sha256: artifact.sha256,
          })),
        }
      : undefined,
    action: {
      kind: action.kind,
      provider: action.provider,
      transport: action.transport,
      personId: action.personId,
      params: action.params,
      inputArtifacts: action.inputArtifacts.map((artifact) => ({
        path: artifact.path,
        sha256: artifact.sha256,
      })),
      consentArtifact: {
        path: action.consentArtifact.path,
        sha256: action.consentArtifact.sha256,
      },
      quoteEvidence: {
        path: action.quoteEvidence.path,
        sha256: action.quoteEvidence.sha256,
      },
      quotedCredits: action.quotedCredits,
      maxCredits: action.maxCredits,
    },
  });
}

async function verifyAction(
  state: ProjectState,
  directory: string,
  action: VoiceCloneAction,
): Promise<void> {
  await verifyArtifacts(directory, state);
  requireAuthorization(state);
  for (const artifact of [
    ...action.inputArtifacts,
    action.consentArtifact,
    action.quoteEvidence,
  ]) {
    const actual = hash(
      await readFile(await safePath(directory, artifact.path)),
    );
    if (actual !== artifact.sha256)
      throw Error(`Evidência de pré-produção alterada: ${artifact.path}`);
  }
  if (action.fingerprint !== voiceCloneFingerprint(state, action))
    throw Error("Cotação invalidada por mudança de entradas.");
}

export function hasPendingPreproductionDispatch(state: ProjectState): boolean {
  return [
    ...(state.preproductionCosts ?? []),
    ...(state.voicePreviewCosts ?? []),
  ].some((action) =>
    (DISPATCH_PENDING as readonly string[]).includes(action.status),
  );
}

export function cancelMutablePreproductionActions(
  state: ProjectState,
  personId?: string,
): void {
  for (const action of state.preproductionCosts ?? [])
    if (
      (!personId || action.personId === personId) &&
      ["quoted", "approved"].includes(action.status)
    )
      action.status = "cancelled";
}

export function preproductionCreditTotals(state: ProjectState): {
  unit: "credits";
  authorized: number;
  settled: number;
  reserved: number;
  available: number;
  attemptsConsumed: number;
} {
  const authorized = state.scopedPreproductionAuthorization?.maxCredits ?? 0;
  const settled = (state.preproductionCosts ?? [])
    .filter((action) => action.status === "settled")
    .reduce((sum, action) => sum + (action.actualCredits ?? 0), 0);
  const reserved = (state.preproductionCosts ?? [])
    .filter((action) =>
      (DISPATCH_PENDING as readonly string[]).includes(action.status),
    )
    .reduce((sum, action) => sum + action.quotedCredits, 0);
  return {
    unit: "credits",
    authorized,
    settled,
    reserved,
    available: Math.max(0, authorized - settled - reserved),
    attemptsConsumed: (state.preproductionCosts ?? []).filter(
      (action) => action.claimedAt !== undefined,
    ).length,
  };
}

export async function authorizeVoiceClone(
  store: Store,
  projectId: string,
  by: string,
  reason: string,
): Promise<ScopedPreproductionAuthorization> {
  if (!by.trim() || !reason.trim())
    throw Error("Autorização humana exige responsável e motivo.");
  return store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    await verifyArtifacts(directory, state);
    if (hasPendingPreproductionDispatch(state))
      throw Error("Concilie a ação de pré-produção pendente.");
    if (
      (state.preproductionCosts ?? []).some(
        (action) => action.claimedAt !== undefined,
      )
    )
      throw Error("A tentativa única de voice_clone já foi consumida.");
    cancelMutablePreproductionActions(state);
    const authorization: ScopedPreproductionAuthorization = {
      kind: "voice_clone",
      provider: VOICE_CLONE_PROVIDER,
      transport: VOICE_CLONE_TRANSPORT,
      maxCredits: VOICE_CLONE_MAX_CREDITS,
      maxAttempts: 1,
      by: by.trim(),
      reason: reason.trim(),
      at: now(),
    };
    state.scopedPreproductionAuthorization = authorization;
    event(
      state,
      "preproduction_authorized",
      `voice_clone: até 40 créditos, uma tentativa; ${authorization.by}; ${authorization.reason}`,
    );
    return authorization;
  });
}

export async function quoteVoiceClone(
  store: Store,
  projectId: string,
  input: {
    personId: string;
    name: string;
    inputPaths: string[];
    consentPath: string;
    quoteEvidencePath: string;
    credits: number;
  },
): Promise<VoiceCloneAction> {
  if (!input.name.trim()) throw Error("Informe o nome da voz.");
  if (!input.inputPaths.length) throw Error("Informe ao menos um áudio local.");
  if (
    !Number.isSafeInteger(input.credits) ||
    input.credits <= 0 ||
    input.credits > VOICE_CLONE_MAX_CREDITS
  )
    throw Error("A cotação exige de 1 a 40 créditos inteiros.");
  return store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    await verifyArtifacts(directory, state);
    const authorization = requireAuthorization(state);
    const person = state.people?.find(
      (entry) => entry.profile.id === input.personId,
    );
    if (!person?.profile.real_person)
      throw Error("voice_clone exige pessoa real já registrada.");
    if (
      input.inputPaths.some(
        (inputPath) => !person.profile.voice_references.includes(inputPath),
      )
    )
      throw Error(
        "Cada áudio de entrada precisa ser referência de voz registrada da pessoa.",
      );
    if (
      (state.preproductionCosts ?? []).some(
        (action) =>
          action.claimedAt !== undefined ||
          (action.personId === input.personId &&
            (OPEN as readonly string[]).includes(action.status)),
      )
    )
      throw Error(
        "Já existe cotação pendente ou tentativa consumida para voice_clone.",
      );
    const action: VoiceCloneAction = {
      id: randomUUID(),
      kind: "voice_clone",
      provider: VOICE_CLONE_PROVIDER,
      transport: VOICE_CLONE_TRANSPORT,
      personId: input.personId,
      params: { name: input.name.trim(), count: 1 },
      inputArtifacts: await Promise.all(
        input.inputPaths.map((entry) => artifactAt(directory, entry)),
      ),
      consentArtifact: await artifactAt(directory, input.consentPath),
      quoteEvidence: await artifactAt(directory, input.quoteEvidencePath),
      quotedCredits: input.credits,
      maxCredits: authorization.maxCredits,
      fingerprint: "",
      status: "quoted",
      quotedAt: now(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    action.fingerprint = voiceCloneFingerprint(state, action);
    state.preproductionCosts = [...(state.preproductionCosts ?? []), action];
    event(
      state,
      "preproduction_quoted",
      `${action.id}: voice_clone, ${action.quotedCredits} créditos`,
    );
    return action;
  });
}

export async function approvePreproductionPayment(
  store: Store,
  projectId: string,
  actionId: string,
  by: string,
  reason: string,
): Promise<void> {
  if (!by.trim() || !reason.trim())
    throw Error("Aprovação humana exige responsável e motivo.");
  await store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    const action = getAction(state, actionId);
    if (
      action.status !== "quoted" ||
      new Date(action.expiresAt).getTime() < Date.now()
    )
      throw Error("Cotação de pré-produção indisponível ou expirada.");
    await verifyAction(state, directory, action);
    action.approval = {
      by: by.trim(),
      reason: reason.trim(),
      at: now(),
      fingerprint: action.fingerprint,
    };
    action.status = "approved";
    event(
      state,
      "preproduction_payment_approved",
      `${action.id}: ${action.approval.by}; ${action.approval.reason}`,
    );
  });
}

export async function reserveVoiceClone(
  store: Store,
  projectId: string,
  actionId: string,
): Promise<{
  actionId: string;
  provider: "higgsfield";
  transport: "web";
  path: string;
  personId: string;
  name: string;
  inputPaths: string[];
  approvedCredits: number;
}> {
  return store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    const action = getAction(state, actionId);
    await verifyAction(state, directory, action);
    if (
      action.status !== "approved" ||
      action.approval?.fingerprint !== action.fingerprint ||
      new Date(action.expiresAt).getTime() < Date.now()
    )
      throw Error(
        "Aprovação específica válida é obrigatória; reserva não pode ser repetida.",
      );
    if (
      (state.preproductionCosts ?? []).some(
        (other) =>
          other.id !== action.id &&
          (DISPATCH_PENDING as readonly string[]).includes(other.status),
      )
    )
      throw Error("Concilie a ação de pré-produção anterior.");
    if (
      (state.voicePreviewCosts ?? []).some((other) =>
        (DISPATCH_PENDING as readonly string[]).includes(other.status),
      )
    )
      throw Error("Concilie o preview de voz anterior.");
    const totals = preproductionCreditTotals(state);
    if (totals.attemptsConsumed >= 1)
      throw Error("A tentativa única de voice_clone já foi consumida.");
    if (action.quotedCredits > totals.available)
      throw Error("Créditos autorizados insuficientes para a reserva.");
    action.status = "reserved";
    const packet = {
      actionId: action.id,
      provider: VOICE_CLONE_PROVIDER,
      transport: VOICE_CLONE_TRANSPORT,
      path: `bridge/preproduction/${action.id}.json`,
      personId: action.personId,
      name: action.params.name,
      count: 1 as const,
      inputPaths: action.inputArtifacts.map((artifact) => artifact.path),
      inputHashes: action.inputArtifacts.map((artifact) => artifact.sha256),
      consentArtifact: action.consentArtifact,
      quoteEvidence: action.quoteEvidence,
      approvedCredits: action.quotedCredits,
      fingerprint: action.fingerprint,
      approval: action.approval,
      instructions:
        "Execute preproduction-claim imediatamente antes de um único clique de clonagem no Higgsfield web. O claim persiste unknown e consome a tentativa. Não repita em caso de resultado desconhecido.",
    };
    await exclusiveWrite(
      await safePath(directory, packet.path),
      `${JSON.stringify(packet, null, 2)}\n`,
    );
    event(
      state,
      "preproduction_reserved",
      `${action.id}: ${action.quotedCredits} créditos`,
    );
    return packet;
  });
}

export async function claimVoiceClone(
  store: Store,
  projectId: string,
  actionId: string,
): Promise<void> {
  await store.transaction(projectId, async (state, directory) => {
    requireScriptStage(state);
    const action = getAction(state, actionId);
    await verifyAction(state, directory, action);
    if (action.status !== "reserved" || action.claimedAt)
      throw Error("voice_clone já reivindicado ou indisponível. Não repetir.");
    if (
      (state.preproductionCosts ?? []).some(
        (other) => other.id !== action.id && other.claimedAt !== undefined,
      )
    )
      throw Error("A tentativa única de voice_clone já foi consumida.");
    if (new Date(action.expiresAt).getTime() < Date.now())
      throw Error("Cotação expirou antes do claim; nenhum clique é permitido.");
    if (
      (state.voicePreviewCosts ?? []).some((other) =>
        (DISPATCH_PENDING as readonly string[]).includes(other.status),
      )
    )
      throw Error("Concilie o preview de voz anterior.");
    action.status = "unknown";
    action.claimedAt = now();
    event(
      state,
      "preproduction_claimed",
      `${action.id}: tentativa consumida antes do clique; resultado unknown`,
    );
  });
}

export async function recordVoiceCloneSubmission(
  store: Store,
  projectId: string,
  actionId: string,
  providerVoiceId: string,
): Promise<void> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,499}$/.test(providerVoiceId))
    throw Error("ID de voz do provider inválido.");
  await store.transaction(projectId, (state) => {
    const action = getAction(state, actionId);
    if (action.status !== "unknown" || !action.claimedAt)
      throw Error("Claim obrigatório e único antes do registro da voz.");
    action.status = "submitted";
    action.providerVoiceId = providerVoiceId;
    event(
      state,
      "preproduction_submitted",
      `${action.id}: voice ID registrado`,
    );
  });
}

export async function reconcileVoiceClone(
  store: Store,
  projectId: string,
  actionId: string,
  actualCredits: number,
  evidencePath: string,
  providerVoiceId?: string,
): Promise<void> {
  if (!Number.isSafeInteger(actualCredits) || actualCredits < 0)
    throw Error("Informe créditos reais inteiros e não negativos.");
  if (
    providerVoiceId !== undefined &&
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,499}$/.test(providerVoiceId)
  )
    throw Error("ID de voz do provider inválido.");
  await store.transaction(projectId, async (state, directory) => {
    const action = getAction(state, actionId);
    const preClaimZero = action.status === "reserved" && actualCredits === 0;
    const claimedPending =
      ["submitted", "unknown"].includes(action.status) && !!action.claimedAt;
    if (!preClaimZero && !claimedPending)
      throw Error("Ação de voice_clone não está pendente de conciliação.");
    await verifyAction(state, directory, action);
    if (actualCredits > action.quotedCredits)
      throw Error(
        "Créditos reais excedem o teto aprovado; ação permanece pendente.",
      );
    let receipt;
    try {
      receipt = reconciliationReceiptSchema.parse(
        JSON.parse(
          await readFile(
            await safePath(directory, materialPath(evidencePath)),
            "utf8",
          ),
        ),
      );
    } catch {
      throw Error("Recibo JSON de conciliação inválido ou incompleto.");
    }
    if (
      receipt.actionId !== action.id ||
      receipt.actualCredits !== actualCredits ||
      (providerVoiceId !== undefined &&
        receipt.providerVoiceId !== providerVoiceId) ||
      (action.providerVoiceId !== undefined &&
        receipt.providerVoiceId !== action.providerVoiceId)
    )
      throw Error("Recibo de conciliação diverge da ação ou dos argumentos.");
    if (preClaimZero && receipt.outcome !== "not_submitted")
      throw Error("Reserva sem claim só pode ser conciliada not_submitted.");
    if (
      receipt.outcome === "not_submitted" &&
      (action.status === "submitted" || action.providerVoiceId)
    )
      throw Error(
        "Ação já registrada no provider não pode ser conciliada not_submitted.",
      );
    const evidence = await artifactAt(directory, evidencePath);
    action.status = "settled";
    action.actualCredits = actualCredits;
    action.reconciliationEvidence = evidence;
    if (receipt.providerVoiceId)
      action.providerVoiceId = receipt.providerVoiceId;
    event(
      state,
      "preproduction_reconciled",
      `${action.id}: ${actualCredits} créditos; tentativa ${action.claimedAt ? "consumida" : "não consumida"}`,
    );
  });
}

export async function cancelVoiceCloneQuote(
  store: Store,
  projectId: string,
  actionId: string,
): Promise<void> {
  await store.transaction(projectId, (state) => {
    const action = getAction(state, actionId);
    if (!(["quoted", "approved"] as string[]).includes(action.status))
      throw Error(
        "Ação reservada ou reivindicada exige conciliação e não pode ser cancelada.",
      );
    action.status = "cancelled";
    event(state, "preproduction_quote_cancelled", action.id);
  });
}
