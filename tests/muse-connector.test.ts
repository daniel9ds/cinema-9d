import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { mixAudioLayers } from "../src/media/audio.js";
import { master, probe } from "../src/media/ffmpeg.js";
import { runProcess } from "../src/media/process.js";
import { submittedJobId } from "../src/orchestrator/mcp-dispatch.js";
import {
  HiggsfieldProvider,
  MockMcpTransport,
  validateModelRequest,
} from "../src/providers/index.js";
import {
  choosePreferredModel,
  chooseShotModel,
} from "../src/providers/model-router.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-muse-"),
);
after(async () => await rm(root, { recursive: true, force: true }));

const current = {
  generate: "mcp__higgsfield__generate_video",
  explore: "mcp__higgsfield__models_explore",
  estimate: "mcp__higgsfield__estimate_video_cost",
};
const params = {
  model: "muse_video_2_0",
  prompt: "Teste",
  duration: 8,
  aspect_ratio: "9:16",
};

test("reconhece os nomes atuais do conector e adapta models_explore", async () => {
  const transport = new MockMcpTransport({
    tools: Object.values(current),
    responses: {
      [current.explore]: { items: [{ id: "muse_video_2_0" }] },
      [current.estimate]: { cost: { credits: 8, credits_exact: 8 } },
    },
  });
  const provider = new HiggsfieldProvider(transport);
  const detection = await provider.detect();
  assert.equal(detection.generationReady, true);
  assert.deepEqual(detection.missingTools, []);
  assert.equal((await provider.getModel("muse_video_2_0"))?.id, params.model);
  await provider.listModels("muse", 5);
  assert.deepEqual(await provider.estimateVideo(params), {
    known: true,
    credits: 8,
  });
  assert.deepEqual(
    transport.calls.map((call) => [call.name, call.args]),
    [
      [current.explore, { action: "get", model_id: "muse_video_2_0" }],
      [
        current.explore,
        { action: "search", query: "muse", type: "video", limit: 5 },
      ],
      [current.estimate, { params }],
    ],
  );
});

test("duas ferramentas de geração são ambíguas e nada é chamado", async () => {
  const transport = new MockMcpTransport({
    tools: [current.generate, "mcp__codex_apps__higgsfield_generate_video"],
  });
  const provider = new HiggsfieldProvider(transport);
  assert.equal((await provider.detect()).generationReady, false);
  await assert.rejects(
    provider.submitVideo(provider.prepareVideo(params), () => true),
    /mais de uma ferramenta/,
  );
  assert.equal(transport.calls.length, 0);
});

test("lê o job do recibo em texto e não adivinha recibo ambíguo", () => {
  const id = "cf6575ce-9464-46ad-98cf-30b4adecc28b";
  const other = "b3a1d972-34f4-4077-9986-45b9b823bf68";
  const receipt = `Submitted 1 job. If a widget is visible...\n- ${id}  "Prompt\n- ${other} texto"`;
  assert.equal(submittedJobId([receipt, "Outro aviso"]), id);
  assert.equal(submittedJobId(receipt), id);
  assert.equal(submittedJobId({ results: [{ id: "job_1" }] }), "job_1");
  assert.equal(submittedJobId(`Submitted 2 jobs.\n- ${id}`), undefined);
  assert.equal(submittedJobId({ unlim_choice: true }), undefined);
  assert.equal(submittedJobId(null), undefined);
  assert.equal(
    submittedJobId({ results: [{ id: "a" }, { id: "b" }] }),
    undefined,
  );
});

test("rotas do Muse seguem a tabela da spec", async () => {
  const model = async (shot: Parameters<typeof chooseShotModel>[0]) =>
    (await chooseShotModel(shot)).model;
  const motion = "complex_body_motion";
  assert.equal(
    await model({ duration: 8, features: [motion] }),
    "seedance_2_0",
  );
  assert.equal(await model({ duration: 8 }), "cinematic_studio_3_0");
  assert.equal(
    await model({ duration: 8, features: ["budget_priority"] }),
    "muse_video_2_0",
  );
  assert.equal(
    await model({ duration: 8, features: ["budget_priority", motion] }),
    "seedance_2_0",
  );
  for (const duration of [15.1, 20, 30])
    assert.equal(
      await model({ duration, features: [motion] }),
      "muse_video_2_0",
    );
  assert.equal(
    await model({ duration: 31, features: [motion] }),
    "seedance_2_0",
  );
  for (const [duration, valid] of [
    [3, false],
    [4, true],
    [30, true],
    [31, false],
  ] as const)
    assert.equal(
      (await validateModelRequest({ ...params, duration, aspectRatio: "9:16" }))
        .valid,
      valid,
    );
});

test("modelo preferido vale para a produção e nunca troca sozinho", async () => {
  const shot = { id: "SHOT_001", duration: 4, features: ["product_macro"] };
  const route = await choosePreferredModel(shot, "muse_video_2_0", ["9:16"]);
  assert.equal(route.model, "muse_video_2_0");
  assert.match(route.reason, /cinematic_studio_3_0/);
  await assert.rejects(
    choosePreferredModel({ ...shot, duration: 31 }, "muse_video_2_0", ["9:16"]),
    /SHOT_001 incompativel/,
  );
  await assert.rejects(
    choosePreferredModel(shot, "nao_existe", ["9:16"]),
    /nao esta habilitado/,
  );
});

async function pcm(file: string, filter: string): Promise<Int16Array> {
  const raw = `${file}.${Math.random().toString(36).slice(2)}.raw`;
  await runProcess("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-af",
    filter,
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "s16le",
    raw,
  ]);
  const { readFile } = await import("node:fs/promises");
  const data = await readFile(raw);
  return new Int16Array(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
  );
}
const rmsDb = (samples: Int16Array, from: number, to: number) => {
  const part = samples.subarray(from * 48_000, to * 48_000);
  return (
    20 *
    Math.log10(
      Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length) / 32_768,
    )
  );
};

test("camadas mantêm o volume quando outras entram ou saem, sem estourar", async () => {
  const layers = [];
  for (let i = 0; i < 3; i += 1) {
    const file = path.join(root, `tone${i}.wav`);
    await runProcess("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${300 * (i + 1)}:duration=1`,
      file,
    ]);
    layers.push({ path: file, start: i * 1.5 });
  }
  const mixed = path.join(root, "mix.wav");
  await mixAudioLayers(layers, mixed, { normalize: false });
  const samples = await pcm(mixed, "anull");
  const levels = [0.2, 1.7, 3.2].map((t) => rmsDb(samples, t, t + 0.6));
  assert.ok(Math.max(...levels) - Math.min(...levels) < 0.5, `${levels}`);

  const loud = path.join(root, "loud.wav");
  await mixAudioLayers(
    layers.map((layer) => ({ path: layer.path, gain: 8 })),
    loud,
    { normalize: false },
  );
  const peak = (await pcm(loud, "anull")).reduce(
    (max, v) => Math.max(max, Math.abs(v)),
    0,
  );
  assert.ok(peak < 32_767 * 0.9, `${peak}`);
});

test("capa ocupa um quadro e mantém som e imagem em sincronia", async () => {
  const source = path.join(root, "video.mp4");
  // Noise has a single alignment, so the measured delay is unambiguous.
  await runProcess("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=180x320:rate=24:duration=1",
    "-f",
    "lavfi",
    "-i",
    "anoisesrc=duration=1:seed=7:amplitude=0.4",
    "-shortest",
    source,
  ]);
  const cover = path.join(root, "capa.png");
  await runProcess("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:size=180x320",
    "-frames:v",
    "1",
    cover,
  ]);
  const plain = path.join(root, "plain.mp4");
  const covered = path.join(root, "covered.mp4");
  await master(source, plain, { format: "9:16", height: 320 });
  await master(source, covered, {
    format: "9:16",
    height: 320,
    coverPath: cover,
  });
  const frames = async (file: string) =>
    Number(
      (
        await runProcess("ffprobe", [
          "-v",
          "error",
          "-count_frames",
          "-select_streams",
          "v",
          "-show_entries",
          "stream=nb_read_frames",
          "-of",
          "csv=p=0",
          file,
        ])
      ).stdout.trim(),
    );
  assert.equal(await frames(covered), (await frames(plain)) + 1);
  const pixel = async (file: string, frame: number) => {
    const raw = path.join(root, `${path.basename(file)}-${frame}.raw`);
    await runProcess("ffmpeg", [
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      `select=eq(n\\,${frame}),scale=8:8,format=rgb24`,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      raw,
    ]);
    const { readFile } = await import("node:fs/promises");
    return [...(await readFile(raw))];
  };
  const distance = (a: number[], b: number[]) =>
    a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length;
  const [r, g, b] = await pixel(covered, 0);
  assert.ok(r! > 200 && g! < 60 && b! < 60);
  assert.ok(distance(await pixel(covered, 1), await pixel(plain, 0)) < 8);

  const fps = (await probe(plain)).fps!;
  const [a, c] = [await pcm(plain, "anull"), await pcm(covered, "anull")];
  const expected = Math.round(48_000 / fps);
  const score = (lag: number) => {
    let error = 0;
    for (let i = 5_000; i < 9_000; i += 1)
      error += Math.abs(c[i + lag]! - a[i]!);
    return error;
  };
  let best = 0;
  for (let lag = 0; lag <= expected * 2; lag += 1)
    if (score(lag) < score(best)) best = lag;
  assert.ok(Math.abs(best - expected) <= 48, `${best}/${expected}`);
});
