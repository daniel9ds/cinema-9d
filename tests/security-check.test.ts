import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(
  new URL("../scripts/security-check.mjs", import.meta.url),
);
const envLine = (name: string, value: string) => `${name}=${value}`;
type Finding = { scope: string; file: string; rule: string; line?: number };
function fixture(
  run: (root: string, git: (...args: string[]) => void) => void,
) {
  const root = mkdtempSync(path.join(tmpdir(), "cinema-security-"));
  const git = (...args: string[]) => {
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  };
  try {
    git("init", "-q");
    git("config", "user.name", "Test Fixture");
    git("config", "user.email", "fixture@example.invalid");
    writeFileSync(
      path.join(root, ".gitignore"),
      ".env\n.env.*\n!.env.example\nnode_modules/\ndist/\n",
    );
    writeFileSync(path.join(root, ".env.example"), "HF_API_KEY=\n");
    git("add", ".gitignore", ".env.example");
    run(root, git);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function check(root: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.stderr, "");
  return {
    code: result.status,
    output: result.stdout,
    data: JSON.parse(result.stdout) as { status: string; findings: Finding[] },
  };
}

test("security scanner ignores local environment without opening it and accepts empty example", () => {
  fixture((root) => {
    symlinkSync(
      path.join(root, "missing-private-target"),
      path.join(root, ".env"),
    );
    writeFileSync(
      path.join(root, ".env.production"),
      envLine("HF_API_KEY", "local-only-value"),
    );
    writeFileSync(
      path.join(root, "README.md"),
      "Configure `HF_API_KEY=`; preserve `.env`.\n",
    );
    const result = check(root);
    assert.equal(result.code, 0);
    assert.deepEqual(result.data.findings, []);
    assert.ok(!result.output.includes("local-only-value"));
  });
});

test("security scanner catches tokens and credentials in untracked documentation without logging values", () => {
  fixture((root) => {
    // Construct synthetic pattern fixtures; never embed valid credentials in source.
    const samples = [
      ["sk", "proj", "A".repeat(35)].join("-"),
      ["ghp", "B".repeat(36)].join("_"),
      ["AK", "IA", "C".repeat(16)].join(""),
      ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
      ["https://", "fixture", ":", "D".repeat(20), "@example.invalid"].join(""),
    ];
    const assignment = envLine("HF_API_KEY", "E".repeat(30));
    writeFileSync(
      path.join(root, "draft.md"),
      [...samples, assignment].join("\n"),
    );
    const result = check(root);
    assert.equal(result.code, 1);
    assert.ok(result.data.findings.length >= 6);
    for (const sample of [...samples, assignment])
      assert.ok(!result.output.includes(sample));
  });
});

test("security scanner detects staged secret even when working copy has been cleaned", () => {
  fixture((root, git) => {
    writeFileSync(
      path.join(root, "config.txt"),
      envLine("API_KEY", "F".repeat(25)),
    );
    git("add", "config.txt");
    writeFileSync(path.join(root, "config.txt"), "API_KEY=\n");
    const result = check(root);
    assert.equal(result.code, 1);
    assert.ok(
      result.data.findings.some(
        (x) => x.scope === "index" && x.rule === "credential-assignment",
      ),
    );
  });
});

test("security scanner refuses force-added env files and links without exposing their contents", () => {
  fixture((root, git) => {
    writeFileSync(
      path.join(root, ".env.local"),
      envLine("HF_API_KEY", "G".repeat(25)),
    );
    git("add", "-f", ".env.local");
    symlinkSync(".env.local", path.join(root, "leak.txt"));
    const result = check(root);
    assert.equal(result.code, 1);
    assert.ok(result.data.findings.some((x) => x.rule === "local-environment"));
    assert.ok(
      result.data.findings.some((x) => x.rule === "symlink-review-required"),
    );
    assert.ok(!result.output.includes("G".repeat(25)));
  });
});

test("security scanner detects removed historical secrets and personal paths", () => {
  fixture((root, git) => {
    writeFileSync(
      path.join(root, "old.md"),
      envLine("AUTH_TOKEN", "H".repeat(25)) +
        "\n" +
        ["", "Users", "fictional-person", "private"].join("/"),
    );
    git("add", "old.md");
    git("commit", "-qm", "Synthetic history fixture");
    git("rm", "old.md");
    git("commit", "-qm", "Remove fixture");
    assert.equal(check(root).code, 0);
    const result = check(root, "--history");
    assert.equal(result.code, 1);
    assert.ok(
      result.data.findings.some(
        (x) =>
          x.scope.startsWith("history:") && x.rule === "credential-assignment",
      ),
    );
    assert.ok(
      result.data.findings.some((x) => x.rule === "personal-home-path"),
    );
    assert.ok(!result.output.includes("fictional-person"));
  });
});

test("security scanner rejects populated example and generated artifacts without excluding fixtures", () => {
  fixture((root) => {
    writeFileSync(
      path.join(root, ".env.example"),
      "HF_API_KEY=TEST_ONLY_NOT_A_SECRET\n",
    );
    writeFileSync(
      path.join(root, "fixture.ts"),
      ["const", "token", "=", JSON.stringify("J".repeat(24))].join(" "),
    );
    writeFileSync(path.join(root, "backup.zip"), "archive fixture");
    const result = check(root);
    assert.equal(result.code, 1);
    assert.ok(
      result.data.findings.some((x) => x.rule === "example-env-must-be-empty"),
    );
    assert.ok(
      result.data.findings.some(
        (x) => x.file === "fixture.ts" && x.rule === "credential-literal",
      ),
    );
    assert.ok(
      result.data.findings.some((x) => x.rule === "private-or-generated-file"),
    );
  });
});
