import {
  assertReadableFile,
  nonNegativeNumber,
  positiveNumber,
  renderToNewFile,
} from "./process.js";

export interface AudioLayer {
  path: string;
  gain?: number;
  start?: number;
  duration?: number;
}

export async function normalizeAudio(
  input: string,
  output: string,
  options: { targetLufs?: number; truePeak?: number; sampleRate?: number } = {},
): Promise<void> {
  await assertReadableFile(input, "audio input");
  const targetLufs = options.targetLufs ?? -16;
  const truePeak = options.truePeak ?? -1.5;
  const sampleRate = options.sampleRate ?? 48_000;
  if (!Number.isFinite(targetLufs) || targetLufs < -70 || targetLufs > -5) {
    throw new Error("targetLufs must be from -70 to -5");
  }
  if (!Number.isFinite(truePeak) || truePeak < -9 || truePeak > 0) {
    throw new Error("truePeak must be from -9 to 0");
  }
  positiveNumber(sampleRate, "sampleRate");

  await renderToNewFile(output, (temporary) => [
    "-i",
    input,
    "-vn",
    "-af",
    `loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=11`,
    "-ar",
    String(Math.round(sampleRate)),
    ...audioCodecArgs(output),
    temporary,
  ]);
}

export async function mixAudioLayers(
  layers: AudioLayer[],
  output: string,
  options: {
    normalize?: boolean;
    targetLufs?: number;
    sampleRate?: number;
  } = {},
): Promise<void> {
  if (layers.length === 0)
    throw new Error("mixAudioLayers requires at least one layer");
  await Promise.all(
    layers.map(
      async (layer) => await assertReadableFile(layer.path, "audio layer"),
    ),
  );
  const sampleRate = Math.round(
    positiveNumber(options.sampleRate ?? 48_000, "sampleRate"),
  );
  const filters: string[] = [];

  layers.forEach((layer, index) => {
    const gain = layer.gain ?? 1;
    if (!Number.isFinite(gain) || gain < 0)
      throw new Error(`layers[${index}].gain must be zero or greater`);
    const start = nonNegativeNumber(layer.start ?? 0, `layers[${index}].start`);
    const delayMs = Math.round(start * 1000);
    const durationFilter =
      layer.duration === undefined
        ? ""
        : `,atrim=duration=${positiveNumber(layer.duration, `layers[${index}].duration`)}`;
    filters.push(
      `[${index}:a:0]aresample=${sampleRate},aformat=channel_layouts=stereo,volume=${gain}${durationFilter},` +
        `asetpts=PTS-STARTPTS,adelay=${delayMs}|${delayMs}[layer${index}]`,
    );
  });
  const inputs = layers.map((_, index) => `[layer${index}]`).join("");
  const normalize = options.normalize ?? true;
  const targetLufs = options.targetLufs ?? -16;
  if (!Number.isFinite(targetLufs) || targetLufs < -70 || targetLufs > -5) {
    throw new Error("targetLufs must be from -70 to -5");
  }
  filters.push(
    `${inputs}amix=inputs=${layers.length}:duration=longest:dropout_transition=0:normalize=0,` +
      // normalize=0 keeps each layer at its own gain when others start or end.
      `${normalize ? `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11` : "alimiter=limit=0.84:level=false:latency=1"}[mixed]`,
  );

  await renderToNewFile(output, (temporary) => [
    ...layers.flatMap((layer) => ["-i", layer.path]),
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[mixed]",
    "-ar",
    String(sampleRate),
    ...audioCodecArgs(output),
    temporary,
  ]);
}

function audioCodecArgs(output: string): string[] {
  const lower = output.toLowerCase();
  if (lower.endsWith(".wav")) return ["-c:a", "pcm_s24le"];
  if (lower.endsWith(".mp3")) return ["-c:a", "libmp3lame", "-b:a", "192k"];
  return ["-c:a", "aac", "-b:a", "192k"];
}
