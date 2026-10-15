import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";

// No dotenv, network, shell evaluation, credential values or content in reports.
// Ignored files are never opened. Forbidden names are rejected before reading.
const MAX_BYTES = 2 * 1024 * 1024;
const findings = [];
let checked = 0;
const history = process.argv.slice(2).includes("--history");
if (process.argv.slice(2).some((arg) => arg !== "--history")) {
  process.stderr.write("Uso: npm run security:check -- [--history]\n");
  process.exit(2);
}

function git(args, cwd, encoding = "utf8") {
  return execFileSync("git", args, {
    cwd,
    encoding,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function report(scope, file, rule, line) {
  findings.push({ scope, file, rule, ...(line ? { line } : {}) });
}

function forbidden(file) {
  const parts = file.split("/");
  const base = parts.at(-1);
  if (
    parts.some(
      (part) => /^\.env(?:\..*)?$/.test(part) && part !== ".env.example",
    )
  )
    return "local-environment";
  if (
    parts.some((part) =>
      /^(node_modules|dist|__MACOSX|\.DS_Store|\.ssh|\.aws|\.state|\.codex|\.claude|coverage|tmp|\.tmp)$/.test(
        part,
      ),
    )
  )
    return "local-artifact";
  if (file.startsWith("projects/") && file !== "projects/.gitkeep")
    return "local-production";
  if (
    /^(?:id_rsa|id_ed25519|credentials(?:\..*)?|secrets?(?:\.(?:json|ya?ml|toml|txt))?|\.npmrc|\.netrc|\.pypirc|\.git-credentials)$/i.test(
      base,
    )
  )
    return "credential-file";
  if (
    /\.(?:pem|key|p12|pfx|keystore|zip|tar|gz|log|sqlite|db|mp4|mov|wav|mp3)$/i.test(
      base,
    )
  )
    return "private-or-generated-file";
}

const patterns = [
  [
    "private-key",
    /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g,
  ],
  [
    "openai-or-anthropic-key",
    /\bsk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{20,}\b/g,
  ],
  [
    "github-token",
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/g,
  ],
  ["aws-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["google-api-key", /\bAIza[A-Za-z0-9_-]{30,}\b/g],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g],
  ["stripe-secret", /\b[rs]k_live_[A-Za-z0-9]{16,}\b/g],
  ["huggingface-token", /\bhf_[A-Za-z0-9]{30,}\b/g],
  ["bearer-token", /\bBearer\s+[A-Za-z0-9_.~-]{20,}/g],
  [
    "jwt",
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{10,}\b/g,
  ],
  ["url-credentials", /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi],
];

// Exact, visibly fictional values used by existing mocked API tests.
// No entire file/folder is excluded from detection.
const fakeValues = new Set([
  "valor-existente",
  "chave-do-arquivo",
  "chave-do-shell",
  "hf_segredo_que_nao_pode_aparecer",
  "hf_chave_completa",
  "hf_nao_expor",
  "segredo-no-corpo-do-provedor",
  "detalhe-interno-com-chave",
  "hf_fixture_secret_not_for_logs",
]);
function placeholder(value) {
  return (
    !value ||
    fakeValues.has(value) ||
    /^(?:TEST_ONLY_[A-Z0-9_]+|YOUR_[A-Z0-9_]+|<[^>]+>|\$\{[^}]+\}|\$[A-Z_]+|undefined|null)$/.test(
      value,
    )
  );
}

function inspect(scope, file, bytes) {
  checked++;
  if (bytes.length > MAX_BYTES)
    return report(scope, file, "oversize-review-required");
  if (bytes.includes(0)) return report(scope, file, "binary-review-required");
  const text = bytes.toString("utf8");
  const lineAt = (index) => text.slice(0, index).split("\n").length;
  for (const [rule, regex] of patterns) {
    for (const match of text.matchAll(regex))
      report(scope, file, rule, lineAt(match.index));
  }
  // Environment assignments anywhere (including embedded strings in fixtures).
  const env =
    /\b(?:[A-Z][A-Z0-9_]*_)?(?:API_KEY|SECRET|SECRET_KEY|PASSWORD|ACCESS_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|TOKEN)\s*=[ \t]*([^\r\n]*)/g;
  for (const match of text.matchAll(env)) {
    if (text.slice(match.index - 2, match.index) === "/^") continue; // Anchored regex literal, not a value.
    if (text[match.index - 1] === "`" && match[1].startsWith("`")) continue; // Empty inline Markdown assignment.
    const value = match[1]
      .trim()
      .replace(/^["']/, "")
      .split(/["'`\s;\\]/, 1)[0];
    if (!placeholder(value))
      report(scope, file, "credential-assignment", lineAt(match.index));
  }
  // Quoted literals assigned to commonly named secret fields/variables.
  const literal =
    /\b(?:[a-zA-Z0-9_]*(?:api_?key|secret|password|access_?token|auth_?token|private_?key)|token)\b["']?\s*[:=]\s*(["'`])([^\r\n]*?)\1/gi;
  for (const match of text.matchAll(literal)) {
    if (text[match.index - 1] === "`" && match[1] === "`") continue;
    if (!placeholder(match[2]))
      report(scope, file, "credential-literal", lineAt(match.index));
  }
  const homes = /(?:\/(?:Users|home)\/|[A-Z]:[\\/]Users[\\/])([^\s/\\"'`<>]+)/g;
  for (const match of text.matchAll(homes)) {
    if (
      !/^(?:user|username|usuario|example|USER|USERNAME|USUARIO|\.\.\.)$/.test(
        match[1],
      )
    )
      report(scope, file, "personal-home-path", lineAt(match.index));
  }
  if (
    !scope.startsWith("history:") &&
    path.posix.basename(file) === ".env.example"
  ) {
    for (const [index, line] of text.split("\n").entries()) {
      if (!line.trim() || line.trimStart().startsWith("#")) continue;
      if (!/^[A-Z][A-Z0-9_]*=$/.test(line))
        report(scope, file, "example-env-must-be-empty", index + 1);
    }
  }
}

try {
  const root = git(["rev-parse", "--show-toplevel"], process.cwd()).trim();
  const files = new Set(
    git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"], root)
      .split("\0")
      .filter(Boolean),
  );
  for (const file of files) {
    const denied = forbidden(file);
    if (denied) {
      report("working-tree", file, denied);
      continue;
    }
    const full = path.join(root, file);
    // Refuse a symlink at any level, including a tracked directory replaced locally.
    let missing = false;
    let unsafe = false;
    let cursor = root;
    for (const part of file.split("/")) {
      cursor = path.join(cursor, part);
      try {
        if (lstatSync(cursor).isSymbolicLink()) {
          unsafe = true;
          break;
        }
      } catch (error) {
        if (error.code === "ENOENT") {
          missing = true;
          break;
        }
        throw error;
      }
    }
    if (unsafe) {
      report("working-tree", file, "symlink-review-required");
      continue;
    }
    if (missing) continue; // Index/history still scanned below.
    if (!lstatSync(full).isFile()) {
      report("working-tree", file, "nonregular-file");
      continue;
    }
    if (lstatSync(full).size > MAX_BYTES) {
      report("working-tree", file, "oversize-review-required");
      continue;
    }
    inspect("working-tree", file, readFileSync(full));
  }

  const seen = new Set();
  function scanBlob(scope, mode, oid, file) {
    const denied = forbidden(file);
    if (denied) {
      report(scope, file, denied);
      return;
    }
    if (mode !== "100644" && mode !== "100755") {
      report(scope, file, "symlink-or-submodule");
      return;
    }
    const key = `${oid}:${file}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (Number(git(["cat-file", "-s", oid], root)) > MAX_BYTES) {
      report(scope, file, "oversize-review-required");
      return;
    }
    inspect(scope, file, git(["cat-file", "blob", oid], root, "buffer"));
  }
  for (const entry of git(["ls-files", "--stage", "-z"], root)
    .split("\0")
    .filter(Boolean)) {
    const [header, ...name] = entry.split("\t");
    const [mode, oid] = header.split(" ");
    scanBlob("index", mode, oid, name.join("\t"));
  }
  if (history) {
    for (const commit of git(["rev-list", "--all"], root)
      .split("\n")
      .filter(Boolean)) {
      for (const entry of git(["ls-tree", "-rz", "--full-tree", commit], root)
        .split("\0")
        .filter(Boolean)) {
        const [header, ...name] = entry.split("\t");
        const [mode, , oid] = header.split(" ");
        scanBlob(`history:${commit.slice(0, 12)}`, mode, oid, name.join("\t"));
      }
    }
  }
  process.stdout.write(
    JSON.stringify(
      {
        status: findings.length ? "FAIL" : "PASS",
        scope: history
          ? "working-tree + index + reachable history"
          : "working-tree + index",
        checked,
        findings,
        note: "Ignored files (including local .env) were not opened. Reports never include matched values. Pattern checks do not prove absence of all secrets.",
      },
      null,
      2,
    ) + "\n",
  );
  process.exitCode = findings.length ? 1 : 0;
} catch {
  process.stderr.write(
    "Security check failed: unable to inspect repository safely. No file contents or subprocess output were logged.\n",
  );
  process.exitCode = 2;
}
