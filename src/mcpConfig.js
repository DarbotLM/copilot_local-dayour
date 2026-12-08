import { rm, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getSchema, validateNamed } from "./schema.js";

const tempConfigDirectories = new Map();

function joinValidationErrors(errors) {
  return errors.map((message) => `- ${message}`).join("\n");
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeLocalType(config) {
  if (!isRecord(config) || typeof config.command !== "string" || config.type !== undefined) {
    return config;
  }
  return { ...config, type: "local" };
}

function validationError(name, errors) {
  return new Error(`MCP server "${name}" failed schema validation:\n${joinValidationErrors(errors)}`);
}

export function normalizeMcpServerConfig(name, config) {
  getSchema("MCPServerConfig");
  const result = validateNamed("MCPServerConfig", config);
  if (!result.valid) throw validationError(name, result.errors);
  return normalizeLocalType(config);
}

export function buildMcpServersConfigFile(mcpServers) {
  // Object.create(null) has no prototype, so a server literally named "__proto__" is stored as a
  // normal own property instead of silently reassigning the object's prototype (and being lost)
  // via the inherited Object.prototype "__proto__" accessor that a plain `{}` would trigger.
  const normalizedServers = Object.create(null);
  for (const [name, config] of Object.entries(mcpServers ?? {})) {
    normalizedServers[name] = normalizeMcpServerConfig(name, config);
  }
  return { mcpServers: { ...normalizedServers } };
}

export async function writeTempMcpConfigFile(mcpServers, options = {}) {
  const config = buildMcpServersConfigFile(mcpServers);
  const fileName = options.fileName ?? "mcp-config.json";
  if (typeof fileName !== "string" || !fileName.trim() || fileName === "." || fileName === ".." ||
      /[\\/:\0]/.test(fileName)) {
    throw new Error("MCP config fileName must be a single non-empty file name without path separators, colons, or NUL bytes.");
  }
  const baseDir = options.dir ?? os.tmpdir();
  const tempDir = await mkdtemp(path.join(baseDir, "copilot-local-mcp-"));
  const filePath = path.join(tempDir, fileName);
  try {
    await writeFile(filePath, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    tempConfigDirectories.set(filePath, tempDir);
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true });
    throw error;
  }
  return filePath;
}

export async function cleanupTempMcpConfigFile(filePath) {
  const tempDir = tempConfigDirectories.get(filePath);
  if (!tempDir) return;
  try {
    await rm(tempDir, { recursive: true, force: true });
    tempConfigDirectories.delete(filePath);
  } catch {}
}

export function mergeMcpServerMaps(...maps) {
  // Object.assign({}, ...) would route a literal "__proto__" key through the inherited
  // Object.prototype "__proto__" accessor, reassigning (and losing) the result's prototype
  // instead of merging it as a normal entry. Accumulate into a null-prototype object first
  // (where "__proto__" is just an own data property) so later maps still override earlier
  // ones, then spread into a plain object at the end: object spread uses CreateDataProperty
  // semantics, so "__proto__" lands as an own enumerable property rather than the prototype.
  const merged = Object.create(null);
  for (const map of maps.filter(isRecord)) {
    for (const key of Object.keys(map)) {
      merged[key] = map[key];
    }
  }
  return { ...merged };
}
