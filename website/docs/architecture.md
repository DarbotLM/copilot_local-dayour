---
sidebar_position: 2
---

# Architecture

## Layout

| Path | Purpose |
|------|---------|
| `src/index.js` | Runner, argument builder, adapter factory, and root exports |
| `src/parse.js` | JSONL event parser and stale-session detector |
| `src/auth.js` | Copilot token validation, token resolution, headers, auth error detection, endpoint discovery |
| `src/login.js` | `copilot login` wrapper |
| `src/models.js` | Dynamic Copilot model discovery plus fallback catalog |
| `src/schema.js` | Machine-readable JSON Schema registry + dependency-free validator |
| `src/sdkConfig.js` | `copilot-sdk`-style `SessionConfig` → CLI args/env/config-file translator |
| `src/mcpConfig.js` | SDK-style `mcpServers` object → temp `--additional-mcp-config` JSON file |
| `src/tools.js` | `defineTool()`/Zod-like schema bridge + local tool execution registry |
| `src/customAgents.js` | `.github/agents/*.agent.md` parser/loader |
| `src/claudeAgentAdapter.js` | Claude Code `.claude/agents/**/*.md` and Agent Skills adapter |
| `src/skills.js` | `SKILL.md` parser, `skillDirectories`/`disabledSkills` support |
| `src/eventSchema.js` | Canonical `SessionEvent` catalog sync + `parse.js` coverage measurement |
| `schemas/` | The JSON Schema files backing `src/schema.js` |
| `bin/copilot-local.js` | CLI entry point for run/login/models |
| `test/` | Node built-in test runner coverage |
| `docs/` | Full runtime contract and integration notes |

## Module Exports

```js
import {
  runCopilotLocal,
  buildCopilotArgs,
  buildCopilotSdkArgs,
  createCopilotLocalAdapter,
  parseCopilotJsonl,
  listCopilotLocalModels,
  listFallbackModels,
  validateCopilotToken,
  copilotLogin
} from 'copilot-local-adapter';

import { parseCopilotJsonl } from 'copilot-local-adapter/parse';
import { listCopilotLocalModels } from 'copilot-local-adapter/models';
import { validateCopilotToken } from 'copilot-local-adapter/auth';
import { copilotLogin } from 'copilot-local-adapter/login';
import { validateNamed } from 'copilot-local-adapter/schema';
import { getObjectModelCoverage } from 'copilot-local-adapter/objectModel';
import { lowerSdkSessionConfig } from 'copilot-local-adapter/sdkConfig';
import { loadAllCustomAgents } from 'copilot-local-adapter/customAgents';
import { loadSkillsFromDirectories } from 'copilot-local-adapter/skills';
```

## Runtime Flow

1. Caller invokes the CLI or `runCopilotLocal({ prompt, cwd, model, ... })` -- or builds SDK-style config with `buildCopilotSdkArgs(sessionConfig)`, which lowers `provider`/`mcpServers`/`customAgents`/`skillDirectories`/`agent` into `RunOptions` (materializing temp MCP config/agent/skill files as needed) before calling `buildCopilotArgs`.
2. `buildCopilotArgs` converts sessions, permissions, MCP, attachments, reasoning, model, agent, hostname, and provider options into Copilot CLI args/env.
3. The adapter spawns the local `copilot` binary with JSON output enabled.
4. `parseCopilotJsonl` normalizes JSONL events into text, metadata, usage, tools, sessions, skills, MCP servers, result durations, and code changes -- `src/eventSchema.js#checkParserCoverage()` measures how much of the canonical `SessionEvent` catalog this normalizes individually versus generically versus not at all. The canonical catalog resolves to an installed CLI schema or a live SDK checkout when available, falling back to a bundled 102-type snapshot otherwise (so the true count can be higher and drifts over time); `sourceCounts` in the coverage result reports the counts from every source that was found.
5. If a resumed session is stale, the runner retries once without `--resume` and asks the caller to clear the saved session id.
6. The caller receives command metadata plus parsed result fields.

## Object Model

`src/objectModel.js` catalogs the modeled `@github/copilot-sdk` public Node API as a clippy-om-style registry:
232 entries, 21 domains, 102 generated `SessionEvent` subtype entries. It also exposes graph, JSON projection,
diagnostics, relationship, and coverage helpers. It is complete as a public SDK catalog but not yet complete as
a schema-backed model; `getObjectModelCoverage()` reports both facts explicitly.
