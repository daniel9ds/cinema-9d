import { lstat, open, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const LOCAL_ENV_TEMPLATE = `# CINEMA 9D AI STUDIO — configuração local, ignorada pelo Git.
# Cole a chave COMPLETA copiada de https://open.higgsfield.ai/api-keys
# Nunca inclua o prefixo "Key " no valor. Não envie a chave pelo chat.
HF_API_KEY=

# API: somente leitura/diagnóstico. Geração continua bloqueada neste preparo.
# O MCP segue independente desta configuração.
CINEMA_PROJECTS_DIR=./projects
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
`;

/** Creates a blank private file. Never reads, replaces or edits existing keys. */
export async function setupLocalEnvironment(directory = process.cwd()) {
  const file = resolve(directory, ".env");
  let handle;
  try {
    handle = await open(file, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      return {
        created: false,
        file,
        message: ".env já existe e foi preservado.",
      };
    throw new Error("Não foi possível criar o arquivo .env local.");
  }
  try {
    await handle.writeFile(LOCAL_ENV_TEMPLATE);
    await handle.sync();
  } finally {
    await handle.close();
  }
  return {
    created: true,
    file,
    message: ".env criado sem credenciais; acesso restrito ao usuário local.",
  };
}

/** Load only application fields; shell values take precedence. No values logged. */
export async function loadLocalEnvironment(
  directory = process.cwd(),
  environment: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const file = resolve(directory, ".env");
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink())
      throw new Error(".env precisa ser um arquivo local regular.");
    const entries = parseEnv(await readFile(file, "utf8"));
    for (const key of [
      "HF_API_KEY",
      "CINEMA_PROJECTS_DIR",
      "FFMPEG_PATH",
      "FFPROBE_PATH",
    ]) {
      if (environment[key] === undefined && entries[key] !== undefined)
        environment[key] = entries[key];
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error(
      "Não foi possível carregar o .env. Verifique formato, permissões e se é um arquivo regular.",
    );
  }
}
