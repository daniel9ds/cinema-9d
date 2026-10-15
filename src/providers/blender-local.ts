import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { exclusiveWrite, safePath } from "../core/storage.js";
import {
  assertReadableFile,
  prepareNewOutputPath,
  resolveExecutable,
  runProcess,
} from "../media/process.js";

const vector3 = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);
const color = z.tuple([
  z.number().min(0).max(1),
  z.number().min(0).max(1),
  z.number().min(0).max(1),
  z.number().min(0).max(1),
]);
const operationSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("create_object"),
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      primitive: z.enum(["cube", "sphere", "plane", "text"]),
      location: vector3.optional(),
      scale: vector3.optional(),
      text: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("import_image"),
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      path: z.string().min(1),
      location: vector3.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("import_svg"),
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      path: z.string().min(1),
      location: vector3.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("extrude"),
      target: z.string().min(1),
      depth: z.number().min(0).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal("material"),
      target: z.string().min(1),
      color,
      metallic: z.number().min(0).max(1).optional(),
      roughness: z.number().min(0).max(1).optional(),
      emissionColor: color.optional(),
      emissionStrength: z.number().min(0).max(1_000_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("light"),
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      lightType: z.enum(["AREA", "POINT", "SUN"]),
      location: vector3,
      energy: z.number().positive().max(1_000_000),
      color: color.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("animate"),
      target: z.string().min(1),
      frame: z.number().int().min(1).max(100_000),
      location: vector3.optional(),
      rotation: vector3.optional(),
      scale: vector3.optional(),
    })
    .strict(),
]);

export const blenderVfxSceneSchema = z
  .object({
    version: z.literal(1),
    fps: z.number().int().min(1).max(120).default(24),
    frameStart: z.number().int().min(1).default(1),
    frameEnd: z.number().int().min(1).max(100_000),
    width: z.number().int().min(16).max(8192),
    height: z.number().int().min(16).max(8192),
    transparent: z.boolean().default(true),
    output: z.enum(["png", "glb"]),
    operations: z.array(operationSchema).min(1).max(500),
  })
  .strict()
  .superRefine((scene, ctx) => {
    if (scene.frameEnd < scene.frameStart)
      ctx.addIssue({
        code: "custom",
        path: ["frameEnd"],
        message: "frameEnd deve ser maior ou igual a frameStart.",
      });
  });
export type BlenderVfxScene = z.input<typeof blenderVfxSceneSchema>;

export interface BlenderStatus {
  provider: "blender-local";
  available: boolean;
  executable?: string;
  version?: string;
  error?: string;
  mcp: "host-managed-separate";
}

export class BlenderVfxProvider {
  readonly name = "blender-local" as const;
  constructor(private readonly executable = process.env.CINEMA9D_BLENDER) {}

  private async resolvedExecutable(): Promise<string> {
    if (this.executable) return resolveExecutable(this.executable);
    try {
      return await resolveExecutable("blender");
    } catch {
      return resolveExecutable(
        "/Applications/Blender.app/Contents/MacOS/Blender",
      );
    }
  }

  async detect(): Promise<BlenderStatus> {
    try {
      const executable = await this.resolvedExecutable();
      const { stdout } = await runProcess(executable, ["--version"]);
      return {
        provider: this.name,
        available: true,
        executable,
        version: stdout.split("\n")[0]?.trim(),
        mcp: "host-managed-separate",
      };
    } catch (error) {
      return {
        provider: this.name,
        available: false,
        error: error instanceof Error ? error.message : "Blender indisponível.",
        mcp: "host-managed-separate",
      };
    }
  }

  async render(
    projectDir: string,
    input: unknown,
  ): Promise<{ scene: string; output: string }> {
    const scene = blenderVfxSceneSchema.parse(input);
    for (const operation of scene.operations) {
      if (operation.type !== "import_image" && operation.type !== "import_svg")
        continue;
      const source = await safePath(projectDir, operation.path);
      await assertReadableFile(source, operation.type);
      const extension = path.extname(source).toLowerCase();
      if (
        operation.type === "import_image" &&
        ![".png", ".jpg", ".jpeg", ".webp"].includes(extension)
      )
        throw Error("import_image aceita PNG, JPEG ou WebP.");
      if (operation.type === "import_svg" && extension !== ".svg")
        throw Error("import_svg exige SVG.");
    }
    const folder = await safePath(projectDir, "vfx/blender");
    const existing = await readdir(folder).catch(
      (error: NodeJS.ErrnoException) =>
        error.code === "ENOENT" ? [] : Promise.reject(error),
    );
    const version =
      Math.max(
        0,
        ...existing
          .map((name) => /^scene_v(\d+)\.json$/.exec(name))
          .filter(Boolean)
          .map((match) => Number(match![1])),
      ) + 1;
    const suffix = String(version).padStart(3, "0");
    const sceneRelative = `vfx/blender/scene_v${suffix}.json`;
    const outputRelative = `vfx/blender/render_v${suffix}.${scene.output}`;
    const scenePath = await safePath(projectDir, sceneRelative);
    const outputPath = await safePath(projectDir, outputRelative);
    await prepareNewOutputPath(outputPath);
    await exclusiveWrite(scenePath, JSON.stringify(scene, null, 2));
    const executable = await this.resolvedExecutable();
    const runner = fileURLToPath(
      new URL("../../scripts/blender-vfx.py", import.meta.url),
    );
    await assertReadableFile(runner, "Blender runner");
    await runProcess(executable, [
      "--background",
      "--factory-startup",
      "--python",
      runner,
      "--",
      "--project",
      path.resolve(projectDir),
      "--scene",
      scenePath,
      "--output",
      outputPath,
    ]);
    await assertReadableFile(outputPath, "Blender output");
    return { scene: sceneRelative, output: outputRelative };
  }
}
