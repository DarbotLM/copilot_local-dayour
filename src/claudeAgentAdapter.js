import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

import {
  normalizeCustomAgentFrontmatter,
  parseFrontmatter,
  resolveInferSettings
} from "./customAgents.js";
import { validateNamed } from "./schema.js";

function asRecord(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value;
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function hasKeys(value) {
  return Object.keys(value).length > 0;
}

function normalizeArray(value) {
  if (Array.isArray(value)) {
    return value
      .map((entry) => asString(entry).trim())
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return undefined;
}

async function walkMarkdownFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));

  const files = [];
  const nested = [];

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(entryPath);
    else if (entry.isDirectory()) nested.push(entryPath);
  }

  for (const nestedDir of nested) {
    files.push(...await walkMarkdownFiles(nestedDir));
  }

  return files;
}

export function parseClaudeSubagentFrontmatter(frontmatter, body, { source, fallbackName } = {}) {
  const record = asRecord(frontmatter);
  const config = normalizeCustomAgentFrontmatter(record, body, {
    source,
    sourceFormat: "claude-subagent-md",
    fallbackName
  });

  // Preserve Claude-native tool vocabulary rather than remapping it through GitHub aliases.
  const tools = normalizeArray(record.tools);
  if (tools) config.tools = tools;

  const disallowedTools = normalizeArray(record.disallowedTools);
  if (disallowedTools) config.disallowedTools = disallowedTools;

  if (typeof record.permissionMode === "string" && record.permissionMode.trim()) {
    config.permissionMode = record.permissionMode.trim();
  }
  if (typeof record.maxTurns === "number" && Number.isFinite(record.maxTurns)) {
    config.maxTurns = record.maxTurns;
  }
  if (typeof record.color === "string" && record.color.trim()) config.color = record.color.trim();
  if (typeof record.isolation === "string" && record.isolation.trim()) config.isolation = record.isolation.trim();
  if (typeof record.background === "boolean") config.background = record.background;
  if (typeof record.effort === "string" && record.effort.trim()) config.effort = record.effort.trim();
  if (typeof record.memory === "string" && record.memory.trim()) config.memory = record.memory.trim();

  return config;
}

export async function parseClaudeSubagentFile(filePath) {
  const text = await readFile(filePath, "utf8");
  const { frontmatter, body } = parseFrontmatter(text);
  const config = parseClaudeSubagentFrontmatter(frontmatter, body, {
    source: filePath,
    fallbackName: path.basename(filePath, ".md")
  });
  return {
    config,
    validation: validateNamed("CustomAgentConfig", config)
  };
}

export async function loadClaudeAgentsFromDirectory(dir) {
  try {
    const directory = await stat(dir);
    if (!directory.isDirectory()) return [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }

  // Root-level files are visited before deeper folders so the first name seen wins, which
  // approximates Claude's "closer to the root wins" duplicate resolution rule.
  const files = await walkMarkdownFiles(dir);
  const parsed = await Promise.all(files.map((filePath) => parseClaudeSubagentFile(filePath)));
  const seen = new Set();
  const unique = [];

  for (const entry of parsed) {
    const name = asString(entry.config?.name).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push(entry);
  }

  return unique;
}

export function adaptClaudeSkillToAgent(skillManifest) {
  const skill = asRecord(skillManifest);
  if (skill.context !== "fork") return null;

  const agent = {
    name: asString(skill.name).trim(),
    prompt: asString(skill.body).trim(),
    sourceFormat: "claude-subagent-md"
  };

  const description = asString(skill.description).trim();
  if (description) agent.description = description;
  if (typeof skill.source === "string" && skill.source.trim()) agent.source = skill.source.trim();

  // Preserve the skill's allowed-tools allow-list. CustomAgentConfig.tools === null/undefined
  // means "all tools" (see schemas/custom-agent-config.schema.json), so dropping this field
  // when the skill restricted tools would silently widen the forked agent's permissions.
  const tools = normalizeArray(skill.allowedTools);
  if (tools) agent.tools = tools;

  // A skill's disable-model-invocation flag means "must be invoked explicitly, not
  // auto-triggered" (see schemas/skill-manifest.schema.json). Map it onto the equivalent
  // CustomAgentConfig.disableModelInvocation semantics instead of dropping it.
  if (typeof skill.disableModelInvocation === "boolean") {
    const resolved = resolveInferSettings({ disableModelInvocation: skill.disableModelInvocation });
    agent.disableModelInvocation = resolved.disableModelInvocation;
  }

  return hasKeys(agent) ? agent : null;
}
