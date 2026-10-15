import { cp, mkdir } from "node:fs/promises";
// Build assets are generated only inside this checkout's ignored dist folder.
await mkdir(new URL("../dist/config/", import.meta.url), { recursive: true });
await cp(
  new URL("../config/", import.meta.url),
  new URL("../dist/config/", import.meta.url),
  { recursive: true },
);
await mkdir(new URL("../dist/templates/", import.meta.url), { recursive: true });
await cp(new URL("../templates/", import.meta.url), new URL("../dist/templates/", import.meta.url), { recursive: true });
await mkdir(new URL("../dist/scripts/", import.meta.url), { recursive: true });
await cp(
  new URL("./blender-vfx.py", import.meta.url),
  new URL("../dist/scripts/blender-vfx.py", import.meta.url),
);
