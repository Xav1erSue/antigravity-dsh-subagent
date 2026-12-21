# Antigravity DeepSeek Harness (`dsh`) Subagent

Zero-dependency Google Antigravity plugin that delegates independent coding, test-fixing, review, and codebase research tasks to **DeepSeek Harness (`dsh`)** through a thin native Antigravity subagent (`dsh-worker`).

Keep your primary Antigravity session focused on architecture, planning, and verification while offloading iterative file edits and shell loops to `dsh --profile headless` with reactive wakeup and native workspace isolation.

[中文文档](./README.zh-CN.md)

## Features

- **Native Subagent Wrapper**: Uses Antigravity's native `invoke_subagent` (`dsh-worker`) instead of MCP polling—zero context re-transmission loops and native `Workspace: "share"` parallel isolation.
- **Zero External Dependencies**: Pure Node.js (`>= 20`), no `npm install`.
- **Per-Task Model Overrides**: Dynamically writes a temporary Cordis `--patch` YAML for `provider`, `model`, `reasoning_effort`, and saved credentials, then cleans it up on exit without mutating `$DSH_HOME`.
- **Safe Prompt Forwarding**: Sends multiline prompts over stdin so quotes, code blocks, and shell variables never break escaping.
- **Session Resumption**: Extracts and returns `session_id` so follow-up fixes reuse the existing DSH session and prompt cache.

## Prerequisites

- Google Antigravity (Desktop or CLI)
- Node.js 20+
- Local [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) installed and configured

## Install

```bash
agy plugin validate --strict ./antigravity-dsh-subagent
agy plugin install ./antigravity-dsh-subagent
```

Or copy the directory directly into `~/.gemini/config/plugins/dsh-subagent`.

## Architecture

```text
Antigravity Parent Session
  └─ invoke_subagent(TypeName="dsh-worker", Model="flash_lite", Workspace="share"|"inherit")
       └─ node scripts/dsh-run.mjs exec|doctor ...
            └─ dsh --profile headless --patch <tmp.yml> --json
```

- `agents/dsh-worker.md`: Minimal forwarding subagent—never inspects the repo or edits files itself; runs `dsh-run.mjs` once and returns its output verbatim.
- `scripts/dsh-run.mjs`: Auto-discovers `dsh`, generates and cleans up temporary `--patch` files, pipes prompt via stdin, logs full output to disk, and prints a clean summary with `session_id` and `output`.
- `skills/dsh-subagent/SKILL.md`: Documents the delegation contract for the parent agent.

## Testing

```bash
node --test tests/test_runner.mjs
```

## License

[MIT](./LICENSE)
