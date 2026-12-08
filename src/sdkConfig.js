import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { cleanupTempMcpConfigFile, writeTempMcpConfigFile } from "./mcpConfig.js";
import { applyDisabledSkills, filterEnabledSkills, loadSkillsFromDirectories } from "./skills.js";
import { validateNamed } from "./schema.js";

// copilot-sdk SessionConfig fields that are SDK-only for this batch JSONL adapter: JS callbacks,
// live transport metadata, or server-side session knobs with no supported Copilot CLI
// argument/environment-variable equivalent for a spawned subprocess. Ported over silently they
// would just vanish; instead we surface a warning so callers know exactly what didn't translate.
export const SDK_ONLY_SESSION_CONFIG_FIELDS = Object.freeze([
  "clientName",
  "reasoningSummary",
  "modelCapabilities",
  "largeOutput",
  "configDir",
  "configDirectory",
  "enableConfigDiscovery",
  "tools",
  "canvases",
  "requestCanvasRenderer",
  "requestExtensions",
  "extensionSdkPath",
  "extensionInfo",
  "commands",
  "systemMessage",
  "excludedBuiltinAgents",
  "capi",
  "providers",
  "models",
  "enableSessionTelemetry",
  "enableCitations",
  "sessionLimits",
  "skipCustomInstructions",
  "customAgentsLocalOnly",
  "coauthorEnabled",
  "manageScheduleEnabled",
  "onPermissionRequest",
  "onMcpAuthRequest",
  "onUserInputRequest",
  "onElicitationRequest",
  "enableMcpApps",
  "onExitPlanModeRequest",
  "onAutoModeSwitchRequest",
  "hooks",
  "includeSubAgentStreamingEvents",
  "mcpOAuthTokenStorage",
  "defaultAgent",
  "instructionDirectories",
  "infiniteSessions",
  "memory",
  "gitHubToken",
  "skipEmbeddingRetrieval",
  "embeddingCacheStorage",
  "organizationCustomInstructions",
  "enableOnDemandInstructionDiscovery",
  "enableFileHooks",
  "enableHostGitOperations",
  "enableSessionStore",
  "enableSkills",
  "remoteSession",
  "onEvent",
  "createSessionFsHandler",
  "createSessionFsProvider",
  "expAssignments",
  "cloud"
]);

// Keys handled specially below (renamed, merged, or materialized to disk) rather than copied
// through verbatim by the generic passthrough loop in lowerSdkSessionConfig.
const SPECIALLY_HANDLED_KEYS = new Set([
  "provider",
  "mcpServers",
  "customAgents",
  "agent",
  "skillDirectories",
  "disabledSkills",
  "workingDirectory",
  "streaming",
  "contextTier",
  "pluginDirectories"
]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasKeys(value) {
  return isRecord(value) && Object.keys(value).length > 0;
}

/**
 * Rejects path separators, ".."/"." segments, and NUL bytes in a name that is about to become a
 * single path segment (a file or directory name). customAgents[]/skill names ultimately come from
 * caller-supplied data (SDK session config, SKILL.md frontmatter) and are used to build file paths
 * for on-disk materialization -- without this guard, a name like "../../../etc/evil" would let a
 * malicious name escape the intended temp directory (verified: this was exploitable before this
 * check existed).
 */
function assertSafePathSegment(value, label) {
  const text = String(value ?? "").trim();
  if (!text || text === "." || text === "..") {
    throw new Error(`${label} must be a non-empty name (received ${JSON.stringify(value)}).`);
  }
  if (/[\\/:]/.test(text) || text.includes("\0")) {
    throw new Error(`${label} must not contain path separators, colons, or NUL bytes (received ${JSON.stringify(value)}).`);
  }
  return text;
}

/**
 * Resolves `segments` under `baseDir` and throws if the result would land outside `baseDir`.
 * Defense-in-depth alongside assertSafePathSegment: even if a future caller bypasses that check
 * (e.g. by passing an already-joined multi-segment string), the materialized file/directory can
 * never end up outside the directory this module created for it.
 */
function resolveWithinBase(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const relative = path.relative(resolvedBase, resolvedTarget);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Resolved path "${resolvedTarget}" escapes the expected base directory "${resolvedBase}".`);
  }
  return resolvedTarget;
}

function collectUnsupportedFieldWarnings(sessionConfig) {
  const warnings = [];
  for (const field of SDK_ONLY_SESSION_CONFIG_FIELDS) {
    if (sessionConfig?.[field] !== undefined) {
      warnings.push(
        `sessionConfig.${field} is a copilot-sdk session option with no supported batch Copilot CLI argument/environment-variable equivalent in this adapter; it was not lowered.`
      );
    }
  }
  return warnings;
}

/**
 * Flattens an SDK-shaped ProviderConfig (see schemas/provider-config.schema.json) into the
 * providerXxx RunOptions fields that src/index.js's buildCopilotEnv converts to COPILOT_PROVIDER_*
 * environment variables. `COPILOT_PROVIDER_AZURE_API_VERSION` and the rest of the mapping are
 * confirmed by the installed Copilot CLI's own `copilot help providers` output.
 */
export function lowerProviderConfig(provider) {
  if (!isRecord(provider)) return { runOptions: {}, warnings: [] };

  const runOptions = {};
  const warnings = [];

  if (provider.baseUrl !== undefined) runOptions.providerBaseUrl = provider.baseUrl;
  if (provider.type !== undefined) runOptions.providerType = provider.type;
  if (provider.wireApi !== undefined) runOptions.providerWireApi = provider.wireApi;
  if (provider.apiKey !== undefined) runOptions.providerApiKey = provider.apiKey;
  if (provider.bearerToken !== undefined) runOptions.providerBearerToken = provider.bearerToken;
  if (isRecord(provider.azure) && provider.azure.apiVersion !== undefined) {
    runOptions.providerAzureApiVersion = provider.azure.apiVersion;
  }

  // copilot_local extensions layered on top of the SDK's ProviderConfig shape (documented in
  // schemas/provider-config.schema.json) -- present only when a caller opts into them directly.
  if (provider.transport !== undefined) runOptions.providerTransport = provider.transport;
  if (provider.modelId !== undefined) runOptions.providerModelId = provider.modelId;
  if (provider.wireModel !== undefined) runOptions.providerWireModel = provider.wireModel;
  if (provider.maxPromptTokens !== undefined) runOptions.providerMaxPromptTokens = provider.maxPromptTokens;
  if (provider.maxOutputTokens !== undefined) runOptions.providerMaxOutputTokens = provider.maxOutputTokens;

  if (provider.headers !== undefined) {
    warnings.push(
      "sessionConfig.provider.headers has no Copilot CLI/environment-variable equivalent today; it was not lowered."
    );
  }

  return { runOptions, warnings };
}

function yamlScalar(value) {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const text = String(value ?? "");
  const needsQuoting =
    text === "" ||
    /^\s|\s$/.test(text) ||
    /[:#[\]{}"'\n]/.test(text) ||
    ["true", "false", "null"].includes(text.toLowerCase());
  return needsQuoting ? JSON.stringify(text) : text;
}

function serializeFrontmatterEntry(key, value, indent) {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    return `${pad}${key}: [${value.map((item) => yamlScalar(item)).join(", ")}]`;
  }
  if (isRecord(value)) {
    const lines = [`${pad}${key}:`];
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
      lines.push(serializeFrontmatterEntry(nestedKey, nestedValue, indent + 2));
    }
    return lines.join("\n");
  }
  return `${pad}${key}: ${yamlScalar(value)}`;
}

/**
 * Serializes a normalized CustomAgentConfig (see src/customAgents.js) back into `.agent.md` text
 * (YAML frontmatter + markdown body) -- the inverse of customAgents.js's parseFrontmatter. Used to
 * materialize SDK-style in-memory customAgents[] entries onto disk so the Copilot CLI's file-based
 * `.github/agents` discovery can find them.
 */
export function serializeCustomAgentMarkdown(config) {
  const entries = [];
  const push = (key, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value) && value.length === 0) return;
    if (isRecord(value) && !hasKeys(value)) return;
    entries.push(serializeFrontmatterEntry(key, value, 0));
  };

  push("name", config.name);
  push("description", config.description);
  push("target", config.target);
  push("tools", config.tools);
  push("model", config.model);
  if (typeof config.disableModelInvocation === "boolean") push("disable-model-invocation", config.disableModelInvocation);
  if (typeof config.userInvocable === "boolean") push("user-invocable", config.userInvocable);
  push("mcp-servers", config.mcpServers);
  push("metadata", config.metadata);
  push("skills", config.skills);

  const prompt = String(config.prompt ?? "").trim();
  return `---\n${entries.join("\n")}\n---\n\n${prompt}\n`;
}

/**
 * Materializes SDK-style customAgents[] entries as `.agent.md` files under `<root>/.github/agents/`.
 * Real Copilot CLI custom-agent SELECTION has a confirmed flag (`--agent <name>`), but there is no
 * confirmed flag for DEFINING an agent inline for a single run -- `.github/agents/*.agent.md` file
 * discovery (see docs.github.com/en/copilot/reference/custom-agents-configuration) is the only
 * documented mechanism, so this is a best-effort bridge: pass `rootDir` pointed at a real working
 * directory (see lowerSdkSessionConfig's `materializeInWorkingDirectory` option) for guaranteed
 * discovery, or inspect the returned `agentsDir` and relocate it yourself.
 */
export async function materializeCustomAgentsDirectory(customAgents, { rootDir, overwrite = false } = {}) {
  const agents = Array.isArray(customAgents) ? customAgents : [];
  if (agents.length === 0) return null;

  // Track whether WE created baseDir (a fresh mkdtemp) so a mid-loop failure can clean up the
  // partial directory instead of orphaning it -- if rootDir was supplied by the caller (e.g. a
  // real working directory), it is never ours to delete.
  const ownsBaseDir = rootDir === undefined;
  const baseDir = rootDir ?? (await mkdtemp(path.join(os.tmpdir(), "copilot-local-agents-")));
  const files = [];
  try {
    const agentsDir = await ensureMaterializationDirectory(baseDir, ".github", "agents");
    for (const agent of agents) {
      const validation = validateNamed("CustomAgentConfig", agent);
      if (!validation.valid) {
        throw new Error(
          `sessionConfig.customAgents[] entry "${agent?.name ?? "(unnamed)"}" failed schema validation:\n${validation.errors
            .map((message) => `- ${message}`)
            .join("\n")}`
        );
      }
      const filePath = resolveWithinBase(agentsDir, `${assertSafePathSegment(agent.name, "customAgents[].name")}.agent.md`);
      await assertNoCollision(filePath, { overwrite, label: `A custom agent file for "${agent.name}"` });
      await writeMaterializedFile(filePath, serializeCustomAgentMarkdown(agent), overwrite);
      files.push(filePath);
    }
    return { dir: baseDir, agentsDir, files };
  } catch (error) {
    if (ownsBaseDir) await removeDirectoryBestEffort(baseDir);
    throw error;
  }
}

/**
 * Materializes SDK-style skillDirectories[] (existing on-disk skill folders, minus anything named
 * in disabledSkills) into `<root>/.agents/skills/<name>/SKILL.md`, one of the Copilot CLI's own
 * documented project-level skill discovery locations (`copilot skill --help`). Plain file copies
 * are used instead of symlinks so this works without elevated privileges on Windows.
 */
export async function materializeSkillsDirectory(
  skillDirectories,
  { rootDir, disabledSkills = [], overwrite = false } = {}
) {
  const dirs = Array.isArray(skillDirectories) ? skillDirectories : [];
  if (dirs.length === 0) return null;

  const loaded = await loadSkillsFromDirectories(dirs);
  const enabled = filterEnabledSkills(applyDisabledSkills(loaded, disabledSkills));
  if (enabled.length === 0) return { dir: null, skillsDir: null, skills: [] };

  const ownsBaseDir = rootDir === undefined;
  const baseDir = rootDir ?? (await mkdtemp(path.join(os.tmpdir(), "copilot-local-skills-")));
  const names = [];
  try {
    const skillsDir = await ensureMaterializationDirectory(baseDir, ".agents", "skills");
    for (const { manifest } of enabled) {
      const safeName = assertSafePathSegment(manifest.name, "skill manifest name");
      const targetDir = await ensureMaterializationDirectory(skillsDir, safeName);
      const targetFile = path.join(targetDir, "SKILL.md");
      await assertNoCollision(targetFile, { overwrite, label: `A skill file for "${manifest.name}"` });
      const contents = manifest.source
        ? await readFile(manifest.source)
        : `---\nname: ${manifest.name}\n---\n\n${manifest.body ?? ""}\n`;
      await writeMaterializedFile(targetFile, contents, overwrite);
      names.push(manifest.name);
    }
    return { dir: baseDir, skillsDir, skills: names };
  } catch (error) {
    if (ownsBaseDir) await removeDirectoryBestEffort(baseDir);
    throw error;
  }
}

async function ensureMaterializationDirectory(baseDir, ...segments) {
  await mkdir(baseDir, { recursive: true });
  let directory = await realpath(baseDir);
  for (const segment of segments) {
    directory = resolveWithinBase(directory, segment);
    try {
      await mkdir(directory);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    const info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`Materialization directory "${directory}" must be a real directory, not a symlink.`);
    }
  }
  return directory;
}

async function pathInfo(targetPath) {
  try {
    return await lstat(targetPath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function writeMaterializedFile(filePath, contents, overwrite) {
  await writeFile(filePath, contents, {
    mode: 0o600,
    flag: overwrite === true
      ? constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0)
      : "wx"
  });
}

/**
 * Refuses to silently clobber a pre-existing real file/directory (relevant when materializing
 * directly into a caller's real working directory via materializeInWorkingDirectory: true -- an
 * isolated temp directory created fresh by mkdtemp can never collide). Callers that genuinely want
 * to replace an existing same-named agent/skill must opt in with `overwrite: true`.
 */
async function assertNoCollision(targetPath, { overwrite, label }) {
  const info = await pathInfo(targetPath);
  if (info?.isSymbolicLink() || (info && info.nlink > 1)) {
    throw new Error(`${label} at "${targetPath}" must not be a symlink or hard link.`);
  }
  if (overwrite === true) return;
  if (info) {
    throw new Error(
      `${label} already exists at "${targetPath}"; refusing to overwrite it. Pass { overwrite: true } to allow this.`
    );
  }
}

async function removeDirectoryBestEffort(dir) {
  try {
    await rm(dir, { recursive: true, force: true });
  } catch {
    // best-effort cleanup only
  }
}

/**
 * Pure(ish) lowering step of the SDK-compatible config translator: accepts a copilot-sdk-style
 * SessionConfig object and returns a RunOptions-shaped object (see schemas/run-options.schema.json)
 * plus any temp files/directories it had to materialize on disk, a list of human-readable warnings
 * for SDK-only concepts that could not be translated, and a `cleanup()` function that removes
 * everything this call wrote to disk. It intentionally stops short of calling buildCopilotArgs
 * itself (that would create a circular import with src/index.js, which re-exports this module's
 * buildCopilotSdkArgs wrapper) -- src/index.js composes the final `{ args, env }` on top of this.
 *
 * Options:
 * - tempDir: base directory for temp file/dir creation (defaults to os.tmpdir()).
 * - materializeInWorkingDirectory: when true and the lowered `cwd` is known, custom agents and
 *   skills are written directly into that real working directory's `.github/agents`/`.agents/skills`
 *   folders (for guaranteed CLI discovery) instead of an isolated temp directory. Defaults to false
 *   so this function never mutates a real project directory unless explicitly opted into.
 */
export async function lowerSdkSessionConfig(sessionConfig, options = {}) {
  const config = isRecord(sessionConfig) ? sessionConfig : {};
  const warnings = collectUnsupportedFieldWarnings(config);
  const runOptions = {};
  const tempPaths = { mcpConfigFile: null, customAgentsDir: null, skillsDir: null };
  const cleanupTasks = [];

  // Generic passthrough: any plain RunOptions-shaped field a caller mixes into a hybrid
  // SessionConfig/RunOptions object (prompt, interactive, attachments, allowAllTools, ...) rides
  // through untouched, as long as it isn't one of the keys handled specially below.
  for (const [key, value] of Object.entries(config)) {
    if (value === undefined) continue;
    if (SDK_ONLY_SESSION_CONFIG_FIELDS.includes(key) || SPECIALLY_HANDLED_KEYS.has(key)) continue;
    runOptions[key] = value;
  }

  if (config.workingDirectory !== undefined) runOptions.cwd = config.workingDirectory;
  if (config.streaming !== undefined) runOptions.stream = config.streaming;
  if (config.agent !== undefined) runOptions.agent = config.agent;
  if (config.contextTier !== undefined) runOptions.context = config.contextTier;
  if (Array.isArray(config.pluginDirectories)) runOptions.plugins = config.pluginDirectories;

  const providerResult = lowerProviderConfig(config.provider);
  Object.assign(runOptions, providerResult.runOptions);
  warnings.push(...providerResult.warnings);

  async function cleanup() {
    await Promise.all(cleanupTasks.map((task) => task()));
  }

  // Every materialization step below can write real temp files/directories (some containing MCP
  // server secrets). If a LATER step throws, anything an EARLIER step already wrote would be
  // orphaned forever -- the caller never receives `cleanup` since the whole promise rejects before
  // the final `return`. Draining `cleanupTasks` here on any failure closes that gap.
  try {
    if (hasKeys(config.mcpServers)) {
      const mcpConfigFile = await writeTempMcpConfigFile(config.mcpServers, { dir: options.tempDir });
      tempPaths.mcpConfigFile = mcpConfigFile;
      // The real Copilot CLI's --additional-mcp-config flag treats an unprefixed value as inline
      // JSON; a leading "@" tells it to read the value as a file path instead (confirmed via
      // `copilot --help`), so a materialized temp file MUST be "@"-prefixed here.
      runOptions.additionalMcpConfigs = [
        ...(Array.isArray(runOptions.additionalMcpConfigs) ? runOptions.additionalMcpConfigs : []),
        `@${mcpConfigFile}`
      ];
      cleanupTasks.push(() => cleanupTempMcpConfigFile(mcpConfigFile));
    }

    const materializeRoot =
      options.materializeInWorkingDirectory && runOptions.cwd ? runOptions.cwd : undefined;

    if (Array.isArray(config.customAgents) && config.customAgents.length > 0) {
      const result = await materializeCustomAgentsDirectory(config.customAgents, {
        rootDir: materializeRoot,
        overwrite: options.overwriteExistingAgentsAndSkills
      });
      if (result) {
        tempPaths.customAgentsDir = result.agentsDir;
        runOptions.addDirs = [...(Array.isArray(runOptions.addDirs) ? runOptions.addDirs : []), result.dir];
        if (!materializeRoot) cleanupTasks.push(() => removeDirectoryBestEffort(result.dir));
        warnings.push(
          `sessionConfig.customAgents[] materialized to ${result.agentsDir}; relies on the Copilot CLI's standard .github/agents discovery for the run's working directory/added directories -- verify against your installed CLI version if agents aren't detected, or pass materializeInWorkingDirectory: true for guaranteed discovery.`
        );
      }
    }

    if (Array.isArray(config.skillDirectories) && config.skillDirectories.length > 0) {
      const result = await materializeSkillsDirectory(config.skillDirectories, {
        rootDir: materializeRoot,
        disabledSkills: config.disabledSkills,
        overwrite: options.overwriteExistingAgentsAndSkills
      });
      if (result?.dir) {
        tempPaths.skillsDir = result.skillsDir;
        runOptions.addDirs = [...(Array.isArray(runOptions.addDirs) ? runOptions.addDirs : []), result.dir];
        if (!materializeRoot) cleanupTasks.push(() => removeDirectoryBestEffort(result.dir));
        warnings.push(
          `sessionConfig.skillDirectories materialized to ${result.skillsDir}; relies on the Copilot CLI's .agents/skills discovery convention -- verify against your installed CLI version if skills aren't detected, or pass materializeInWorkingDirectory: true for guaranteed discovery.`
        );
      }
    }
  } catch (error) {
    await cleanup();
    throw error;
  }

  return { runOptions, tempPaths, warnings, cleanup };
}
