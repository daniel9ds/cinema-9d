import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { stringify } from "yaml";
import {
  approvePayment,
  authorizeProductionCredits,
  authorizeProductionVariant,
  claimDispatch,
  productionCreditTotals,
  quoteAction,
  quoteCreditAction,
  reconcileProductionCredits,
  recordSubmission,
  reserveDispatch,
  variationUsage,
} from "../src/core/costs.js";
import {
  approvePreparation,
  completePreparation,
  registerPerson,
  registerVoiceProfile,
} from "../src/core/preparation.js";
import type {
  ProjectConfig,
  PreparationStep,
  Stage,
} from "../src/core/schema.js";
import { costTotals, hash, Store } from "../src/core/storage.js";
import { addTake, completeDocument } from "../src/core/workflow.js";
import { createSynthetic } from "../src/media/ffmpeg.js";
import { Director } from "../src/orchestrator/director.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-production-credits-"),
);
after(async () => await rm(root, { recursive: true, force: true }));

function config(name: string): ProjectConfig {
  return {
    name,
    active_director: "codex",
    client: "9D Studio",
    objective: "Validar produção falada voice-first",
    product: "Vídeo vertical",
    audience: "Teste isolado",
    duration: 10,
    formats: ["9:16"],
    platforms: ["local"],
    language: "pt-BR",
    dialogue: true,
    voiceover: false,
    characters: "Uma pessoa adulta",
    realImages: "Referências locais",
    realVideos: "Nenhum",
    visualIdentity: "Fixture",
    references: "Fixture",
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
    claude: { mode: "off", stages: [] },
    preparation: {
      gates: ["identity", "text", "voice", "performance", "lip_sync"],
      require_identity_approval: true,
      speech_order: "voice_first",
    },
    deliverables: ["MP4 H.264"],
    demo: false,
  };
}

async function put(dir: string, relative: string, data: string | Buffer) {
  const file = path.join(dir, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return file;
}

async function document(dir: string, stage: string) {
  return put(dir, `inputs/${stage}.md`, `# ${stage}\n\nFixture revisável.\n`);
}

async function fixture(name: string) {
  const directory = path.join(root, name);
  const store = new Store(path.join(directory, "projects"));
  const director = new Director(store);
  const id = await director.create(config(name));
  const projectDir = await store.dir(id);
  await completeDocument(
    store,
    id,
    "concept",
    await document(directory, "concept"),
    "test",
  );
  await completeDocument(
    store,
    id,
    "script",
    await document(directory, "script"),
    "test",
  );
  const shotlist = await put(
    directory,
    "inputs/shotlist.json",
    JSON.stringify({
      shots: [
        {
          id: "SHOT_001",
          duration: 10,
          prompt: "Pessoa fala para a câmera e encerra com a palma aberta",
          features: [
            "dialogue",
            "real_person_identity",
            "facial_performance",
            "lip_sync_critical",
            "reference_heavy",
          ],
          description: "Plano vertical contínuo",
          dialogue: "Teste de voz aprovado.",
          person_id: "PERSON_001",
          real_person_identity: true,
          voice_profile_id: "VOICE_PROFILE_001",
          performance_capture_required: false,
        },
      ],
    }),
  );
  await completeDocument(store, id, "shotlist", shotlist, "test");
  for (const stage of [
    "cinematography",
    "storyboard",
    "references",
    "characters",
    "voice",
  ] as Stage[])
    await completeDocument(
      store,
      id,
      stage,
      await document(directory, stage),
      "test",
    );

  const imagePaths: string[] = [];
  for (let index = 0; index < 8; index++) {
    const relative = `references/source_${index + 1}.png`;
    await put(projectDir, relative, Buffer.from(`fixture-image-${index + 1}`));
    imagePaths.push(relative);
  }
  const voiceRelative = "voice/approved.mp4";
  await createSynthetic(path.join(projectDir, voiceRelative), {
    duration: 10,
    width: 160,
    height: 90,
  });
  await registerPerson(
    store,
    id,
    {
      id: "PERSON_001",
      display_name: "Pessoa Fixture",
      real_person: true,
      identity_references: imagePaths,
      voice_references: [voiceRelative],
      wardrobe_references: [],
      performance_references: [],
      voice_profile_id: "VOICE_PROFILE_001",
      created_at: new Date().toISOString(),
      notes: "Consentimento fora da fixture de mídia.",
      continuity: {
        face: "constante",
        hair: "constante",
        beard: "sem barba",
        skin_tone: "constante",
        apparent_age: "adulto",
        proportions: "constantes",
        wardrobe: "camisa",
        accessories: "nenhum",
        makeup: "natural",
        voice: "perfil fixture",
        associated_setting: "externo",
        between_shots: "um plano",
      },
    },
    "test-continuity",
  );
  await registerVoiceProfile(
    store,
    id,
    {
      id: "VOICE_PROFILE_001",
      person_id: "PERSON_001",
      provider: "fixture",
      status: "ready",
      references: [voiceRelative],
      created_at: new Date().toISOString(),
    },
    "test-voice",
  );
  const approve = (step: PreparationStep) =>
    approvePreparation(
      store,
      id,
      "SHOT_001",
      step,
      "Humano",
      `${step} aprovado`,
    );
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "visual_reference",
    path.join(projectDir, imagePaths[0]!),
    "test",
  );
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "identity",
    await put(directory, "inputs/identity.md", "Identidade conferida."),
    "test",
  );
  await approve("identity");
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "text",
    await put(directory, "inputs/dialogue.txt", "Teste de voz aprovado."),
    "test",
  );
  await approve("text");
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "voice",
    await put(
      directory,
      "inputs/voice.yaml",
      stringify({
        path: voiceRelative,
        person_id: "PERSON_001",
        voice_profile_id: "VOICE_PROFILE_001",
        quality_status: "passed",
      }),
    ),
    "test",
  );
  await approve("voice");

  const direction = {
    person_id: "PERSON_001",
    shot_id: "SHOT_001",
    voice_performance: {
      timing: "dez segundos",
      pauses: "uma pausa",
      emotion: "confiante",
      breathing: "natural",
      intention: "explicar",
    },
    facial_performance: {
      expression: "segura",
      head_movement: "mínimo",
      eye_line: "câmera",
    },
    body_performance: {
      gestures: "palma aberta",
      posture: "ereta",
      movement: "caminha e para",
    },
    performance_capture: {
      enabled: false,
      audio_and_acting_together: false,
      references: [],
      notes: "Direção sem mocap.",
    },
    created_at: new Date().toISOString(),
  };
  const directionRelative = "voice/direction.json";
  await put(projectDir, directionRelative, JSON.stringify(direction));
  const roles = [
    "start_image",
    "end_image",
    ...Array(6).fill("image"),
    "audio",
  ] as const;
  const paths = [...imagePaths, voiceRelative];
  const binding = await Promise.all(
    paths.map(async (relative, index) => {
      const data = await import("node:fs/promises").then(({ readFile }) =>
        readFile(path.join(projectDir, relative)),
      );
      return {
        path: relative,
        sha256: hash(data),
        mediaId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        role: roles[index]!,
      };
    }),
  );
  const bindingRelative = "voice/assets.json";
  await put(projectDir, bindingRelative, JSON.stringify(binding));
  return {
    directory,
    projectDir,
    store,
    id,
    binding,
    bindingRelative,
    direction,
    directionRelative,
    voiceRelative,
    approve,
  };
}

test("credit scope dispatches one base and one conditional sync without converting credits to money", async () => {
  const f = await fixture("credits-full-cycle");
  const authorization = await authorizeProductionCredits(
    f.store,
    f.id,
    "SHOT_001",
    "Produtora",
    "Um vídeo-base e sync somente se o QC exigir",
    f.bindingRelative,
  );
  assert.equal(
    (await f.store.load(f.id)).shots[0]?.route?.model,
    "seedance_2_5",
  );
  const baseQuoteRelative = "voice/base-quote.json";
  await put(
    f.projectDir,
    baseQuoteRelative,
    JSON.stringify({
      provider: "higgsfield",
      operation: "performance_video",
      model: "seedance_2_5",
      duration_seconds: 10,
      resolution: "1080p",
      aspect_ratio: "9:16",
      count: 1,
      credits_exact: 120,
      observedAt: new Date().toISOString(),
      evidence: "Cotação fixture; nenhuma geração.",
    }),
  );
  const wrongBinding = f.binding.map((entry, index) =>
    index === 0
      ? {
          ...entry,
          mediaId: "20000000-0000-4000-8000-000000000001",
        }
      : entry,
  );
  await assert.rejects(
    quoteCreditAction(f.store, f.id, {
      shotId: "SHOT_001",
      operation: "performance_video",
      params: {
        model: "seedance_2_5",
        mode: "omni_reference",
        prompt: "Pessoa fala para a câmera.",
        duration: 10,
        resolution: "1080p",
        aspect_ratio: "9:16",
        count: 1,
        generate_audio: true,
        bitrate_mode: "standard",
        medias: wrongBinding.map(({ role, mediaId }) => ({
          role,
          value: mediaId,
        })),
      },
      sourceArtifacts: wrongBinding.map(
        ({ role, mediaId, path: sourcePath }) => ({
          role,
          remoteId: mediaId,
          path: sourcePath,
        }),
      ),
      quoteEvidencePath: baseQuoteRelative,
      directionPath: f.directionRelative,
    }),
    /mapa explicitamente aprovado/,
  );
  const base = await quoteCreditAction(f.store, f.id, {
    shotId: "SHOT_001",
    operation: "performance_video",
    params: {
      model: "seedance_2_5",
      mode: "omni_reference",
      prompt: "Pessoa fala para a câmera.",
      duration: 10,
      resolution: "1080p",
      aspect_ratio: "9:16",
      count: 1,
      generate_audio: true,
      bitrate_mode: "standard",
      medias: f.binding.map(({ role, mediaId }) => ({ role, value: mediaId })),
    },
    sourceArtifacts: f.binding.map(({ role, mediaId, path: sourcePath }) => ({
      role,
      remoteId: mediaId,
      path: sourcePath,
    })),
    quoteEvidencePath: baseQuoteRelative,
    directionPath: f.directionRelative,
  });
  const originalDirection = JSON.stringify(f.direction);
  await writeFile(
    path.join(f.projectDir, f.directionRelative),
    `${originalDirection}\n`,
  );
  await assert.rejects(
    approvePayment(f.store, f.id, base.id, "Produtora", "Base aprovada"),
    /alterad|invalidada/i,
  );
  await writeFile(
    path.join(f.projectDir, f.directionRelative),
    originalDirection,
  );
  await approvePayment(f.store, f.id, base.id, "Produtora", "Base aprovada");
  await writeFile(
    path.join(f.projectDir, f.directionRelative),
    `${originalDirection}\n`,
  );
  await assert.rejects(
    reserveDispatch(f.store, f.id, base.id),
    /alterad|invalidada/i,
  );
  await writeFile(
    path.join(f.projectDir, f.directionRelative),
    originalDirection,
  );
  const packet = await reserveDispatch(f.store, f.id, base.id);
  assert.equal((packet as { approvedCredits?: number }).approvedCredits, 120);
  await writeFile(
    path.join(f.projectDir, f.binding[0]!.path),
    "fonte alterada",
  );
  await assert.rejects(claimDispatch(f.store, f.id, base.id), /alterad/i);
  await writeFile(
    path.join(f.projectDir, f.binding[0]!.path),
    Buffer.from("fixture-image-1"),
  );
  await claimDispatch(f.store, f.id, base.id);
  await assert.rejects(
    reserveDispatch(f.store, f.id, base.id),
    /repetido|reivindicado|válida/i,
  );
  await recordSubmission(f.store, f.id, base.id, "base-job");
  const baseOutput = "shots/SHOT_001/base-output.mp4";
  await createSynthetic(path.join(f.projectDir, baseOutput), {
    duration: 10,
    width: 1080,
    height: 1920,
  });
  const baseReceipt = "voice/base-reconcile.json";
  await put(
    f.projectDir,
    baseReceipt,
    JSON.stringify({
      actionId: base.id,
      provider: "higgsfield",
      operation: "performance_video",
      outcome: "completed",
      actualCredits: 120,
      jobId: "base-job",
      note: "Job concluído.",
      evidence: "Saída baixada e conferida.",
    }),
  );
  await reconcileProductionCredits(
    f.store,
    f.id,
    base.id,
    120,
    baseReceipt,
    baseOutput,
    "base-job",
  );
  await assert.rejects(
    quoteCreditAction(f.store, f.id, {
      shotId: "SHOT_001",
      operation: "performance_video",
      params: { ...base.params },
      sourceArtifacts: f.binding.map(({ role, mediaId, path: sourcePath }) => ({
        role,
        remoteId: mediaId,
        path: sourcePath,
      })),
      quoteEvidencePath: baseQuoteRelative,
      directionPath: f.directionRelative,
    }),
    /tentativa consumida/,
  );

  const performanceManifest = await put(
    f.directory,
    "inputs/performance.yaml",
    stringify({
      path: baseOutput,
      person_id: "PERSON_001",
      performance_capture: false,
      direction: f.direction,
      quality_status: "passed",
    }),
  );
  await completePreparation(
    f.store,
    f.id,
    "SHOT_001",
    "performance",
    performanceManifest,
    "test",
  );
  await f.approve("performance");
  const conditionRelative = "qc/lipsync-needed.json";
  await put(
    f.projectDir,
    conditionRelative,
    JSON.stringify({
      shotId: "SHOT_001",
      performanceActionId: base.id,
      needs_lip_sync: true,
      reviewer: "Diretor técnico",
      reason: "Movimento labial requer correção.",
      reviewedAt: new Date().toISOString(),
    }),
  );
  const conformedOutput = "shots/SHOT_001/base_sync_input_v001.mp4";
  await createSynthetic(path.join(f.projectDir, conformedOutput), {
    duration: 10,
    width: 1080,
    height: 1920,
    label: "240-frame-conform",
  });
  const baseBytes = await import("node:fs/promises").then(({ readFile }) =>
    readFile(path.join(f.projectDir, baseOutput)),
  );
  const conformedBytes = await import("node:fs/promises").then(({ readFile }) =>
    readFile(path.join(f.projectDir, conformedOutput)),
  );
  const derivationPath = "voice/base-sync-derivation.json";
  await put(
    f.projectDir,
    derivationPath,
    JSON.stringify({
      kind: "h264_240_frame_conform",
      source: { path: baseOutput, sha256: hash(baseBytes) },
      output: { path: conformedOutput, sha256: hash(conformedBytes) },
      frames: 240,
      fps: 24,
      duration_seconds: 10,
      video_codec: "h264",
      retimed: false,
    }),
  );
  const webQuotePath = "voice/sync-web-quote.json";
  await put(
    f.projectDir,
    webQuotePath,
    JSON.stringify({
      provider: "higgsfield",
      transport: "web",
      operation: "lip_sync",
      model: "sync_3",
      duration_seconds: 10,
      credits_exact: 30,
      observedAt: new Date().toISOString(),
      evidence: "Lip Sync Studio oficial exibiu Generate ~30.",
    }),
  );
  const webSources = [
    {
      role: "video" as const,
      remoteId: "30000000-0000-4000-8000-000000000001",
      path: conformedOutput,
    },
    {
      role: "audio" as const,
      remoteId: "30000000-0000-4000-8000-000000000002",
      path: f.voiceRelative,
    },
  ];
  const webSync = await quoteCreditAction(f.store, f.id, {
    scopeId: authorization.scopeId,
    shotId: "SHOT_001",
    operation: "lip_sync",
    transport: "web",
    params: {
      model: "sync_3",
      temperature: 0.5,
      activeSpeaker: false,
      occlusionDetection: false,
      medias: webSources.map(({ role, remoteId }) => ({
        role,
        value: remoteId,
      })),
    },
    sourceArtifacts: webSources,
    quoteEvidencePath: webQuotePath,
    conditionPath: conditionRelative,
    performanceActionId: base.id,
    derivationPath,
    quotedCredits: 30,
  });
  await approvePayment(
    f.store,
    f.id,
    webSync.id,
    "Produtora",
    "Fallback web revisado",
  );
  const webPacket = await reserveDispatch(f.store, f.id, webSync.id);
  assert.equal(webPacket.tool, "higgsfield_lipsync_studio_web");
  assert.equal((webPacket as { approvedCredits?: number }).approvedCredits, 30);
  const webNotSubmitted = "voice/sync-web-not-submitted.json";
  await put(
    f.projectDir,
    webNotSubmitted,
    JSON.stringify({
      actionId: webSync.id,
      provider: "higgsfield",
      operation: "lip_sync",
      outcome: "not_submitted",
      actualCredits: 0,
      note: "Teste estrutural; nenhuma submissão web.",
      evidence: "Reserva encerrada antes do claim.",
    }),
  );
  await reconcileProductionCredits(
    f.store,
    f.id,
    webSync.id,
    0,
    webNotSubmitted,
  );
  const syncQuoteRelative = "voice/sync-quote.json";
  await put(
    f.projectDir,
    syncQuoteRelative,
    JSON.stringify({
      provider: "higgsfield",
      operation: "lip_sync",
      model: "sync_so",
      duration_seconds: 10,
      count: 1,
      sync_mode: "silence",
      credits_exact: 36,
      observedAt: new Date().toISOString(),
      evidence: "Cotação fixture; nenhuma geração.",
    }),
  );
  const state = await f.store.load(f.id);
  const baseArtifact = state.costs.find((entry) => entry.id === base.id);
  assert.ok(
    baseArtifact &&
      "outputArtifact" in baseArtifact &&
      baseArtifact.outputArtifact,
  );
  const audioData = await import("node:fs/promises").then(({ readFile }) =>
    readFile(path.join(f.projectDir, f.voiceRelative)),
  );
  const syncSources = [
    {
      role: "video" as const,
      remoteId: "10000000-0000-4000-8000-000000000001",
      path: baseOutput,
    },
    {
      role: "audio" as const,
      remoteId: "10000000-0000-4000-8000-000000000002",
      path: f.voiceRelative,
    },
  ];
  assert.ok(audioData.length > 0);
  const sync = await quoteCreditAction(f.store, f.id, {
    shotId: "SHOT_001",
    operation: "lip_sync",
    params: {
      model: "sync_so",
      count: 1,
      sync_mode: "silence",
      medias: syncSources.map(({ role, remoteId }) => ({
        role,
        value: remoteId,
      })) as [
        { role: "video"; value: string },
        { role: "audio"; value: string },
      ],
    },
    sourceArtifacts: syncSources,
    quoteEvidencePath: syncQuoteRelative,
    conditionPath: conditionRelative,
    performanceActionId: base.id,
  });
  await approvePayment(
    f.store,
    f.id,
    sync.id,
    "Produtora",
    "Sync condicional aprovado",
  );
  await reserveDispatch(f.store, f.id, sync.id);
  await claimDispatch(f.store, f.id, sync.id);
  await recordSubmission(f.store, f.id, sync.id, "sync-job");
  const syncOutput = "shots/SHOT_001/sync-output.mp4";
  await createSynthetic(path.join(f.projectDir, syncOutput), {
    duration: 10,
    width: 1080,
    height: 1920,
    label: "sync",
  });
  const syncReceipt = "voice/sync-reconcile.json";
  await put(
    f.projectDir,
    syncReceipt,
    JSON.stringify({
      actionId: sync.id,
      provider: "higgsfield",
      operation: "lip_sync",
      outcome: "completed",
      actualCredits: 36,
      jobId: "sync-job",
      note: "Job concluído.",
      evidence: "Saída sincronizada conferida.",
    }),
  );
  await reconcileProductionCredits(
    f.store,
    f.id,
    sync.id,
    36,
    syncReceipt,
    syncOutput,
    "sync-job",
  );
  await completePreparation(
    f.store,
    f.id,
    "SHOT_001",
    "lip_sync",
    await put(
      f.directory,
      "inputs/lip-sync.yaml",
      stringify({
        request: {
          input: { type: "video", path: baseOutput },
          audio: f.voiceRelative,
          language: "pt-BR",
          person_id: "PERSON_001",
          priority: "quality",
        },
        result: {
          provider: "higgsfield",
          person_id: "PERSON_001",
          output_take: syncOutput,
          provider_job_id: "sync-job",
          quality: {
            status: "usable",
            score: 0.9,
            notes: ["Fixture técnica"],
          },
        },
      }),
    ),
    "test",
  );
  await f.approve("lip_sync");
  await assert.rejects(
    quoteAction(f.store, f.id, {
      shotId: "SHOT_001",
      params: {
        model: "seedance_2_0",
        prompt: "fixture",
        duration: 10,
        aspect_ratio: "9:16",
        count: 1,
      },
      amountMinor: 1,
      credits: 1,
      currency: "BRL",
    }),
    /não permite ações pagas/,
  );
  assert.deepEqual(productionCreditTotals(await f.store.load(f.id)), {
    unit: "credits",
    authorized: 156,
    settled: 156,
    reserved: 0,
    available: 0,
    attemptsConsumed: { performance_video: 1, lip_sync: 1 },
  });
  assert.deepEqual(costTotals(await f.store.load(f.id)), {
    spent: 0,
    reserved: 0,
    available: 0,
  });
  assert.equal(authorization.maxCredits, 156);
  assert.equal(variationUsage(await f.store.load(f.id), "SHOT_001"), 1);
  await assert.rejects(
    addTake(f.store, f.id, "SHOT_001", path.join(f.projectDir, baseOutput), {
      source: "higgsfield",
      jobId: "sync-job",
    }),
    /saída conciliada/,
  );
  await addTake(
    f.store,
    f.id,
    "SHOT_001",
    path.join(f.projectDir, syncOutput),
    {
      source: "higgsfield",
      jobId: "sync-job",
      select: true,
      reason: "Saída sincronizada e conciliada",
    },
  );
  assert.equal(variationUsage(await f.store.load(f.id), "SHOT_001"), 1);
});

test("a settled legacy base can authorize one isolated 120-credit start-pose variant", async () => {
  const f = await fixture("credits-versioned-variant");
  const original = await authorizeProductionCredits(
    f.store,
    f.id,
    "SHOT_001",
    "Produtora",
    "Base original e sync condicional",
    f.bindingRelative,
  );
  const quotePath = "voice/base-variant-quote.json";
  await put(
    f.projectDir,
    quotePath,
    JSON.stringify({
      provider: "higgsfield",
      operation: "performance_video",
      model: "seedance_2_5",
      duration_seconds: 10,
      resolution: "1080p",
      aspect_ratio: "9:16",
      count: 1,
      credits_exact: 120,
      observedAt: new Date().toISOString(),
      evidence: "Cotação fixture; nenhuma geração.",
    }),
  );
  const sourceInput = (binding: typeof f.binding) =>
    binding.map(({ role, mediaId, path: sourcePath }) => ({
      role,
      remoteId: mediaId,
      path: sourcePath,
    }));
  const params = (binding: typeof f.binding) => ({
    model: "seedance_2_5",
    mode: "omni_reference",
    prompt: "Pessoa fala para a câmera.",
    duration: 10,
    resolution: "1080p",
    aspect_ratio: "9:16",
    count: 1,
    generate_audio: true,
    bitrate_mode: "standard",
    medias: binding.map(({ role, mediaId }) => ({ role, value: mediaId })),
  });
  const base = await quoteCreditAction(f.store, f.id, {
    shotId: "SHOT_001",
    operation: "performance_video",
    params: params(f.binding),
    sourceArtifacts: sourceInput(f.binding),
    quoteEvidencePath: quotePath,
    directionPath: f.directionRelative,
  });
  await approvePayment(f.store, f.id, base.id, "Produtora", "Base aprovada");
  await reserveDispatch(f.store, f.id, base.id);
  await claimDispatch(f.store, f.id, base.id);
  await recordSubmission(f.store, f.id, base.id, "legacy-base-job");
  const baseOutput = "shots/SHOT_001/versioned-base.mp4";
  await createSynthetic(path.join(f.projectDir, baseOutput), {
    duration: 10,
    width: 1080,
    height: 1920,
  });
  const receipt = "voice/versioned-base-reconcile.json";
  await put(
    f.projectDir,
    receipt,
    JSON.stringify({
      actionId: base.id,
      provider: "higgsfield",
      operation: "performance_video",
      outcome: "completed",
      actualCredits: 120,
      jobId: "legacy-base-job",
      note: "Job concluído.",
      evidence: "Saída conferida.",
    }),
  );
  await reconcileProductionCredits(
    f.store,
    f.id,
    base.id,
    120,
    receipt,
    baseOutput,
    "legacy-base-job",
  );

  const variantBinding = f.binding.map((entry, index) => ({
    ...entry,
    role: index === 0 ? "start_image" : index === 8 ? "audio" : "image",
  })) as typeof f.binding;
  const variantBindingPath = "voice/variant-assets.json";
  await put(f.projectDir, variantBindingPath, JSON.stringify(variantBinding));
  const variant = await authorizeProductionVariant(f.store, f.id, {
    shotId: "SHOT_001",
    variantId: "variant-02",
    by: "Produtora",
    reason: "Segunda interpretação aprovada sem sync",
    sourceBindingPath: variantBindingPath,
  });
  assert.equal(variant.maxCredits, 120);
  assert.equal(variant.lipSyncAuthorized, false);
  assert.equal(
    (await f.store.load(f.id)).scopedProductionAuthorization?.scopeId,
    original.scopeId,
  );

  const variantAction = await quoteCreditAction(f.store, f.id, {
    scopeId: variant.scopeId,
    shotId: "SHOT_001",
    operation: "performance_video",
    params: params(variantBinding),
    sourceArtifacts: sourceInput(variantBinding),
    quoteEvidencePath: quotePath,
    directionPath: f.directionRelative,
  });
  await approvePayment(
    f.store,
    f.id,
    variantAction.id,
    "Produtora",
    "Variante aprovada",
  );
  await reserveDispatch(f.store, f.id, variantAction.id);
  await claimDispatch(f.store, f.id, variantAction.id);
  await recordSubmission(f.store, f.id, variantAction.id, "variant-job");
  const variantOutput = "shots/SHOT_001/versioned-variant.mp4";
  await createSynthetic(path.join(f.projectDir, variantOutput), {
    duration: 10,
    width: 1080,
    height: 1920,
    label: "variant",
  });
  const variantReceipt = "voice/versioned-variant-reconcile.json";
  await put(
    f.projectDir,
    variantReceipt,
    JSON.stringify({
      actionId: variantAction.id,
      provider: "higgsfield",
      operation: "performance_video",
      outcome: "completed",
      actualCredits: 120,
      jobId: "variant-job",
      note: "Variante concluída.",
      evidence: "Saída conferida.",
    }),
  );
  await reconcileProductionCredits(
    f.store,
    f.id,
    variantAction.id,
    120,
    variantReceipt,
    variantOutput,
    "variant-job",
  );
  await assert.rejects(
    addTake(f.store, f.id, "SHOT_001", path.join(f.projectDir, variantOutput), {
      source: "higgsfield",
      jobId: "variant-job",
      productionActionId: variantAction.id,
      select: true,
      reason: "Não deve selecionar antes do QC",
    }),
    /sem seleção.*QC.*preparação/i,
  );
  await addTake(
    f.store,
    f.id,
    "SHOT_001",
    path.join(f.projectDir, variantOutput),
    {
      source: "higgsfield",
      jobId: "variant-job",
      productionActionId: variantAction.id,
    },
  );
  const importedVariant = (await f.store.load(f.id)).shots[0]!.takes.find(
    (take) => take.jobId === "variant-job",
  );
  assert.ok(importedVariant);
  assert.equal(importedVariant.preparationFingerprint, undefined);
  assert.deepEqual(productionCreditTotals(await f.store.load(f.id)), {
    unit: "credits",
    authorized: 276,
    settled: 240,
    reserved: 0,
    available: 36,
    attemptsConsumed: { performance_video: 2, lip_sync: 0 },
  });
  assert.deepEqual(costTotals(await f.store.load(f.id)), {
    spent: 0,
    reserved: 0,
    available: 0,
  });
  await assert.rejects(
    quoteCreditAction(f.store, f.id, {
      scopeId: variant.scopeId,
      shotId: "SHOT_001",
      operation: "lip_sync",
      params: {},
      sourceArtifacts: [],
      quoteEvidencePath: quotePath,
      conditionPath: quotePath,
      performanceActionId: variantAction.id,
    }),
    /não foi autorizado/,
  );
});
