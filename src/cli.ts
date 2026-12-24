#!/usr/bin/env node
import { z } from "zod";
import { completeReview, waiveReview } from "./core/reviews.js";
import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { Store, costTotals, safePath } from "./core/storage.js";
import { Director } from "./orchestrator/director.js";
import { interactiveWizard, moneyToMinor } from "./wizard.js";
import { stageId, PREPARATION_STEPS } from "./core/schema.js";
import {
  completeDocument,
  approve,
  revise,
  addTake,
  selectTake,
  setCover,
  trimTake,
  setShotOptions,
} from "./core/workflow.js";
import {
  quoteAction,
  approvePayment,
  claimDispatch,
  reserveDispatch,
  recordSubmission,
  reconcile,
  reconcileProductionCredits,
  cancelQuote,
  authorizeProductionCredits,
  authorizeProductionVariant,
  productionCreditTotals,
  quoteCreditAction,
} from "./core/costs.js";
import { available, probe, cut, proxy, transcode } from "./media/ffmpeg.js";
import { loadLocalEnvironment } from "./core/environment.js";
import { HiggsfieldApiProvider } from "./providers/higgsfield-api.js";
import {
  costReport,
  overviewReport,
  preflightReport,
} from "./core/operations-report.js";
import { checkShotReview } from "./core/shot-review.js";

import {
  registerPerson,
  registerVoiceProfile,
  completePreparation,
  approvePreparation,
  preparationIssues,
  routeShot,
} from "./core/preparation.js";
import {
  approvePreproductionPayment,
  authorizeVoiceClone,
  cancelVoiceCloneQuote,
  claimVoiceClone,
  preproductionCreditTotals,
  quoteVoiceClone,
  reconcileVoiceClone,
  recordVoiceCloneSubmission,
  reserveVoiceClone,
} from "./core/preproduction-costs.js";
import {
  approveVoicePreview,
  authorizeVoicePreview,
  claimVoicePreview,
  quoteVoicePreview,
  reconcileVoicePreview,
  recordVoicePreviewSubmission,
  reserveVoicePreview,
  voicePreviewTotals,
} from "./core/voice-preview-costs.js";

const directorHostSchema = z.enum(["codex", "claude", "manual"]);
const directorIdentitySchema = z.object({
  director: directorHostSchema,
  session: z.uuid(),
});

const help = `CINEMA 9D AI STUDIO — CLI local V1.0.2

npm run cinema -- new [--from examples/new-project.yaml]
npm run cinema -- director-open PROJETO --director codex|claude|manual
npm run cinema -- director-close PROJETO --director HOST --session UUID
npm run cinema -- explain-route PROJETO SHOT_001
npm run cinema -- register-person PROJETO --file person.yaml --executor HOST
npm run cinema -- register-voice-profile PROJETO --file voice-profile.yaml --executor HOST
npm run cinema -- complete-preparation PROJETO SHOT_001 ETAPA --file ARQUIVO --executor HOST
npm run cinema -- approve-preparation PROJETO SHOT_001 ETAPA --by NOME --reason MOTIVO
npm run cinema -- status PROJETO
npm run cinema -- overview PROJETO
npm run cinema -- cost-report PROJETO
npm run cinema -- preflight PROJETO [SHOT_ID]
npm run cinema -- check-review PROJETO SHOT_ID --file qc/review.yaml
npm run cinema -- resume PROJETO
npm run cinema -- "continue o projeto PROJETO"
npm run cinema -- complete PROJETO ETAPA --file resultado.md --executor codex
npm run cinema -- approve PROJETO ETAPA --by NOME --reason MOTIVO
npm run cinema -- complete-review PROJETO ETAPA --file review.md --executor claude
npm run cinema -- waive-review PROJETO ETAPA --by NOME --reason MOTIVO
npm run cinema -- revise PROJETO ETAPA --reason MOTIVO
npm run cinema -- take PROJETO SHOT_001 --file /caminho/take.mp4 --select
npm run cinema -- select PROJETO SHOT_001 v001.mp4 --by NOME --reason MOTIVO [--review qc/review.yaml]
npm run cinema -- trim-take PROJETO SHOT_001 v001.mp4 [--start 0]
npm run cinema -- set-cover PROJETO --format 9:16 --file capa.png --by NOME --reason MOTIVO
npm run cinema -- shot-options PROJETO SHOT_001 --upscale true --premium-qc false
npm run cinema -- costs PROJETO
npm run cinema -- production-authorize PROJETO SHOT_001 --source-binding MAPA_JSON --by NOME --reason MOTIVO
npm run cinema -- production-authorize-variant PROJETO SHOT_001 --variant ID --source-binding MAPA_JSON --by NOME --reason MOTIVO
npm run cinema -- production-quote PROJETO SHOT_001 --operation performance_video|lip_sync --file PARAMS_JSON --source-binding MAPA_JSON --quote-evidence EVIDENCIA_JSON [--scope UUID] [--transport web --derivation MANIFESTO_JSON --credits N] [--direction PLANO_JSON] [--condition QC_JSON --performance-action ACTION_ID]
npm run cinema -- preproduction-authorize PROJETO --by NOME --reason MOTIVO
npm run cinema -- preproduction-quote PROJETO PERSON_ID --name NOME --input AUDIO [--input AUDIO_2] --consent ARQUIVO --quote-evidence ARQUIVO --credits 40
npm run cinema -- approve-payment-preproduction PROJETO ACTION_ID --by NOME --reason MOTIVO
npm run cinema -- preproduction-reserve PROJETO ACTION_ID
npm run cinema -- preproduction-claim PROJETO ACTION_ID
npm run cinema -- preproduction-submitted PROJETO ACTION_ID --voice-id ID
npm run cinema -- preproduction-reconcile PROJETO ACTION_ID --actual-credits N --file EVIDENCIA [--voice-id ID]
npm run cinema -- preproduction-cancel PROJETO ACTION_ID
npm run cinema -- voice-preview-authorize PROJETO --by NOME --reason MOTIVO
npm run cinema -- voice-preview-quote PROJETO PERSON_ID --file ENTRADA_JSON --quote-evidence EVIDENCIA_JSON --millicredits 600
npm run cinema -- voice-preview-approve PROJETO ACTION_ID --by NOME --reason MOTIVO
npm run cinema -- voice-preview-reserve PROJETO ACTION_ID
npm run cinema -- voice-preview-claim PROJETO ACTION_ID
npm run cinema -- voice-preview-submitted PROJETO ACTION_ID --job ID
npm run cinema -- voice-preview-reconcile PROJETO ACTION_ID --actual-millicredits 600 --file EVIDENCIA_JSON --output AUDIO [--job ID]
npm run cinema -- quote PROJETO SHOT_001 --file params.json --amount 5.00 --credits 10 --currency BRL [--voice-media UUID]
npm run cinema -- approve-payment PROJETO ACTION_ID --by NOME --reason MOTIVO
npm run cinema -- dispatch-packet PROJETO ACTION_ID
npm run cinema -- claim-dispatch PROJETO ACTION_ID
npm run cinema -- submitted PROJETO ACTION_ID [--job JOB_ID]
npm run cinema -- reconcile PROJETO ACTION_ID --amount 5.00 --reason EVIDENCIA [--job JOB_ID]
npm run cinema -- reconcile-credits PROJETO ACTION_ID --actual-credits N --file EVIDENCIA_JSON [--output VIDEO] [--job JOB_ID]
npm run cinema -- cancel-quote PROJETO ACTION_ID
npm run cinema -- checkpoint PROJETO
npm run cinema -- recover-lock PROJETO
npm run cinema -- doctor | list | agents
npm run cinema -- media probe --file VIDEO
npm run cinema -- media cut --file VIDEO --output NOVO --start 0 --duration 3
npm run cinema -- media proxy --file VIDEO --output NOVO
npm run cinema -- media transcode --file VIDEO --output NOVO --width 1280 --height 720

--root DIR escolhe a raiz de produções. Custos monetários têm até duas casas decimais.
As aprovações representam decisões humanas explícitas; Automático nunca autoriza custos.
Escritas e resume exigem --director HOST --session UUID ou CINEMA_DIRECTOR/CINEMA_DIRECTOR_SESSION.
O despacho real do MCP é realizado pelo host ativo, usando a ponte documentada.
`;
const startHelp = `CINEMA 9D AI STUDIO — início rápido

npm start -- [--name NOME] [--director codex|claude|manual] [--duration SEGUNDOS]
npm start -- --from ARQUIVO [--name NOME] [--director HOST] [--duration SEGUNDOS]

As opções preenchem o wizard sem pular o briefing, Human Gates ou controles de custo.
Sem terminal interativo, use --from ARQUIVO.
`;
async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string" },
      director: { type: "string" },
      session: { type: "string" },
      from: { type: "string" },
      file: { type: "string" },
      executor: { type: "string" },
      by: { type: "string" },
      reason: { type: "string" },
      select: { type: "boolean" },
      review: { type: "string" },
      "voice-media": { type: "string" },
      format: { type: "string" },
      job: { type: "string" },
      amount: { type: "string" },
      credits: { type: "string" },
      name: { type: "string" },
      input: { type: "string", multiple: true },
      consent: { type: "string" },
      "quote-evidence": { type: "string" },
      "source-binding": { type: "string" },
      operation: { type: "string" },
      transport: { type: "string" },
      derivation: { type: "string" },
      scope: { type: "string" },
      variant: { type: "string" },
      direction: { type: "string" },
      condition: { type: "string" },
      "performance-action": { type: "string" },
      "actual-credits": { type: "string" },
      millicredits: { type: "string" },
      "actual-millicredits": { type: "string" },
      "voice-id": { type: "string" },
      currency: { type: "string" },
      output: { type: "string" },
      start: { type: "string" },
      duration: { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      upscale: { type: "string" },
      "premium-qc": { type: "string" },
      relight: { type: "string" },
      "auto-regenerate": { type: "string" },
      help: { type: "boolean" },
    },
  });
  let [command, id, arg, take] = positionals;
  const startedWithNpmStart = process.env.npm_lifecycle_event === "start";
  const phrase = positionals.join(" ").match(/^continue o projeto\s+(.+)$/i);
  if (phrase) {
    command = "resume";
    id = phrase[1];
  }
  command = command?.replace(/^\//, "");
  if (
    !["cost-report", "preflight", "overview", "check-review"].includes(
      command ?? "",
    )
  )
    await loadLocalEnvironment();
  const req = (key: keyof typeof values): string => {
    const v = values[key];
    if (typeof v !== "string" || !v.trim()) throw Error(`Informe --${key}.`);
    return v;
  };
  const reqMany = (key: keyof typeof values): string[] => {
    const value = values[key];
    if (!Array.isArray(value) || value.some((entry) => !entry.trim()))
      throw Error(`Informe --${key}.`);
    return value;
  };
  const host = values.director ?? process.env.CINEMA_DIRECTOR;
  const session = values.session ?? process.env.CINEMA_DIRECTOR_SESSION;
  const requestedDirector =
    host === undefined ? undefined : directorHostSchema.parse(host);
  const identity = session
    ? directorIdentitySchema.parse({ director: requestedDirector, session })
    : undefined;
  const store = new Store(
      values.root,
      command === "director-open" ? undefined : identity,
    ),
    director = new Director(store);
  const print = (x: unknown) =>
    console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
  if (!command || values.help || command === "help") {
    print(startedWithNpmStart ? startHelp : help);
    return;
  }
  if (command === "new") {
    const duration =
      values.duration === undefined ? undefined : Number(values.duration);
    if (
      duration !== undefined &&
      (!Number.isFinite(duration) || duration <= 0 || duration > 3600)
    )
      throw Error("Informe --duration entre 0 e 3600 segundos.");
    const name = values.name;
    if (name !== undefined && (!name.trim() || name.length > 100))
      throw Error("Informe --name válido com até 100 caracteres.");
    const prefill = {
      name,
      active_director: requestedDirector,
      duration,
    };
    let input: unknown;
    if (values.from) {
      input = parse(await readFile(values.from, "utf8"));
      if (!input || typeof input !== "object" || Array.isArray(input))
        throw Error("Arquivo --from deve conter um projeto YAML válido.");
      if (name !== undefined) Object.assign(input, { name });
      if (requestedDirector !== undefined)
        Object.assign(input, { active_director: requestedDirector });
      if (duration !== undefined) Object.assign(input, { duration });
    } else {
      if (!process.stdin.isTTY)
        throw Error(
          "O wizard interativo exige um terminal. Em execução não interativa, use --from ARQUIVO.",
        );
      input = await interactiveWizard(prefill);
    }
    const created = await director.create(input);
    print({
      project: created,
      directory: await store.dir(created),
      identity: store.getIdentity(created),
      next: `npm run cinema -- resume ${created} --director ${store.getIdentity(created)!.director} --session ${store.getIdentity(created)!.session}`,
    });
    return;
  }
  if (command === "list") {
    print(await store.list());
    return;
  }
  if (command === "agents") {
    const { AGENT_FOR } = await import("./core/schema.js");
    print([...new Set(Object.values(AGENT_FOR))]);
    return;
  }
  if (command === "doctor") {
    let ffmpeg;
    try {
      ffmpeg = await available();
    } catch (e) {
      ffmpeg = {
        error: (e as Error).message,
        installProposal:
          "Instale FFmpeg pelo gerenciador local de sua preferência; nenhuma instalação automática foi executada.",
      };
    }
    print({
      system: "CINEMA 9D AI STUDIO",
      node: process.version,
      ffmpeg,
      projectsRoot: store.root,
      higgsfield: {
        access: "Active host runtime MCP bridge",
        terminalConnection: false,
        detectionEvidence: "docs/ENVIRONMENT.md",
        note: "O terminal não herda o MCP. O host com MCP disponível fornece o transporte. doctor não gera nem cobra.",
      },
      higgsfieldApi: new HiggsfieldApiProvider().detect(),
      nativeAgents:
        "Subagentes nativos quando expostos pelo host ativo; CLI gera pacotes.",
      directors: ["codex", "claude", "manual"],
      concurrentDirectors: false,
    });
    return;
  }
  if (command === "media") {
    const file = req("file");
    if (id === "probe") print(await probe(file));
    else if (id === "cut")
      await cut(file, req("output"), {
        start: Number(req("start")),
        duration: Number(req("duration")),
      });
    else if (id === "proxy") await proxy(file, req("output"));
    else if (id === "transcode")
      await transcode(file, req("output"), {
        width: values.width ? Number(values.width) : undefined,
        height: values.height ? Number(values.height) : undefined,
      });
    else throw Error("Operação de mídia desconhecida.");
    return;
  }
  if (!id) throw Error("Informe o projeto.");
  switch (command) {
    case "explain-route": {
      const state = await store.load(id),
        shot = state.shots.find((s) => s.id === arg);
      if (!shot)
        throw Error("Shot não encontrado; registre a decupagem primeiro.");
      const route = await routeShot(state, shot);
      const pending = await preparationIssues(state, await store.dir(id), shot);
      print(
        `Shot: ${shot.id}\n\nCaracterísticas:\n${route.features.map((x) => `- ${x}`).join("\n")}\n\nPré-requisitos:\n${route.prerequisites.map((x) => `- ${x}`).join("\n")}\n\nPendências locais:\n${pending.length ? pending.map((x) => `- ${x}`).join("\n") : "Nenhuma preparação local pendente; custo e gates continuam obrigatórios."}\n\nEscolha atual:\nprovider: ${route.provider}\nmodel: ${route.model}\nreason: ${route.reason}\nscore: ${route.score}\nfallback: ${route.fallback}\nconfidence: ${route.confidence} (heurística de política, não garantia de qualidade)\nperformance_capture_required: ${route.performance_capture_required}\n\nAlternativas:\n${route.alternatives.map((x, i) => `${i + 1}. ${x.provider}/${x.model}: ${x.reason}`).join("\n")}\n\nDiagnóstico:\n${route.diagnostics.join("\n")}\nSomente diagnóstico; nenhuma rota persistida ou geração executada.`,
      );
      break;
    }
    case "register-person":
      await registerPerson(
        store,
        id,
        parse(await readFile(req("file"), "utf8")),
        req("executor"),
      );
      print(
        "Identidade registrada localmente; nenhuma captura automática ou upload.",
      );
      break;
    case "register-voice-profile":
      await registerVoiceProfile(
        store,
        id,
        parse(await readFile(req("file"), "utf8")),
        req("executor"),
      );
      print("Perfil de voz registrado localmente; nenhuma clonagem executada.");
      break;
    case "complete-preparation":
      await completePreparation(
        store,
        id,
        arg,
        z.enum(PREPARATION_STEPS).parse(take),
        req("file"),
        req("executor"),
      );
      print(
        "Preparação registrada; consulte gates e pré-requisitos antes de gerar.",
      );
      break;
    case "approve-preparation":
      await approvePreparation(
        store,
        id,
        arg,
        z.enum(PREPARATION_STEPS).parse(take),
        req("by"),
        req("reason"),
      );
      print("Aprovação registrada para esta versão da preparação.");
      break;
    case "director-open":
      print({
        project: id,
        identity: await store.acquireDirector(
          id,
          directorHostSchema.parse(req("director")),
        ),
      });
      break;
    case "director-close":
      await store.releaseDirector(id);
      print("Sessão encerrada. Outro diretor pode assumir via director-open.");
      break;
    case "status":
      print(await director.status(id));
      break;
    case "cost-report":
      print(await costReport(store, id));
      break;
    case "preflight":
      print(await preflightReport(store, id, arg));
      break;
    case "overview":
      print(await overviewReport(store, id));
      break;
    case "check-review":
      if (!arg) throw Error("Informe o SHOT_ID.");
      print(await checkShotReview(store, id, arg, req("file")));
      break;
    case "resume":
      print(await director.resume(id));
      break;
    case "checkpoint": {
      const s = await store.load(id);
      print({
        project: id,
        revision: s.revision,
        head: await safePath(await store.dir(id), ".state/HEAD"),
        note: "Toda transação já é um checkpoint persistente.",
      });
      break;
    }
    case "complete":
      await completeDocument(
        store,
        id,
        stageId(arg),
        req("file"),
        req("executor"),
      );
      print("Artefato registrado. Execute resume.");
      break;
    case "approve":
      await approve(store, id, stageId(arg), req("by"), req("reason"));
      print("Aprovação registrada para esta versão.");
      break;
    case "complete-review":
      await completeReview(
        store,
        id,
        stageId(arg),
        req("file"),
        req("executor"),
      );
      print("Revisão registrada.");
      break;
    case "waive-review":
      await waiveReview(store, id, stageId(arg), req("by"), req("reason"));
      print("Dispensa de revisão registrada.");
      break;
    case "revise":
      await revise(store, id, stageId(arg), req("reason"));
      print("Etapa e dependências invalidadas; versões preservadas.");
      break;
    case "take":
      print(
        await addTake(store, id, arg, req("file"), {
          select: values.select,
          reason: values.reason,
          source: values.job ? "higgsfield" : "import",
          jobId: values.job,
        }),
      );
      break;
    case "select":
      await selectTake(
        store,
        id,
        arg,
        take,
        req("by"),
        req("reason"),
        values.review,
      );
      print("Take selecionado.");
      break;
    case "trim-take":
      print(await trimTake(store, id, arg, take, Number(values.start ?? "0")));
      break;
    case "set-cover":
      await setCover(store, id, {
        format: req("format"),
        source: req("file"),
        by: req("by"),
        reason: req("reason"),
      });
      print("Capa registrada; ela ocupa apenas o primeiro quadro do master.");
      break;
    case "shot-options": {
      const options: Record<string, boolean> = {};
      for (const [key, dest] of Object.entries({
        upscale: "upscale",
        "premium-qc": "premiumQc",
        relight: "relight",
        "auto-regenerate": "autoRegenerate",
      })) {
        const value = values[key as keyof typeof values];
        if (value !== undefined) {
          if (value !== "true" && value !== "false")
            throw Error(`${key} exige true ou false.`);
          options[dest] = value === "true";
        }
      }
      await setShotOptions(store, id, arg, options);
      print("Opções registradas.");
      break;
    }
    case "costs": {
      const s = await store.load(id);
      print({
        currency: s.config.costControl.currency,
        maxBudgetMinor: s.config.costControl.maxBudgetMinor,
        ...costTotals(s),
        actions: s.costs,
        productionCredits: {
          ...productionCreditTotals(s),
          authorization: s.scopedProductionAuthorization,
          authorizations:
            s.productionAuthorizations ??
            (s.scopedProductionAuthorization
              ? [s.scopedProductionAuthorization]
              : []),
          note: "Créditos separados; nenhuma conversão monetária inferida.",
        },
        preproduction: {
          ...preproductionCreditTotals(s),
          authorization: s.scopedPreproductionAuthorization,
          actions: s.preproductionCosts ?? [],
          note: "Créditos separados; nenhuma conversão monetária inferida.",
        },
        voicePreview: {
          ...voicePreviewTotals(s),
          authorization: s.scopedVoicePreviewAuthorization,
          actions: s.voicePreviewCosts ?? [],
          note: "Preview TTS separado, contabilizado em millicredits.",
        },
      });
      break;
    }
    case "production-authorize":
      print(
        await authorizeProductionCredits(
          store,
          id,
          arg,
          req("by"),
          req("reason"),
          req("source-binding"),
        ),
      );
      break;
    case "production-authorize-variant":
      print(
        await authorizeProductionVariant(store, id, {
          shotId: arg,
          variantId: req("variant"),
          by: req("by"),
          reason: req("reason"),
          sourceBindingPath: req("source-binding"),
        }),
      );
      break;
    case "production-quote": {
      const operation = z
        .enum(["performance_video", "lip_sync"])
        .parse(req("operation"));
      const bindingRaw = JSON.parse(
        await readFile(
          await safePath(await store.dir(id), req("source-binding")),
          "utf8",
        ),
      ) as unknown;
      const entries = z
        .union([
          z.array(
            z.object({
              path: z.string().min(1),
              mediaId: z.uuid(),
              role: z.enum([
                "image",
                "start_image",
                "end_image",
                "video",
                "audio",
                "ref_element",
                "image_references",
                "video_references",
                "audio_references",
              ]),
              sha256: z.string().optional(),
            }),
          ),
          z.object({
            assets: z.array(
              z.object({
                path: z.string().min(1),
                mediaId: z.uuid(),
                role: z.enum([
                  "image",
                  "start_image",
                  "end_image",
                  "video",
                  "audio",
                  "ref_element",
                  "image_references",
                  "video_references",
                  "audio_references",
                ]),
                sha256: z.string().optional(),
              }),
            ),
          }),
        ])
        .parse(bindingRaw);
      const sources = (Array.isArray(entries) ? entries : entries.assets).map(
        (entry) => ({
          role: entry.role,
          remoteId: entry.mediaId,
          path: entry.path,
        }),
      );
      const params = JSON.parse(await readFile(req("file"), "utf8")) as Record<
        string,
        unknown
      >;
      print(
        operation === "performance_video"
          ? await quoteCreditAction(store, id, {
              ...(typeof values.scope === "string"
                ? { scopeId: values.scope }
                : {}),
              shotId: arg,
              operation,
              params,
              sourceArtifacts: sources,
              quoteEvidencePath: req("quote-evidence"),
              directionPath: req("direction"),
            })
          : await quoteCreditAction(store, id, {
              ...(typeof values.scope === "string"
                ? { scopeId: values.scope }
                : {}),
              shotId: arg,
              operation,
              ...(values.transport === "web"
                ? {
                    transport: "web" as const,
                    derivationPath: req("derivation"),
                    quotedCredits: Number(req("credits")),
                  }
                : {}),
              params,
              sourceArtifacts: sources,
              quoteEvidencePath: req("quote-evidence"),
              conditionPath: req("condition"),
              performanceActionId: req("performance-action"),
            }),
      );
      break;
    }
    case "preproduction-authorize":
      print(await authorizeVoiceClone(store, id, req("by"), req("reason")));
      break;
    case "preproduction-quote":
      print(
        await quoteVoiceClone(store, id, {
          personId: arg,
          name: req("name"),
          inputPaths: reqMany("input"),
          consentPath: req("consent"),
          quoteEvidencePath: req("quote-evidence"),
          credits: Number(req("credits")),
        }),
      );
      break;
    case "approve-payment-preproduction":
    case "preproduction-approve":
      await approvePreproductionPayment(
        store,
        id,
        arg,
        req("by"),
        req("reason"),
      );
      print("Ação de pré-produção aprovada. Nenhum clique foi executado.");
      break;
    case "preproduction-reserve":
      print(await reserveVoiceClone(store, id, arg));
      break;
    case "preproduction-claim":
      await claimVoiceClone(store, id, arg);
      print(
        "Claim persistido como unknown. Faça no máximo um clique e registre o resultado; nunca repita automaticamente.",
      );
      break;
    case "preproduction-submitted":
      await recordVoiceCloneSubmission(store, id, arg, req("voice-id"));
      print("ID de voz registrado; conciliação de créditos continua pendente.");
      break;
    case "preproduction-reconcile":
      await reconcileVoiceClone(
        store,
        id,
        arg,
        Number(req("actual-credits")),
        req("file"),
        values["voice-id"],
      );
      print("Créditos de pré-produção conciliados com evidência local.");
      break;
    case "preproduction-cancel":
      await cancelVoiceCloneQuote(store, id, arg);
      print("Cotação de pré-produção cancelada antes do claim.");
      break;
    case "voice-preview-authorize":
      print(await authorizeVoicePreview(store, id, req("by"), req("reason")));
      break;
    case "voice-preview-quote":
      print(
        await quoteVoicePreview(
          store,
          id,
          arg,
          req("file"),
          req("quote-evidence"),
          Number(req("millicredits")),
        ),
      );
      break;
    case "voice-preview-approve":
      await approveVoicePreview(store, id, arg, req("by"), req("reason"));
      print("Preview aprovado; nenhum clique executado.");
      break;
    case "voice-preview-reserve":
      print(await reserveVoicePreview(store, id, arg));
      break;
    case "voice-preview-claim":
      await claimVoicePreview(store, id, arg);
      print(
        "Claim do preview persistido como unknown; faça no máximo um clique.",
      );
      break;
    case "voice-preview-submitted":
      await recordVoicePreviewSubmission(store, id, arg, req("job"));
      print("Job do preview registrado.");
      break;
    case "voice-preview-reconcile":
      await reconcileVoicePreview(
        store,
        id,
        arg,
        Number(req("actual-millicredits")),
        req("file"),
        values.output,
        values.job,
      );
      print("Preview conciliado com evidência e saída locais.");
      break;
    case "quote":
      print(
        await quoteAction(store, id, {
          shotId: arg,
          params: JSON.parse(await readFile(req("file"), "utf8")),
          amountMinor: moneyToMinor(req("amount")),
          credits: Number(req("credits")),
          currency: req("currency"),
          voiceMediaId: values["voice-media"],
        }),
      );
      break;
    case "approve-payment":
      await approvePayment(store, id, arg, req("by"), req("reason"));
      print("Ação paga aprovada. Ainda não despachada.");
      break;
    case "dispatch-packet":
      print(await reserveDispatch(store, id, arg));
      break;
    case "claim-dispatch":
      await claimDispatch(store, id, arg);
      print(
        "Dispatch reivindicado. Execute a ferramenta EXATAMENTE uma vez nesta sessão e registre o resultado.",
      );
      break;
    case "submitted":
      await recordSubmission(store, id, arg, values.job);
      print(
        values.job
          ? "Job registrado."
          : "Resultado desconhecido registrado; reserva preservada.",
      );
      break;
    case "reconcile":
      await reconcile(
        store,
        id,
        arg,
        moneyToMinor(req("amount")),
        req("reason"),
        values.job,
      );
      print("Custo conciliado.");
      break;
    case "reconcile-credits":
      await reconcileProductionCredits(
        store,
        id,
        arg,
        Number(req("actual-credits")),
        req("file"),
        values.output,
        values.job,
      );
      print("Créditos conciliados com evidência local.");
      break;
    case "cancel-quote":
      await cancelQuote(store, id, arg);
      print("Cotação cancelada.");
      break;
    case "recover-lock":
      await store.recoverLock(id);
      print("Lock órfão removido após confirmar ausência do processo.");
      break;
    default:
      throw Error(`Comando desconhecido: ${command}. Use help.`);
  }
}
main().catch((error) => {
  console.error(
    `Erro: ${error instanceof Error ? error.message : "operação inválida"}`,
  );
  process.exitCode = 1;
});
