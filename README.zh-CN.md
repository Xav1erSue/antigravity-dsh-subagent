# Antigravity DeepSeek Harness (`dsh`) Subagent

零依赖的 Google Antigravity 插件：通过极薄的原生子代理封装（`dsh-worker`），将独立编码、单测修复、代码审阅与代码库调研任务委派给本机 **DeepSeek Harness（`dsh`）** 执行。

让 Antigravity 主会话专注规划、架构与审阅，把高频文件读写与循环试错隔离在 `dsh --profile headless` 中，同时原生享有 Antigravity 的事件唤醒（零轮询）与 `Workspace: "share"` 并行隔离能力。

[English README](./README.md)

## 特性

- **原生子代理薄封装**：通过 Antigravity 原生 `invoke_subagent` 调起 `dsh-worker`，彻底消除 MCP 轮询与主会话上下文重复重传，并直接复用原生并行工作区隔离。
- **零外部依赖**：纯 Node.js（`>= 20`），无需 `npm install`。
- **单次任务模型覆盖**：通过临时 Cordis `--patch` YAML 动态覆盖 `provider` / `model` / `reasoning_effort` 与凭据开关，退出后自动清理，不污染 `$DSH_HOME` 持久化配置。
- **安全传递长 Prompt**：通过 stdin 传递任务正文，彻底规避多行文本、引号与特殊字符转义问题。
- **会话续跑与缓存复用**：自动提取并返回 `session_id`，返工修复或复审时可原会话续跑，保留 Prompt Cache。

## 环境要求

- Google Antigravity（Desktop 或 CLI）
- Node.js 20+
- 本机已安装 [DeepSeek Harness（`dsh`）](https://github.com/deepseek-ai/deepseek-harness)（通过 `npm i -g @deepseek-ai/dsh` 或 DSH 桌面端）

## 安装

```bash
agy plugin validate --strict ./antigravity-dsh-subagent
agy plugin install ./antigravity-dsh-subagent
```

或直接将本目录复制到 `~/.gemini/config/plugins/dsh-subagent`。

## 架构说明

```text
Antigravity 主会话
  └─ invoke_subagent(TypeName="dsh-worker", Model="flash_lite", Workspace="share"|"inherit")
       └─ node scripts/dsh-run.mjs exec|doctor ...
            └─ dsh --profile headless --patch <tmp.yml> --json
```

- `agents/dsh-worker.md`：极薄转发壳——严禁自行读代码、分析或修改文件，只调用一次 `dsh-run.mjs` 并原样返回结果。
- `scripts/dsh-run.mjs`：自动探测 `dsh` 路径，动态生成并清理临时 `--patch`，stdin 安全传入任务，完整日志落盘，只输出干净的 `session_id` 与正文。
- `skills/dsh-subagent/SKILL.md`：向主会话说明参数契约与最佳实践。

## 测试

```bash
node --test tests/test_runner.mjs
```

## License

[MIT](./LICENSE)
