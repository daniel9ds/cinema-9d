import {
  assertPrepared,
  preparationIssues,
  routeShot,
  takePreparationFingerprint,
} from "../core/preparation.js";
import { productionPolicy } from "../core/policy.js";
import { reviewPacket } from "../core/reviews.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  Store,
  now,
  hash,
  event,
  saveArtifact,
  verifyArtifacts,
  safePath,
  exclusiveWrite,
  statusText,
} from "../core/storage.js";
import {
  assertSpeechReviewed,
  coverFor,
  currentStage,
  finishStage,
} from "../core/workflow.js";
import { taskPacket } from "../agents/runtime.js";
import { roughCut, master, probe } from "../media/ffmpeg.js";
import { autoColor } from "../media/color.js";
import { mixAudioLayers } from "../media/audio.js";
import { exportEdl } from "../media/timeline.js";
import type { Artifact, ProjectConfig, Stage } from "../core/schema.js";
import { hasPendingPreproductionDispatch } from "../core/preproduction-costs.js";
import { hasPendingKeyframeDispatch } from "../core/keyframe-costs.js";
import { loadProductionKit } from "../core/production-kit.js";

export class Director {
  constructor(readonly store: Store) {}
  async create(config: unknown): Promise<string> {
    const productionKit = await loadProductionKit();
    const state = await this.store.create(config);
    await this.store.transaction(state.id, async (s, dir) => {
      for (const guide of productionKit)
        await exclusiveWrite(await safePath(dir, guide.target), guide.content);
      event(
        s,
        "production_kit_created",
        "Processo, revisão por shot e conciliação manual: guias pendentes de preenchimento, sem aprovação automática.",
      );
      const content =
        `# Briefing — ${s.config.name}\n\n` +
        Object.entries(s.config)
          .map(
            ([k, v]) =>
              `- **${k}:** ${typeof v === "object" ? JSON.stringify(v) : v}`,
          )
          .join("\n");
      const artifact = await saveArtifact(
        dir,
        "briefing",
        content,
        "md",
        "wizard",
        s.config.demo,
      );
      await exclusiveWrite(await safePath(dir, "briefing.md"), content);
      finishStage(s, "briefing", [artifact], "wizard");
    });
    return state.id;
  }
  async resume(id: string): Promise<{
    status: string;
    stage?: Stage;
    task?: string;
    message: string;
  }> {
    // A transaction per stage keeps completed local work resumable on later failure.
    for (let step = 0; step < 20; step++) {
      const result = await this.store.transaction(id, async (s, dir) => {
        await verifyArtifacts(dir, s);
        const stage = currentStage(s);
        if (!stage)
          return {
            status: "complete",
            message:
              "Produção concluída. Masters registrados e gates satisfeitos.",
          };
        if (s.stages[stage].status === "awaiting_review") {
          const task = await reviewPacket(s, dir, stage);
          return {
            status: "review",
            stage,
            task,
            message:
              "Revisão independente solicitada. Execute apenas com acesso e custo autorizados; complete-review ou waive-review.",
          };
        }
        if (s.stages[stage].status === "awaiting_approval")
          return {
            status: "gate",
            stage,
            message: `Aguardando aprovação humana: ${stage}.`,
          };
        if (
          s.costs.some((c) =>
            ["reserved", "submitted", "unknown"].includes(c.status),
          ) ||
          hasPendingPreproductionDispatch(s) ||
          hasPendingKeyframeDispatch(s)
        )
          return {
            status: "payment_pending",
            stage,
            message:
              "Reconcilie o job pago pendente antes de continuar. Nenhuma chamada será repetida.",
          };
        const generated = async (file: string): Promise<Artifact> => ({
          path: file,
          sha256: hash(await readFile(await safePath(dir, file))),
          kind: "media",
          createdAt: now(),
          executor: "ffmpeg-local",
          demo: s.config.demo,
        });
        if (stage === "provider_selection") {
          for (const shot of s.shots) {
            const route = await routeShot(s, shot);
            shot.route = route;
          }
          finishStage(
            s,
            stage,
            [
              await saveArtifact(
                dir,
                stage,
                JSON.stringify(
                  s.shots.map((x) => ({ shot: x.id, ...x.route })),
                  null,
                  2,
                ),
                "json",
                "06-ai-video-supervisor:rules",
                s.config.demo,
                "manifest",
              ),
            ],
            "06-ai-video-supervisor:rules",
          );
          return {
            status: "advanced",
            stage,
            message: "Modelos selecionados por shot.",
          };
        }
        if (stage === "generation") {
          for (const shot of s.shots) {
            const issues = await preparationIssues(s, dir, shot);
            if (issues.length)
              return {
                status: "preparation",
                stage,
                message: `${shot.id}: ${issues.join("; ")}. Use complete-preparation/approve-preparation.`,
              };
            if (shot.selected) {
              await assertPrepared(s, dir, shot);
              const binding = takePreparationFingerprint(s, shot);
              if (
                binding &&
                shot.takes.find((t) => t.file === shot.selected)
                  ?.preparationFingerprint !== binding
              )
                throw Error("Take selecionado com preparação desatualizada.");
              await assertSpeechReviewed(s, dir, shot);
            }
          }
          if (!s.shots.length || s.shots.some((x) => !x.selected)) {
            const task = await taskPacket(s, dir, stage);
            return {
              status: "takes_required",
              stage,
              task: task.path,
              message:
                "Importe e selecione os takes, ou prepare a cotação/ponte MCP. Geração paga exige aprovação própria.",
            };
          }
          finishStage(
            s,
            stage,
            [
              await saveArtifact(
                dir,
                stage,
                JSON.stringify(
                  s.shots.map((x) => ({
                    id: x.id,
                    selected: x.selected,
                    take: x.takes.find((t) => t.file === x.selected),
                  })),
                  null,
                  2,
                ),
                "json",
                "00-director-general",
                s.config.demo,
                "manifest",
              ),
            ],
            "00-director-general",
          );
          return {
            status: "advanced",
            stage,
            message: "Takes selecionados registrados.",
          };
        }
        if (stage === "rough_cut") {
          const policy = productionPolicy(s.config);
          const landscape = s.config.demo
            ? { width: 640, height: 360 }
            : { width: policy.roughWidth, height: policy.roughHeight };
          const primaryFormat = s.config.formats[0];
          const roughDimensions =
            primaryFormat === "9:16"
              ? { width: landscape.height, height: landscape.width }
              : primaryFormat === "1:1"
                ? { width: landscape.height, height: landscape.height }
                : landscape;
          const clips = await Promise.all(
            s.shots.map(async (x) => ({
              path: await safePath(dir, `shots/${x.id}/${x.selected}`),
              duration: x.duration,
              name: x.id,
            })),
          );
          const rel = `edit/rough_cut_${randomUUID()}.mp4`;
          await roughCut(clips, await safePath(dir, rel), {
            ...roughDimensions,
            fps: 24,
            fade: 0,
          });
          const edl = `edit/timeline_${randomUUID()}.edl`;
          await exportEdl(clips, await safePath(dir, edl), {
            title: s.config.name,
            fps: 24,
          });
          const timeline = await saveArtifact(
            dir,
            stage,
            JSON.stringify(
              {
                fps: 24,
                clips: s.shots.map((x) => ({
                  id: x.id,
                  path: `../shots/${x.id}/${x.selected}`,
                  duration: x.duration,
                })),
                transitions: "hard cuts",
              },
              null,
              2,
            ),
            "json",
            "10-editor",
            s.config.demo,
            "manifest",
          );
          const edlArtifact = {
            ...(await generated(edl)),
            kind: "manifest" as const,
          };
          finishStage(
            s,
            stage,
            [await generated(rel), edlArtifact, timeline],
            "ffmpeg-local",
          );
          return {
            status: "advanced",
            stage,
            message: "Rough cut e EDL gerados.",
          };
        }
        if (stage === "color") {
          const input = s.stages.rough_cut.artifacts.find(
            (a) => a.kind === "media",
          )!;
          const rel = `color/auto_color_${randomUUID()}.mp4`;
          await autoColor(
            await safePath(dir, input.path),
            await safePath(dir, rel),
          );
          finishStage(s, stage, [await generated(rel)], "ffmpeg-local");
          return {
            status: "advanced",
            stage,
            message: "Auto Color básico concluído.",
          };
        }
        if (stage === "upscale") {
          if (
            s.shots.some(
              (x) =>
                x.options.upscale || x.options.relight || x.options.premiumQc,
            )
          )
            return {
              status: "optional_pending",
              stage,
              message:
                "Tratamento premium selecionado. V1 requer processamento externo aprovado e revisão dos takes; não há provider premium automático.",
            };
          finishStage(
            s,
            stage,
            [
              await saveArtifact(
                dir,
                stage,
                "# Finishing opcional\n\nUpscale, relight e QC premium não solicitados por shot.\n",
                "md",
                "11-colorist",
                s.config.demo,
              ),
            ],
            "11-colorist",
          );
          return {
            status: "advanced",
            stage,
            message: "Finishing opcional não solicitado.",
          };
        }
        if (stage === "master") {
          const source = s.stages.color.artifacts.find(
            (a) => a.kind === "media",
          )!;
          const sound = s.stages.sound.artifacts.find((a) =>
            a.path.endsWith(".json"),
          );
          let audioPath: string | undefined;
          if (sound) {
            const spec = JSON.parse(
              await readFile(await safePath(dir, sound.path), "utf8"),
            ) as {
              layers: Array<{
                path: string;
                gain: number;
                start?: number;
                duration?: number;
              }>;
            };
            if (spec.layers.length) {
              audioPath = await safePath(dir, `audio/mix_${randomUUID()}.wav`);
              const rough = s.stages.rough_cut.artifacts.find(
                (a) => a.kind === "media",
              )!;
              const layers = [
                { path: await safePath(dir, rough.path), gain: 1 },
                ...(await Promise.all(
                  spec.layers.map(async (x) => ({
                    path: await safePath(dir, x.path),
                    gain: x.gain,
                    start: x.start,
                    duration: x.duration,
                  })),
                )),
              ];
              await mixAudioLayers(layers, audioPath);
            }
          }
          const artifacts: Artifact[] = [];
          for (const format of s.config.formats) {
            const rel = `masters/master_${format.replace(":", "x")}_${randomUUID()}.mp4`;
            await master(
              await safePath(dir, source.path),
              await safePath(dir, rel),
              {
                format,
                height: s.config.demo
                  ? format === "9:16"
                    ? 640
                    : 360
                  : format === "9:16"
                    ? Math.round(
                        (productionPolicy(s.config).masterHeight * 16) / 9,
                      )
                    : productionPolicy(s.config).masterHeight,
                audioPath,
                coverPath: await coverFor(s, dir, format),
              },
            );
            const info = await probe(await safePath(dir, rel));
            if (Math.abs(info.duration - s.config.duration) > 0.25)
              throw Error("Duração do master divergente.");
            artifacts.push(await generated(rel));
          }
          finishStage(s, stage, artifacts, "ffmpeg-local");
          return {
            status: "advanced",
            stage,
            message: "Masters H.264/AAC gerados.",
          };
        }
        const task = await taskPacket(s, dir, stage);
        return {
          status: "task",
          stage,
          task: task.path,
          message: `Tarefa pronta para ${s.config.active_director}: ${task.agent}.`,
        };
      });
      if (result.status !== "advanced") return result;
    }
    throw Error("Limite de transições atingido.");
  }
  async status(id: string): Promise<string> {
    const s = await this.store.load(id);
    await verifyArtifacts(await this.store.dir(id), s);
    return statusText(s);
  }
}
