import assert from "node:assert/strict";
import {
  access,
  chmod,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { BlenderVfxProvider } from "../src/providers/blender-local.js";
import {
  assertBlenderVfxWritable,
  registerBlenderMcpVfx,
} from "../src/core/blender-vfx.js";
import { STAGES, type ProjectState } from "../src/core/schema.js";
import type { Store } from "../src/core/storage.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-blender-"),
);
after(async () => await rm(root, { recursive: true, force: true }));

async function fakeBlender() {
  const executable = path.join(root, "fake-blender.mjs");
  await writeFile(
    executable,
    `#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
if (process.argv.includes("--version")) { console.log("Blender 4.5.0 fake"); process.exit(0); }
const marker = process.argv.lastIndexOf("--");
const args = process.argv.slice(marker + 1);
const output = args[args.indexOf("--output") + 1];
await writeFile(output, "fake-render");
`,
  );
  await chmod(executable, 0o700);
  return executable;
}

const scene = {
  version: 1 as const,
  fps: 24,
  frameStart: 1,
  frameEnd: 24,
  width: 64,
  height: 64,
  transparent: true,
  output: "png" as const,
  operations: [
    {
      type: "create_object" as const,
      name: "Logo",
      primitive: "cube" as const,
    },
    {
      type: "material" as const,
      target: "Logo",
      color: [0.1, 0.2, 0.3, 1] as [number, number, number, number],
      emissionColor: [1, 0.4, 0.1, 1] as [number, number, number, number],
      emissionStrength: 3,
    },
  ],
};

test("detecta Blender local sem confundir o provider com MCP", async () => {
  const provider = new BlenderVfxProvider(await fakeBlender());
  const status = await provider.detect();
  assert.equal(status.available, true);
  assert.equal(status.version, "Blender 4.5.0 fake");
  assert.equal(status.mcp, "host-managed-separate");
});

test("render local usa argv sem shell e cria outputs versionados sem sobrescrever", async () => {
  const project = path.join(root, "production");
  const provider = new BlenderVfxProvider(await fakeBlender());
  const first = await provider.render(project, scene);
  const second = await provider.render(project, scene);
  assert.equal(first.output, "vfx/blender/render_v001.png");
  assert.equal(second.output, "vfx/blender/render_v002.png");
  assert.equal(
    await readFile(path.join(project, first.output), "utf8"),
    "fake-render",
  );
  assert.match(
    await readFile(path.join(project, first.scene), "utf8"),
    /"emissionStrength": 3/,
  );
  assert.notEqual(first.scene, second.scene);
});

const macBlender = "/Applications/Blender.app/Contents/MacOS/Blender";
const hasMacBlender = await access(macBlender).then(
  () => true,
  () => false,
);
test(
  "renderiza PNG e SVG multipath no Blender oficial quando instalado",
  { skip: !hasMacBlender },
  async () => {
    const project = path.join(root, "real-blender");
    await writeFile(
      path.join(root, "pixel.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mNkYPj/n4GBgYGJAQoAHgQCAf2n8jQAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    await writeFile(
      path.join(root, "logo.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><path d="M0 0h1v1H0z"/><path d="M2 0h1v1H2z"/></svg>',
    );
    await import("node:fs/promises").then(async ({ mkdir, copyFile }) => {
      await mkdir(path.join(project, "references"), { recursive: true });
      await copyFile(
        path.join(root, "pixel.png"),
        path.join(project, "references/pixel.png"),
      );
      await copyFile(
        path.join(root, "logo.svg"),
        path.join(project, "references/logo.svg"),
      );
    });
    const provider = new BlenderVfxProvider();
    const result = await provider.render(project, {
      version: 1,
      fps: 24,
      frameStart: 1,
      frameEnd: 24,
      width: 64,
      height: 64,
      transparent: true,
      output: "png",
      operations: [
        { type: "import_image", name: "Plate", path: "references/pixel.png" },
        {
          type: "import_svg",
          name: "LogoSvg",
          path: "references/logo.svg",
          location: [-1, 0, 0.1],
        },
        { type: "extrude", target: "LogoSvg", depth: 0.05 },
        {
          type: "material",
          target: "LogoSvg",
          color: [1, 0.2, 0.1, 1],
          emissionColor: [1, 0.2, 0.1, 1],
          emissionStrength: 2,
        },
      ],
    });
    assert.equal(result.output, "vfx/blender/render_v001.png");
    const rendered = await readFile(path.join(project, result.output));
    assert.deepEqual(
      [...rendered.subarray(0, 8)],
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
  },
);

test("recusa nomes injetáveis e imports que escapam da produção", async () => {
  const provider = new BlenderVfxProvider(await fakeBlender());
  await assert.rejects(
    provider.render(path.join(root, "invalid-name"), {
      ...scene,
      operations: [
        { type: "create_object", name: "Logo;touch_pwn", primitive: "cube" },
      ],
    }),
    /Invalid string/,
  );
  await assert.rejects(
    provider.render(path.join(root, "traversal"), {
      ...scene,
      operations: [
        { type: "import_svg", name: "Logo", path: "../outside.svg" },
      ],
    }),
    /Caminho fora do projeto/,
  );
});

function guardState(
  status: "pending" | "awaiting_approval" = "pending",
): ProjectState {
  return {
    stages: Object.fromEntries(
      STAGES.map((stage) => [
        stage,
        {
          status:
            stage === "generation"
              ? status
              : STAGES.indexOf(stage) < STAGES.indexOf("generation")
                ? "complete"
                : "pending",
          artifacts: [],
        },
      ]),
    ),
    costs: [],
    preproductionCosts: [],
    voicePreviewCosts: [],
    keyframeCosts: [],
    shots: [],
    people: [],
    voice_profiles: [],
    events: [],
  } as unknown as ProjectState;
}

test("guarda VFX recusa gate congelado e qualquer dispatch pendente", () => {
  assert.throws(
    () => assertBlenderVfxWritable(guardState("awaiting_approval")),
    /congelada por gate/,
  );
  const pending = guardState();
  pending.costs = [{ status: "unknown" }] as ProjectState["costs"];
  assert.throws(
    () => assertBlenderVfxWritable(pending),
    /Reconcilie ações pendentes/,
  );
  assert.equal(assertBlenderVfxWritable(guardState()), "generation");
});

test("registra recibo MCP oficial válido e falha fechado para resposta isError", async () => {
  const directory = path.join(root, "mcp-register");
  await import("node:fs/promises").then(({ mkdir }) =>
    mkdir(path.join(directory, "vfx"), { recursive: true }),
  );
  await writeFile(path.join(directory, "vfx/scene.blend"), "blend-fixture");
  await writeFile(
    path.join(directory, "vfx/output.png"),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]),
  );
  await writeFile(
    path.join(directory, "vfx/receipt.json"),
    JSON.stringify({
      provider: "blender-mcp-official",
      tool: "execute_blender_code",
      observedAt: new Date().toISOString(),
      response: { isError: false, structuredContent: { status: "ok" } },
    }),
  );
  const state = guardState();
  const store = {
    transaction: async (_project: string, callback: Function) =>
      callback(state, directory),
  } as unknown as Store;
  const record = await registerBlenderMcpVfx(store, "fixture", {
    scenePath: "vfx/scene.blend",
    outputPath: "vfx/output.png",
    receiptPath: "vfx/receipt.json",
  });
  assert.equal(record.transport, "blender-mcp-official");
  assert.equal(state.vfxArtifacts?.length, 1);

  await writeFile(
    path.join(directory, "vfx/bad-receipt.json"),
    JSON.stringify({
      provider: "blender-mcp-official",
      tool: "execute_blender_code",
      observedAt: new Date().toISOString(),
      response: { isError: true, structuredContent: { status: "ok" } },
    }),
  );
  await assert.rejects(
    registerBlenderMcpVfx(store, "fixture", {
      scenePath: "vfx/scene.blend",
      outputPath: "vfx/output.png",
      receiptPath: "vfx/bad-receipt.json",
    }),
    /Invalid input/,
  );
});
