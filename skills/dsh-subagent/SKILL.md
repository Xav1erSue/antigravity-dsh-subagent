---
name: dsh-subagent
description: Delegate independent coding, test-fixing, review, or read-only codebase research tasks to DeepSeek Harness (dsh) via the bundled native dsh-worker subagent.
---

# DeepSeek Harness (`dsh`) Subagent Delegation

Offload well-scoped implementation, test-fixing, review, or codebase research tasks to local **DeepSeek Harness (`dsh`)** through the native `dsh-worker` subagent.

## How to Invoke

Use Antigravity's native `invoke_subagent` tool with:
- `TypeName`: `dsh-worker`
- `Model`: `flash_lite` (lightweight forwarding shell; `dsh-worker` does zero reasoning and only forwards to `dsh`)
- `Workspace`:
  - `inherit` for read-only tasks or non-overlapping writes
  - `share` for parallel write tasks that need isolated working copies
- `Prompt`: Include runtime controls at the top followed by the self-contained task contract.

### Prompt Template

```text
command: exec
cwd: /abs/path/to/repo
provider: deepseek-account
model: deepseek-flash
effort: high
session_id: <optional, pass to resume an earlier run>

Task:
<Concise, self-contained instructions with file paths, writable boundaries, and verification commands.>
```

### Runtime Controls

| Field | Values / Notes |
| --- | --- |
| `command` | `exec` (default) or `doctor` (checks `dsh` binary/version) |
| `provider` | Optional DSH provider override (e.g. `deepseek-account`) |
| `model` | Optional DSH model override (e.g. `deepseek-flash`) |
| `effort` | Optional reasoning effort override (`low`, `medium`, `high`, `max`) |
| `session_id` | Returned by a prior run; pass it on follow-up fixes or re-reviews to preserve prompt cache |
| `no_saved_credentials` | Set `true` to force env-only `DEEPSEEK_API_KEY` instead of saved DSH credentials |

## Best Practices

1. **Pass file paths, not file dumps**: `dsh` reads files directly from `cwd`.
2. **Always verify in the parent session**: Inspect `git diff` and test outputs directly; never trust a subagent summary blindly.
3. **Resume sessions on rework**: Pass the returned `session_id` to continue the existing context and preserve prompt cache.
4. **No polling**: `invoke_subagent` uses reactive wakeup; dispatch parallel `dsh-worker` calls in one turn and wait for completion notifications.
