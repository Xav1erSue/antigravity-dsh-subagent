import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildPatchYaml,
  parseCliArgs,
  parseDshHeadlessOutput,
  resolveDshBinary,
} from "../scripts/dsh-run.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, "../scripts/dsh-run.mjs");

test("buildPatchYaml generates temporary Cordis patch", () => {
  const yaml = buildPatchYaml({
    provider: "deepseek-account",
    model: "deepseek-flash",
    reasoningEffort: "high",
    useSavedCredentials: true,
  });
  assert.match(yaml, /id: credentials/);
  assert.match(yaml, /id: agent-default-model/);
  assert.match(yaml, /provider: "deepseek-account"/);
  assert.match(yaml, /model: "deepseek-flash"/);
  assert.match(yaml, /reasoningEffort: "high"/);
});

test("parseCliArgs parses exec and override flags", () => {
  const opts = parseCliArgs([
    "exec",
    "--cwd",
    "/tmp",
    "--provider",
    "deepseek-account",
    "--model",
    "deepseek-flash",
    "--effort",
    "max",
    "--session",
    "sess_42",
    "--no-saved-credentials",
  ]);
  assert.equal(opts.command, "exec");
  assert.equal(opts.provider, "deepseek-account");
  assert.equal(opts.model, "deepseek-flash");
  assert.equal(opts.reasoningEffort, "max");
  assert.equal(opts.sessionId, "sess_42");
  assert.equal(opts.useSavedCredentials, false);
});

test("parseDshHeadlessOutput extracts sessionId and final result", () => {
  const raw = [
    JSON.stringify({ type: "session", sessionId: "sess_abc" }),
    JSON.stringify({ type: "delta", delta: "Working..." }),
    JSON.stringify({ type: "result", result: "Done!" }),
  ].join("\n");
  const parsed = parseDshHeadlessOutput(raw);
  assert.equal(parsed.sessionId, "sess_abc");
  assert.equal(parsed.text, "Done!");
  assert.equal(parsed.eventsCount, 3);
});

test("end-to-end execution with fake dsh binary cleans up temporary patch", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-subagent-test-"));
  const fakeBin = path.join(tmpDir, "fake-dsh.mjs");
  fs.writeFileSync(
    fakeBin,
    `#!/usr/bin/env node
import fs from "node:fs";
if (process.argv.includes("--version")) {
  console.log("1.2.3-fake");
  process.exit(0);
}
const patchIdx = process.argv.indexOf("--patch");
const patchExists = patchIdx !== -1 && fs.existsSync(process.argv[patchIdx + 1]);
const input = fs.readFileSync(0, "utf8").trim();
console.log(JSON.stringify({
  type: "result",
  sessionId: "sess_fake_777",
  result: "PATCH=" + patchExists + " INPUT=" + input
}));
`,
    { mode: 0o755 },
  );

  assert.equal(resolveDshBinary({ DSH_BIN: fakeBin }), fakeBin);

  const docRes = spawnSync(process.execPath, [SCRIPT_PATH, "doctor"], {
    env: { ...process.env, DSH_BIN: fakeBin },
    encoding: "utf8",
  });
  assert.equal(docRes.status, 0);
  const docJson = JSON.parse(docRes.stdout);
  assert.equal(docJson.available, true);
  assert.equal(docJson.version, "1.2.3-fake");

  const runTmp = path.join(tmpDir, "run-tmp");
  const execRes = spawnSync(
    process.execPath,
    [SCRIPT_PATH, "exec", "--cwd", tmpDir, "--provider", "deepseek-account", "--model", "deepseek-flash"],
    {
      env: { ...process.env, DSH_BIN: fakeBin, DSH_TMP_DIR: runTmp },
      input: "Hello 'DSH' $USER",
      encoding: "utf8",
    },
  );
  assert.equal(execRes.status, 0, execRes.stderr);
  assert.match(execRes.stdout, /status: succeeded/);
  assert.match(execRes.stdout, /session_id: sess_fake_777/);
  assert.match(execRes.stdout, /PATCH=true INPUT=Hello 'DSH' \$USER/);

  const remainingPatches = fs.readdirSync(runTmp).filter((f) => f.endsWith(".patch.yml"));
  assert.equal(remainingPatches.length, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
