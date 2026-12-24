import {
  personSchema,
  voiceProfileSchema,
  portableProjectPathSchema,
} from "./people.js";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  scopedPreproductionAuthorizationSchema,
  voiceCloneActionSchema,
  scopedVoicePreviewAuthorizationSchema,
  voicePreviewActionSchema,
} from "./preproduction-costs.schema.js";
import {
  keyframeActionSchema,
  keyframeAuthorizationSchema,
  keyframeCreditLimit,
} from "./keyframe-costs.schema.js";
import {
  isProductionCreditAction,
  productionCreditActionSchema,
  scopedProductionAuthorizationSchema,
} from "./production-costs.schema.js";
import {
  DIRECTOR_HOSTS,
  PREPARATION_STEPS,
  STAGES,
  gatesFor,
  projectSchema,
  shotSchema,
  type ProjectState,
  type Gate,
} from "./schema.js";
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.iso.datetime();
const artifact = z.object({
  path: z.string().min(1),
  sha256: digest,
  kind: z.enum(["document", "media", "manifest"]),
  createdAt: timestamp,
  executor: z.string(),
  demo: z.boolean(),
});
const approval = z.object({
  by: z.string().min(1),
  at: timestamp,
  reason: z.string().min(1),
  fingerprint: digest,
});
const stage = z.object({
  status: z.enum([
    "pending",
    "working",
    "awaiting_review",
    "awaiting_approval",
    "complete",
  ]),
  artifacts: z.array(artifact),
  approval: approval.optional(),
  completedAt: timestamp.optional(),
  review: z
    .object({
      status: z.enum(["pending", "complete", "waived"]),
      by: z.string().optional(),
      reason: z.string().optional(),
    })
    .optional(),
});
const money = z.number().int().nonnegative().safe();
export const stateSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  revision: z.number().int().positive(),
  createdAt: timestamp,
  updatedAt: timestamp,
  config: projectSchema,
  director_session: z
    .object({
      director: z.enum(DIRECTOR_HOSTS),
      session: z.uuid(),
      openedAt: timestamp,
    })
    .nullable()
    .default(null),
  stages: z.record(z.enum(STAGES), stage),
  people: z
    .array(
      z.object({
        profile: personSchema,
        artifact,
        references: z.array(artifact),
      }),
    )
    .optional(),
  voice_profiles: z
    .array(
      z.object({
        profile: voiceProfileSchema,
        artifact,
        references: z.array(artifact),
      }),
    )
    .optional(),
  preparations: z
    .array(
      z.object({
        id: z.uuid(),
        shotId: z.string(),
        step: z.enum(PREPARATION_STEPS),
        artifact,
        dependencies: z.array(artifact),
        inputFingerprint: digest,
        approval: approval.optional(),
        invalidated: z.boolean().optional(),
      }),
    )
    .optional(),
  shots: z.array(
    shotSchema.extend({
      takes: z.array(
        z.object({
          file: z.string().regex(/^v\d+\.(mp4|mov|mkv|webm)$/),
          sha256: digest,
          at: timestamp,
          source: z.enum(["import", "synthetic", "higgsfield"]),
          jobId: z.string().optional(),
          preparationFingerprint: digest.optional(),
          derivedFrom: z.string().optional(),
          speechReview: artifact.optional(),
        }),
      ),
      selected: z.string().optional(),
      selectionHistory: z.array(
        z.object({
          selected: z.string(),
          reason: z.string(),
          by: z.string(),
          at: timestamp,
        }),
      ),
      options: z.object({
        upscale: z.boolean(),
        premiumQc: z.boolean(),
        relight: z.boolean(),
        autoRegenerate: z.boolean(),
      }),
      route: z
        .object({
          provider: z.string(),
          model: z.string(),
          reason: z.string(),
          confidence: z.number().min(0).max(1).optional(),
          alternatives: z
            .array(
              z.object({
                provider: z.string(),
                model: z.string(),
                reason: z.string(),
                score: z.number(),
                matchedFeatures: z.array(z.string()),
              }),
            )
            .optional(),
          prerequisites: z.array(z.string()).optional(),
          performance_capture_required: z.boolean().optional(),
          features: z.array(z.string()).optional(),
          unknownFeatures: z.array(z.string()).optional(),
          diagnostics: z.array(z.string()).optional(),
          matchedFeatures: z.array(z.string()).optional(),
          score: z.number().optional(),
          fallback: z.boolean().optional(),
        })
        .optional(),
    }),
  ),
  tasks: z.array(
    z.object({
      id: z.string(),
      stage: z.enum(STAGES),
      agent: z.string(),
      path: z.string(),
      inputFingerprint: digest,
      status: z.enum(["pending", "complete", "invalidated"]),
      executor: z.string().optional(),
      resultPaths: z.array(z.string()).optional(),
      createdAt: timestamp,
      completedAt: timestamp.optional(),
    }),
  ),
  costs: z.array(
    z.union([
      z.object({
        id: z.string(),
        shotId: z.string(),
        kind: z.enum([
          "generation",
          "upscale",
          "premiumQc",
          "relight",
          "claude",
        ]),
        costBasis: z.literal("money").optional(),
        params: z.record(z.string(), z.unknown()),
        voiceSource: z
          .object({ mediaId: z.uuid(), path: z.string(), sha256: digest })
          .strict()
          .optional(),
        fingerprint: digest,
        amountMinor: money,
        currency: z.string().regex(/^[A-Z]{3}$/),
        credits: z.number().nonnegative(),
        status: z.enum([
          "quoted",
          "approved",
          "reserved",
          "submitted",
          "unknown",
          "settled",
          "cancelled",
        ]),
        quotedAt: timestamp,
        expiresAt: timestamp,
        approval: approval.optional(),
        jobId: z.string().optional(),
        actualMinor: money.optional(),
        note: z.string().optional(),
      }),
      productionCreditActionSchema,
    ]),
  ),
  scopedProductionAuthorization: scopedProductionAuthorizationSchema.optional(),
  productionAuthorizations: z
    .array(scopedProductionAuthorizationSchema)
    .optional(),
  scopedPreproductionAuthorization:
    scopedPreproductionAuthorizationSchema.optional(),
  preproductionCosts: z.array(voiceCloneActionSchema).optional(),
  scopedVoicePreviewAuthorization:
    scopedVoicePreviewAuthorizationSchema.optional(),
  voicePreviewCosts: z.array(voicePreviewActionSchema).optional(),
  keyframeAuthorization: keyframeAuthorizationSchema.optional(),
  keyframeCosts: z.array(keyframeActionSchema).optional(),
  covers: z
    .array(
      z
        .object({
          format: z.enum(["16:9", "9:16", "1:1"]),
          artifact,
          by: z.string().min(1),
          reason: z.string().min(1),
          at: timestamp,
        })
        .strict(),
    )
    .optional(),
  vfxArtifacts: z
    .array(
      z
        .object({
          stage: z.enum(STAGES),
          scene: artifact,
          output: artifact,
          transport: z
            .enum(["local-python", "blender-mcp-official"])
            .optional(),
          receipt: artifact.optional(),
          source: artifact.optional(),
          at: timestamp,
        })
        .strict(),
    )
    .optional(),
  events: z.array(
    z.object({ at: timestamp, type: z.string(), detail: z.string() }),
  ),
});
export function validateState(value: unknown): ProjectState {
  const s = stateSchema.parse(value) as ProjectState;
  if (
    s.director_session &&
    s.director_session.director !== s.config.active_director
  )
    throw Error("Sessão de Diretor inconsistente com active_director.");
  for (const entries of [s.people, s.voice_profiles]) {
    if (
      entries &&
      new Set(entries.map((e) => e.profile.id)).size !== entries.length
    )
      throw Error("Perfis duplicados no estado.");
    for (const e of entries ?? [])
      for (const a of [e.artifact, ...e.references])
        portableProjectPathSchema.parse(a.path);
  }
  for (const p of s.preparations ?? [])
    for (const a of [p.artifact, ...p.dependencies])
      portableProjectPathSchema.parse(a.path);
  let incomplete = false;
  for (const key of STAGES) {
    const st = s.stages[key];
    if (incomplete && st.status !== "pending")
      throw Error(`Estado inválido: ${key} avançou uma dependência.`);
    if (st.status !== "complete") incomplete = true;
    if (
      ["complete", "awaiting_approval", "awaiting_review"].includes(
        st.status,
      ) &&
      !st.artifacts.length
    )
      throw Error(`Etapa ${key} sem artefatos.`);
    if (st.status === "complete" && gatesFor(s.config).includes(key as Gate)) {
      const expected = createHash("sha256")
        .update(
          JSON.stringify(
            st.artifacts.map((a) => ({ path: a.path, hash: a.sha256 })),
          ),
        )
        .digest("hex");
      if (st.approval?.fingerprint !== expected)
        throw Error(`Aprovação inconsistente: ${key}.`);
    }
  }
  if (new Set(s.shots.map((x) => x.id)).size !== s.shots.length)
    throw Error("Shots duplicados no estado.");
  for (const shot of s.shots)
    if (shot.selected && !shot.takes.some((t) => t.file === shot.selected))
      throw Error("Seleção de take inexistente.");
  for (const action of s.costs) {
    if (
      !isProductionCreditAction(action) &&
      action.currency !== s.config.costControl.currency
    )
      throw Error("Moeda inconsistente no ledger.");
    if (
      ["approved", "reserved", "submitted", "unknown", "settled"].includes(
        action.status,
      ) &&
      action.approval?.fingerprint !== action.fingerprint
    )
      throw Error("Ação paga sem aprovação correspondente.");
  }
  const productionCredits = s.costs.filter(isProductionCreditAction);
  const productionAuthorizations =
    s.productionAuthorizations ??
    (s.scopedProductionAuthorization ? [s.scopedProductionAuthorization] : []);
  if (
    new Set(
      productionAuthorizations.map((authorization) => authorization.scopeId),
    ).size !== productionAuthorizations.length
  )
    throw Error("Autorizações de produção possuem scopeId duplicado.");
  if (
    s.scopedProductionAuthorization &&
    JSON.stringify(productionAuthorizations[0]) !==
      JSON.stringify(s.scopedProductionAuthorization)
  )
    throw Error(
      "Alias legado da autorização de produção diverge do primeiro escopo.",
    );
  for (const authorization of productionAuthorizations)
    if (
      authorization.maxCredits === 120 &&
      authorization.lipSyncAuthorized !== false
    )
      throw Error("Escopo de 120 créditos precisa desabilitar lip sync.");
  if (productionCredits.length && !productionAuthorizations.length)
    throw Error("Ledger de produção em créditos sem autorização scoped.");
  const claimedOperations = new Set<string>();
  for (const action of productionCredits) {
    const authorization = productionAuthorizations.find(
      (candidate) => candidate.scopeId === action.scopeId,
    );
    if (
      !authorization ||
      action.scopeId !== authorization.scopeId ||
      action.shotId !== authorization.shotId
    )
      throw Error("Ação em créditos fora do escopo autorizado.");
    if (
      action.operation === "lip_sync" &&
      authorization.lipSyncAuthorized === false
    )
      throw Error("Lip sync fora do escopo autorizado.");
    if (new Date(action.expiresAt) <= new Date(action.quotedAt))
      throw Error("Validade da cotação em créditos inconsistente.");
    if (action.params.medias.length !== action.sourceArtifacts.length)
      throw Error("Mídias remotas e fontes locais da produção divergem.");
    for (let index = 0; index < action.sourceArtifacts.length; index++) {
      const source = action.sourceArtifacts[index]!;
      const remote = action.params.medias[index]!;
      if (source.role !== remote.role || source.remoteId !== remote.value)
        throw Error("Mapeamento local/remoto da produção diverge.");
    }
    if (["unknown", "submitted"].includes(action.status) && !action.claimedAt)
      throw Error("Ação em créditos enviada sem claim persistido.");
    if (
      action.claimedAt &&
      ["quoted", "approved", "reserved", "cancelled"].includes(action.status)
    )
      throw Error("Claim incompatível com ação em créditos.");
    if (action.status === "submitted" && !action.jobId)
      throw Error("Ação em créditos submitted sem job ID.");
    if (action.claimedAt) {
      const key = `${action.scopeId}:${action.operation}`;
      if (claimedOperations.has(key))
        throw Error("Tentativa de produção em créditos duplicada.");
      claimedOperations.add(key);
    }
    if (action.status === "settled") {
      if (
        action.actualCredits === undefined ||
        action.actualCredits > action.quotedCredits ||
        !action.reconciliationEvidence ||
        !action.reconciliationOutcome ||
        (action.reconciliationOutcome === "completed" &&
          (!action.outputArtifact || !action.jobId)) ||
        (action.reconciliationOutcome !== "completed" &&
          !!action.outputArtifact) ||
        (action.reconciliationOutcome === "not_submitted" &&
          (action.actualCredits !== 0 || action.jobId || action.claimedAt))
      )
        throw Error("Conciliação da produção em créditos incompleta.");
    } else if (
      action.actualCredits !== undefined ||
      action.reconciliationEvidence ||
      action.outputArtifact ||
      action.reconciliationOutcome
    )
      throw Error("Resultado da produção em créditos só existe conciliado.");
  }
  for (const authorization of productionAuthorizations) {
    const committed = productionCredits
      .filter((action) => action.scopeId === authorization.scopeId)
      .reduce(
        (sum, action) =>
          sum +
          (action.status === "settled"
            ? (action.actualCredits ?? 0)
            : ["reserved", "submitted", "unknown"].includes(action.status)
              ? action.quotedCredits
              : 0),
        0,
      );
    if (committed > authorization.maxCredits)
      throw Error("Créditos de produção excedem a autorização do escopo.");
  }
  const preproduction = s.preproductionCosts ?? [];
  if (preproduction.length && !s.scopedPreproductionAuthorization)
    throw Error("Ledger de pré-produção sem autorização scoped.");
  const openByPerson = new Set<string>();
  for (const action of preproduction) {
    if (
      action.maxCredits !== s.scopedPreproductionAuthorization?.maxCredits ||
      action.quotedCredits > action.maxCredits
    )
      throw Error("Teto de créditos inconsistente no ledger de pré-produção.");
    if (new Date(action.expiresAt) <= new Date(action.quotedAt))
      throw Error("Validade de cotação de pré-produção inconsistente.");
    if (
      ["approved", "reserved", "submitted", "unknown", "settled"].includes(
        action.status,
      ) &&
      action.approval?.fingerprint !== action.fingerprint
    )
      throw Error("Ação de pré-produção sem aprovação correspondente.");
    if (["unknown", "submitted"].includes(action.status) && !action.claimedAt)
      throw Error("Ação enviada sem claim persistido.");
    if (
      action.claimedAt &&
      ["quoted", "approved", "reserved", "cancelled"].includes(action.status)
    )
      throw Error("Claim incompatível com o estado da ação de pré-produção.");
    if (action.status === "submitted" && !action.providerVoiceId)
      throw Error("Ação submitted sem ID de voz do provider.");
    if (action.status === "settled") {
      if (
        action.actualCredits === undefined ||
        action.actualCredits > action.quotedCredits ||
        !action.reconciliationEvidence
      )
        throw Error("Conciliação de pré-produção incompleta ou acima do teto.");
    } else if (
      action.actualCredits !== undefined ||
      action.reconciliationEvidence !== undefined
    )
      throw Error("Custo real só pode existir após conciliação.");
    if (
      ["quoted", "approved", "reserved", "submitted", "unknown"].includes(
        action.status,
      )
    ) {
      if (openByPerson.has(action.personId))
        throw Error("Ações de voice_clone duplicadas para a mesma pessoa.");
      openByPerson.add(action.personId);
    }
  }
  if (
    preproduction.filter((action) => action.claimedAt !== undefined).length >
    (s.scopedPreproductionAuthorization?.maxAttempts ?? 0)
  )
    throw Error("Limite de tentativas de pré-produção excedido.");
  const committedCredits = preproduction.reduce(
    (sum, action) =>
      sum +
      (action.status === "settled"
        ? (action.actualCredits ?? 0)
        : ["reserved", "submitted", "unknown"].includes(action.status)
          ? action.quotedCredits
          : 0),
    0,
  );
  if (committedCredits > (s.scopedPreproductionAuthorization?.maxCredits ?? 0))
    throw Error("Créditos de pré-produção excedem o teto autorizado.");
  const previews = s.voicePreviewCosts ?? [];
  if (previews.length && !s.scopedVoicePreviewAuthorization)
    throw Error("Ledger de preview sem autorização scoped.");
  if (
    previews.filter((a) => a.claimedAt).length >
    (s.scopedVoicePreviewAuthorization?.maxAttempts ?? 0)
  )
    throw Error("Limite de tentativas de preview excedido.");
  for (const action of previews) {
    if (
      action.maxMillicredits !== 600 ||
      action.quotedMillicredits > action.maxMillicredits
    )
      throw Error("Teto do preview inconsistente.");
    if (
      ["approved", "reserved", "submitted", "unknown", "settled"].includes(
        action.status,
      ) &&
      action.approval?.fingerprint !== action.fingerprint
    )
      throw Error("Preview sem aprovação correspondente.");
    if (["unknown", "submitted"].includes(action.status) && !action.claimedAt)
      throw Error("Preview enviado sem claim.");
    if (
      action.claimedAt &&
      ["quoted", "approved", "reserved", "cancelled"].includes(action.status)
    )
      throw Error("Claim incompatível com preview.");
    if (action.status === "settled") {
      if (
        action.actualMillicredits === undefined ||
        action.actualMillicredits > action.quotedMillicredits ||
        !action.reconciliationEvidence ||
        !action.reconciliationOutcome ||
        (action.reconciliationOutcome === "completed" &&
          !action.outputArtifact) ||
        (action.reconciliationOutcome !== "completed" &&
          !!action.outputArtifact)
      )
        throw Error("Conciliação do preview incompleta.");
    } else if (
      action.actualMillicredits !== undefined ||
      action.reconciliationEvidence ||
      action.outputArtifact ||
      action.reconciliationOutcome
    )
      throw Error("Resultado do preview só existe após conciliação.");
  }
  const previewCommitted = previews.reduce(
    (sum, a) =>
      sum +
      (a.status === "settled"
        ? (a.actualMillicredits ?? 0)
        : ["reserved", "submitted", "unknown"].includes(a.status)
          ? a.quotedMillicredits
          : 0),
    0,
  );
  if (
    previewCommitted > (s.scopedVoicePreviewAuthorization?.maxMillicredits ?? 0)
  )
    throw Error("Millicredits de preview excedem autorização.");
  const keyframes = s.keyframeCosts ?? [];
  if (keyframes.length && !s.keyframeAuthorization)
    throw Error("Ledger de keyframes sem autorização da Fase A.");
  for (const [index, a] of keyframes.entries()) {
    if (
      a.variationIndex &&
      (a.slot !== "E" ||
        !s.keyframeAuthorization?.finalFrameVariations ||
        a.retryAuthorization ||
        keyframes
          .slice(0, index)
          .some(
            (p) =>
              p.variationIndex === a.variationIndex &&
              (p.claimedAt || p.status !== "cancelled"),
          ))
    )
      throw Error("Variação duplicada ou sem autorização.");
    const prior = keyframes
      .slice(0, index)
      .filter((p) => p.slot === a.slot && p.claimedAt);
    if (a.retryAuthorization) {
      const p = prior.at(-1);
      if (
        !p ||
        p.id !== a.retryAuthorization.previousActionId ||
        p.status !== "settled"
      )
        throw Error("Regeneração sem ação anterior conciliada correspondente.");
    }
    if (
      a.claimedAt &&
      prior.length &&
      !a.retryAuthorization &&
      !a.variationIndex
    )
      throw Error("Slot de keyframe já consumido em outra ação.");
  }
  const claimedKeyframes = keyframes.filter((a) => a.claimedAt);
  if (
    claimedKeyframes.length >
      (s.keyframeAuthorization?.finalFrameVariations
        ? 6
        : s.keyframeAuthorization?.finalFrameExtension
          ? 3
          : 2) ||
    claimedKeyframes.slice(2).some((a) => a.slot !== "E") ||
    claimedKeyframes.slice(3).some((a) => !a.variationIndex)
  )
    throw Error("Limite de ações de keyframe excedido.");
  for (const a of keyframes) {
    if (a.params.medias.length !== a.sourceArtifacts.length)
      throw Error(
        "Mídias remotas e fontes locais do keyframe não correspondem.",
      );
    if (
      new Set(a.params.medias.map((media) => media.value)).size !==
      a.params.medias.length
    )
      throw Error("UUIDs remotos duplicados no keyframe.");
    if (
      ["approved", "reserved", "submitted", "unknown", "settled"].includes(
        a.status,
      ) &&
      a.approval?.fingerprint !== a.fingerprint
    )
      throw Error("Keyframe sem aprovação correspondente.");
    if (["unknown", "submitted"].includes(a.status) && !a.claimedAt)
      throw Error("Keyframe enviado sem claim persistido.");
    if (
      a.claimedAt &&
      ["quoted", "approved", "reserved", "cancelled"].includes(a.status)
    )
      throw Error("Claim incompatível com estado do keyframe.");
    if (a.status === "submitted" && !a.providerImageId)
      throw Error("Keyframe submitted sem image UUID.");
    if (a.status === "settled") {
      if (
        a.actualCredits === undefined ||
        !a.reconciliationEvidence ||
        !a.reconciliationOutcome ||
        (a.reconciliationOutcome === "completed" &&
          (!a.outputArtifact || !a.providerImageId)) ||
        (a.reconciliationOutcome !== "completed" && !!a.outputArtifact)
      )
        throw Error("Conciliação de keyframe incompleta.");
    } else if (
      a.actualCredits !== undefined ||
      a.reconciliationEvidence ||
      a.outputArtifact ||
      a.reconciliationOutcome
    )
      throw Error("Resultado de keyframe só existe após conciliação.");
  }
  const keyframeCommitted = keyframes.reduce(
    (n, a) =>
      n +
      (a.status === "settled"
        ? (a.actualCredits ?? 0)
        : ["reserved", "submitted", "unknown"].includes(a.status)
          ? a.quotedCredits
          : 0),
    0,
  );
  if (keyframeCommitted > keyframeCreditLimit(s.keyframeAuthorization))
    throw Error("Créditos de keyframe excedem autorização.");
  return s;
}
