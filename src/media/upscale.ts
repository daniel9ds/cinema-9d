import {
  assertReadableFile,
  evenDimension,
  renderToNewFile,
} from "./process.js";

export interface UpscaleAvailability {
  available: false;
  provider: "none";
  reason: string;
}

export function aiUpscaleAvailability(): UpscaleAvailability {
  return {
    available: false,
    provider: "none",
    reason:
      "No AI upscale provider is configured in V1; activation is optional and requires explicit cost approval.",
  };
}

export async function aiUpscale(
  _input: string,
  _output: string,
): Promise<never> {
  throw new Error(aiUpscaleAvailability().reason);
}

export async function localResize(
  input: string,
  output: string,
  options: { width?: number; height?: number },
): Promise<void> {
  await assertReadableFile(input);
  if (options.width === undefined && options.height === undefined) {
    throw new Error("localResize requires width or height");
  }
  const width =
    options.width === undefined ? -2 : evenDimension(options.width, "width");
  const height =
    options.height === undefined ? -2 : evenDimension(options.height, "height");
  await renderToNewFile(output, (temporary) => [
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-vf",
    `scale=${width}:${height}:flags=lanczos`,
    "-c:v",
    "libx264",
    "-preset",
    "slow",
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
