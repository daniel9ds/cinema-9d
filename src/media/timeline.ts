import { writeFile } from "node:fs/promises";
import {
  assertReadableFile,
  nonNegativeNumber,
  positiveNumber,
  prepareNewOutputPath,
} from "./process.js";

export interface TimelineClip {
  path: string;
  start?: number;
  duration: number;
  name?: string;
}

export async function exportEdl(
  clips: TimelineClip[],
  output: string,
  options: { title?: string; fps?: number } = {},
): Promise<void> {
  if (clips.length === 0)
    throw new Error("exportEdl requires at least one clip");
  const fps = positiveNumber(options.fps ?? 24, "fps");
  if (!Number.isInteger(fps)) throw new Error("EDL fps must be an integer");
  await Promise.all(
    clips.map(
      async (clip) => await assertReadableFile(clip.path, "timeline clip"),
    ),
  );

  const lines = [
    `TITLE: ${sanitize(options.title ?? "CINEMA 9D ROUGH CUT")}`,
    "FCM: NON-DROP FRAME",
    "",
  ];
  let recordFrame = 0;
  clips.forEach((clip, index) => {
    const sourceStart = Math.round(
      nonNegativeNumber(clip.start ?? 0, `clips[${index}].start`) * fps,
    );
    const durationFrames = Math.round(
      positiveNumber(clip.duration, `clips[${index}].duration`) * fps,
    );
    const sourceEnd = sourceStart + durationFrames;
    const recordEnd = recordFrame + durationFrames;
    const reel = `AX${String(index + 1).padStart(3, "0")}`.slice(0, 8);
    lines.push(
      `${String(index + 1).padStart(3, "0")}  ${reel.padEnd(8)} V     C        ` +
        `${timecode(sourceStart, fps)} ${timecode(sourceEnd, fps)} ${timecode(recordFrame, fps)} ${timecode(recordEnd, fps)}`,
      `* FROM CLIP NAME: ${sanitize(clip.name ?? clip.path)}`,
      "",
    );
    recordFrame = recordEnd;
  });

  const safeOutput = await prepareNewOutputPath(output);
  await writeFile(safeOutput, `${lines.join("\n")}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
}

function timecode(frames: number, fps: number): string {
  const frame = frames % fps;
  const totalSeconds = Math.floor(frames / fps);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return [hours, minutes, seconds, frame]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function sanitize(value: string): string {
  return value.replaceAll(/[\r\n]/g, " ").trim();
}
