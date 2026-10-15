import { readFile } from "node:fs/promises";
import { artifactAt } from "./preproduction-costs.js";
import type { ProjectState, Stage } from "./schema.js";
import { event, now, safePath, Store, verifyArtifacts } from "./storage.js";
import { currentStage, requireStage } from "./workflow.js";
import { BlenderVfxProvider } from "../providers/blender-local.js";
import { z } from "zod";
import path from "node:path";
import { probe } from "../media/ffmpeg.js";

const VFX_STAGES = ["generation", "qc", "rough_cut", "color"] as const;
const PENDING = ["reserved", "submitted", "unknown"];

export function assertBlenderVfxWritable(state: ProjectState): Stage {
  const stage = currentStage(state);
  if (!stage || !VFX_STAGES.includes(stage as (typeof VFX_STAGES)[number]))
    throw Error("VFX local exige generation, qc, rough_cut ou color ativos.");
  if (
    ["awaiting_approval", "awaiting_review"].includes(
      state.stages[stage].status,
    )
  )
    throw Error(
      "Etapa congelada por gate ou revisão; use revise antes do VFX.",
    );
  requireStage(state, stage);
  const pending = [
    ...state.costs,
    ...(state.preproductionCosts ?? []),
    ...(state.voicePreviewCosts ?? []),
    ...(state.keyframeCosts ?? []),
  ].some((action) => PENDING.includes(action.status));
  if (pending) throw Error("Reconcilie ações pendentes antes do VFX local.");
  return stage;
}

export async function renderBlenderVfx(
  store: Store,
  project: string,
  sceneFile: string,
  provider: BlenderVfxProvider,
) {
  const scene = JSON.parse(await readFile(sceneFile, "utf8")) as unknown;
  return store.transaction(project, async (state, dir) => {
    const stage = assertBlenderVfxWritable(state);
    await verifyArtifacts(dir, state);
    const rendered = await provider.render(dir, scene);
    const sceneArtifact = {
      ...(await artifactAt(dir, rendered.scene)),
      executor: "blender-local",
    };
    const outputArtifact = {
      ...(await artifactAt(dir, rendered.output)),
      executor: "blender-local",
    };
    state.vfxArtifacts = [
      ...(state.vfxArtifacts ?? []),
      {
        stage,
        scene: sceneArtifact,
        output: outputArtifact,
        transport: "local-python",
        at: now(),
      },
    ];
    event(
      state,
      "blender_vfx_rendered",
      `${stage}: ${rendered.output}; still/asset local`,
    );
    return rendered;
  });
}

const blenderMcpReceiptSchema = z
  .object({
    provider: z.literal("blender-mcp-official"),
    tool: z.string().trim().min(1),
    observedAt: z.iso.datetime(),
    response: z
      .object({
        isError: z.literal(false).optional(),
        structuredContent: z.object({ status: z.literal("ok") }).passthrough(),
      })
      .passthrough(),
  })
  .strict();

export async function registerBlenderMcpVfx(
  store: Store,
  project: string,
  input: {
    scenePath: string;
    outputPath: string;
    receiptPath: string;
    sourceVideoPath?: string;
  },
) {
  return store.transaction(project, async (state, dir) => {
    const stage = assertBlenderVfxWritable(state);
    await verifyArtifacts(dir, state);
    const receipt = blenderMcpReceiptSchema.parse(
      JSON.parse(
        await readFile(await safePath(dir, input.receiptPath), "utf8"),
      ),
    );
    if (path.extname(input.scenePath).toLowerCase() !== ".blend")
      throw Error("Cena MCP VFX precisa ser arquivo .blend.");
    const extension = path.extname(input.outputPath).toLowerCase();
    if (![".png", ".mp4"].includes(extension))
      throw Error("Output MCP VFX precisa ser PNG ou MP4.");
    if (extension === ".mp4") {
      const info = await probe(await safePath(dir, input.outputPath));
      if (!info.width || !info.height || info.duration <= 0)
        throw Error("MP4 MCP VFX inválido.");
    } else {
      const signature = await readFile(await safePath(dir, input.outputPath));
      if (
        !Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).equals(
          signature.subarray(0, 8),
        )
      )
        throw Error("PNG MCP VFX inválido.");
    }
    if (input.sourceVideoPath) {
      const source = await probe(await safePath(dir, input.sourceVideoPath));
      if (!source.width || !source.height || source.duration <= 0)
        throw Error("Vídeo-fonte MCP VFX inválido.");
    }
    const artifact = async (relative: string) => ({
      ...(await artifactAt(dir, relative)),
      executor: "blender-mcp-official",
    });
    const record = {
      stage,
      scene: await artifact(input.scenePath),
      output: await artifact(input.outputPath),
      transport: "blender-mcp-official" as const,
      receipt: await artifact(input.receiptPath),
      ...(input.sourceVideoPath
        ? { source: await artifact(input.sourceVideoPath) }
        : {}),
      at: now(),
    };
    state.vfxArtifacts = [...(state.vfxArtifacts ?? []), record];
    event(
      state,
      "blender_mcp_vfx_registered",
      `${stage}: ${record.output.path}; ${receipt.tool}`,
    );
    return record;
  });
}
