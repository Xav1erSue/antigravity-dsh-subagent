#!/usr/bin/env node

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_TIMEOUT_SEC = 600;
const MAX_OUTPUT_CHARS = 32_000;
const MAX_STDERR_CHARS = 8_000;

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function yamlQuote(value) {
  return JSON.stringify(String(value));
}

export function buildChildEnv(env = process.env) {
  const home = env.HOME || os.homedir();
  const existing = (env.PATH || "").split(path.delimiter).filter(Boolean);
  const extras = [
    path.dirname(process.execPath),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
  ];
  const merged = [...existing];
  for (const dir of extras) {
    if (dir && !merged.includes(dir)) {
      merged.push(dir);
    }
  }
  return { ...env, PATH: merged.join(path.delimiter) };
}

export function resolveDshBinary(env = process.env) {
  if (env.DSH_BIN && isExecutable(env.DSH_BIN)) {
    return env.DSH_BIN;
  }

  const home = env.HOME || os.homedir();
  const binName = process.platform === "win32" ? "dsh.cmd" : "dsh";
  const pathDirs = (env.PATH || "").split(path.delimiter).filter(Boolean);
  const candidates = [
    ...pathDirs.map((dir) => path.join(dir, binName)),
    "/opt/homebrew/bin/dsh",
    "/usr/local/bin/dsh",
    path.join(home, ".local", "bin", "dsh"),
    "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
  ];

  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      return candidate;
    }
  }

  return env.DSH_BIN || "dsh";
}

export function buildPatchYaml({ provider, model, reasoningEffort, useSavedCredentials }) {
  const lines = [];

  if (useSavedCredentials) {
    lines.push(
      "- id: credentials",
      "  disabled: false",
      "- id: authorization",
      "  disabled: false",
      "- id: deepseek-account",
      "  disabled: false",
    );
  }

  if (provider || model || reasoningEffort) {
    lines.push("- id: agent-default-model", "  config:");
    if (provider) lines.push(`    provider: ${yamlQuote(provider)}`);
    if (model) lines.push(`    model: ${yamlQuote(model)}`);
    if (reasoningEffort) lines.push(`    reasoningEffort: ${yamlQuote(reasoningEffort)}`);
  }

  return lines.length > 0 ? `${lines.join("\n")}\n` : null;
}

export function truncateTail(str, maxChars) {
  if (!str || str.length <= maxChars) return str || "";
  return `...[truncated ${str.length - maxChars} chars]...\n${str.slice(-maxChars)}`;
}

function extractSessionId(obj) {
  const candidate =
    obj.sessionId || obj.session_id || obj.session?.id || obj.data?.sessionId || obj.data?.session_id;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

export function parseDshHeadlessOutput(rawStdout) {
  const trimmed = (rawStdout || "").trim();
  if (!trimmed) {
    return { text: "", sessionId: null, eventsCount: 0 };
  }

  const lines = trimmed.split(/\r?\n/);
  let parsedEvents = 0;
  let sessionId = null;
  let finalText = "";
  const textChunks = [];

  for (const line of lines) {
    const clean = line.trim();
    if (!clean.startsWith("{")) continue;
    try {
      const obj = JSON.parse(clean);
      parsedEvents += 1;

      const foundSession = extractSessionId(obj);
      if (foundSession) sessionId = foundSession;

      if (typeof obj.result === "string") {
        finalText = obj.result;
      } else if (typeof obj.finalAnswer === "string") {
        finalText = obj.finalAnswer;
      } else if (typeof obj.answer === "string") {
        finalText = obj.answer;
      } else if (obj.type === "result" && typeof obj.text === "string") {
        finalText = obj.text;
      } else if (obj.type === "message" && obj.role === "assistant" && typeof obj.content === "string") {
        finalText = obj.content;
      } else if (typeof obj.delta === "string" && obj.type !== "reasoning") {
        textChunks.push(obj.delta);
      } else if (typeof obj.text === "string" && obj.type !== "reasoning") {
        textChunks.push(obj.text);
      }
    } catch {
      // Ignore non-JSON lines.
    }
  }

  if (parsedEvents === 0) {
    return { text: truncateTail(trimmed, MAX_OUTPUT_CHARS), sessionId: null, eventsCount: 0 };
  }

  const text = finalText || textChunks.join("") || trimmed;
  return {
    text: truncateTail(text, MAX_OUTPUT_CHARS),
    sessionId,
    eventsCount: parsedEvents,
  };
}

export function parseCliArgs(argv) {
  const opts = {
    command: "exec",
    cwd: null,
    provider: null,
    model: null,
    reasoningEffort: null,
    sessionId: null,
    useSavedCredentials: true,
    timeoutSec: DEFAULT_TIMEOUT_SEC,
    task: null,
    taskFile: null,
  };

  let i = 0;
  if (argv[0] && !argv[0].startsWith("-")) {
    const cmd = argv[0].toLowerCase();
    if (["exec", "doctor"].includes(cmd)) {
      opts.command = cmd;
      i = 1;
    }
  }

  const takeValue = (flag) => {
    if (i + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    i += 1;
    return argv[i];
  };

  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--cwd":
        opts.cwd = takeValue(arg);
        break;
      case "--provider":
        opts.provider = takeValue(arg);
        break;
      case "--model":
        opts.model = takeValue(arg);
        break;
      case "--effort":
      case "--reasoning-effort":
        opts.reasoningEffort = takeValue(arg);
        break;
      case "--session":
      case "--session-id":
        opts.sessionId = takeValue(arg);
        break;
      case "--no-saved-credentials":
        opts.useSavedCredentials = false;
        break;
      case "--saved-credentials":
        opts.useSavedCredentials = true;
        break;
      case "--timeout-sec":
        opts.timeoutSec = Math.max(10, Number(takeValue(arg)));
        break;
      case "--task":
        opts.task = takeValue(arg);
        break;
      case "--task-file":
        opts.taskFile = takeValue(arg);
        break;
      case "-h":
      case "--help":
        opts.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

async function readStdinText() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function runSubprocess(bin, args, { cwd, env, stdinText, timeoutSec, logFilePath }) {
  return new Promise((resolve) => {
    fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
    const logStream = fs.createWriteStream(logFilePath, { flags: "a" });
    logStream.write(`=== dsh-run started at ${new Date().toISOString()} cwd=${cwd} ===\n`);
    logStream.write(`cmd: ${bin} ${args.join(" ")}\n\n`);

    const startedAt = Date.now();
    const child = spawn(bin, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const finish = (code, signal, spawnError = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      logStream.write(
        `\n=== dsh-run finished code=${code ?? "null"} signal=${signal ?? "null"} duration_ms=${durationMs} ===\n`,
      );
      logStream.end();
      resolve({
        exitCode: code,
        signal: signal || null,
        timedOut,
        spawnError,
        durationMs,
        stdout,
        stderr,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore.
      }
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore.
        }
      }, 3000).unref();
    }, timeoutSec * 1000);
    timer.unref();

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      logStream.write(chunk);
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      logStream.write(`[stderr] ${chunk}`);
      if (stderr.length > MAX_STDERR_CHARS * 2) {
        stderr = stderr.slice(-MAX_STDERR_CHARS);
      }
    });

    child.on("error", (err) => finish(null, null, err.message));
    child.on("close", (code, signal) => finish(code, signal));

    child.stdin.end(stdinText.endsWith("\n") ? stdinText : `${stdinText}\n`);
  });
}

async function runDoctor(env = process.env) {
  const dshBin = resolveDshBinary(env);
  const childEnv = buildChildEnv(env);
  const res = await new Promise((resolve) => {
    const child = spawn(dshBin, ["--version"], {
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore.
      }
      resolve({ ok: false, stdout, stderr: "Timed out checking dsh --version" });
    }, 10_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout, stderr: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });

  const payload = {
    dsh_bin: dshBin,
    available: res.ok,
    version: res.ok ? res.stdout : null,
    error: res.ok ? null : res.stderr || "dsh not found",
  };
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exitCode = res.ok ? 0 : 1;
}

function formatSummary(result) {
  const lines = [
    `status: ${result.status}`,
    `exit_code: ${result.exitCode ?? "null"}`,
    `provider: ${result.provider || "default"}`,
    `model: ${result.model || "default"}`,
    `effort: ${result.reasoningEffort || "default"}`,
    `session_id: ${result.sessionId || "none"}`,
    `duration_sec: ${(result.durationMs / 1000).toFixed(2)}`,
    `log_file: ${result.logFilePath}`,
  ];
  if (result.error) {
    lines.push(`error: ${result.error}`);
  }
  if (result.stderrTail) {
    lines.push("", "--- stderr ---", result.stderrTail);
  }
  lines.push("", "--- output ---", result.output || "(empty output)");
  return `${lines.join("\n")}\n`;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(
      [
        "Usage: node dsh-run.mjs [exec|doctor] [options]",
        "",
        "Options:",
        "  --cwd <path>              Workspace directory (default: current directory)",
        "  --provider <id>           DSH provider override (e.g. deepseek-account)",
        "  --model <id>              DSH model override (e.g. deepseek-flash)",
        "  --effort <level>          Reasoning effort override (low|medium|high|max)",
        "  --session <id>            Resume an existing DSH session",
        "  --no-saved-credentials    Disable saved credentials patch (use env API key only)",
        "  --timeout-sec <n>         Wall-clock timeout in seconds (default: 600)",
        "  --task <text>             Prompt text (or pass via --task-file / stdin)",
        "  --task-file <path>        Read prompt text from file",
      ].join("\n") + "\n",
    );
    return;
  }

  if (opts.command === "doctor") {
    await runDoctor(process.env);
    return;
  }

  const cwd = opts.cwd ? path.resolve(opts.cwd) : process.cwd();
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error(`Working directory does not exist: ${cwd}`);
  }

  let stdinText = "";
  if (opts.taskFile) {
    stdinText = fs.readFileSync(path.resolve(opts.taskFile), "utf8");
  } else if (typeof opts.task === "string") {
    stdinText = opts.task;
  } else {
    stdinText = await readStdinText();
  }
  if (!stdinText || !stdinText.trim()) {
    throw new Error("Task prompt is required via --task, --task-file, or stdin.");
  }

  const dshBin = resolveDshBinary(process.env);
  const childEnv = buildChildEnv(process.env);
  const tempRoot = process.env.DSH_TMP_DIR || path.join(os.tmpdir(), "antigravity-dsh-subagent");
  const logDir = process.env.DSH_LOG_DIR || path.join(tempRoot, "logs");
  const runTag = `dsh_${crypto.randomBytes(4).toString("hex")}`;
  const logFilePath = path.join(logDir, `${runTag}.log`);

  const patchYaml = buildPatchYaml({
    provider: opts.provider,
    model: opts.model,
    reasoningEffort: opts.reasoningEffort,
    useSavedCredentials: opts.useSavedCredentials,
  });

  let patchFilePath = null;
  if (patchYaml) {
    fs.mkdirSync(tempRoot, { recursive: true });
    patchFilePath = path.join(tempRoot, `${runTag}.patch.yml`);
    fs.writeFileSync(patchFilePath, patchYaml, "utf8");
  }

  const args = ["--profile", "headless"];
  if (patchFilePath) args.push("--patch", patchFilePath);
  args.push("--json");
  if (opts.sessionId) args.push("--session-id", opts.sessionId);

  let raw;
  try {
    raw = await runSubprocess(dshBin, args, {
      cwd,
      env: childEnv,
      stdinText,
      timeoutSec: opts.timeoutSec,
      logFilePath,
    });
  } finally {
    if (patchFilePath) {
      try {
        fs.unlinkSync(patchFilePath);
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  const parsed = parseDshHeadlessOutput(raw.stdout);
  const status = raw.timedOut
    ? "timed_out"
    : raw.spawnError
      ? "failed"
      : raw.exitCode === 0
        ? "succeeded"
        : "failed";

  const error = raw.timedOut
    ? `Timed out after ${opts.timeoutSec}s`
    : raw.spawnError
      ? `Failed to spawn "${dshBin}": ${raw.spawnError}`
      : null;

  process.stdout.write(
    formatSummary({
      status,
      exitCode: raw.exitCode,
      provider: opts.provider,
      model: opts.model,
      reasoningEffort: opts.reasoningEffort,
      sessionId: parsed.sessionId || opts.sessionId || null,
      durationMs: raw.durationMs,
      logFilePath,
      error,
      stderrTail: truncateTail(raw.stderr.trim(), MAX_STDERR_CHARS),
      output: parsed.text,
    }),
  );

  if (status !== "succeeded") {
    process.exitCode = raw.exitCode && raw.exitCode !== 0 ? raw.exitCode : 1;
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exitCode = 1;
  });
}
