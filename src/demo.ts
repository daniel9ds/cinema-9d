import { writeFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { Store, safePath, costTotals } from "./core/storage.js";
import { Director } from "./orchestrator/director.js";
import { completeDocument, addTake, approve } from "./core/workflow.js";
import { createSynthetic, probe } from "./media/ffmpeg.js";
import type { Stage } from "./core/schema.js";

/** Demo artifacts are explicitly synthetic; no paid transport exists here. */
export async function runDemo(
  root = path.resolve("projects"),
  name = `DEMO_LOCAL_${Date.now()}`,
): Promise<{
  id: string;
  directory: string;
  masters: string[];
  revision: number;
  paidCalls: number;
}> {
  const store = new Store(root),
    director = new Director(store);
  const id = await director.create({
    name,
    objective:
      "Verificar pipeline local completo com três planos sintéticos, gates e três formatos.",
    duration: 3,
    formats: ["16:9", "9:16", "1:1"],
    productionMode: "rapid",
    approvals: { mode: "semi", gates: [] },
    demo: true,
    deliverables: ["MP4 H.264", "EDL", "JSON timeline"],
  });
  const dir = await store.dir(id);
  const sources = await safePath(dir, "references");
  const documents: Partial<Record<Stage, unknown>> = {
    concept:
      "# Conceito DEMO\n\nTrês planos de padrões de teste. Objetivo técnico: demonstrar montagem, gates e resume. Não é publicidade final nem conteúdo Higgsfield.",
    script:
      "# Roteiro DEMO\n\n0–1s: padrão A; 1–2s: padrão B; 2–3s: padrão C. Sem diálogo ou locução. Tom de teste local.",
    shotlist: {
      shots: [1, 2, 3].map((n) => ({
        id: `SHOT_00${n}`,
        duration: 1,
        prompt: `Padrão sintético local de teste ${n}, câmera fixa.`,
        features:
          n === 1
            ? ["cinematic_camera"]
            : n === 2
              ? ["complex_action"]
              : ["image_to_video"],
      })),
    },
    cinematography:
      "# Fotografia DEMO\n\nCâmera fixa, cores de teste, foco total. Não simula avaliação artística de lentes ou luz.",
    storyboard:
      "# Storyboard DEMO\n\nSHOT_001: padrão de teste 320×180. SHOT_002: padrão 480×270. SHOT_003: padrão 320×180. Aprovação de fixture, sem keyframe gerado.",
    references:
      "# Referências DEMO\n\nFontes: geradores lavfi testsrc2 e sine locais. Sem material externo.",
    characters:
      "# Continuidade DEMO\n\nNão existem personagens. Padrões técnicos locais sem identidade humana.",
    voice:
      "# Voz DEMO\n\nSem fala ou locução. Áudio sintético de teste. Voz/performance/lip sync não aplicáveis.",
    qc: "# QC DEMO\n\nTrês arquivos verificados por FFprobe. Duração e presença de vídeo/áudio válidas. Teste técnico, sem avaliação semântica automática.",
    sound: {
      layers: [
        {
          layer: "MUSIC",
          path: "references/synthetic_SHOT_001.mp4",
          gain: 0.1,
        },
      ],
    },
  };
  for (let i = 0; i < 40; i++) {
    const next = await director.resume(id);
    if (next.status === "complete") break;
    if (next.status === "gate") {
      await approve(
        store,
        id,
        next.stage!,
        "demo-fixture",
        "Aprovação simulada exclusiva da demo local.",
      );
      continue;
    }
    if (next.status === "takes_required") {
      const state = await store.load(id);
      for (let n = 0; n < state.shots.length; n++) {
        const shot = state.shots[n]!;
        if (shot.selected) continue;
        const file = path.join(sources, `synthetic_${shot.id}.mp4`);
        await createSynthetic(file, {
          duration: shot.duration,
          width: n === 1 ? 480 : 320,
          height: n === 1 ? 270 : 180,
          label: "CINEMA 9D — DEMO SINTÉTICA",
        });
        await addTake(store, id, shot.id, file, {
          select: true,
          source: "synthetic",
          reason: "Fixture local de teste",
        });
      }
      continue;
    }
    if (next.status === "task") {
      const content = documents[next.stage!];
      if (content === undefined)
        throw Error(`Demo sem fixture de ${next.stage}`);
      const json = typeof content !== "string";
      const file = path.join(
        sources,
        `fixture_${next.stage}.${json ? "json" : "md"}`,
      );
      await writeFile(
        file,
        json ? JSON.stringify(content, null, 2) : (content as string),
        { flag: "wx" },
      );
      await completeDocument(store, id, next.stage!, file, "demo-fixture");
      continue;
    }
    throw Error(`Demo bloqueada: ${JSON.stringify(next)}`);
  }
  const state = await store.load(id);
  if (state.stages.master.status !== "complete")
    throw Error("Demo não concluiu master.");
  const masters = state.stages.master.artifacts
    .filter((a) => a.kind === "media")
    .map((a) => path.join(dir, a.path));
  for (const file of masters) {
    const info = await probe(file);
    if (Math.abs(info.duration - 3) > 0.1)
      throw Error("Duração inesperada no master demo.");
  }
  if (costTotals(state).spent !== 0 || state.costs.length !== 0)
    throw Error("Demo deve permanecer sem custo.");
  await store.releaseDirector(id);
  return {
    id,
    directory: dir,
    masters,
    revision: (await store.load(id)).revision,
    paidCalls: 0,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runDemo()
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
