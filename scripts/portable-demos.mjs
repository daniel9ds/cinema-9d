import {
  lstat,
  readFile,
  readdir,
  realpath,
  rename,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIRECTORS = new Set(["codex", "claude", "manual"]);
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const projectsRoot = path.join(repoRoot, "projects");
const projectsReal = await realpath(projectsRoot);

function inside(parent, candidate) {
  return candidate === parent || candidate.startsWith(`${parent}${path.sep}`);
}

async function regularFileWithin(file, parent) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink())
    throw new Error(`Arquivo inseguro: ${path.relative(repoRoot, file)}`);
  const resolved = await realpath(file);
  if (!inside(parent, resolved))
    throw new Error(
      `Arquivo fora da produção: ${path.relative(repoRoot, file)}`,
    );
  return resolved;
}

function withoutPortableMetadata(packet) {
  const copy = structuredClone(packet);
  delete copy.projectDirectory;
  delete copy.projectDirectoryBase;
  delete copy.packetVersion;
  delete copy.active_director;
  return JSON.stringify(copy);
}

const entries = await readdir(projectsRoot, { withFileTypes: true });
let scanned = 0;
let changed = 0;
const projects = [];

for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
  if (!/^DEMO_LOCAL_\d+$/.test(entry.name)) continue;
  if (!entry.isDirectory() || entry.isSymbolicLink())
    throw new Error(`Produção demo insegura: ${entry.name}`);

  const projectDir = path.join(projectsRoot, entry.name);
  const projectReal = await realpath(projectDir);
  if (!inside(projectsReal, projectReal))
    throw new Error(`Produção fora da raiz: ${entry.name}`);

  const headFile = path.join(projectDir, ".state", "HEAD");
  await regularFileWithin(headFile, projectReal);
  const revision = (await readFile(headFile, "utf8")).trim();
  if (!/^\d{8}$/.test(revision))
    throw new Error(`HEAD inválido na demo ${entry.name}`);

  const snapshotFile = path.join(
    projectDir,
    ".state",
    "revisions",
    `${revision}.json`,
  );
  await regularFileWithin(snapshotFile, projectReal);
  const snapshot = JSON.parse(await readFile(snapshotFile, "utf8"));
  if (
    snapshot.id !== entry.name ||
    snapshot.config?.demo !== true ||
    snapshot.config?.costControl?.allowPaid !== false ||
    !Array.isArray(snapshot.costs) ||
    snapshot.costs.length !== 0
  ) {
    throw new Error(`Produção não é demo local gratuita: ${entry.name}`);
  }

  const activeDirector = snapshot.config.active_director ?? "codex";
  if (!DIRECTORS.has(activeDirector))
    throw new Error(`Diretor inválido na demo ${entry.name}`);

  const tasksDir = path.join(projectDir, "tasks");
  const tasksInfo = await lstat(tasksDir);
  if (!tasksInfo.isDirectory() || tasksInfo.isSymbolicLink())
    throw new Error(`Diretório de tarefas inseguro: ${entry.name}`);
  const tasksReal = await realpath(tasksDir);
  if (!inside(projectReal, tasksReal))
    throw new Error(`Tarefas fora da produção: ${entry.name}`);

  const taskNames = (await readdir(tasksDir))
    .filter((name) => name.endsWith(".json"))
    .sort();

  for (const taskName of taskNames) {
    const taskFile = path.join(tasksDir, taskName);
    await regularFileWithin(taskFile, projectReal);
    const source = await readFile(taskFile, "utf8");
    const packet = JSON.parse(source);
    if (packet.project !== entry.name)
      throw new Error(
        `Pacote pertence a outro projeto: ${entry.name}/${taskName}`,
      );

    if (path.isAbsolute(packet.projectDirectory)) {
      const oldDirectory = await realpath(packet.projectDirectory);
      if (oldDirectory !== projectReal)
        throw new Error(
          `Caminho absoluto inesperado: ${entry.name}/${taskName}`,
        );
    } else if (packet.projectDirectory !== "..") {
      throw new Error(`Caminho relativo inesperado: ${entry.name}/${taskName}`);
    }

    const semanticBefore = withoutPortableMetadata(packet);
    packet.projectDirectory = "..";
    packet.projectDirectoryBase = "packet-directory";
    packet.packetVersion = 2;
    packet.active_director = activeDirector;
    if (withoutPortableMetadata(packet) !== semanticBefore)
      throw new Error(
        `Conteúdo não portável alterado: ${entry.name}/${taskName}`,
      );

    const next = `${JSON.stringify(packet, null, 2)}\n`;
    scanned += 1;
    if (next === source) continue;

    const temporary = `${taskFile}.portable-${process.pid}.tmp`;
    await writeFile(temporary, next, { encoding: "utf8", flag: "wx" });
    await rename(temporary, taskFile);
    changed += 1;
  }

  projects.push(entry.name);
}

console.log(JSON.stringify({ projects, scanned, changed }));
