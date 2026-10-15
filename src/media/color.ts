import { assertReadableFile, renderToNewFile } from "./process.js";

export interface AutoColorOptions {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  gamma?: number;
  lutPath?: string;
}

export async function autoColor(
  input: string,
  output: string,
  options: AutoColorOptions = {},
): Promise<void> {
  await assertReadableFile(input);
  if (options.lutPath !== undefined)
    await assertReadableFile(options.lutPath, "LUT");
  const brightness = bounded(options.brightness ?? 0, -1, 1, "brightness");
  const contrast = bounded(options.contrast ?? 1.04, 0, 2, "contrast");
  const saturation = bounded(options.saturation ?? 1.03, 0, 3, "saturation");
  const gamma = bounded(options.gamma ?? 1, 0.1, 10, "gamma");
  const filters = [
    `eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}:gamma=${gamma}`,
  ];
  if (options.lutPath !== undefined)
    filters.push(`lut3d=file='${escapeFilterPath(options.lutPath)}'`);

  await renderToNewFile(output, (temporary) => [
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-vf",
    filters.join(","),
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    temporary,
  ]);
}

function bounded(
  value: number,
  minimum: number,
  maximum: number,
  name: string,
): number {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be from ${minimum} to ${maximum}`);
  }
  return value;
}

function escapeFilterPath(path: string): string {
  return path
    .replaceAll("\\", "\\\\")
    .replaceAll(":", "\\:")
    .replaceAll("'", "\\'");
}
