import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { rm } from "node:fs/promises";
import { normalizeAudio, mixAudioLayers } from "../src/media/audio.js";
import { autoColor } from "../src/media/color.js";
import {
  available,
  createSynthetic,
  cut,
  master,
  probe,
  probeAudio,
  proxy,
  roughCut,
  transcode,
} from "../src/media/ffmpeg.js";
import { runProcess } from "../src/media/process.js";
import { exportEdl } from "../src/media/timeline.js";
import {
  aiUpscale,
  aiUpscaleAvailability,
  localResize,
} from "../src/media/upscale.js";

const workspace = await mkdtemp(
  join(await realpath(tmpdir()), "cinema9d-media-"),
);
after(async () => await rm(workspace, { recursive: true, force: true }));

test("detects FFmpeg and creates safe, probeable synthetic media", async () => {
  const binaries = await available();
  assert.match(binaries.ffmpeg, /ffmpeg$/);
  assert.match(binaries.ffprobe, /ffprobe$/);

  const clip = join(workspace, "synthetic.mp4");
  await createSynthetic(clip, {
    duration: 0.7,
    width: 160,
    height: 90,
    label: "CINEMA 9D TEST",
  });
  const info = await probe(clip);
  assert.equal(info.width, 160);
  assert.equal(info.height, 90);
  assert.equal(info.hasAudio, true);
  assert.ok(info.duration >= 0.6 && info.duration <= 0.9);

  await assert.rejects(
    createSynthetic(clip, { duration: 0.2 }),
    /Refusing to overwrite existing output/,
  );
  const symlinkOutput = join(workspace, "linked.mp4");
  await symlink(clip, symlinkOutput);
  await assert.rejects(
    createSynthetic(symlinkOutput, { duration: 0.2 }),
    /symbolic links/,
  );
});

test("cuts, normalizes mixed clips, fades, proxies, colors, resizes and masters", async () => {
  const clipA = join(workspace, "clip-a.mp4");
  const clipB = join(workspace, "clip-b-silent.mp4");
  await createSynthetic(clipA, { duration: 0.8, width: 160, height: 90 });
  const { ffmpeg } = await available();
  await runProcess(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    "-n",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=120x120:rate=30:duration=0.7",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    clipB,
  ]);

  const excerpt = join(workspace, "excerpt.mp4");
  await cut(clipA, excerpt, { start: 0.1, duration: 0.4 });
  assert.ok((await probe(excerpt)).duration >= 0.35);

  const transcoded = join(workspace, "transcoded.mp4");
  await transcode(excerpt, transcoded, { width: 128, fps: 20, crf: 24 });
  const transcodedInfo = await probe(transcoded);
  assert.equal(transcodedInfo.width, 128);
  assert.equal(Math.round(transcodedInfo.fps ?? 0), 20);

  const rough = join(workspace, "rough.mp4");
  await roughCut(
    [
      { path: clipA, duration: 0.6 },
      { path: clipB, duration: 0.6 },
    ],
    rough,
    { width: 160, height: 90, fps: 24, fade: 0.1 },
  );
  const roughInfo = await probe(rough);
  assert.deepEqual(
    [roughInfo.width, roughInfo.height, roughInfo.hasAudio],
    [160, 90, true],
  );
  assert.ok(roughInfo.duration >= 1 && roughInfo.duration <= 1.25);

  const proxyOutput = join(workspace, "proxy.mp4");
  await proxy(rough, proxyOutput);
  assert.equal((await probe(proxyOutput)).width, 160);

  const colored = join(workspace, "colored.mp4");
  await autoColor(proxyOutput, colored);
  assert.deepEqual(
    [(await probe(colored)).width, (await probe(colored)).height],
    [160, 90],
  );

  const resized = join(workspace, "resized.mp4");
  await localResize(colored, resized, { height: 72 });
  assert.equal((await probe(resized)).height, 72);

  const mastered = join(workspace, "master-square.mp4");
  await master(resized, mastered, { format: "1:1", height: 96 });
  const masterInfo = await probe(mastered);
  assert.deepEqual(
    [masterInfo.width, masterInfo.height, masterInfo.hasAudio],
    [96, 96, true],
  );
});

test("normalizes and mixes layered audio, and exports a CMX 3600 EDL", async () => {
  const source = join(workspace, "audio-source.mp4");
  await createSynthetic(source, { duration: 0.6, width: 128, height: 72 });
  const normalized = join(workspace, "normalized.wav");
  await normalizeAudio(source, normalized);
  const normalizedInfo = await probeAudio(normalized);
  assert.ok(normalizedInfo.duration >= 0.5);
  assert.equal(normalizedInfo.sampleRate, 48_000);

  const mixed = join(workspace, "mixed.wav");
  await mixAudioLayers(
    [
      { path: normalized, gain: 0.7 },
      { path: normalized, gain: 0.25, start: 0.1, duration: 0.35 },
    ],
    mixed,
  );
  const mixedInfo = await probeAudio(mixed);
  assert.ok(mixedInfo.duration >= 0.5);
  assert.equal(mixedInfo.channels, 2);

  const edl = join(workspace, "edit", "rough-cut.edl");
  await exportEdl(
    [
      { path: source, start: 0, duration: 0.3, name: "SHOT_001_v001.mp4" },
      { path: source, start: 0.2, duration: 0.3, name: "SHOT_002_v002.mp4" },
    ],
    edl,
    { title: "Cinema 9D Test", fps: 24 },
  );
  const edlText = await readFile(edl, "utf8");
  assert.match(edlText, /TITLE: Cinema 9D Test/);
  assert.match(edlText, /SHOT_001_v001\.mp4/);
  await assert.rejects(
    exportEdl([{ path: source, duration: 0.2 }], edl),
    /Refusing to overwrite/,
  );

  const actualDirectory = join(workspace, "actual-edl-dir");
  const linkedDirectory = join(workspace, "linked-edl-dir");
  await exportEdl(
    [{ path: source, duration: 0.2 }],
    join(actualDirectory, "existing.edl"),
  );
  await symlink(actualDirectory, linkedDirectory);
  await assert.rejects(
    exportEdl(
      [{ path: source, duration: 0.2 }],
      join(linkedDirectory, "blocked.edl"),
    ),
    /symbolic links/,
  );
});

test("reports AI upscale as unavailable while keeping local resize separate", async () => {
  assert.equal(aiUpscaleAvailability().available, false);
  await assert.rejects(
    aiUpscale("input.mp4", "output.mp4"),
    /No AI upscale provider/,
  );
});
