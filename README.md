# copilot_local

Standalone GitHub Copilot CLI adapter reconstructed from the Paperclip `copilot_local` work. It provides a small Node ESM API, a CLI wrapper, JSONL parsing, auth helpers, login support, and model discovery/fallbacks without Paperclip runtime dependencies.

## Quick start

```powershell
cd D:\Github\copilot_local
npm ci
npm run check
npm test
node .\bin\copilot-local.js --cwd D:\your\repo --model gpt-5.4 --prompt "Reply with hello"
```

The adapter shells out to an installed GitHub Copilot CLI. Authenticate first with `copilot login` or `node .\bin\copilot-local.js login`.

## Validation and dependency security

The existing Pages workflow validates pull requests with read-only permissions and only deploys
`main`. Reproduce its checks with `npm ci`, `npm run check`, `npm test`, and `npm audit` at the
repository root, then `npm ci`, `npm audit`, `npm run typecheck`, and `npm run build` in `website`.
The website's webpack, tinypool, serialize-javascript, websocket-driver, and SockJS UUID overrides
select patched releases beyond upstream constraints; retain them until upstream dependencies
resolve to patched versions without overrides. Audit findings must be investigated, not suppressed.
The Paperclip adapter requires its original workspace's base tsconfig and `@paperclipai/adapter-utils`;
it cannot be validated standalone in this repository.

## Runtime contract

`runCopilotLocal(options)` builds a non-interactive Copilot CLI invocation and parses JSONL stdout:

```text
copilot -p <prompt> --output-format json --no-color -s --no-ask-user --allow-all-tools
```

The base command is extended by `buildCopilotArgs(options)`:

- Prompt/session: `prompt`, `interactive`, `resumeSessionId`, `sessionId`, `continueSession`, `name`, stale-session retry for `resumeSessionId`.
- Model/reasoning/context: `model`, `agent`, `effort`, `reasoningEffort`, `context`, `mode`, `plan`, `autopilot`, `stream`.
- Paths/attachments: `cwd`, automatic `--add-dir <cwd>` unless `addCwd: false`, `addDirs`, `attachments`, `allowAllPaths`, `disallowTempDir`.
- Permissions/URLs/tools: `allowAllTools` defaults to true; `allowTools`, `denyTools`, `availableTools`, `excludedTools`, `allowUrls`, `denyUrls`, `allowAllUrls` map to runtime policy flags.
- MCP/GitHub host: `additionalMcpConfigs`, `disableBuiltinMcps`, `disableMcpServers`, `enableAllGithubMcpTools`, `addGithubMcpTools`, `addGithubMcpToolsets`, `hostname`/`gheHost`.
- BYOK/provider env: `providerBaseUrl`, `providerType`, `providerApiKey`, `providerBearerToken`, `providerWireApi`, `providerTransport`, `providerAzureApiVersion`, `providerModelId`, `providerWireModel`, `providerMaxPromptTokens`, `providerMaxOutputTokens`, and `offline` are converted to `COPILOT_PROVIDER_*`/`COPILOT_OFFLINE` environment variables.

`runCopilotLocal` returns command metadata plus parsed output: `sessionId`, `model`, `summary`, `errorMessage`, `usage`, `premiumRequests`, `clearSession`, `stdout`, `stderr`, `resultJson`, and `result`.

## Public surfaces

```js
import {
  runCopilotLocal,
  buildCopilotArgs,
  buildCopilotEnv,
  buildCopilotSdkArgs,
  createCopilotLocalAdapter,
  parseCopilotJsonl,
  listCopilotLocalModels,
  listFallbackModels,
  validateCopilotToken,
  resolveCopilotToken,
  buildCopilotHeaders,
  isCopilotAuthError,
  discoverCopilotApiUrl,
  copilotLogin
} from 'copilot-local-adapter';

import { parseCopilotJsonl } from 'copilot-local-adapter/parse';
import { listCopilotLocalModels } from 'copilot-local-adapter/models';
import { validateCopilotToken } from 'copilot-local-adapter/auth';
import { copilotLogin } from 'copilot-local-adapter/login';
import { getSchema, validateNamed } from 'copilot-local-adapter/schema';
import { writeTempMcpConfigFile } from 'copilot-local-adapter/mcpConfig';
import { defineTool, createToolExecutionBridge } from 'copilot-local-adapter/tools';
import { loadAllCustomAgents } from 'copilot-local-adapter/customAgents';
import { loadClaudeAgentsFromDirectory } from 'copilot-local-adapter/claudeAgentAdapter';
import { loadSkillsFromDirectories } from 'copilot-local-adapter/skills';
import { checkParserCoverage } from 'copilot-local-adapter/eventSchema';
import { getObjectModelCoverage } from 'copilot-local-adapter/objectModel';
import { lowerSdkSessionConfig } from 'copilot-local-adapter/sdkConfig';
```

The package also exposes `./parse`, `./models`, `./auth`, `./login`, `./schema`, `./mcpConfig`, `./tools`, `./customAgents`, `./claudeAgentAdapter`, `./skills`, `./eventSchema`, `./objectModel`, and `./sdkConfig` subpaths.

## Parser metadata

`parseCopilotJsonl(stdout)` keeps backward-compatible fields and adds structured metadata:

- Text and usage: `summary`, `usage.inputTokens`, `usage.outputTokens`, `usage.cachedInputTokens`, `premiumRequests`, `model`.
- Event collections: `events`, `messages`, `reasoning`, `tools`, `sessions`, `skills`, `mcpServers`, `userMessages`, `intents`, `turns`, `unknownEvents`.
- Result metadata: `exitCode`, `codeChanges`, `totalApiDurationMs`, `sessionDurationMs`, `sessionId`, `errorMessage`.

Unknown event types are preserved in `unknownEvents` so callers can inspect future Copilot CLI output without losing data.

## Auth, login, and models

`src/auth.js` provides token validation and model-discovery helpers. Classic `ghp_` PATs are rejected for Copilot API use. Tokens can be resolved from `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`, or `gh auth token`, and `isCopilotAuthError` recognizes common 401/403/login/subscription failures.

`copilotLogin(options)` runs `copilot login` and is also exported as `loginCopilotLocal`, `login`, `runLogin`, and `runCopilotLogin` for CLI compatibility.

`listCopilotLocalModels(hints)` attempts Copilot API model discovery when a usable token exists; otherwise it returns `listFallbackModels()`. The fallback catalog is exported as `COPILOT_LOCAL_MODELS`, with `DEFAULT_COPILOT_LOCAL_MODEL` set to `gpt-5.4`.

## SDK-backed provider for Paperclip

`createCopilotSdkAdapter()` is an opt-in alternative to the existing CLI-shelling
`createCopilotLocalAdapter()`. It uses `@github/copilot-sdk` and its bundled CLI
server; no direct requests to a model vendor or Copilot REST API are made by
this provider. Paperclip can call `listModels(hints)` and `run(options)` on the
returned `{ type: "copilot_local", defaultModel, listModels, run }` object.

```js
import { createCopilotSdkAdapter } from "copilot-local-adapter/sdkProvider";

const adapter = createCopilotSdkAdapter();
const models = await adapter.listModels(); // [{ id, name, label, capabilities, policy?, billing?, ... }]
const result = await adapter.run({
  prompt: "Continue the assigned Paperclip task",
  cwd: "D:\\work\\project",
  model: models[0].id,
  resumeSessionId: savedSessionId, // optional; stale IDs start a new session
  onStdout: (jsonl) => onLog("stdout", jsonl)
});
// Persist result.sessionParams (sessionId + cwd); result.clearSession signals a stale-session retry.
```

`listCopilotSdkModels(options)` uses `CopilotClient.listModels()` rather than a
hardcoded list; it removes duplicates, embedding models and policy-disabled
models (pass `includeDisabled: true` to keep disabled entries). It preserves SDK
capabilities, reasoning efforts, policy and billing, and adds a `label` for
Paperclip's model picker. Model discovery errors propagate rather than
advertising unavailable static models. A custom BYOK provider should supply
its own `clientOptions.onListModels` catalog: the subscription model list does
not describe models on an arbitrary provider endpoint.

`runCopilotSdk(options)` accepts native SDK `sessionConfig` fields plus top-level
`model`, `reasoningEffort`, `provider`, `tools`, `mcpServers`, `customAgents`,
`agent`, `availableTools`, `excludedTools`, `skillDirectories`, `streaming`,
`onPermissionRequest`, `cwd`, `prompt`, `resumeSessionId`, `timeoutMs`, and
`onEvent`. Existing Paperclip BYOK shorthand `byokBaseUrl`/`byokApiKey` (or
`providerBaseUrl`/`providerApiKey`/`providerType`/`providerWireApi`) becomes
a native SDK `ProviderConfig`. **BYOK requires an explicit model ID**; the
SDK will not infer the remote provider's model. Tool permissions default to
approve-once for parity with the CLI adapter's `--allow-all-tools`; use
`allowAllTools: false` or supply `onPermissionRequest` to restrict them.
`onStdout` receives SDK events serialized as JSONL, and `run` returns the
existing `sessionId`, `sessionParams` (`{ sessionId, cwd }`), `model`, `provider`, `summary`, `usage`, `clearSession`,
`errorMessage`, `resultJson` fields, plus `biller` (`subscription`/`byok`).
It does not emit a CLI `result` event, does not expose a child-process PID or
support the CLI-only `extraArgs`/`--add-dir` flags. Its client is started and
stopped per call unless an already-managed `client` is supplied. `cwd` sets
both the SDK runtime's `workingDirectory` and the session working directory.
Top-level `cliPath` selects the SDK's stdio runtime executable via
`RuntimeConnection.forStdio({ path: cliPath })`; it cannot be combined with
`clientOptions.connection`. `clientOptions` accepts native SDK options such
as `gitHubToken`, `workingDirectory`, `connection`, and `onListModels`.
`buildCopilotSdkClientOptions(options)` exposes this client-option translation
without starting a runtime.
For an opt-in live SDK tool-calling check (requires Copilot authentication and
an available model), run `node .\test\sdk-tool.smoke.js` from this package root.
Set `COPILOT_SMOKE_MODEL` to a model ID if the default selection is unavailable.
The check registers only a harmless fixed-token tool, verifies its invocation
and completion events and the final assistant response, and does not use a
Paperclip workspace.
The archived `paperclip-adapter/` snapshot still runs the CLI directly; its
model/execute routes must be wired to these exports by the Paperclip host to
select SDK execution.
For initial validation in a Paperclip checkout, use the adapter as a workspace
package/builtin and wire those routes there. The archived package depends on
`@paperclipai/adapter-utils: workspace:*` and its development exports point to
TypeScript source, so it is not a drop-in external npm plugin without separately
building/packaging it and resolving that workspace dependency. Once the SDK
route works in Paperclip, the same interface can be shipped as a local plugin.

## SDK compatibility

The package now mirrors several `copilot-sdk` (`D:\Github\copilot-sdk`) surfaces so config written for the
SDK's in-process `SessionConfig` can be reused against this CLI-shelling adapter.

### Machine-readable schemas (`src/schema.js`, `schemas/*.json`)

`schemas/*.json` are self-contained draft-07 JSON Schemas (only local `#/definitions/...` refs, no
external refs) for `RunOptions`, `ParsedResult`, `SessionEvent`, `MCPServerConfig`, `CustomAgentConfig`,
`SkillManifest`, `ProviderConfig`, `ToolDefinition`, `Permission`, and `HookPayloads`. `src/schema.js` loads
them, exposes the `SCHEMAS` registry, `getSchema(name)`/`getDefinition(name, def)`, and a small
dependency-free validator: `validate(schema, value)`, `validateNamed(name, value)` (both return
`{valid, errors}`), and `assertValid(name, value)` (throws a joined-message `Error`).

### `buildCopilotSdkArgs(sessionConfig, options?)` -- SDK config translator

Accepts a `copilot-sdk`-style `SessionConfig` and lowers it to Copilot CLI args/env/temp config files:

```js
import { buildCopilotSdkArgs, runCopilotLocal } from 'copilot-local-adapter';

const { args, env, tempPaths, warnings, cleanup } = await buildCopilotSdkArgs({
  prompt: 'List the open MCP servers',
  model: 'gpt-5.4',
  agent: 'researcher',
  provider: { type: 'azure', baseUrl: 'https://my-resource.openai.azure.com', azure: { apiVersion: '2024-10-21' } },
  mcpServers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', tools: ['*'] } },
  customAgents: [{ name: 'researcher', prompt: 'Answer questions read-only.', tools: ['grep', 'glob', 'view'] }]
});

try {
  // args/env are ready for the real `copilot` CLI invocation runCopilotLocal builds internally.
} finally {
  await cleanup(); // removes any temp MCP config file / materialized agent or skill directories
}
```

Confirmed, ground-truthed mappings (via the installed CLI's own `copilot --help` / `copilot help providers`):
`model`/`reasoningEffort`/`sessionId`/`availableTools`/`excludedTools` pass straight through; `workingDirectory`
-> `cwd`; `streaming` -> `stream`; `agent` -> `--agent <name>`; `provider.*` -> `COPILOT_PROVIDER_*` env vars
(including `provider.azure.apiVersion` -> `COPILOT_PROVIDER_AZURE_API_VERSION`, confirmed by `copilot help
providers` and added to `buildCopilotEnv`'s mapping); `mcpServers` is written to a temp JSON file and passed as
`` --additional-mcp-config @<path> `` (the CLI treats an unprefixed value as inline JSON and only reads a file
when the value is `@`-prefixed). `customAgents[]`/`skillDirectories` have no per-run CLI flag for *defining*
new agents/skills, so they are materialized as `.github/agents/*.agent.md` / `.agents/skills/*/SKILL.md` files
under a temp directory (added via `--add-dir`) by default, or directly into a real working directory when
`options.materializeInWorkingDirectory: true` is passed for guaranteed discovery -- materialization rejects
names containing path separators, refuses to overwrite a pre-existing same-named file unless
`options.overwriteExistingAgentsAndSkills: true`, rejects symlinked destination components and
symlinked or hard-linked destination files even with overwrite enabled, and rolls back temp files if a later step
fails, so partial failures never orphan temp files (including MCP server secrets) on disk. In-process-only SDK
concepts (`tools[]` handlers, `hooks`, `onPermissionRequest`, `commands`, etc.) cannot be lowered to subprocess
args and are surfaced in `warnings` instead of silently dropped. The pure lowering step (no CLI-arg building)
is also available directly as `lowerSdkSessionConfig` from `copilot-local-adapter/sdkConfig`.

### Custom agents (`src/customAgents.js`, `src/claudeAgentAdapter.js`)

`loadAllCustomAgents({ cwd, includeUserLevel })` parses `.github/agents/*.agent.md` (repo-level) and
`~/.copilot/agents/*.agent.md` (user-level, repo wins on name collision) into normalized `CustomAgentConfig`
objects, following the documented frontmatter fields (`name`, `description`, `target`, `tools`, `model`,
`disable-model-invocation`, `user-invocable`, `mcp-servers`, `metadata`) and the GitHub tool-alias table
(`execute`/`read`/`edit`/`search`/`agent`/`web`/`todo`). `selectActiveAgent(agents, name)` resolves the
`agent` SessionConfig field with a helpful error when the name isn't found. `src/claudeAgentAdapter.js` adapts
Claude Code's `.claude/agents/**/*.md` subagent convention (and `context: fork` Agent Skills) into the same
`CustomAgentConfig` shape via `loadClaudeAgentsFromDirectory`/`parseClaudeSubagentFile`/`adaptClaudeSkillToAgent`,
preserving Claude-only fields (`disallowedTools`, `permissionMode`, `maxTurns`, `color`, ...) as extra
properties rather than lossily remapping them through GitHub's tool vocabulary. `adaptClaudeSkillToAgent` also
carries a forked skill's `allowedTools` allow-list into `CustomAgentConfig.tools` (omitting it would otherwise
widen the forked agent to "all tools") and maps `disableModelInvocation` onto the equivalent
`CustomAgentConfig.disableModelInvocation` field instead of dropping it. There is no separate "agent-card"
markdown convention recognized by this adapter -- Claude Code / Agent Skills authors sometimes call a
subagent's `SKILL.md`/`*.md` frontmatter+body an "agent card"; that's just the same frontmatter document
`parseClaudeSubagentFrontmatter`/`adaptClaudeSkillToAgent` already parse, not a distinct schema.

### Skill registry (`src/skills.js`)

`loadSkillsFromDirectories(skillDirectories)` discovers `SKILL.md` files in each parent directory's immediate
subdirectories (matching `copilot-sdk`'s `skillDirectories` semantics), validates/normalizes them against
`SkillManifest` (`name`, `description`, `body`, plus Agent Skills-compatible `license`, `allowedTools`,
`disableModelInvocation`, `context`, `metadata`), and `applyDisabledSkills`/`filterEnabledSkills` implement
`disabledSkills`.

### MCP object config (`src/mcpConfig.js`)

`writeTempMcpConfigFile(mcpServers)` validates an SDK-style `Record<name, MCPServerConfig>` map (stdio or
HTTP/SSE, matching `copilot-sdk`'s `MCPServerConfig` union) and writes a temp `{"mcpServers": {...}}` JSON file
-- the same shape as a real `~/.copilot/mcp-config.json` -- for use with `--additional-mcp-config`.
`cleanupTempMcpConfigFile`/`mergeMcpServerMaps` round out the lifecycle.
Optional `fileName` values must be single filenames (no path separators, colons, or NUL bytes).
Files are created exclusively with owner-only permissions on POSIX. Cleanup only removes directories
created by `writeTempMcpConfigFile` in the current process; unknown paths are ignored.

Materialize configuration only in directories not concurrently writable by untrusted processes.
Filesystem checks reject existing links but do not provide an OS sandbox against concurrent directory
replacement. The adapter's default broad tool permissions are intended for trusted automation:
use `allowAllTools: false`, explicit tool/path/URL policies, and an isolated runtime for untrusted task content.

### Tool schema bridge (`src/tools.js`)

`defineTool(name, config)` mirrors `copilot-sdk`'s `defineTool()`: `parameters` may be a raw JSON Schema
object or any object exposing a `toJSONSchema()` method (duck-typed Zod-like schema), normalized via
`toJsonSchema()`. `createToolExecutionBridge(options)` is a local, in-process tool registry/dispatcher
(`register`/`unregister`/`get`/`list`/`invoke`) with the same permission-gate shape as the SDK's
`PermissionHandler`; wiring registered handlers into a live `copilot` subprocess requires exposing them via a
local MCP stdio server referenced in `mcpServers`.

### Generated event schema sync (`src/eventSchema.js`)

`checkParserCoverage()` compares `src/parse.js`'s handled JSONL event types against the canonical
`SessionEvent` catalog. The bundled snapshot was captured from the generated SDK source
(`D:\Github\copilot-sdk\nodejs\src\generated\session-events.ts`) at 102 types as of its last sync; it is a
static fallback, not auto-updated, so it can drift behind the live SDK checkout over time. At runtime
`loadCanonicalSessionEventCatalog()` prefers an installed `@github/copilot*`
`schemas/session-events.schema.json` when present, then SDK generated TS, then the bundled snapshot -- so a dev
checkout with a sibling `copilot-sdk` repo resolves the live catalog automatically, while a standalone install
without that sibling falls back to the 102-type snapshot. Coverage results include `sourceCounts` so installed
CLI/schema and generated SDK catalog counts are visible if they differ; do not treat the "102" figure as
current without checking `sourceCounts`.

### Copilot SDK object model (`src/objectModel.js`)

`src/objectModel.js` is the clippy-om-inspired object-model registry for the `copilot-sdk` public Node API:
232 entries across client/session/events/tools/MCP/providers/permissions/hooks/skills/agents/canvas/telemetry
domains, including 102 generated `SessionEvent` subtype entries. It includes registry validation plus graph,
JSON projection, diagnostics, relationship, and coverage helpers. It is a **complete public catalog** of the
SDK surface currently modeled by copilot_local, but intentionally reports `completeSchemaBackedModel: false`
because only the high-value runtime contracts are schema-backed today. Use `getObjectModelCoverage()`,
`getObjectModelGraph()`, `getObjectModelJsonProjection()`, `getObjectModelDiagnostics()`, or
`formatObjectModelCoverage()` to inspect the gap.

## Integration task artifacts

Task-oriented JSON integration plans live under `integrations/` for `D:\Github\mxc`, `D:\Github\clippyclaw`,
and `D:\Github\clippyclaw\tools\clippy-acp`, plus `hermes-agent/` for `D:\Github\hermes-agent`. The remaining
work to turn the object-model catalog into full behavioral SDK parity is tracked in
`objectmodel/copilot-sdk-objectmodel.tasks.json`. The proposed multi-package `copilot_toolbox` architecture,
transport boundaries, dependency strategy, consumer migrations, and phased acceptance gates are tracked in
`copilot-toolbox/copilot-toolbox.architecture.tasks.json`.

## CLI

```powershell
node .\bin\copilot-local.js --prompt "hello" --model gpt-5.4
node .\bin\copilot-local.js login --ghe-host ghe.example.com
node .\bin\copilot-local.js models --json
```

The CLI mirrors the API flags for sessions, permissions, MCP, GitHub Enterprise hosts, attachments, and BYOK provider settings. JSON output redacts secret-like fields.

## Layout

| Path | Purpose |
|---|---|
| `src/` | Standalone runner, parser, auth/login helpers, model discovery, schemas, and SDK-compatibility modules (mcpConfig, tools, customAgents, claudeAgentAdapter, skills, eventSchema, sdkConfig). |
| `schemas/` | Machine-readable JSON Schemas backing `src/schema.js`. |
| `integrations/` | Task-oriented integration plans for MXC, ClippyClaw, and clippy-acp. |
| `hermes-agent/` | Task-oriented integration plan for Hermes Agent. |
| `copilot-toolbox/` | Architecture and dependency-aware build plan for the reusable Copilot toolbox. |
| `bin/copilot-local.js` | CLI entry point. |
| `test/` | Node built-in test runner coverage. |
| `paperclip-adapter/` | Snapshot of the original Paperclip adapter package. |
| `paperclip-ui-integration/` | Snapshot of Paperclip UI integration. |
| `session-artifacts/` | Recovered plan, checkpoints, JSONL fixture, and smoke script. |
| `docs/` | Contract and integration notes. |
| `website/` | Docusaurus documentation site. |
