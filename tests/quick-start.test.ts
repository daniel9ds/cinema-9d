import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { wizard } from "../src/wizard.js";

const repo = path.resolve(import.meta.dirname, "..");

function npmStart(args: string[], cwd = repo) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const child = spawn("npm", ["start", "--", ...args], {
        cwd,
        env: { ...process.env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    },
  );
}

const yaml = `
name: Base
active_director: codex
objective: Validar inicio rapido
duration: 8
formats: ["16:9"]
approvals: { mode: guided, gates: [] }
costControl: { allowPaid: false }
`;

test("npm start cria por --from na raiz temporária e preserva segurança e lock", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cinema-quick-"));
  const source = path.join(root, "project.yaml");
  await writeFile(source, yaml);

  const result = await npmStart([
    "--from",
    source,
    "--root",
    root,
    "--name",
    "Atalho Seguro",
    "--director",
    "manual",
    "--duration",
    "12",
  ]);
  assert.equal(result.code, 0, result.stderr);

  const project = parse(
    await readFile(path.join(root, "Atalho_Seguro", "project.yaml"), "utf8"),
  );
  assert.equal(project.name, "Atalho Seguro");
  assert.equal(project.active_director, "manual");
  assert.equal(project.duration, 12);
  assert.equal(project.costControl.allowPaid, false);
  assert.equal(project.approvals.mode, "guided");
  assert.ok(project.director_session === undefined);
  const state = JSON.parse(
    await readFile(
      path.join(root, "Atalho_Seguro", ".state/revisions/00000002.json"),
      "utf8",
    ),
  );
  assert.equal(state.director_session.director, "manual");
  assert.match(state.director_session.session, /^[0-9a-f-]{36}$/i);
});

test("npm start recusa nome duplicado sem sobrescrever", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cinema-duplicate-"));
  const source = path.join(root, "project.yaml");
  await writeFile(source, yaml);
  const args = ["--from", source, "--root", root];
  const first = await npmStart(args);
  assert.equal(first.code, 0, first.stderr);
  const before = await readFile(
    path.join(root, "Base", "project.yaml"),
    "utf8",
  );
  const second = await npmStart(args);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr, /EEXIST|exist/i);
  assert.equal(
    await readFile(path.join(root, "Base", "project.yaml"), "utf8"),
    before,
  );
});

test("prefills não repetem perguntas e Human Gates continua primeiro", async () => {
  const questions: string[] = [];
  const answers = [
    "semi",
    "Objetivo",
    "",
    "",
    "16:9",
    "",
    "",
    "n",
    "n",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "advertising",
    "0",
    "BRL",
    "n",
    "2",
    "n",
    "n",
    "n",
    "n",
    "off",
    "MP4 H.264",
  ];
  const config = await wizard(
    async (question) => {
      questions.push(question);
      return answers.shift() ?? "";
    },
    { name: "Prefill", active_director: "claude", duration: 25 },
  );
  assert.match(questions[0]!, /Como deseja trabalhar/);
  assert.ok(!questions.some((q) => q.startsWith("Nome do projeto")));
  assert.ok(!questions.some((q) => q.startsWith("Diretor Geral ativo")));
  assert.ok(!questions.some((q) => q.startsWith("Duração em segundos")));
  assert.equal(config.name, "Prefill");
  assert.equal(config.active_director, "claude");
  assert.equal(config.duration, 25);
  assert.equal(config.costControl.allowPaid, false);
});

test("npm start --help é curto, não cria projeto, e pipe sem --from falha claro", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cinema-help-"));
  const help = await npmStart(["--help", "--root", root]);
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /início rápido/i);
  assert.match(help.stdout, /--from ARQUIVO/);
  assert.doesNotMatch(help.stdout, /claim-dispatch/);

  const piped = await npmStart(["--root", root]);
  assert.notEqual(piped.code, 0);
  assert.match(piped.stderr, /não interativa.*--from ARQUIVO/i);
});
