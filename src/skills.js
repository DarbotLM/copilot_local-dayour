import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { validateNamed } from "./schema.js";

function asRecord(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value;
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function hasText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function countIndent(line) {
  let indent = 0;
  while (indent < line.length && line[indent] === " ") indent += 1;
  return indent;
}

function stripBom(text) {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function findNextContentLine(lines, startIndex) {
  for (let index = startIndex; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    return index;
  }
  return -1;
}

function stripMatchingQuotes(text) {
  if (text.length < 2) return text;
  const quote = text[0];
  if ((quote !== "'" && quote !== "\"") || text[text.length - 1] !== quote) return text;
  const inner = text.slice(1, -1);
  return inner.replace(/\\(['"\\])/g, "$1").replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t");
}

function parseScalar(text) {
  const value = text.trim();
  if (!value) return "";
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith("\"") && value.endsWith("\""))) {
    return stripMatchingQuotes(value);
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?(?:\d+|\d+\.\d+|\.\d+)$/.test(value)) return Number(value);
  return value;
}

function parseStringItem(text) {
  const value = text.trim();
  if (!value) return "";
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith("\"") && value.endsWith("\""))) {
    return stripMatchingQuotes(value);
  }
  return value;
}

function splitFlowItems(text) {
  const items = [];
  let current = "";
  let quote = null;
  let escaped = false;

  for (const char of text) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      current += char;
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      current += char;
      continue;
    }
    if (char === "'" || char === "\"") {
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

  if (current.trim() || text.trim().endsWith(",")) items.push(current.trim());
  return items;
}

function parseFlowSequence(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return splitFlowItems(inner).map(parseStringItem);
}

const MAX_FRONTMATTER_NESTING_DEPTH = 200;

function checkNestingDepth(depth) {
  if (depth > MAX_FRONTMATTER_NESTING_DEPTH) {
    throw new Error(`Frontmatter nesting exceeds the maximum supported depth of ${MAX_FRONTMATTER_NESTING_DEPTH}.`);
  }
}

function parseSequence(lines, startIndex, indent, depth = 0) {
  checkNestingDepth(depth);
  const items = [];
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      index += 1;
      continue;
    }

    const currentIndent = countIndent(line);
    if (currentIndent < indent) break;
    if (currentIndent !== indent) break;

    const content = line.slice(currentIndent);
    if (!content.startsWith("-")) break;

    const itemText = content === "-" ? "" : content.slice(1).trimStart();
    items.push(parseStringItem(itemText));
    index += 1;
  }

  return { value: items, nextIndex: index };
}

function parseMapping(lines, startIndex, indent, depth = 0) {
  checkNestingDepth(depth);
  const record = {};
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      index += 1;
      continue;
    }

    const currentIndent = countIndent(line);
    if (currentIndent < indent) break;
    if (currentIndent !== indent) break;

    const content = line.slice(currentIndent);
    const separatorIndex = content.indexOf(":");
    if (separatorIndex <= 0) {
      index += 1;
      continue;
    }

    const key = content.slice(0, separatorIndex).trim();
    const remainder = content.slice(separatorIndex + 1).trim();

    if (remainder) {
      const flowItems = parseFlowSequence(remainder);
      record[key] = flowItems ?? parseScalar(remainder);
      index += 1;
      continue;
    }

    const nextContentIndex = findNextContentLine(lines, index + 1);
    if (nextContentIndex === -1) {
      record[key] = "";
      index += 1;
      continue;
    }

    const nextLine = lines[nextContentIndex];
    const nextIndent = countIndent(nextLine);
    if (nextIndent <= currentIndent) {
      record[key] = "";
      index += 1;
      continue;
    }

    const nestedContent = nextLine.slice(nextIndent);
    const parsed = nestedContent.startsWith("-")
      ? parseSequence(lines, nextContentIndex, nextIndent, depth + 1)
      : parseMapping(lines, nextContentIndex, nextIndent, depth + 1);
    record[key] = parsed.value;
    index = parsed.nextIndex;
  }

  return { value: record, nextIndex: index };
}

function stringifyMetadataValue(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return null;
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((entry) => parseStringItem(asString(entry)))
    .map((entry) => entry.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

export function parseFrontmatter(text) {
  const normalized = stripBom(asString(text));
  const lines = normalized.split(/\r?\n/);

  if (lines[0] !== "---") {
    return {
      frontmatter: {},
      body: normalized.trim()
    };
  }

  let closingIndex = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === "---") {
      closingIndex = index;
      break;
    }
  }

  if (closingIndex === -1) {
    return {
      frontmatter: {},
      body: normalized.trim()
    };
  }

  const frontmatterLines = lines.slice(1, closingIndex);
  const body = lines.slice(closingIndex + 1).join("\n").trim();
  try {
    const frontmatter = parseMapping(frontmatterLines, 0, 0).value;
    return { frontmatter, body };
  } catch {
    // Pathologically deep nesting (or any other parser-depth failure) degrades the same way
    // unterminated/malformed frontmatter does above: treat the frontmatter as unusable, but keep
    // the already-correctly-extracted body rather than falling back to the entire raw input (the
    // --- delimiters were found fine; only the nested content failed).
    return { frontmatter: {}, body };
  }
}

export function normalizeSkillMetadata(manifest) {
  const normalized = {
    ...asRecord(manifest),
    metadata: {
      ...asRecord(asRecord(manifest).metadata)
    }
  };
  normalized.name = asString(normalized.name).trim();
  if (hasText(normalized.description)) {
    normalized.description = normalized.description.trim();
  } else {
    delete normalized.description;
  }
  return normalized;
}

export function normalizeSkillFrontmatter(frontmatter, body, { directory, source, fallbackName } = {}) {
  const input = asRecord(frontmatter);
  const metadata = {};
  const nestedMetadata = asRecord(input.metadata);

  for (const [key, value] of Object.entries(nestedMetadata)) {
    const stringValue = stringifyMetadataValue(value);
    if (stringValue !== null) metadata[key] = stringValue;
  }

  // Preserve unrecognized simple scalar frontmatter in metadata. Complex nested structures are ignored.
  for (const [key, value] of Object.entries(input)) {
    if (key === "name"
      || key === "description"
      || key === "license"
      || key === "allowed-tools"
      || key === "allowedTools"
      || key === "disable-model-invocation"
      || key === "disableModelInvocation"
      || key === "context"
      || key === "metadata") {
      continue;
    }

    const stringValue = stringifyMetadataValue(value);
    if (stringValue !== null && !(key in metadata)) metadata[key] = stringValue;
  }

  const manifest = {
    name: hasText(input.name) ? input.name.trim() : asString(fallbackName).trim(),
    body: asString(body).trim(),
    metadata,
    disabled: false
  };

  if (hasText(input.description)) manifest.description = input.description.trim();
  if (hasText(input.license)) manifest.license = input.license.trim();
  if (hasText(input.context)) manifest.context = input.context.trim();

  const allowedTools = normalizeStringArray(input["allowed-tools"] ?? input.allowedTools);
  if (allowedTools) manifest.allowedTools = allowedTools;

  const disableModelInvocation = input["disable-model-invocation"] ?? input.disableModelInvocation;
  if (typeof disableModelInvocation === "boolean") {
    manifest.disableModelInvocation = disableModelInvocation;
  }

  if (hasText(directory)) manifest.directory = directory.trim();
  if (hasText(source)) manifest.source = source.trim();

  return normalizeSkillMetadata(manifest);
}

export async function parseSkillManifest(skillMdPath) {
  const text = await readFile(skillMdPath, "utf8");
  const directory = path.dirname(skillMdPath);
  const fallbackName = path.basename(directory);
  const { frontmatter, body } = parseFrontmatter(text);
  const manifest = normalizeSkillFrontmatter(frontmatter, body, {
    directory,
    source: skillMdPath,
    fallbackName
  });
  const validation = validateNamed("SkillManifest", manifest);
  return { manifest, validation };
}

async function skillFileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function loadSkillsFromDirectory(parentDir) {
  let entries;
  try {
    entries = await readdir(parentDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }

  const skillPaths = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parentDir, entry.name, "SKILL.md"));

  const existing = await Promise.all(skillPaths.map(async (skillPath) => {
    if (!(await skillFileExists(skillPath))) return null;
    return skillPath;
  }));

  return Promise.all(existing.filter(Boolean).map((skillPath) => parseSkillManifest(skillPath)));
}

export function deduplicateSkillsByName(skillResults) {
  const seen = new Set();
  const deduplicated = [];

  for (const result of Array.isArray(skillResults) ? skillResults : []) {
    const name = asString(result?.manifest?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    deduplicated.push(result);
  }

  return deduplicated;
}

export async function loadSkillsFromDirectories(parentDirs) {
  const groups = await Promise.all((Array.isArray(parentDirs) ? parentDirs : []).map((parentDir) => loadSkillsFromDirectory(parentDir)));
  // First win order matches the order of parentDirs and each directory's discovered entries.
  return deduplicateSkillsByName(groups.flat());
}

export function applyDisabledSkills(skillResults, disabledSkills = []) {
  const disabledNames = new Set(Array.isArray(disabledSkills) ? disabledSkills : []);
  return (Array.isArray(skillResults) ? skillResults : []).map((result) => {
    const manifest = {
      ...asRecord(result?.manifest),
      disabled: disabledNames.has(asString(result?.manifest?.name))
    };
    return {
      ...asRecord(result),
      manifest
    };
  });
}

export function filterEnabledSkills(skillResults) {
  return (Array.isArray(skillResults) ? skillResults : []).filter((result) => result?.manifest?.disabled !== true);
}
