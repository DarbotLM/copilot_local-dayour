---
sidebar_position: 1
slug: /intro
---

# copilot_local

Standalone GitHub Copilot CLI adapter: run `copilot -p ...` from Node or a small CLI, then parse Copilot JSONL into structured results.

## Quick Start

```bash
npm run check
npm test
node ./bin/copilot-local.js --cwd <your-repo> --model gpt-5.4 --prompt "Reply with hello"
```

:::tip[Prerequisite]
Install and authenticate the GitHub Copilot CLI first. You can use `copilot login` or `node ./bin/copilot-local.js login`.
:::

:::caution
The API enables `--allow-all-tools` by default for non-interactive runs. Set `allowAllTools: false` and pass explicit allow/deny lists when embedding it in stricter hosts.
:::

## What It Provides

- CLI commands for `run`, `login`, and `models`.
- `runCopilotLocal`, `buildCopilotArgs`, and `buildCopilotSdkArgs` (SDK-config translator) for host integrations.
- A JSONL parser that preserves messages, reasoning, tools, sessions, skills, MCP servers, user messages, intents, turns, result durations, code changes, and unknown future events -- with measurable coverage against the canonical `SessionEvent` catalog (a bundled 102-type snapshot used as a fallback, superseded by an installed CLI schema or live SDK checkout when available) and reported per-source counts.
- Auth helpers for token validation, GitHub CLI token resolution, Copilot headers, auth error detection, and API endpoint discovery.
- Dynamic model discovery with a static fallback catalog.
- Machine-readable JSON Schemas (`schemas/*.json`) plus custom-agent (`.github/agents/*.agent.md`, Claude Code `.claude/agents/**/*.md`), skill registry (`SKILL.md`), MCP object config, and tool-definition bridges for `copilot-sdk`-style configuration.
- A clippy-om-inspired `objectModel` registry for the modeled `copilot-sdk` public Node API. It is a complete public catalog but intentionally reports that full schema-backed coverage is still partial.

## Runtime Surfaces

`buildCopilotArgs` maps prompt/session options, model/agent and reasoning flags, permissions, attachments, MCP settings, GitHub Enterprise hostnames, and BYOK provider environment variables. `runCopilotLocal` retries stale resumed sessions once and reports `clearSession: true` when callers should discard the old session id. `buildCopilotSdkArgs(sessionConfig)` accepts a `copilot-sdk`-style `SessionConfig` and lowers it (including temp-file materialization for `mcpServers`/`customAgents`/`skillDirectories`) into the same `RunOptions` shape.
