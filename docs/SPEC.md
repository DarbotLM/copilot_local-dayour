# copilot_local adapter spec

## Goal

Provide a local Node ESM adapter for the GitHub Copilot CLI that host applications can embed without depending on Paperclip internals.

## Package exports

- `copilot-local-adapter`: runner, argument builder, adapter factory, parser, auth/login helpers, model helpers, schema registry, and the SDK-compatibility modules below.
- `copilot-local-adapter/parse`: `parseCopilotJsonl`, `parseCopilotEvent`, `isCopilotStaleSessionError`.
- `copilot-local-adapter/models`: `DEFAULT_COPILOT_LOCAL_MODEL`, `COPILOT_LOCAL_MODELS`, `listFallbackModels`, `listCopilotLocalModels`.
- `copilot-local-adapter/auth`: `validateCopilotToken`, `resolveCopilotToken`, `buildCopilotHeaders`, `isCopilotAuthError`, `discoverCopilotApiUrl`.
- `copilot-local-adapter/login`: `copilotLogin`.
- `copilot-local-adapter/schema`: `SCHEMAS`, `getSchema`, `getDefinition`, `validate`, `validateNamed`, `assertValid`, `SESSION_EVENT_CATALOG`, `SESSION_EVENT_TYPES`.
- `copilot-local-adapter/mcpConfig`: `normalizeMcpServerConfig`, `buildMcpServersConfigFile`, `writeTempMcpConfigFile`, `cleanupTempMcpConfigFile`, `mergeMcpServerMaps`.
- `copilot-local-adapter/tools`: `toJsonSchema`, `defineTool`, `createToolExecutionBridge`.
- `copilot-local-adapter/customAgents`: `parseFrontmatter`, `normalizeToolName`, `normalizeToolList`, `resolveInferSettings`, `normalizeCustomAgentFrontmatter`, `parseCustomAgentFile`, `loadCustomAgentsFromDirectory`, `getUserCustomAgentsDirectory`, `loadAllCustomAgents`, `selectActiveAgent`.
- `copilot-local-adapter/claudeAgentAdapter`: `parseClaudeSubagentFrontmatter`, `parseClaudeSubagentFile`, `loadClaudeAgentsFromDirectory`, `adaptClaudeSkillToAgent`.
- `copilot-local-adapter/skills`: `parseFrontmatter`, `normalizeSkillFrontmatter`, `normalizeSkillMetadata`, `parseSkillManifest`, `loadSkillsFromDirectory`, `loadSkillsFromDirectories`, `deduplicateSkillsByName`, `applyDisabledSkills`, `filterEnabledSkills`.
- `copilot-local-adapter/eventSchema`: `findInstalledSessionEventsSchemaPath`, `loadSessionEventsSchema`, `extractCatalogFromSchema`, `loadCanonicalSessionEventCatalog`, `getKnownSessionEventTypes`, `getParseJsHandledEventTypes`, `classifyEventType`, `checkParserCoverage`, `formatCoverageReport`.
- `copilot-local-adapter/objectModel`: `COPILOT_SDK_OBJECT_MODEL`, `COPILOT_SDK_OBJECT_MODEL_ENTRIES`, `COPILOT_SDK_EVENT_MODEL_ENTRIES`, `buildObjectModelRegistry`, `getObjectModelEntry`, `listObjectModelEntries`, `getObjectModelDomains`, `getObjectModelRelationships`, `getObjectModelCoverage`, `formatObjectModelCoverage`.
- `copilot-local-adapter/sdkConfig`: `lowerSdkSessionConfig`, `lowerProviderConfig`, `serializeCustomAgentMarkdown`, `materializeCustomAgentsDirectory`, `materializeSkillsDirectory`, `SDK_ONLY_SESSION_CONFIG_FIELDS`. The root export also composes `buildCopilotSdkArgs(sessionConfig, options)` (adds real `args`/`env` via this module's own `buildCopilotArgs`/`buildCopilotEnv`, avoiding a circular import with sdkConfig.js).

## Execution contract

`runCopilotLocal(options)` resolves `cwd`, builds arguments with `buildCopilotArgs(options)`, spawns `options.command ?? "copilot"`, parses stdout with `parseCopilotJsonl`, and returns a structured result. If `resumeSessionId` is set and Copilot reports an invalid/expired/unknown session, it retries once without the resume flag and sets `clearSession: true`.

Base invocation:

```text
copilot -p <prompt> --output-format json --no-color -s --no-ask-user --allow-all-tools
```

`prompt` is required unless `interactive` supplies a prompt string. `createCwd: true` creates a missing working directory.

## Argument mapping

`buildCopilotArgs(options)` supports these runtime surfaces:

| Option | Copilot CLI mapping |
|---|---|
| `prompt` | `-p <prompt>` |
| `interactive` | `--interactive <prompt>` when true/string |
| `mode` | `--mode <value>` |
| `plan`, `autopilot` | `--plan`, `--autopilot` |
| `allowAllTools` | defaults to `--allow-all-tools`; false suppresses it |
| `model` | `--model <id>` |
| `context` | `--context <value>` |
| `resumeSessionId` | `--resume` or `--resume=<id>` |
| `sessionId` | `--session-id <id>` |
| `continueSession` | `--continue` |
| `name` | `--name <name>` |
| `effort` | `--effort <level>` |
| `reasoningEffort` | `--reasoning-effort <level>` |
| `stream` | `--stream on/off/<value>` |
| `attachments` | repeated `--attachment <path>` |
| `addDirs` | repeated `--add-dir <dir>` |
| `cwd` | repeated as `--add-dir <cwd>` unless `addCwd: false` |
| `allowAllPaths`, `allowAllUrls`, `disallowTempDir` | permission booleans |
| `allowTools`, `denyTools` | repeated `--allow-tool=<name>`, `--deny-tool=<name>` |
| `availableTools`, `excludedTools` | repeated `--available-tools=<name>`, `--excluded-tools=<name>` |
| `allowUrls`, `denyUrls` | repeated `--allow-url=<url>`, `--deny-url=<url>` |
| `additionalMcpConfigs` | repeated `--additional-mcp-config <path>` |
| `disableBuiltinMcps` | `--disable-builtin-mcps` |
| `disableMcpServers` | repeated `--disable-mcp-server <name>` |
| `enableAllGithubMcpTools` | `--enable-all-github-mcp-tools` |
| `addGithubMcpTools`, `addGithubMcpToolsets` | repeated GitHub MCP tool/toolset flags |
| `hostname`/`gheHost` | `--hostname <host>` |
| `extraArgs` | appended verbatim |

BYOK/provider options are mapped to environment variables rather than CLI flags: `providerBaseUrl`, `providerType`, `providerApiKey`, `providerBearerToken`, `providerWireApi`, `providerTransport`, `providerModelId`, `providerWireModel`, `providerMaxPromptTokens`, `providerMaxOutputTokens`, and `offline` become `COPILOT_PROVIDER_*`/`COPILOT_OFFLINE` values.

## Result contract

`runCopilotLocal` returns:

- `command`, `args`, `cwd`, `exitCode`, `signal`, `timedOut`, `stdout`, `stderr`.
- `sessionId`, `model`, `provider: "github-copilot"`, `summary`, `errorMessage`.
- `usage`, `premiumRequests`, `clearSession`.
- `resultJson` and `result`, both containing parser metadata.

## JSONL parser contract

`parseCopilotJsonl(stdout)` accepts newline-delimited JSON events. Invalid lines and objects without `type` are ignored. Every recognized event is also preserved in `events` with `type`, `data`, `raw`, and common metadata (`id`, `timestamp`, `parentId`, `ephemeral` when present).

Returned fields:

- Backward-compatible fields: `sessionId`, `exitCode`, `summary`, `errorMessage`, `usage`, `premiumRequests`, `model`.
- Structured event collections: `events`, `messages`, `reasoning`, `tools`, `sessions`, `skills`, `mcpServers`, `userMessages`, `intents`, `turns`, `unknownEvents`.
- Result details: `codeChanges`, `totalApiDurationMs`, `sessionDurationMs`.

Recognized event behavior:

- `assistant.message_delta`: appends `data.deltaContent`/`data.content` to `summary` and records a delta message.
- `assistant.message`: appends `data.content`, records tool requests, and accumulates `data.outputTokens`.
- `assistant.usage`: accumulates input/output/cached token counters and captures model hints.
- `assistant.reasoning` and `assistant.reasoning_delta`: populate `reasoning`.
- Tool execution events: populate `tools` with start/partial/complete phases, tool ids, names, arguments, results, errors, and success state.
- `session.tools_updated`: records available tools and model hints.
- `session.skills_loaded`: normalizes skills into `skills`.
- `session.mcp_servers_loaded`: normalizes MCP servers into `mcpServers`.
- `user.message`, `assistant.intent`, `assistant.turn_start`, `assistant.turn_end`: populate their dedicated collections.
- `result`: updates terminal `sessionId`, `exitCode`, `premiumRequests`, `codeChanges`, `totalApiDurationMs`, `sessionDurationMs`, and model hints.
- `error`: appends normalized error messages.
- Any other type goes to `unknownEvents`.

`isCopilotStaleSessionError(stdout, stderr)` matches invalid, missing, expired, or unknown session messages for retry decisions.

## Authentication and login

`validateCopilotToken(token)` rejects empty tokens and classic `ghp_` PATs because those are not valid for Copilot API model discovery. `resolveCopilotToken` checks `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, and `GITHUB_TOKEN` for the default host unless forced, then falls back to `gh auth token` with optional GitHub Enterprise hostname support. `buildCopilotHeaders` returns Copilot API-compatible headers. `isCopilotAuthError` recognizes common 401/403, bad credentials, login required, token expired/invalid, authentication failed, and Copilot subscription errors.

`discoverCopilotApiUrl(token, gheHost)` calls the Copilot internal user endpoint, caches successful endpoint discovery briefly, and returns `null` on validation, network, or response failures.

`copilotLogin(options)` runs `copilot login`, optionally with a normalized `--host`, streams stdout/stderr callbacks, enforces a timeout, and returns `{ success, output, errorMessage, exitCode, signal }`. The root export also aliases it as `loginCopilotLocal`, `login`, `runLogin`, and `runCopilotLogin` for older loaders.

## Models

`COPILOT_LOCAL_MODELS` is the static fallback catalog. `DEFAULT_COPILOT_LOCAL_MODEL` is `gpt-5.4`. `listFallbackModels()` returns a fresh array copy. `listCopilotLocalModels(hints)` resolves a token, discovers the Copilot API base URL when possible, calls `/models`, filters embeddings, normalizes labels, and falls back to `listFallbackModels()` on missing credentials or any API failure.

## SDK compatibility layer

### Schemas (`src/schema.js`, `schemas/*.json`)

Ten self-contained draft-07 JSON Schemas (`RunOptions`, `ParsedResult`, `SessionEvent`, `MCPServerConfig`, `CustomAgentConfig`, `SkillManifest`, `ProviderConfig`, `ToolDefinition`, `Permission`, `HookPayloads`) live under `schemas/`. Each only uses local `#/definitions/...` `$ref`s, so `src/schema.js`'s hand-rolled `validate()` (type/enum/required/properties/items/allOf/oneOf/anyOf/local-$ref, no external refs, no format/pattern keywords) can validate them without a dependency like ajv. `SessionEvent`'s bundled `catalog` array is a 102-type snapshot captured from the generated SDK source (`D:\Github\copilot-sdk\nodejs\src\generated\session-events.ts`) as of its last sync -- it is a static fallback that is not auto-updated and can drift behind a live SDK checkout; installed CLI schema and live SDK-generated counts are discovered and reported separately via `sourceCounts` when present, and take precedence over the bundled snapshot at runtime.

### `buildCopilotSdkArgs(sessionConfig, options)` (root export, composed from `src/sdkConfig.js`)

`src/sdkConfig.js#lowerSdkSessionConfig` does the actual field-by-field lowering (kept dependency-free from `src/index.js` to avoid a circular import); `src/index.js#buildCopilotSdkArgs` wraps it and adds `args`/`env` via its own `buildCopilotArgs`/`buildCopilotEnv`. Mappings confirmed against the installed CLI (`copilot --help`, `copilot help providers`, a live `~/.copilot/mcp-config.json`):

- `model`, `reasoningEffort`, `sessionId`, `availableTools`, `excludedTools`, and any other plain `RunOptions`-shaped key on a hybrid input object pass straight through.
- `workingDirectory` -> `cwd`; `streaming` -> `stream`; `contextTier` -> `--context <tier>`; `pluginDirectories` -> repeated `--plugin-dir`; `agent` -> `--agent <name>` (confirmed CLI flag).
- `provider` (SDK `ProviderConfig`) flattens to `providerBaseUrl`/`providerType`/`providerWireApi`/`providerApiKey`/`providerBearerToken`/`providerAzureApiVersion` (from `provider.azure.apiVersion`, confirmed via `copilot help providers` and newly added to `PROVIDER_ENV_OPTIONS` -> `COPILOT_PROVIDER_AZURE_API_VERSION`) plus the copilot_local-only extensions `providerTransport`/`providerModelId`/`providerWireModel`/`providerMaxPromptTokens`/`providerMaxOutputTokens`. `provider.headers` has no CLI/env equivalent and is reported in `warnings`.
- `mcpServers` (SDK `Record<name, MCPServerConfig>`) is written via `mcpConfig.js#writeTempMcpConfigFile` to a temp `{"mcpServers": {...}}` JSON file and appended to `additionalMcpConfigs` as `` @<path> `` -- the real `--additional-mcp-config` flag treats an unprefixed value as inline JSON and only reads a file when `@`-prefixed.
- `customAgents[]` and `skillDirectories`/`disabledSkills` have no confirmed per-run CLI flag for *defining* new agents/skills (only `--agent <name>` to *select* one). They are materialized to `.github/agents/*.agent.md` / `.agents/skills/*/SKILL.md` (the CLI's own documented discovery locations) under an isolated temp directory by default (never mutates a real project), added to `addDirs`; passing `options.materializeInWorkingDirectory: true` materializes directly into the lowered `cwd` instead for guaranteed discovery. Materialization refuses to silently overwrite a pre-existing same-named file (throws unless `options.overwriteExistingAgentsAndSkills: true`), rejects agent/skill names containing path separators or `..` (defense against a name escaping the intended directory), and rolls back (removes) any temp files/directories already written by earlier steps if a later step fails, so nothing -- including MCP server secrets -- is orphaned on disk after a partial failure.
- SDK-only/in-process fields and live callbacks (`clientName`, `tools[]`, `canvases`, `hooks`, `onPermissionRequest`, `onMcpAuthRequest`, `onUserInputRequest`, `onElicitationRequest`, `onExitPlanModeRequest`, `onAutoModeSwitchRequest`, `commands`, `systemMessage`, `modelCapabilities`, `configDirectory`, `enableConfigDiscovery`, `providers`/`models`, `cloud`, `onEvent`, `createSessionFsProvider`, and the other current `SDK_ONLY_SESSION_CONFIG_FIELDS`) cannot be lowered to batch subprocess args/env; each present field adds one message to `warnings`.

Returns `{ runOptions, args, env, tempPaths, warnings, cleanup }`; call `cleanup()` after the spawned process exits to remove any temp file/directory referenced in `tempPaths`.

### Custom agents (`src/customAgents.js`, `src/claudeAgentAdapter.js`)

Hand-rolled indentation-aware YAML-frontmatter-subset parser (scalars, quoted strings, block/flow sequences, nested mappings -- no external YAML dependency) backs `parseCustomAgentFile`/`loadCustomAgentsFromDirectory`/`loadAllCustomAgents` for `.github/agents/*.agent.md` (repo, `.github/agents/`) and `~/.copilot/agents/*.agent.md` (user, repo wins on name collision), per `docs.github.com/en/copilot/reference/custom-agents-configuration`: frontmatter `name`/`description`/`target`/`tools`/`model`/`disable-model-invocation`/`user-invocable`/`infer` (retired, precedence resolved by `resolveInferSettings`)/`mcp-servers`/`metadata`, tool aliases normalized via `normalizeToolName`/`normalizeToolList` (`execute`, `read`, `edit`, `search`, `agent`, `web`, `todo`; namespaced `server/tool` references pass through unchanged). `src/claudeAgentAdapter.js` reuses the same frontmatter parser for Claude Code's `.claude/agents/**/*.md` (recursive) subagent convention and `context: fork` Agent Skills, normalizing into the identical `CustomAgentConfig` shape (`sourceFormat: "claude-subagent-md"`) while preserving Claude-only fields (`disallowedTools`, `permissionMode`, `maxTurns`, `color`, `isolation`, `background`, `effort`, `memory`) as extra properties instead of remapping them through GitHub's tool-alias vocabulary. `adaptClaudeSkillToAgent(skillManifest)` carries the forked skill's `allowedTools` allow-list into `CustomAgentConfig.tools` (kept as Claude-native tool names, not remapped through the GitHub tool-alias table, since an omitted/null `tools` means "all tools" and dropping a restricted list would widen permissions) and maps `disableModelInvocation` through `resolveInferSettings` onto `CustomAgentConfig.disableModelInvocation`. There is no distinct "agent-card" schema recognized here: some Agent Skills authors informally call a subagent's frontmatter+body document an "agent card", but it is the same `SKILL.md`/`*.md` document already handled by `parseClaudeSubagentFrontmatter`/`adaptClaudeSkillToAgent`, not a separate convention.

### Skill registry (`src/skills.js`)

Independent copy of the same style of frontmatter parser backs `parseSkillManifest`/`loadSkillsFromDirectory`/`loadSkillsFromDirectories`, discovering `SKILL.md` in a parent directory's immediate subdirectories only (matches `copilot-sdk`'s documented `skillDirectories` discovery). Normalizes `name` (falls back to directory name), `description`, `body`, and the wider Agent Skills-standard optional fields `license`, `allowedTools` (from `allowed-tools`), `disableModelInvocation` (from `disable-model-invocation`), and `context`. `applyDisabledSkills`/`filterEnabledSkills` implement `disabledSkills` without mutating input arrays.

### MCP object config (`src/mcpConfig.js`)

`normalizeMcpServerConfig` validates one entry against the `MCPServerConfig` schema (stdio: `command`/`args`/`env`/`cwd`/`tools`/`timeout`, defaults `type: "local"`; HTTP/SSE: requires `type`/`url`, plus `headers`/`tools`/`timeout`) and throws a joined-message error naming the server on failure. `buildMcpServersConfigFile` wraps a `Record<name, config>` map as `{"mcpServers": {...}}` (verified to match a real, live `~/.copilot/mcp-config.json` on disk byte-for-byte in shape). `writeTempMcpConfigFile`/`cleanupTempMcpConfigFile` handle the temp-file lifecycle; `mergeMcpServerMaps` merges multiple maps with later-wins precedence.

### Tool schema bridge (`src/tools.js`)

`toJsonSchema` normalizes `parameters` that are already a raw JSON Schema object, or duck-typed Zod-like (`typeof value.toJSONSchema === "function"`), into a plain JSON Schema object. `defineTool(name, config)` validates the resulting metadata (everything except the `handler` function, which isn't JSON-Schema-representable) against `ToolDefinition` and throws if `handler` isn't a function. `createToolExecutionBridge(options)` is a local `Map`-backed registry (`register`/`unregister`/`get`/`has`/`list`/`invoke`) that gates `invoke` behind an optional `onPermissionRequest` callback shaped like `copilot-sdk`'s `PermissionHandler`, rejecting (without calling the handler) on any non-`"approved"` result unless `tool.skipPermission` is set.

### Generated event schema sync (`src/eventSchema.js`)

`extractCatalogFromSchema` walks a raw `session-events.schema.json`'s `definitions.SessionEvent.oneOf` or `anyOf` array to build a `{name, type, description}` catalog. `extractCatalogFromGeneratedSessionEvents` does the same for the generated TypeScript `SessionEvent` union. `findInstalledSessionEventsSchemaPath` performs a shallow, bounded upward search (default 4 parent levels) for `node_modules/@github/<platform-package>/schemas/session-events.schema.json` across the known `@github/copilot*` platform package name variants; `findGeneratedSessionEventsPath` looks for a sibling/local `copilot-sdk\nodejs\src\generated\session-events.ts`. `loadCanonicalSessionEventCatalog` prefers explicit/installed CLI schema, then SDK generated TS, then the bundled 102-entry snapshot, and attaches `sourceCounts` so CLI-vs-SDK differences remain visible. `getParseJsHandledEventTypes` enumerates exactly which types `parse.js` gives dedicated normalization logic to (`explicit`: 14 types including the synthetic CLI-protocol-only `result`/`error`; `genericSessionEnriched`: `session.tools_updated`/`session.skills_loaded`/`session.mcp_servers_loaded`; everything else starting with `session.` is `genericSession`, bucketed into `sessions[]` without individual normalization). `checkParserCoverage`/`formatCoverageReport` compute and render the resulting 3-tier coverage breakdown against the canonical catalog.

### Copilot SDK object model (`src/objectModel.js`)

`src/objectModel.js` is the `clippy-om`-inspired registry/projection layer for the modeled `@github/copilot-sdk` public Node API. It catalogs 232 entries across 21 domains: 10 schema-backed copilot_local contracts, 120 public SDK index exports, and 102 generated `SessionEvent` subtype entries. `buildObjectModelRegistry` enforces duplicate names, `extends` targets, and relationship targets; `getObjectModelGraph` projects nodes/edges, `getObjectModelJsonProjection` emits a JSON Schema-compatible projection, and `getObjectModelDiagnostics` reports actionable gaps. `getObjectModelCoverage` intentionally distinguishes:

- `completePublicCatalog: true` — the public Node SDK export/event catalog is represented.
- `completeSchemaBackedModel: false` — most SDK interfaces/classes are still interface-only entries, not full JSON Schemas.

That makes the answer to "is the complete copilot-sdk object model created yet?" precise: the catalog/graph/projection layer now exists and is complete for the public SDK surface, but full schema-backed modeling and behavioral `CopilotClient`/`CopilotSession` parity remain explicit gaps. The follow-up buildout is tracked in `objectmodel/copilot-sdk-objectmodel.tasks.json`.

## Integration artifacts

Task-oriented JSON integration plans live under:

- `hermes-agent/copilot-local-integration.tasks.json` for `D:\Github\hermes-agent`.
- `integrations/mxc/copilot-local-integration.tasks.json` for `D:\Github\mxc`.
- `integrations/clippyclaw/copilot-local-integration.tasks.json` for `D:\Github\clippyclaw`.
- `integrations/clippy-acp/copilot-local-integration.tasks.json` for `D:\Github\clippyclaw\tools\clippy-acp`.

## CLI contract

`bin/copilot-local.js` supports:

- `run`/default: executes a prompt and prints normalized JSON unless `--raw` is used.
- `login`: loads login support and prints login result JSON.
- `models`/`list-models`: lists dynamic or fallback models.

The CLI accepts the same runtime groups as the API: prompt/session, model/agent/reasoning/context, permissions/tools/URLs, paths/attachments, MCP, GitHub Enterprise host, BYOK provider environment, timeout, command override, and `--env KEY=VALUE`. Secret-like output fields are redacted in JSON.

## Validation

The repository is validated with Node built-in tooling and no test dependencies:

```powershell
npm run check
npm test
```
