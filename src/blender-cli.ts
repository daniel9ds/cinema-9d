#!/usr/bin/env node
import { parseArgs } from "node:util";
import { z } from "zod";
import { Store } from "./core/storage.js";
import { renderBlenderVfx } from "./core/blender-vfx.js";
import { BlenderVfxProvider } from "./providers/blender-local.js";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    executable: { type: "string" },
    root: { type: "string" },
    project: { type: "string" },
    scene: { type: "string" },
    director: { type: "string" },
    session: { type: "string" },
  },
});
const provider = new BlenderVfxProvider(values.executable);
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));

if (positionals[0] === "status") {
  print(await provider.detect());
} else if (positionals[0] === "render") {
  if (!values.project || !values.scene)
    throw Error("render exige --project ID e --scene ARQUIVO.");
  const director = z
    .enum(["codex", "claude", "manual"])
    .parse(values.director ?? process.env.CINEMA_DIRECTOR);
  const session = z
    .uuid()
    .parse(values.session ?? process.env.CINEMA_DIRECTOR_SESSION);
  const store = new Store(values.root, { director, session });
  const result = await renderBlenderVfx(
    store,
    values.project,
    values.scene,
    provider,
  );
  print(result);
} else {
  throw Error("Use status ou render.");
}
