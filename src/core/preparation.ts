import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parse, stringify } from "yaml";
import { z } from "zod";
import {
  personSchema,
  voiceProfileSchema,
  portableProjectPathSchema,
  performanceSchema,
} from "./people.js";
import {
  PREPARATION_STEPS,
  STAGES,
  type PreparationStep,
  type PreparationRecord,
  type VoiceSource,
  type ProjectState,
  type Shot,
  type Artifact,
} from "./schema.js";
import {
  Store,
  safePath,
  hash,
  fingerprint,
  exclusiveWrite,
  event,
  now,
} from "./storage.js";
import {
  choosePreferredModel,
  chooseShotModel,
  findModel,
  inferShotFeatures,
  type ModelChoice,
} from "../providers/model-router.js";
import {
  lipSyncRequestSchema,
  lipSyncResultSchema,
} from "../providers/production-contracts.js";
import { probe, probeAudio } from "../media/ffmpeg.js";
import {
  cancelMutablePreproductionActions,
  hasPendingPreproductionDispatch,
} from "./preproduction-costs.js";

export function routingShot(s: ProjectState, shot: Shot): Shot {
  const person = s.people?.find(
    (p) => p.profile.id === shot.person_id,
  )?.profile;
  const routed: Shot = {
    ...shot,
    ...(person
      ? {
          real_person_identity:
            shot.real_person_identity === true || person.real_person,
        }
      : {}),
    ...(shot.voice_profile_id || !person?.voice_profile_id
      ? {}
      : { voice_profile_id: person.voice_profile_id }),
  };
  return usesNativeSpeech(s, routed) &&
    !routed.features.includes("native_speech")
    ? { ...routed, features: [...routed.features, "native_speech"] }
    : routed;
}
/** Explicit features count as speech; a voice profile inherited from the person
 * does not, or every silent shot of that person would need an approved voice. */
function hasSpokenLine(shot: Shot): boolean {
  const { features } = inferShotFeatures(shot);
  const declared = inferShotFeatures({ features: shot.features }).features;
  return (
    features.includes("dialogue") ||
    features.includes("lip_sync_critical") ||
    declared.includes("voice_clone_required") ||
    declared.includes("native_speech")
  );
}
/** Native speech: the model renders voice, performance and lips in one pass,
 * so review happens on the take. Performance capture keeps the lip-sync path. */
export function usesNativeSpeech(s: ProjectState, shot: Shot): boolean {
  return (
    s.config.preparation?.speech_render === "native" &&
    hasSpokenLine(shot) &&
    !inferShotFeatures(shot).performance_capture_required
  );
}
export async function routeShot(
  s: ProjectState,
  shot: Shot,
): Promise<ModelChoice> {
  const routed = routingShot(s, shot);
  const preferred = s.config.routing?.preferred_model;
  const choice = preferred
    ? await choosePreferredModel(routed, preferred, s.config.formats)
    : await chooseShotModel(routed);
  if (usesNativeSpeech(s, routed)) await assertNativeSpeechModel(choice.model);
  return choice;
}
async function assertNativeSpeechModel(model: string) {
  const found = await findModel(model);
  if (found?.model.native_speech !== true)
    throw Error(
      `Modelo ${model} não gera fala nativa; use speech_render lip_sync ou outro modelo.`,
    );
  return found.model;
}
/** Generated audio can put words in a real person's mouth even in a shot
 * planned as silent, so those takes are reviewed as well. */
export function requiresSpeechReview(s: ProjectState, shot: Shot): boolean {
  if (s.config.preparation?.speech_render !== "native") return false;
  const routed = routingShot(s, shot);
  return (
    usesNativeSpeech(s, routed) ||
    (routed.real_person_identity === true && !hasSpokenLine(routed))
  );
}
/** Local checks that must pass before paying in a native-speech production.
 * Returns the approved voice bound to the remote media declared by the operator. */
export async function assertNativeSpeechRequest(
  s: ProjectState,
  dir: string,
  shot: Shot,
  params: {
    model: string;
    duration: number;
    medias?: Array<{ role: string; value: string }>;
  },
  voiceMediaId?: string,
): Promise<VoiceSource | undefined> {
  if (s.config.preparation?.speech_render !== "native") return undefined;
  const routed = routingShot(s, shot);
  const audio = (params.medias ?? []).filter((media) =>
    ["audio", "audio_references"].includes(media.role),
  );
  if (!usesNativeSpeech(s, routed)) {
    if (audio.length && !hasSpokenLine(routed))
      throw Error(
        "Shot sem fala não aceita áudio; registre o diálogo e aprove texto e voz.",
      );
    return undefined;
  }
  const model = await assertNativeSpeechModel(params.model);
  if (audio.length !== 1 || audio[0]!.role !== "audio_references")
    throw Error(
      "Fala nativa exige somente a voz aprovada em audio_references.",
    );
  if (!voiceMediaId || audio[0]!.value !== voiceMediaId)
    throw Error(
      "Confirme com --voice-media o UUID do envio da voz aprovada; ele precisa ser o de audio_references.",
    );
  const voice = latest(s, shot.id, "voice")?.dependencies[0];
  if (!voice) throw Error("Áudio da voz aprovada ausente.");
  const reused = s.costs.find(
    (action) =>
      "voiceSource" in action &&
      action.voiceSource?.mediaId === voiceMediaId &&
      action.voiceSource.sha256 !== voice.sha256,
  );
  if (reused)
    throw Error(
      "Esse UUID já foi declarado para outro arquivo de voz; envie a voz aprovada atual.",
    );
  const { duration } = await probeAudio(await safePath(dir, voice.path));
  const max = model.constraints?.duration_seconds?.max ?? 30;
  if (duration > max)
    throw Error(
      `A fala tem ${duration.toFixed(2)} s e o modelo aceita até ${max} s; divida o shot.`,
    );
  const available = Math.min(shot.duration, params.duration);
  if (duration > available)
    throw Error(
      `A fala tem ${duration.toFixed(2)} s e não cabe em ${available} s; revise a decupagem para ${Math.min(max, Math.ceil(duration) + 1)} s.`,
    );
  return { mediaId: voiceMediaId, path: voice.path, sha256: voice.sha256 };
}
function stepOrder(s: ProjectState): readonly PreparationStep[] {
  return s.config.preparation?.speech_order === "video_first"
    ? [
        "visual_reference",
        "identity",
        "text",
        "performance",
        "voice",
        "lip_sync",
      ]
    : PREPARATION_STEPS;
}
export function requiredPreparations(
  s: ProjectState,
  original: Shot,
): PreparationStep[] {
  const shot = routingShot(s, original);
  const features = new Set(inferShotFeatures(shot).features);
  const needed = new Set<PreparationStep>();
  if (
    features.has("reference_heavy") ||
    s.config.preparation?.gates.includes("visual_reference")
  )
    needed.add("visual_reference");
  if (
    features.has("real_person_identity") ||
    features.has("character_consistency") ||
    shot.person_id
  )
    needed.add("identity");
  const native = usesNativeSpeech(s, shot);
  const speech =
    s.config.preparation?.speech_render === "native"
      ? hasSpokenLine(shot)
      : features.has("dialogue") ||
        features.has("voice_clone_required") ||
        features.has("lip_sync_critical");
  if (speech) {
    needed.add("text");
    needed.add("voice");
    needed.add("performance");
    if (!native) needed.add("lip_sync");
  }
  if (
    features.has("human_performance") ||
    features.has("facial_performance") ||
    shot.performance_capture_required
  )
    needed.add("performance");
  return stepOrder(s).filter((step) => needed.has(step));
}
function shotById(s: ProjectState, id: string): Shot {
  const shot = s.shots.find((x) => x.id === id);
  if (!shot) throw Error("Shot não encontrado.");
  return shot;
}
function latest(s: ProjectState, shotId: string, step: PreparationStep) {
  return s.preparations?.findLast(
    (p) => p.shotId === shotId && p.step === step && !p.invalidated,
  );
}
export function latestPreparation(
  s: ProjectState,
  shotId: string,
  step: PreparationStep,
): PreparationRecord | undefined {
  return latest(s, shotId, step);
}
function needsApproval(
  s: ProjectState,
  shot: Shot,
  step: PreparationStep,
): boolean {
  return (
    step === "text" ||
    (step === "voice" && usesNativeSpeech(s, routingShot(s, shot))) ||
    !!s.config.preparation?.gates.includes(step) ||
    (step === "identity" &&
      routingShot(s, shot).real_person_identity === true &&
      s.config.preparation?.require_identity_approval !== false)
  );
}
export function preparationInput(
  s: ProjectState,
  original: Shot,
  step: PreparationStep,
): string {
  const shot = routingShot(s, original);
  const person = s.people?.find((p) => p.profile.id === shot.person_id);
  const voice = s.voice_profiles?.find(
    (p) => p.profile.id === shot.voice_profile_id,
  );
  const before = requiredPreparations(s, shot).filter(
    (p) => stepOrder(s).indexOf(p) < stepOrder(s).indexOf(step),
  );
  return fingerprint({
    shot: {
      id: shot.id,
      prompt: shot.prompt,
      duration: shot.duration,
      dialogue: shot.dialogue,
      features: shot.features,
      person_id: shot.person_id,
      real_person_identity: shot.real_person_identity,
      voice_profile_id: shot.voice_profile_id,
      performance: shot.performance,
      performance_capture_required: shot.performance_capture_required,
    },
    script: s.stages.script.artifacts.map((a) => a.sha256),
    person: person
      ? [person.artifact.sha256, ...person.references.map((a) => a.sha256)]
      : undefined,
    voice:
      step === "voice" || step === "performance" || step === "lip_sync"
        ? voice
          ? [voice.artifact.sha256, ...voice.references.map((a) => a.sha256)]
          : undefined
        : undefined,
    previous: before.map((p) => {
      const record = latest(s, shot.id, p);
      return record
        ? {
            id: record.id,
            fingerprint: record.inputFingerprint,
            artifact: record.artifact.sha256,
            approval: record.approval,
          }
        : { missing: p };
    }),
  });
}
function approvalDigest(record: PreparationRecord): string {
  return fingerprint({
    input: record.inputFingerprint,
    artifact: record.artifact.sha256,
    dependencies: record.dependencies.map((a) => ({
      path: a.path,
      hash: a.sha256,
    })),
  });
}
export function hasValidPreparationApproval(
  record: PreparationRecord | undefined,
): boolean {
  return !!record && record.approval?.fingerprint === approvalDigest(record);
}
async function checkFile(dir: string, artifact: Artifact): Promise<void> {
  if (
    hash(await readFile(await safePath(dir, artifact.path))) !== artifact.sha256
  )
    throw Error(`Referência alterada: ${artifact.path}`);
}
export async function preparationIssues(
  s: ProjectState,
  dir: string,
  original: Shot,
  through?: PreparationStep,
): Promise<string[]> {
  const shot = routingShot(s, original),
    issues: string[] = [];
  const required = requiredPreparations(s, shot);
  const person = s.people?.find((p) => p.profile.id === shot.person_id);
  if (required.includes("identity")) {
    if (!person || !person.profile.identity_references.length)
      issues.push("identity: registre pessoa e referências de identidade");
    else if (shot.real_person_identity && !person.profile.real_person)
      issues.push("identity: pessoa precisa estar marcada real_person");
  }
  for (const step of required) {
    if (through && stepOrder(s).indexOf(step) >= stepOrder(s).indexOf(through))
      continue;
    const record = latest(s, shot.id, step);
    if (!record) {
      issues.push(`${step}: etapa ausente`);
      continue;
    }
    if (record.inputFingerprint !== preparationInput(s, shot, step)) {
      issues.push(`${step}: entradas alteradas`);
      continue;
    }
    if (
      needsApproval(s, shot, step) &&
      record.approval?.fingerprint !== approvalDigest(record)
    )
      issues.push(`${step}: aprovação humana pendente`);
    for (const artifact of [record.artifact, ...record.dependencies])
      await checkFile(dir, artifact);
  }
  for (const entry of [
    person,
    s.voice_profiles?.find((p) => p.profile.id === shot.voice_profile_id),
  ]) {
    if (entry)
      for (const a of [entry.artifact, ...entry.references])
        await checkFile(dir, a);
  }
  if (
    inferShotFeatures(shot).features.includes("voice_clone_required") &&
    (s.config.preparation?.speech_render !== "native" ||
      required.includes("voice")) &&
    (!through || ["voice", "performance", "lip_sync"].includes(through))
  ) {
    const voice = s.voice_profiles?.find(
      (p) => p.profile.id === shot.voice_profile_id,
    );
    if (
      !voice ||
      voice.profile.person_id !== shot.person_id ||
      voice.profile.status !== "ready"
    )
      issues.push(
        "voice_profile: perfil pronto e associado à pessoa obrigatório",
      );
  }
  return issues;
}
export async function assertPrepared(
  s: ProjectState,
  dir: string,
  shot: Shot,
): Promise<void> {
  const issues = await preparationIssues(s, dir, shot);
  if (issues.length)
    throw Error(`Pré-requisitos pendentes: ${issues.join("; ")}`);
}
/** Until a provider has an audited finalization contract, spoken final takes
 * must be the exact locally registered, quality-reviewed lip-sync result. */
export async function finalPreparationTakeHash(
  s: ProjectState,
  dir: string,
  shot: Shot,
): Promise<string | undefined> {
  if (!requiredPreparations(s, shot).includes("lip_sync")) return undefined;
  const record = latest(s, shot.id, "lip_sync");
  if (!record) throw Error("Resultado final de lip sync ausente.");
  const payload = z
    .object({ request: lipSyncRequestSchema, result: lipSyncResultSchema })
    .strict()
    .parse(
      parse(await readFile(await safePath(dir, record.artifact.path), "utf8")),
    );
  const output = record.dependencies.find(
    (a) => a.path === payload.result.output_take,
  );
  if (!output) throw Error("Resultado de lip sync não vinculado.");
  return output.sha256;
}
export function takePreparationFingerprint(
  s: ProjectState,
  shot: Shot,
): string | undefined {
  if (!requiredPreparations(s, shot).length) return undefined;
  return fingerprint(
    requiredPreparations(s, shot).map((step) => ({
      step,
      input: preparationInput(s, shot, step),
      record: latest(s, shot.id, step),
    })),
  );
}
function guardEdit(s: ProjectState): void {
  if (
    s.costs.some((a) =>
      ["reserved", "submitted", "unknown"].includes(a.status),
    ) ||
    hasPendingPreproductionDispatch(s)
  )
    throw Error("Reconcilie ações pagas antes de alterar preparação.");
}
function invalidate(
  s: ProjectState,
  shotIds: string[],
  from?: PreparationStep,
): void {
  for (const record of s.preparations ?? [])
    if (
      shotIds.includes(record.shotId) &&
      (!from || stepOrder(s).indexOf(record.step) >= stepOrder(s).indexOf(from))
    )
      record.invalidated = true;
  for (const shot of s.shots)
    if (shotIds.includes(shot.id)) delete shot.selected;
  for (const cost of s.costs)
    if (
      shotIds.includes(cost.shotId) &&
      ["quoted", "approved"].includes(cost.status)
    )
      cost.status = "cancelled";
  for (const stage of STAGES.slice(STAGES.indexOf("generation"))) {
    s.stages[stage] = { status: "pending", artifacts: [] };
    for (const task of s.tasks)
      if (task.stage === stage) task.status = "invalidated";
  }
}
async function artifactAt(
  dir: string,
  relative: string,
  executor: string,
): Promise<Artifact> {
  portableProjectPathSchema.parse(relative);
  if (
    relative.split("/").some((p) => p.startsWith(".")) ||
    ["project.yaml", "status.md", "selected.json"].includes(
      path.basename(relative),
    )
  )
    throw Error("Referência deve ser material, não estado/configuração.");
  const data = await readFile(await safePath(dir, relative));
  if (!data.length) throw Error("Referência vazia.");
  return {
    path: relative,
    sha256: hash(data),
    kind: "media",
    createdAt: now(),
    executor,
    demo: false,
  };
}
async function writeManifest(
  dir: string,
  relative: string,
  data: string | Buffer,
  executor: string,
): Promise<Artifact> {
  await mkdir(path.dirname(await safePath(dir, relative)), { recursive: true });
  await exclusiveWrite(await safePath(dir, relative), data);
  return {
    path: relative,
    sha256: hash(data),
    kind: "manifest",
    createdAt: now(),
    executor,
    demo: false,
  };
}
export async function registerPerson(
  store: Store,
  id: string,
  input: unknown,
  executor: string,
): Promise<void> {
  if (!executor.trim()) throw Error("Identifique o executor.");
  const profile = personSchema.parse(input);
  await store.transaction(id, async (s, dir) => {
    guardEdit(s);
    for (const folder of [
      "identity",
      "reference_photos",
      "reference_video",
      "wardrobe",
      "voice",
      "performance",
    ])
      await mkdir(await safePath(dir, `people/${profile.id}/${folder}`), {
        recursive: true,
      });
    const references = await Promise.all(
      [
        ...new Set([
          ...profile.identity_references,
          ...profile.voice_references,
          ...profile.wardrobe_references,
          ...profile.performance_references,
        ]),
      ].map((ref) => artifactAt(dir, ref, executor)),
    );
    const artifact = await writeManifest(
      dir,
      `people/${profile.id}/identity/profile_${randomUUID()}.yaml`,
      stringify(profile),
      executor,
    );
    const affected = s.shots
      .filter((x) => x.person_id === profile.id)
      .map((x) => x.id);
    cancelMutablePreproductionActions(s, profile.id);
    if (affected.length) invalidate(s, affected);
    s.people = [
      ...(s.people ?? []).filter((p) => p.profile.id !== profile.id),
      { profile, artifact, references },
    ];
    for (const shot of s.shots)
      if (shot.person_id === profile.id && profile.real_person)
        shot.real_person_identity = true;
    let reroute = false;
    for (const shot of s.shots.filter(
      (x) => affected.includes(x.id) && x.route,
    )) {
      const updated = await routeShot(s, shot);
      if (
        shot.route?.model !== updated.model ||
        JSON.stringify(shot.route?.features) !==
          JSON.stringify(updated.features)
      )
        reroute = true;
    }
    if (reroute) {
      s.stages.provider_selection = { status: "pending", artifacts: [] };
      for (const shot of s.shots) delete shot.route;
      for (const task of s.tasks)
        if (task.stage === "provider_selection") task.status = "invalidated";
    }
    event(s, "person_registered", profile.id);
  });
}
export async function registerVoiceProfile(
  store: Store,
  id: string,
  input: unknown,
  executor: string,
): Promise<void> {
  if (!executor.trim()) throw Error("Identifique o executor.");
  const profile = voiceProfileSchema.parse(input);
  await store.transaction(id, async (s, dir) => {
    guardEdit(s);
    if (!s.people?.some((p) => p.profile.id === profile.person_id))
      throw Error("Pessoa do perfil de voz não registrada.");
    const references = await Promise.all(
      profile.references.map((ref) => artifactAt(dir, ref, executor)),
    );
    const artifact = await writeManifest(
      dir,
      `people/${profile.person_id}/voice/profile_${randomUUID()}.yaml`,
      stringify(profile),
      executor,
    );
    const affected = s.shots
      .filter((x) => routingShot(s, x).voice_profile_id === profile.id)
      .map((x) => x.id);
    if (affected.length) invalidate(s, affected, "voice");
    s.voice_profiles = [
      ...(s.voice_profiles ?? []).filter((p) => p.profile.id !== profile.id),
      { profile, artifact, references },
    ];
    event(s, "voice_profile_registered", profile.id);
  });
}
const mediaEvidence = z
  .object({
    path: portableProjectPathSchema,
    person_id: z.string().optional(),
    voice_profile_id: z.string().optional(),
    performance_capture: z.boolean().optional(),
    direction: performanceSchema.optional(),
    quality_status: z.enum(["pending", "passed", "failed"]).optional(),
  })
  .strict();
/** Native speech has no performance video yet: only the written direction. */
const nativeDirection = z
  .object({
    person_id: z.string().optional(),
    direction: performanceSchema.optional(),
    notes: z.string().trim().min(10).max(4_000).optional(),
  })
  .strict()
  .refine((value) => value.direction || value.notes, {
    message: "Informe direction ou notes com a direção escrita.",
  });
export async function completePreparation(
  store: Store,
  id: string,
  shotId: string,
  step: PreparationStep,
  source: string,
  executor: string,
): Promise<void> {
  if (!executor.trim()) throw Error("Identifique o executor.");
  await store.transaction(id, async (s, dir) => {
    guardEdit(s);
    const shot = shotById(s, shotId);
    if (!requiredPreparations(s, shot).includes(step))
      throw Error("Etapa de preparação não requerida por este shot.");
    const issues = await preparationIssues(s, dir, shot, step);
    if (issues.length)
      throw Error(`Pré-requisitos pendentes: ${issues.join("; ")}`);
    const raw = await readFile(source),
      ext = path.extname(source).slice(1).toLowerCase();
    if (
      !raw.length ||
      ![
        "md",
        "txt",
        "json",
        "yaml",
        "yml",
        "png",
        "jpg",
        "jpeg",
        "webp",
      ].includes(ext)
    )
      throw Error("Artefato de preparação inválido.");
    const dependencies: Artifact[] = [];
    if (
      step === "text" &&
      shot.dialogue.trim() &&
      raw.toString().trim() !== shot.dialogue.trim()
    )
      throw Error("Texto deve coincidir exatamente com o diálogo do shot.");
    if (
      step === "visual_reference" &&
      !["png", "jpg", "jpeg", "webp"].includes(ext)
    )
      throw Error("Referência visual exige imagem local.");
    if (step === "identity") {
      const person = s.people?.find((p) => p.profile.id === shot.person_id);
      if (!person?.profile.identity_references.length)
        throw Error("Referências de identidade ausentes.");
      dependencies.push(person.artifact, ...person.references);
    }
    const native = usesNativeSpeech(s, routingShot(s, shot));
    if (step === "performance" && native) {
      const written = nativeDirection.parse(parse(raw.toString()));
      const personId = routingShot(s, shot).person_id;
      if (
        personId &&
        (written.person_id !== personId ||
          written.direction?.person_id !== personId)
      )
        throw Error("Direção de performance da pessoa é obrigatória.");
      if (written.direction?.shot_id && written.direction.shot_id !== shot.id)
        throw Error("Direção de performance pertence a outro shot.");
    } else if (["voice", "performance"].includes(step)) {
      const evidence = mediaEvidence.parse(parse(raw.toString()));
      if (evidence.quality_status && evidence.quality_status !== "passed")
        throw Error("Qualidade da preparação precisa estar passed.");
      const bound = routingShot(s, shot);
      if (bound.person_id && evidence.person_id !== bound.person_id)
        throw Error("Pessoa da performance diverge do shot.");
      if (
        step === "voice" &&
        bound.voice_profile_id &&
        evidence.voice_profile_id !== bound.voice_profile_id
      )
        throw Error("Perfil de voz diverge do shot.");
      const media = await artifactAt(dir, evidence.path, executor);
      if (step === "voice")
        await probeAudio(await safePath(dir, evidence.path));
      else await probe(await safePath(dir, evidence.path));
      if (
        step === "performance" &&
        inferShotFeatures(bound).performance_capture_required &&
        !evidence.performance_capture
      )
        throw Error("Performance capture requerida.");
      if (
        step === "performance" &&
        bound.person_id &&
        (!evidence.direction ||
          evidence.direction.person_id !== bound.person_id)
      )
        throw Error("Direção de performance da pessoa é obrigatória.");
      if (
        step === "performance" &&
        inferShotFeatures(bound).performance_capture_required &&
        !evidence.direction?.performance_capture.enabled
      )
        throw Error("Contrato de capture ausente.");
      if (step === "performance" && evidence.direction) {
        if (
          evidence.direction.shot_id &&
          evidence.direction.shot_id !== shot.id
        )
          throw Error("Direção de performance pertence a outro shot.");
        dependencies.push(
          ...(await Promise.all(
            evidence.direction.performance_capture.references.map((ref) =>
              artifactAt(dir, ref, executor),
            ),
          )),
        );
      }
      dependencies.push(media);
    }
    if (step === "lip_sync") {
      const evidence = z
        .object({ request: lipSyncRequestSchema, result: lipSyncResultSchema })
        .strict()
        .parse(parse(raw.toString()));
      const bound = routingShot(s, shot),
        { request, result } = evidence;
      if (
        request.language !== s.config.language ||
        result.quality.status !== "usable"
      )
        throw Error("Idioma ou qualidade do lip sync inválidos.");
      if (
        request.person_id !== result.person_id ||
        request.speaker_id !== result.speaker_id ||
        (bound.person_id && request.person_id !== bound.person_id)
      )
        throw Error("Identidade do lip sync diverge.");
      const voice = latest(s, shot.id, "voice"),
        performance = latest(s, shot.id, "performance");
      if (
        !voice?.dependencies.some((a) => a.path === request.audio) ||
        !performance?.dependencies.some((a) => a.path === request.input.path)
      )
        throw Error("Lip sync deve usar áudio e performance registrados.");
      await probeAudio(await safePath(dir, request.audio));
      await probe(await safePath(dir, result.output_take));
      dependencies.push(
        ...(await Promise.all(
          [request.audio, request.input.path, result.output_take].map((ref) =>
            artifactAt(dir, ref, executor),
          ),
        )),
      );
    }
    invalidate(s, [shot.id], step);
    const artifact = await writeManifest(
      dir,
      `shots/${shot.id}/preparation/${step}_${randomUUID()}.${ext}`,
      raw,
      executor,
    );
    artifact.kind =
      step === "visual_reference"
        ? "media"
        : ["text", "identity"].includes(step)
          ? "document"
          : "manifest";
    const record: PreparationRecord = {
      id: randomUUID(),
      shotId,
      step,
      artifact,
      dependencies,
      inputFingerprint: preparationInput(s, shot, step),
    };
    s.preparations ??= [];
    s.preparations.push(record);
    event(s, "preparation_completed", `${shotId}: ${step}`);
  });
}
export async function approvePreparation(
  store: Store,
  id: string,
  shotId: string,
  step: PreparationStep,
  by: string,
  reason: string,
): Promise<void> {
  if (!by.trim() || !reason.trim())
    throw Error("Aprovação exige responsável e motivo.");
  await store.transaction(id, async (s, dir) => {
    guardEdit(s);
    const shot = shotById(s, shotId),
      record = latest(s, shotId, step);
    if (!record || record.inputFingerprint !== preparationInput(s, shot, step))
      throw Error("Preparação ausente ou desatualizada.");
    for (const a of [record.artifact, ...record.dependencies])
      await checkFile(dir, a);
    const prerequisites = await preparationIssues(s, dir, shot, step);
    if (prerequisites.length) throw Error(prerequisites.join("; "));
    record.approval = {
      by,
      reason,
      at: now(),
      fingerprint: approvalDigest(record),
    };
    event(s, "preparation_approved", `${shotId}: ${step}; ${by}`);
  });
}
