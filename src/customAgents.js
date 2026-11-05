import { readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { validateNamed } from "./schema.js";

const TOOL_ALIASES = new Map([
  ["execute", "execute"],
  ["shell", "execute"],
  ["bash", "execute"],
  ["powershell", "execute"],
  ["read", "read"],
  ["notebookread", "read"],
  ["edit", "edit"],
  ["multiedit", "edit"],
  ["write", "edit"],
  ["notebookedit", "edit"],
  ["search", "search"],
  ["grep", "search"],
  ["glob", "search"],
  ["agent", "agent"],
  ["custom-agent", "agent"],
  ["task", "agent"],
  ["web", "web"],
  ["websearch", "web"],
  ["webfetch", "web"],
  ["todo", "todo"],
  ["todowrite", "todo"]
]);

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

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function countIndent(rawLine) {
  let indent = 0;
  for (const char of rawLine) {
    if (char === " ") indent += 1;
    else if (char === "\t") indent += 2;
    else break;
  }
  return indent;
}

function normalizeLine(rawLine) {
  const line = rawLine.replace(/\r$/, "");
  return {
    raw: line,
    indent: countIndent(line),
    trimmed: line.trim()
  };
}

function isIgnorable(line) {
  return !line.trimmed || line.trimmed.startsWith("#");
}

function nextMeaningful(lines, startIndex) {
  let index = startIndex;
  while (index < lines.length) {
    if (!isIgnorable(lines[index])) return { index, line: lines[index] };
    index += 1;
  }
  return null;
}

function splitKeyValue(text) {
  const colonIndex = text.indexOf(":");
  if (colonIndex <= 0) return null;
  return {
    key: text.slice(0, colonIndex).trim(),
    rest: text.slice(colonIndex + 1)
  };
}

function unquote(text) {
  if (text.length < 2) return text;
  const quote = text[0];
  if ((quote !== "'" && quote !== '"') || text[text.length - 1] !== quote) return text;
  const inner = text.slice(1, -1);
  if (quote === "'") return inner.replace(/\\'/g, "'");
  return inner
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function splitFlowItems(text) {
  const items = [];
  let current = "";
  let quote = null;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const previous = index > 0 ? text[index - 1] : "";

    if (quote) {
      current += char;
      if (char === quote && previous !== "\\") quote = null;
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }

    if (char === ",") {
      items.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  if (current.trim() || text.endsWith(",")) items.push(current.trim());
  return items.filter((item) => item.length > 0);
}

function parseScalar(text) {
  const value = text.trim();
  if (!value) return "";
  if (value.startsWith("[") && value.endsWith("]")) {
    return splitFlowItems(value.slice(1, -1)).map((item) => parseScalar(item));
  }
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
    return unquote(value);
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

const MAX_FRONTMATTER_NESTING_DEPTH = 200;

function checkNestingDepth(depth) {
  if (depth > MAX_FRONTMATTER_NESTING_DEPTH) {
    throw new Error(`Frontmatter nesting exceeds the maximum supported depth of ${MAX_FRONTMATTER_NESTING_DEPTH}.`);
  }
}

function parseBlock(lines, startIndex, indent, depth = 0) {
  checkNestingDepth(depth);
  const next = nextMeaningful(lines, startIndex);
  if (!next || next.line.indent < indent) {
    return { value: {}, index: startIndex };
  }
  if (next.line.trimmed.startsWith("- ")) {
    return parseArray(lines, next.index, next.line.indent, depth + 1);
  }
  return parseObject(lines, next.index, next.line.indent, depth + 1);
}

function parseObject(lines, startIndex, indent, depth = 0) {
  checkNestingDepth(depth);
  const value = {};
  let index = startIndex;

  while (index < lines.length) {
    const next = nextMeaningful(lines, index);
    if (!next) break;
    if (next.line.indent < indent) break;
    if (next.line.indent > indent) break;
    if (next.line.trimmed.startsWith("- ")) break;

    const pair = splitKeyValue(next.line.trimmed);
    if (!pair) {
      index = next.index + 1;
      continue;
    }

    const rest = pair.rest.trim();
    if (rest) {
      value[pair.key] = parseScalar(rest);
      index = next.index + 1;
      continue;
    }

    const child = nextMeaningful(lines, next.index + 1);
    if (!child || child.line.indent <= next.line.indent) {
      value[pair.key] = "";
      index = next.index + 1;
      continue;
    }

    const parsed = parseBlock(lines, next.index + 1, child.line.indent, depth + 1);
    value[pair.key] = parsed.value;
    index = parsed.index;
  }

  return { value, index };
}

function parseArray(lines, startIndex, indent, depth = 0) {
  checkNestingDepth(depth);
  const value = [];
  let index = startIndex;

  while (index < lines.length) {
    const next = nextMeaningful(lines, index);
    if (!next) break;
    if (next.line.indent < indent) break;
    if (next.line.indent > indent) break;
    if (!next.line.trimmed.startsWith("- ")) break;

    const itemText = next.line.trimmed.slice(1).trimStart();

    if (!itemText) {
      const child = nextMeaningful(lines, next.index + 1);
      if (!child || child.line.indent <= next.line.indent) {
        value.push("");
        index = next.index + 1;
        continue;
      }
      const parsed = parseBlock(lines, next.index + 1, child.line.indent, depth + 1);
      value.push(parsed.value);
      index = parsed.index;
      continue;
    }

    const pair = splitKeyValue(itemText);
    if (pair) {
      const item = {};
      const rest = pair.rest.trim();
      item[pair.key] = rest ? parseScalar(rest) : "";
      index = next.index + 1;

      const child = nextMeaningful(lines, index);
      if (child && child.line.indent > next.line.indent) {
        const siblings = parseObject(lines, index, child.line.indent, depth + 1);
        Object.assign(item, siblings.value);
        index = siblings.index;
      }

      value.push(item);
      continue;
    }

    value.push(parseScalar(itemText));
    index = next.index + 1;
  }

  return { value, index };
}

function fileBaseName(filePath) {
  return path.basename(filePath).replace(/\.agent\.md$|\.md$/i, "");
}

function normalizeMetadata(metadata) {
  const record = asRecord(metadata);
  const normalized = {};
  for (const [key, value] of Object.entries(record)) {
    if (Array.isArray(value)) continue;
    if (value === null || value === undefined) continue;
    if (typeof value === "object") continue;
    normalized[key] = String(value);
  }
  return hasKeys(normalized) ? normalized : undefined;
}

function normalizeMcpServers(mcpServers) {
  const servers = asRecord(mcpServers);
  const normalized = {};

  for (const [name, serverValue] of Object.entries(servers)) {
    const server = asRecord(serverValue);
    if (!hasKeys(server)) continue;
    const nextServer = { ...server };
    if (asString(nextServer.type).toLowerCase() === "stdio") nextServer.type = "local";
    normalized[name] = nextServer;
  }

  return hasKeys(normalized) ? normalized : undefined;
}

function normalizeStringList(value) {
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
  return [];
}

function frontmatterValue(frontmatter, ...keys) {
  for (const key of keys) {
    if (hasOwn(frontmatter, key)) return frontmatter[key];
  }
  return undefined;
}

// Pragmatic YAML-frontmatter subset parser for the repo's agent manifests. It intentionally
// supports only the scalar/object/array forms used by GitHub and Claude markdown agent files.
export function parseFrontmatter(text) {
  const input = asString(text).replace(/^\uFEFF/, "");
  const lines = input.split("\n");
  if (lines[0]?.trim() !== "---") {
    return { frontmatter: {}, body: input.trim() };
  }

  let closingIndex = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === "---") {
      closingIndex = index;
      break;
    }
  }

  if (closingIndex < 0) {
    return { frontmatter: {}, body: input.trim() };
  }

  const frontmatterLines = lines.slice(1, closingIndex).map((line) => normalizeLine(line));
  const body = lines.slice(closingIndex + 1).join("\n").trim();
  try {
    const parsed = parseObject(frontmatterLines, 0, 0);
    return { frontmatter: parsed.value, body };
  } catch {
    // Pathologically deep nesting (or any other parser-depth failure) degrades the same way
    // unterminated/malformed frontmatter does elsewhere in this function: treat the frontmatter as
    // unusable, but keep the already-correctly-extracted body rather than falling back to the
    // entire raw input (the --- delimiters were found fine; only the nested content failed).
    return { frontmatter: {}, body };
  }
}

export function normalizeToolName(name) {
  const text = asString(name).trim();
  if (!text) return "";
  if (text.includes("/")) return text;
  return TOOL_ALIASES.get(text.toLowerCase()) ?? text;
}

export function normalizeToolList(tools) {
  if (tools === null || tools === undefined) return null;
  const values = Array.isArray(tools)
    ? tools.map((tool) => asString(tool).trim()).filter(Boolean)
    : asString(tools)
      .split(",")
      .map((tool) => tool.trim())
      .filter(Boolean);
  return values.map((tool) => normalizeToolName(tool));
}

export function resolveInferSettings({ infer, disableModelInvocation, userInvocable } = {}) {
  const resolvedDisable = typeof disableModelInvocation === "boolean"
    ? disableModelInvocation
    : infer === false;
  const resolvedUserInvocable = typeof userInvocable === "boolean" ? userInvocable : true;
  return {
    disableModelInvocation: resolvedDisable,
    userInvocable: resolvedUserInvocable
  };
}

export function normalizeCustomAgentFrontmatter(
  frontmatter,
  body,
  { source, sourceFormat = "github-agent-md", fallbackName } = {}
) {
  const record = asRecord(frontmatter);
  const prompt = asString(body).trim();
  const infer = frontmatterValue(record, "infer");
  const resolved = resolveInferSettings({
    infer,
    disableModelInvocation: frontmatterValue(record, "disable-model-invocation", "disableModelInvocation"),
    userInvocable: frontmatterValue(record, "user-invocable", "userInvocable")
  });

  const config = {
    name: asString(frontmatterValue(record, "name")).trim() || asString(fallbackName).trim(),
    prompt,
    tools: normalizeToolList(frontmatterValue(record, "tools")),
    disableModelInvocation: resolved.disableModelInvocation,
    userInvocable: resolved.userInvocable,
    sourceFormat
  };

  if (typeof infer === "boolean") config.infer = infer;

  const target = asString(frontmatterValue(record, "target")).trim();
  if (target) config.target = target;

  const model = asString(frontmatterValue(record, "model")).trim();
  if (model) config.model = model;

  const displayName = asString(frontmatterValue(record, "displayName", "display-name")).trim();
  if (displayName) config.displayName = displayName;

  const description = asString(frontmatterValue(record, "description")).trim();
  if (description) config.description = description;

  const mcpServers = normalizeMcpServers(frontmatterValue(record, "mcp-servers", "mcpServers"));
  if (mcpServers) config.mcpServers = mcpServers;

  const metadata = normalizeMetadata(frontmatterValue(record, "metadata"));
  if (metadata) config.metadata = metadata;

  const skills = normalizeStringList(frontmatterValue(record, "skills"));
  if (skills.length > 0) config.skills = skills;

  if (source) config.source = source;

  return config;
}

export async function parseCustomAgentFile(filePath) {
  const text = await readFile(filePath, "utf8");
  const { frontmatter, body } = parseFrontmatter(text);
  const config = normalizeCustomAgentFrontmatter(frontmatter, body, {
    source: filePath,
    sourceFormat: "github-agent-md",
    fallbackName: fileBaseName(filePath)
  });
  return {
    config,
    validation: validateNamed("CustomAgentConfig", config)
  };
}

export async function loadCustomAgentsFromDirectory(dir, { pattern = /\.agent\.md$/i } = {}) {
  try {
    const directory = await stat(dir);
    if (!directory.isDirectory()) return [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }

  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => path.join(dir, entry.name));

  return Promise.all(files.map((filePath) => parseCustomAgentFile(filePath)));
}

export function getUserCustomAgentsDirectory() {
  return path.join(os.homedir(), ".copilot", "agents");
}

export async function loadAllCustomAgents({
  cwd = process.cwd(),
  includeUserLevel = true,
  userDir = getUserCustomAgentsDirectory()
} = {}) {
  const repoDir = path.join(cwd, ".github", "agents");
  const [repoAgents, userAgents] = await Promise.all([
    loadCustomAgentsFromDirectory(repoDir),
    includeUserLevel ? loadCustomAgentsFromDirectory(userDir) : Promise.resolve([])
  ]);

  const repoNames = new Set(repoAgents.map((entry) => entry.config.name));
  const merged = [...repoAgents];
  for (const entry of userAgents) {
    if (repoNames.has(entry.config.name)) continue;
    merged.push(entry);
  }
  return merged;
}

export function selectActiveAgent(agents, name) {
  const desiredName = asString(name).trim();
  if (!desiredName) return { agent: null, error: null };
  const list = Array.isArray(agents) ? agents : [];
  const match = list.find((entry) => entry?.config?.name === desiredName);
  if (match) return { agent: match.config, error: null };
  const available = list
    .map((entry) => asString(entry?.config?.name).trim())
    .filter(Boolean)
    .join(", ");
  return {
    agent: null,
    error: `Custom agent "${desiredName}" not found; available: ${available || "(none)"}.`
  };
}
