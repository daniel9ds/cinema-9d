import { constants } from "node:fs";
import { access, link, lstat, mkdir, unlink } from "node:fs/promises";
import {
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  parse,
  resolve,
} from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;

export async function resolveExecutable(name: string): Promise<string> {
  if (name.includes("/") || isAbsolute(name)) {
    await access(name, constants.X_OK);
    return resolve(name);
  }

  const directories = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const directory of directories) {
    const candidate = join(directory, name);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Continue through PATH.
    }
  }
  throw new Error(`Executable not found in PATH: ${name}`);
}

export async function runProcess(
  executable: string,
  args: readonly string[],
): Promise<{ stdout: string; stderr: string }> {
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < MAX_CAPTURE_BYTES) stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < MAX_CAPTURE_BYTES) stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
        return;
      }
      const detail = stderr.trim().split("\n").slice(-8).join("\n");
      reject(
        new Error(
          `Media process failed (${signal === null ? `exit ${String(code)}` : `signal ${signal}`})${detail ? `:\n${detail}` : ""}`,
        ),
      );
    });
  });
}

export async function assertReadableFile(
  path: string,
  label = "input",
): Promise<void> {
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    throw new Error(`${label} file does not exist: ${path}`);
  }
  if (stats.isSymbolicLink()) {
    throw new Error(`${label} must not be a symbolic link: ${path}`);
  }
  if (!stats.isFile())
    throw new Error(`${label} must be a regular file: ${path}`);
  await access(path, constants.R_OK);
}

export async function prepareNewOutputPath(output: string): Promise<string> {
  const absolute = resolve(output);
  if (!extname(absolute))
    throw new Error(`Output path must have a file extension: ${output}`);

  const parsed = parse(absolute);
  const segments = absolute
    .slice(parsed.root.length)
    .split("/")
    .filter(Boolean);
  let current = parsed.root;
  for (const segment of segments) {
    current = join(current, segment);
    try {
      const stats = await lstat(current);
      if (stats.isSymbolicLink()) {
        throw new Error(
          `Output path must not contain symbolic links: ${current}`,
        );
      }
      if (current === absolute)
        throw new Error(`Refusing to overwrite existing output: ${output}`);
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.startsWith("Output path") ||
          error.message.startsWith("Refusing to overwrite"))
      )
        throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      break;
    }
  }

  await mkdir(dirname(absolute), { recursive: true });
  return absolute;
}

export async function renderToNewFile(
  output: string,
  buildArgs: (temporaryOutput: string) => readonly string[],
): Promise<void> {
  const absolute = await prepareNewOutputPath(output);
  const extension = extname(absolute);
  const temporary = join(
    dirname(absolute),
    `.${parse(absolute).name}.cinema9d-${randomUUID()}${extension}`,
  );

  try {
    const ffmpeg = await resolveExecutable(
      process.env.CINEMA9D_FFMPEG ?? process.env.FFMPEG_PATH ?? "ffmpeg",
    );
    await runProcess(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-n",
      ...buildArgs(temporary),
    ]);
    await link(temporary, absolute);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

export function positiveNumber(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`${name} must be greater than zero`);
  return value;
}

export function nonNegativeNumber(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`${name} must be zero or greater`);
  return value;
}

export function evenDimension(value: number, name: string): number {
  positiveNumber(value, name);
  const rounded = Math.round(value);
  if (rounded < 2) throw new Error(`${name} must be at least 2`);
  return rounded % 2 === 0 ? rounded : rounded - 1;
}
