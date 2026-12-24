import {
  assertPrepared,
  finalPreparationTakeHash,
  routingShot,
  takePreparationFingerprint,
  requiresSpeechReview,
  usesNativeSpeech,
} from "./preparation.js";
import { requiresReview } from "./policy.js";
import { evaluateShotReview } from "./shot-review.js";
import { readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  STAGES,
  GATES,
  gatesFor,
  shotSchema,
  type Stage,
  type ProjectState,
  type Artifact,
  type Shot,
} from "./schema.js";
import {
  Store,
  now,
  hash,
  fingerprint,
  event,
  saveArtifact,
  safePath,
  exclusiveWrite,
  importArtifact,
  verifyArtifacts,
} from "./storage.js";
import { cut, probe, probeAudio, probeImage } from "../media/ffmpeg.js";
import { variationUsage } from "./costs.js";
import {
  cancelMutablePreproductionActions,
  hasPendingPreproductionDispatch,
} from "./preproduction-costs.js";
import { hasPendingKeyframeDispatch } from "./keyframe-costs.js";
import { isProductionCreditAction } from "./production-costs.schema.js";

export function currentStage(s: ProjectState): Stage | undefined {
  return STAGES.find((stage) => s.stages[stage].status !== "complete");
}
export function requireStage(s: ProjectState, stage: Stage): void {
  if (currentStage(s) !== stage)
    throw Error(
      `Etapa atual: ${currentStage(s) ?? "produção concluída"}; não é possível executar ${stage}.`,
    );
  if (s.stages[stage].status === "awaiting_review")
    throw Error(
      "Revisão independente pendente. Registre a revisão ou dispense explicitamente.",
    );
  if (s.stages[stage].status === "awaiting_approval")
    throw Error("Human Gate pendente. Aprove ou revise a etapa.");
}
export function stageFingerprint(s: ProjectState, stage: Stage): string {
  return fingerprint(
    s.stages[stage].artifacts.map((a) => ({ path: a.path, hash: a.sha256 })),
  );
}
export function inputFingerprint(s: ProjectState, stage: Stage): string {
  // Host ownership is operational; handoffs must not invalidate creative inputs.
  const { active_director: _host, ...productionConfig } = s.config;
  return fingerprint({
    config: productionConfig,
    inputs: STAGES.slice(0, STAGES.indexOf(stage)).map((k) =>
      s.stages[k].artifacts.map((a) => a.sha256),
    ),
    shots: s.shots.map((x) => ({
      id: x.id,
      prompt: x.prompt,
      selected: x.selected,
      route: x.route,
      options: x.options,
      ...(x.person_id ||
      x.real_person_identity ||
      x.voice_profile_id ||
      x.performance ||
      x.performance_capture_required
        ? {
            preparationInputs: {
              person_id: x.person_id,
              real_person_identity: x.real_person_identity,
              voice_profile_id: x.voice_profile_id,
              performance: x.performance,
              performance_capture_required: x.performance_capture_required,
            },
          }
        : {}),
    })),
    ...(s.people || s.voice_profiles || s.preparations
      ? {
          productionPreparation: {
            people: s.people,
            voices: s.voice_profiles,
            preparations: s.preparations,
          },
        }
      : {}),
  });
}
export function finishStage(
  s: ProjectState,
  stage: Stage,
  artifacts: Artifact[],
  executor: string,
): void {
  requireStage(s, stage);
  if (hasPendingPreproductionDispatch(s) || hasPendingKeyframeDispatch(s))
    throw Error(
      "Reconcilie a ação paga de pré-produção antes de concluir a etapa.",
    );
  if (!artifacts.length) throw Error("A etapa exige um artefato.");
  s.stages[stage].artifacts.push(...artifacts);
  if (requiresReview(s.config, stage))
    s.stages[stage].review = { status: "pending" };
  s.stages[stage].status = requiresReview(s.config, stage)
    ? "awaiting_review"
    : gatesFor(s.config).includes(stage as (typeof GATES)[number])
      ? "awaiting_approval"
      : "complete";
  s.stages[stage].completedAt = now();
  for (const task of s.tasks.filter(
    (t) => t.stage === stage && t.status === "pending",
  )) {
    task.status = "complete";
    task.executor = executor;
    task.resultPaths = artifacts.map((a) => a.path);
    task.completedAt = now();
  }
  event(s, "stage_finished", `${stage}: ${executor}`);
}
export async function completeDocument(
  store: Store,
  id: string,
  stage: Stage,
  source: string,
  executor: string,
): Promise<void> {
  if (
    [
      "generation",
      "provider_selection",
      "rough_cut",
      "color",
      "upscale",
      "master",
    ].includes(stage)
  )
    throw Error(
      "Esta etapa exige execução pelo Diretor, não conclusão manual.",
    );
  if (!executor.trim()) throw Error("Identifique o executor.");
  await store.transaction(id, async (s, dir) => {
    requireStage(s, stage);
    await verifyArtifacts(dir, s);
    const pending = s.tasks.find(
      (t) => t.stage === stage && t.status === "pending",
    );
    if (pending && pending.inputFingerprint !== inputFingerprint(s, stage))
      throw Error(
        "Entradas da tarefa mudaram. Revise a etapa antes de concluir.",
      );
    let data = await readFile(source);
    const dependencies: Artifact[] = [];
    if (data.length < 10) throw Error("Artefato vazio ou incompleto.");
    const ext = path.extname(source).slice(1).toLowerCase();
    if (
      ![
        "md",
        "txt",
        "json",
        "yaml",
        "yml",
        "png",
        "jpg",
        "jpeg",
        "pdf",
        "wav",
        "mp3",
      ].includes(ext)
    )
      throw Error("Formato de artefato não permitido.");
    if (stage === "shotlist") {
      const shots = z
        .object({ shots: z.array(shotSchema).min(1) })
        .parse(JSON.parse(data.toString())).shots;
      if (new Set(shots.map((x) => x.id)).size !== shots.length)
        throw Error("IDs de shots duplicados.");
      if (
        Math.abs(
          shots.reduce((a, b) => a + b.duration, 0) - s.config.duration,
        ) > 0.1
      )
        throw Error(
          "Duração dos shots deve corresponder à duração do projeto.",
        );
      const old = new Map(s.shots.map((x) => [x.id, x]));
      s.shots = shots.map((x) => ({
        ...x,
        takes: old.get(x.id)?.takes ?? [],
        selectionHistory: old.get(x.id)?.selectionHistory ?? [],
        options: {
          upscale: false,
          premiumQc: false,
          relight: false,
          autoRegenerate: false,
        },
      }));
    }
    if (stage === "shotlist")
      for (const shot of s.shots)
        if (routingShot(s, shot).real_person_identity)
          shot.real_person_identity = true;
    if (stage === "sound") {
      if (ext !== "json") throw Error("Sound exige manifesto JSON com layers.");
      const sound = z
        .object({
          layers: z
            .array(
              z.object({
                layer: z.enum([
                  "DIALOGUE",
                  "MUSIC",
                  "AMBIENCE",
                  "FOLEY",
                  "SFX",
                  "IMPACTS",
                  "TRANSITIONS",
                ]),
                path: z.string(),
                gain: z.number().min(0).max(4).default(1),
                start: z.number().min(0).max(3600).optional(),
                duration: z.number().positive().max(3600).optional(),
              }),
            )
            .default([]),
        })
        .parse(JSON.parse(data.toString()));
      for (const layer of sound.layers) {
        const sourcePath = await safePath(dir, layer.path);
        await probeAudio(sourcePath);
        const audio = await saveArtifact(
          dir,
          stage,
          await readFile(sourcePath),
          path.extname(sourcePath).slice(1),
          executor,
          s.config.demo,
          "media",
        );
        layer.path = audio.path;
        dependencies.push(audio);
      }
      data = Buffer.from(JSON.stringify(sound, null, 2));
    }
    const artifact = await saveArtifact(
      dir,
      stage,
      data,
      ext,
      executor,
      s.config.demo,
    );
    finishStage(s, stage, [artifact, ...dependencies], executor);
  });
}
export async function approve(
  store: Store,
  id: string,
  stage: Stage,
  by: string,
  reason: string,
): Promise<void> {
  if (!by.trim() || !reason.trim())
    throw Error("Informe responsável humano e motivo.");
  await store.transaction(id, async (s, dir) => {
    if (
      currentStage(s) !== stage ||
      s.stages[stage].status !== "awaiting_approval"
    )
      throw Error("Não há gate pendente nesta etapa.");
    await verifyArtifacts(dir, s);
    s.stages[stage].approval = {
      by,
      reason,
      at: now(),
      fingerprint: stageFingerprint(s, stage),
    };
    s.stages[stage].status = "complete";
    event(s, "human_approval", `${stage}: ${by}; ${reason}`);
  });
}
export async function revise(
  store: Store,
  id: string,
  stage: Stage,
  reason: string,
): Promise<void> {
  if (!reason.trim()) throw Error("Registre o motivo da revisão.");
  await store.transaction(id, async (s) => {
    if (
      s.costs.some((c) =>
        ["reserved", "submitted", "unknown"].includes(c.status),
      ) ||
      hasPendingPreproductionDispatch(s) ||
      hasPendingKeyframeDispatch(s)
    )
      throw Error("Reconcilie ações pagas pendentes antes de revisar.");
    for (const k of STAGES.slice(STAGES.indexOf(stage))) {
      s.stages[k] = { status: "pending", artifacts: [] };
      for (const task of s.tasks.filter(
        (t) => t.stage === k && t.status !== "invalidated",
      ))
        task.status = "invalidated";
    }
    for (const action of s.costs.filter((a) =>
      ["quoted", "approved"].includes(a.status),
    ))
      action.status = "cancelled";
    cancelMutablePreproductionActions(s);
    if (STAGES.indexOf(stage) <= STAGES.indexOf("generation"))
      for (const shot of s.shots) {
        delete shot.selected;
        if (STAGES.indexOf(stage) <= STAGES.indexOf("provider_selection"))
          delete shot.route;
      }
    event(
      s,
      "revision_requested",
      `${stage}: ${reason}. Versões anteriores preservadas nos snapshots.`,
    );
  });
}
export async function addTake(
  store: Store,
  id: string,
  shotId: string,
  source: string,
  options: {
    select?: boolean;
    reason?: string;
    source?: "import" | "synthetic" | "higgsfield";
    jobId?: string;
    productionActionId?: string;
  } = {},
): Promise<string> {
  return store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    const shot = s.shots.find((x) => x.id === shotId);
    if (!shot) throw Error("Shot não encontrado.");
    const variantAction = options.productionActionId
      ? s.costs.find(
          (
            action,
          ): action is import("./production-costs.schema.js").ProductionCreditAction =>
            isProductionCreditAction(action) &&
            action.id === options.productionActionId &&
            action.shotId === shotId &&
            action.operation === "performance_video" &&
            action.status === "settled" &&
            action.reconciliationOutcome === "completed" &&
            action.jobId === options.jobId,
        )
      : undefined;
    if (options.productionActionId && !variantAction)
      throw Error("Ação de variante concluída não corresponde ao take.");
    if (variantAction) {
      if (options.source !== "higgsfield")
        throw Error(
          "Ação de variante só pode importar a saída Higgsfield conciliada.",
        );
      if (options.select)
        throw Error(
          "Variante é importada sem seleção; conclua QC e preparação antes de selecionar.",
        );
      const authorization = (
        s.productionAuthorizations ??
        (s.scopedProductionAuthorization
          ? [s.scopedProductionAuthorization]
          : [])
      ).find((entry) => entry.scopeId === variantAction.scopeId);
      if (!authorization || authorization.lipSyncAuthorized !== false)
        throw Error(
          "Importação direta exige variante explicitamente sem sync.",
        );
      await verifyArtifacts(dir, s);
    } else await assertPrepared(s, dir, shot);
    if (
      options.source !== "higgsfield" &&
      variationUsage(s, shotId) >= s.config.costControl.maxVariationsPerShot
    )
      throw Error("Limite de variações por shot atingido.");
    if (options.source === "synthetic" && !s.config.demo)
      throw Error("Material sintético de teste somente em projeto demo.");
    if (
      options.source === "higgsfield" &&
      shot.takes.some((t) => t.jobId === options.jobId)
    )
      throw Error("Job já importado; selecione o take existente.");
    if (
      options.source === "higgsfield" &&
      !s.costs.some(
        (c) =>
          c.jobId === options.jobId &&
          c.shotId === shotId &&
          c.status === "settled",
      )
    )
      throw Error("Job Higgsfield precisa ser reconciliado antes de importar.");
    const creditAction = s.costs
      .filter(isProductionCreditAction)
      .find(
        (cost) =>
          cost.jobId === options.jobId &&
          cost.shotId === shotId &&
          cost.status === "settled",
      );
    if (options.source === "higgsfield" && creditAction) {
      if (
        creditAction.reconciliationOutcome !== "completed" ||
        !creditAction.outputArtifact
      )
        throw Error("Job em créditos não possui saída concluída importável.");
      if (hash(await readFile(source)) !== creditAction.outputArtifact.sha256)
        throw Error("Take diverge da saída conciliada do job em créditos.");
    }
    const expectedFinal = variantAction
      ? variantAction.outputArtifact?.sha256
      : await finalPreparationTakeHash(s, dir, shot);
    if (expectedFinal && hash(await readFile(source)) !== expectedFinal)
      throw Error("Take diverge do resultado final de lip sync registrado.");
    const info = await probe(source);
    if (!info.width || !info.height || info.duration + 0.05 < shot.duration)
      throw Error("Take sem vídeo ou menor que a duração do shot.");
    if (options.select && requiresSpeechReview(s, shot))
      throw Error(
        "Áudio nativo: importe sem seleção, revise o take e use select --review.",
      );
    const ext = path.extname(source).toLowerCase();
    if (![".mp4", ".mov", ".mkv", ".webm"].includes(ext))
      throw Error("Container de vídeo não suportado.");
    const file = `${await nextTakeName(dir, shot.id)}${ext}`;
    const digest = await importArtifact(
      dir,
      `shots/${shot.id}/${file}`,
      source,
    );
    if (expectedFinal && digest !== expectedFinal)
      throw Error(
        "Take mudou durante importação; resultado de lip sync divergente.",
      );
    shot.takes.push({
      file,
      sha256: digest,
      at: now(),
      source: options.source ?? "import",
      jobId: options.jobId,
      ...(!variantAction && takePreparationFingerprint(s, shot)
        ? { preparationFingerprint: takePreparationFingerprint(s, shot) }
        : {}),
    });
    if (options.select)
      await selectInternal(
        dir,
        shot,
        file,
        "human",
        options.reason || "Take importado e selecionado explicitamente",
      );
    event(s, "take_imported", `${shotId}/${file}`);
    return file;
  });
}
async function nextTakeName(dir: string, shotId: string): Promise<string> {
  const existing = await readdir(await safePath(dir, `shots/${shotId}`)).catch(
    (e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    },
  );
  const max = Math.max(
    0,
    ...existing
      .map((n) => /^v(\d+)\./.exec(n))
      .filter(Boolean)
      .map((m) => Number(m![1])),
  );
  return `v${String(max + 1).padStart(3, "0")}`;
}
/** Trims a registered take to the shot length as a new version. It keeps the
 * job and preparation of the original and spends no attempt; review is still due. */
export async function trimTake(
  store: Store,
  id: string,
  shotId: string,
  source: string,
  start: number,
): Promise<string> {
  return store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    const shot = s.shots.find((x) => x.id === shotId);
    if (!shot) throw Error("Shot não encontrado.");
    if (!requiresSpeechReview(s, shot))
      throw Error("Corte de take disponível apenas para áudio nativo.");
    const original = shot.takes.find((t) => t.file === source);
    if (!original) throw Error("Take não encontrado.");
    const input = await safePath(dir, `shots/${shot.id}/${source}`);
    if (hash(await readFile(input)) !== original.sha256)
      throw Error("Take alterado.");
    const file = `${await nextTakeName(dir, shot.id)}.mp4`;
    const output = await safePath(dir, `shots/${shot.id}/${file}`);
    await cut(input, output, { start, duration: shot.duration });
    shot.takes.push({
      file,
      sha256: hash(await readFile(output)),
      at: now(),
      source: original.source,
      jobId: original.jobId,
      derivedFrom: source,
      ...(original.preparationFingerprint
        ? { preparationFingerprint: original.preparationFingerprint }
        : {}),
    });
    event(
      s,
      "take_trimmed",
      `${shotId}/${file}: ${source} a partir de ${start} s`,
    );
    return file;
  });
}
async function selectInternal(
  dir: string,
  shot: Shot,
  file: string,
  by: string,
  reason: string,
): Promise<void> {
  const take = shot.takes.find((t) => t.file === file);
  if (!take) throw Error("Take não encontrado.");
  if (
    hash(await readFile(await safePath(dir, `shots/${shot.id}/${file}`))) !==
    take.sha256
  )
    throw Error("Take alterado.");
  const selection = { selected: file, reason, by, at: now() };
  await exclusiveWrite(
    await safePath(
      dir,
      `shots/${shot.id}/selection_${Date.now()}_${shot.selectionHistory.length + 1}.json`,
    ),
    JSON.stringify(selection, null, 2),
  );
  shot.selected = file;
  shot.selectionHistory.push(selection);
}
export async function selectTake(
  store: Store,
  id: string,
  shotId: string,
  file: string,
  by: string,
  reason: string,
  reviewFile?: string,
): Promise<void> {
  if (!reason.trim() || !by.trim())
    throw Error("Responsável e motivo obrigatórios.");
  await store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    const shot = s.shots.find((x) => x.id === shotId);
    if (!shot) throw Error("Shot inexistente.");
    await assertPrepared(s, dir, shot);
    const current = takePreparationFingerprint(s, shot);
    if (
      current &&
      shot.takes.find((t) => t.file === file)?.preparationFingerprint !==
        current
    )
      throw Error("Take pertence a outra versão de preparação.");
    if (requiresSpeechReview(s, shot))
      await bindSpeechReview(s, dir, shot, file, reviewFile);
    await selectInternal(dir, shot, file, by, reason);
    event(s, "take_selected", `${shotId}/${file}: ${reason}`);
  });
}
/** Natively generated speech is only known after generation, so a person must
 * accept words, voice, lips and identity before the take can be selected. */
async function bindSpeechReview(
  s: ProjectState,
  dir: string,
  shot: Shot,
  file: string,
  reviewFile: string | undefined,
): Promise<void> {
  const take = shot.takes.find((t) => t.file === file);
  if (!take) throw Error("Take não encontrado.");
  if (!reviewFile)
    throw Error("Áudio nativo exige --review com o laudo aceito deste take.");
  const result = await evaluateShotReview(s, dir, shot.id, reviewFile);
  if (!result.valid || !result.ready || !result.review)
    throw Error(`Laudo de fala inválido: ${result.issues.join("; ")}`);
  if (result.review.take !== `shots/${shot.id}/${file}`)
    throw Error("Laudo pertence a outro take.");
  if (result.review.decision !== "accept")
    throw Error("Laudo de fala não aceitou o take.");
  const { checks } = result.review;
  const spoken = usesNativeSpeech(s, routingShot(s, shot));
  // The cut uses shot.duration, so words after it would vanish once approved.
  if (spoken) {
    const { duration } = await probe(
      await safePath(dir, `shots/${shot.id}/${file}`),
    );
    if (duration > shot.duration + 0.1)
      throw Error(
        `Take de ${duration.toFixed(2)} s passa do shot de ${shot.duration} s e seria cortado; use trim-take e revise o arquivo cortado.`,
      );
  }
  const pending = [
    ...(spoken
      ? (["voice", "lipsync", "brand_names_and_transcription"] as const)
      : // A shot planned as silent still needs its sound heard: no speech at all.
        (["sound"] as const)),
    ...(routingShot(s, shot).person_id ? (["identity"] as const) : []),
  ].filter((check) => checks[check] !== "pass");
  if (pending.length)
    throw Error(`O laudo exige pass em: ${pending.join(", ")}.`);
  take.speechReview = await saveArtifact(
    dir,
    "generation",
    // The parsed review, not a second read of the file: what was checked is
    // exactly what gets recorded.
    JSON.stringify(result.review, null, 2),
    "json",
    result.review.reviewer,
    s.config.demo,
    "manifest",
  );
}
export async function assertSpeechReviewed(
  s: ProjectState,
  dir: string,
  shot: Shot,
): Promise<void> {
  if (!requiresSpeechReview(s, shot)) return;
  const review = shot.takes.find((t) => t.file === shot.selected)?.speechReview;
  if (!review) throw Error(`${shot.id}: take sem revisão de fala.`);
  if (hash(await readFile(await safePath(dir, review.path))) !== review.sha256)
    throw Error(`${shot.id}: revisão de fala alterada.`);
}
export async function setCover(
  store: Store,
  id: string,
  input: { format: string; source: string; by: string; reason: string },
): Promise<void> {
  if (!input.by.trim() || !input.reason.trim())
    throw Error("Responsável e motivo obrigatórios.");
  await store.transaction(id, async (s, dir) => {
    const format = s.config.formats.find((f) => f === input.format);
    if (!format) throw Error("Formato não previsto no projeto.");
    if (!["pending", "working"].includes(s.stages.master.status))
      throw Error("Revise o master antes de trocar a capa.");
    const ext = path.extname(input.source).slice(1).toLowerCase();
    if (!["png", "jpg", "jpeg"].includes(ext))
      throw Error("Capa exige imagem PNG ou JPG.");
    const artifact = await saveArtifact(
      dir,
      "master",
      await readFile(input.source),
      ext,
      input.by,
      s.config.demo,
      "media",
    );
    const { width, height } = await probeImage(
      await safePath(dir, artifact.path),
    );
    const [w, h] = format.split(":").map(Number) as [number, number];
    if (Math.abs(width / height / (w / h) - 1) > 0.01)
      throw Error(`Capa ${width}x${height} não tem a proporção ${format}.`);
    s.covers = [
      ...(s.covers ?? []).filter((c) => c.format !== format),
      { format, artifact, by: input.by, reason: input.reason, at: now() },
    ];
    event(s, "cover_set", `${format}: ${input.by}; ${input.reason}`);
  });
}
export async function coverFor(
  s: ProjectState,
  dir: string,
  format: string,
): Promise<string | undefined> {
  const cover = s.covers?.find((c) => c.format === format)?.artifact;
  if (!cover) return undefined;
  const file = await safePath(dir, cover.path);
  if (hash(await readFile(file)) !== cover.sha256)
    throw Error("Capa alterada fora do histórico; registre novamente.");
  return file;
}
export async function setShotOptions(
  store: Store,
  id: string,
  shotId: string,
  options: Partial<Shot["options"]>,
): Promise<void> {
  await store.transaction(id, async (s) => {
    if (
      STAGES.indexOf(currentStage(s) ?? "master") >
        STAGES.indexOf("generation") &&
      !(
        currentStage(s) === "upscale" &&
        Object.values(options).every((v) => v === false)
      )
    )
      throw Error("Revise geração antes de alterar opções.");
    const shot = s.shots.find((x) => x.id === shotId);
    if (!shot) throw Error("Shot não encontrado.");
    for (const [key, value] of Object.entries(options)) {
      if (
        value &&
        !s.config.costControl[key as keyof typeof s.config.costControl]
      )
        throw Error(`Opção ${key} não permitida no projeto.`);
    }
    shot.options = { ...shot.options, ...options };
    event(s, "shot_options", `${shotId}: ${JSON.stringify(options)}`);
  });
}
