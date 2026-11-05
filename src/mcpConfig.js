import { rm, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getSchema, validateNamed } from "./schema.js";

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
  const baseDir = options.dir ?? os.tmpdir();
  const tempDir = await mkdtemp(path.join(baseDir, "copilot-local-mcp-"));
  const fileName = options.fileName ?? "mcp-config.json";
  const filePath = path.join(tempDir, fileName);
  await writeFile(filePath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return filePath;
}

export async function cleanupTempMcpConfigFile(filePath) {
  try {
    await rm(path.dirname(filePath), { recursive: true, force: true });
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
