import {
  assertReadableFile,
  evenDimension,
  nonNegativeNumber,
  positiveNumber,
  renderToNewFile,
  resolveExecutable,
  runProcess,
} from "./process.js";

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
  fps?: number;
  format?: string;
  tags?: Record<string, string>;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  tags?: Record<string, string>;
}

interface ProbeResponse {
  streams?: ProbeStream[];
  format?: {
    duration?: string;
    format_name?: string;
    tags?: Record<string, string>;
  };
}

export interface AudioInfo {
  duration: number;
  codec?: string;
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
  format?: string;
  tags?: Record<string, string>;
}

export interface RoughCutClip {
  path: string;
  start?: number;
  duration?: number;
}

export async function available(): Promise<{
  ffmpeg: string;
  ffprobe: string;
}> {
  const [ffmpeg, ffprobe] = await Promise.all([
    resolveExecutable(
      process.env.CINEMA9D_FFMPEG ?? process.env.FFMPEG_PATH ?? "ffmpeg",
    ),
    resolveExecutable(
      process.env.CINEMA9D_FFPROBE ?? process.env.FFPROBE_PATH ?? "ffprobe",
    ),
  ]);
  return { ffmpeg, ffprobe };
}

function parseRate(rate?: string): number | undefined {
  if (!rate) return undefined;
  const [numeratorText, denominatorText = "1"] = rate.split("/");
  const numerator = Number(numeratorText);
  const denominator = Number(denominatorText);
  if (
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    denominator === 0
  )
    return undefined;
  return numerator / denominator;
}

export async function probe(input: string): Promise<MediaInfo> {
  await assertReadableFile(input);
  const ffprobe = await resolveExecutable(
    process.env.CINEMA9D_FFPROBE ?? process.env.FFPROBE_PATH ?? "ffprobe",
  );
  const { stdout } = await runProcess(ffprobe, [
    "-v",
    "error",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    input,
  ]);
  const result = JSON.parse(stdout) as ProbeResponse;
  const video = result.streams?.find((stream) => stream.codec_type === "video");
  const audio = result.streams?.find((stream) => stream.codec_type === "audio");
  if (!video || !video.width || !video.height)
    throw new Error(`No video stream found: ${input}`);
  const duration = Number(result.format?.duration ?? video.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error(`Unable to determine media duration: ${input}`);
  return {
    duration,
    width: video.width,
    height: video.height,
    hasAudio: audio !== undefined,
    videoCodec: video.codec_name,
    audioCodec: audio?.codec_name,
    fps: parseRate(video.avg_frame_rate ?? video.r_frame_rate),
    format: result.format?.format_name,
    tags: { ...(result.format?.tags ?? {}), ...(video.tags ?? {}) },
  };
}

export async function probeImage(
  input: string,
): Promise<{ width: number; height: number }> {
  await assertReadableFile(input, "image");
  const ffprobe = await resolveExecutable(
    process.env.CINEMA9D_FFPROBE ?? process.env.FFPROBE_PATH ?? "ffprobe",
  );
  const { stdout } = await runProcess(ffprobe, [
    "-v",
    "error",
    "-show_streams",
    "-of",
    "json",
    input,
  ]);
  const stream = (JSON.parse(stdout) as ProbeResponse).streams?.find(
    (candidate) => candidate.codec_type === "video",
  );
  if (!stream?.width || !stream.height)
    throw new Error(`No image found: ${input}`);
  return { width: stream.width, height: stream.height };
}

export async function probeAudio(input: string): Promise<AudioInfo> {
  await assertReadableFile(input, "audio input");
  const ffprobe = await resolveExecutable(
    process.env.CINEMA9D_FFPROBE ?? process.env.FFPROBE_PATH ?? "ffprobe",
  );
  const { stdout } = await runProcess(ffprobe, [
    "-v",
    "error",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    input,
  ]);
  const result = JSON.parse(stdout) as ProbeResponse;
  const audio = result.streams?.find((stream) => stream.codec_type === "audio");
  if (!audio) throw new Error(`No audio stream found: ${input}`);
  const duration = Number(result.format?.duration ?? audio.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error(`Unable to determine audio duration: ${input}`);
  const sampleRate =
    audio.sample_rate === undefined ? undefined : Number(audio.sample_rate);
  return {
    duration,
    codec: audio.codec_name,
    sampleRate: Number.isFinite(sampleRate) ? sampleRate : undefined,
    channels: audio.channels,
    channelLayout: audio.channel_layout,
    format: result.format?.format_name,
    tags: { ...(result.format?.tags ?? {}), ...(audio.tags ?? {}) },
  };
}

export async function createSynthetic(
  output: string,
  options: {
    duration: number;
    width?: number;
    height?: number;
    label?: string;
  },
): Promise<void> {
  const duration = positiveNumber(options.duration, "duration");
  const width = evenDimension(options.width ?? 320, "width");
  const height = evenDimension(options.height ?? 180, "height");
  const metadata = options.label?.trim()
    ? ["-metadata", `title=${options.label.trim()}`]
    : [];
  await renderToNewFile(output, (temporary) => [
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=${width}x${height}:rate=24:duration=${duration}`,
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=880:sample_rate=48000:duration=${duration}`,
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    ...metadata,
    "-movflags",
    "+faststart",
    "-shortest",
    temporary,
  ]);
}

export async function cut(
  input: string,
  output: string,
  options: { start: number; duration: number },
): Promise<void> {
  await assertReadableFile(input);
  const start = nonNegativeNumber(options.start, "start");
  const duration = positiveNumber(options.duration, "duration");
  const info = await probe(input);
  if (start >= info.duration)
    throw new Error("start must be before the end of the input");
  if (start + duration > info.duration + 0.05)
    throw new Error("cut exceeds the input duration");
  await renderToNewFile(output, (temporary) => [
    "-ss",
    String(start),
    "-i",
    input,
    "-t",
    String(duration),
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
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

export async function transcode(
  input: string,
  output: string,
  options: { width?: number; height?: number; fps?: number; crf?: number } = {},
): Promise<void> {
  await assertReadableFile(input);
  const width =
    options.width === undefined ? -2 : evenDimension(options.width, "width");
  const height =
    options.height === undefined ? -2 : evenDimension(options.height, "height");
  if (options.fps !== undefined) positiveNumber(options.fps, "fps");
  const crf = options.crf ?? 20;
  if (!Number.isInteger(crf) || crf < 0 || crf > 51)
    throw new Error("crf must be an integer from 0 to 51");

  const videoFilters: string[] = [];
  if (options.width !== undefined || options.height !== undefined)
    videoFilters.push(`scale=${width}:${height}`);
  if (options.fps !== undefined) videoFilters.push(`fps=${options.fps}`);
  await renderToNewFile(output, (temporary) => [
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    ...(videoFilters.length ? ["-vf", videoFilters.join(",")] : []),
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    String(crf),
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

export async function proxy(input: string, output: string): Promise<void> {
  await assertReadableFile(input);
  await renderToNewFile(output, (temporary) => [
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-vf",
    "scale='min(1280,iw)':-2:flags=lanczos,fps=24",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "28",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    temporary,
  ]);
}

export async function roughCut(
  clips: RoughCutClip[],
  output: string,
  options: {
    width?: number;
    height?: number;
    fps?: number;
    fade?: number;
  } = {},
): Promise<void> {
  if (clips.length === 0)
    throw new Error("roughCut requires at least one clip");
  const infos = await Promise.all(
    clips.map(async (clip) => {
      await assertReadableFile(clip.path, "clip");
      return await probe(clip.path);
    }),
  );
  const width = evenDimension(options.width ?? infos[0]!.width, "width");
  const height = evenDimension(options.height ?? infos[0]!.height, "height");
  const fps = positiveNumber(options.fps ?? 24, "fps");
  const fade = options.fade ?? 0;
  nonNegativeNumber(fade, "fade");

  const durations = clips.map((clip, index) => {
    const start = nonNegativeNumber(clip.start ?? 0, `clips[${index}].start`);
    const availableDuration = infos[index]!.duration - start;
    if (availableDuration <= 0)
      throw new Error(`clips[${index}].start is beyond the end of the clip`);
    const duration =
      clip.duration === undefined
        ? availableDuration
        : positiveNumber(clip.duration, `clips[${index}].duration`);
    if (duration > availableDuration + 0.05)
      throw new Error(`clips[${index}] exceeds its source duration`);
    return duration;
  });
  if (
    fade > 0 &&
    clips.length > 1 &&
    durations.some((duration) => fade >= duration)
  ) {
    throw new Error("fade must be shorter than every clip");
  }

  const filters: string[] = [];
  for (let index = 0; index < clips.length; index += 1) {
    const start = clips[index]!.start ?? 0;
    const duration = durations[index]!;
    filters.push(
      `[${index}:v:0]trim=start=${start}:duration=${duration},setpts=PTS-STARTPTS,` +
        `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${index}]`,
    );
    filters.push(
      infos[index]!.hasAudio
        ? `[${index}:a:0]atrim=start=${start}:duration=${duration},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo[a${index}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${duration},asetpts=PTS-STARTPTS[a${index}]`,
    );
  }

  let videoOutput: string;
  let audioOutput: string;
  if (clips.length === 1) {
    videoOutput = "v0";
    audioOutput = "a0";
  } else if (fade === 0) {
    const concatInputs = clips
      .map((_, index) => `[v${index}][a${index}]`)
      .join("");
    filters.push(`${concatInputs}concat=n=${clips.length}:v=1:a=1[vout][aout]`);
    videoOutput = "vout";
    audioOutput = "aout";
  } else {
    let currentVideo = "v0";
    let currentAudio = "a0";
    let combinedDuration = durations[0]!;
    for (let index = 1; index < clips.length; index += 1) {
      const nextVideo = `vx${index}`;
      const nextAudio = `ax${index}`;
      const offset = combinedDuration - fade;
      filters.push(
        `[${currentVideo}][v${index}]xfade=transition=fade:duration=${fade}:offset=${offset}[${nextVideo}]`,
      );
      filters.push(
        `[${currentAudio}][a${index}]acrossfade=d=${fade}:c1=tri:c2=tri[${nextAudio}]`,
      );
      currentVideo = nextVideo;
      currentAudio = nextAudio;
      combinedDuration += durations[index]! - fade;
    }
    videoOutput = currentVideo;
    audioOutput = currentAudio;
  }

  await renderToNewFile(output, (temporary) => [
    ...clips.flatMap((clip) => ["-i", clip.path]),
    "-filter_complex",
    filters.join(";"),
    "-map",
    `[${videoOutput}]`,
    "-map",
    `[${audioOutput}]`,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    "-shortest",
    temporary,
  ]);
}

export async function master(
  input: string,
  output: string,
  options: {
    format: "16:9" | "9:16" | "1:1";
    height?: number;
    audioPath?: string;
    /** Shown for exactly one frame, as a thumbnail; the video starts next. */
    coverPath?: string;
  },
): Promise<void> {
  await assertReadableFile(input);
  if (options.audioPath !== undefined)
    await assertReadableFile(options.audioPath, "audio");
  const defaultHeight = options.format === "9:16" ? 1920 : 1080;
  const height = evenDimension(options.height ?? defaultHeight, "height");
  const ratios: Record<typeof options.format, number> = {
    "16:9": 16 / 9,
    "9:16": 9 / 16,
    "1:1": 1,
  };
  const width = evenDimension(
    height * ratios[options.format],
    "calculated width",
  );
  const filter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
  if (options.coverPath !== undefined) {
    await assertReadableFile(options.coverPath, "cover");
    const info = await probe(input);
    const fps = positiveNumber(info.fps ?? 24, "fps");
    const audioInput = options.audioPath
      ? "[1:a:0]"
      : info.hasAudio
        ? "[0:a:0]"
        : undefined;
    const coverIndex = options.audioPath ? 2 : 1;
    const delay = Math.round(48_000 / fps);
    const still = (label: string, chain: string, output: string) =>
      `[${label}]${chain},fps=${fps},format=yuv420p,settb=1/${fps}`.concat(
        output,
      );
    await renderToNewFile(output, (temporary) => [
      "-i",
      input,
      ...(options.audioPath ? ["-i", options.audioPath] : []),
      "-i",
      options.coverPath!,
      "-filter_complex",
      [
        still(`${coverIndex}:v:0`, filter, ",trim=end_frame=1,setpts=N[cover]"),
        still("0:v:0", filter, ",setpts=N[body]"),
        `[cover][body]concat=n=2:v=1:a=0,settb=1/${fps},setpts=N[video]`,
        ...(audioInput
          ? [
              `${audioInput}aresample=48000,asetpts=N/SR/TB,adelay=${delay}S:all=1,apad[masteraudio]`,
            ]
          : []),
      ].join(";"),
      "-map",
      "[video]",
      ...(audioInput ? ["-map", "[masteraudio]"] : []),
      "-r",
      String(fps),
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
      "256k",
      "-ar",
      "48000",
      "-movflags",
      "+faststart",
      "-shortest",
      temporary,
    ]);
    return;
  }
  await renderToNewFile(output, (temporary) => [
    "-i",
    input,
    ...(options.audioPath ? ["-i", options.audioPath] : []),
    ...(options.audioPath
      ? ["-filter_complex", "[1:a:0]aresample=48000,apad[masteraudio]"]
      : []),
    "-map",
    "0:v:0",
    "-map",
    options.audioPath ? "[masteraudio]" : "0:a?",
    "-vf",
    filter,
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
    "256k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    "-shortest",
    temporary,
  ]);
}
