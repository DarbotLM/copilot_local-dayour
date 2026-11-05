import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// schemas/*.json are the canonical machine-readable source of truth; this module just loads,
// registers, and provides a small dependency-free validator over them (this package intentionally
// ships zero npm dependencies). Every schema file here is fully self-contained (only local
// "#/definitions/..." $ref pointers are used), so the validator below only needs to resolve
// same-document JSON Pointers rather than a full external $ref graph.

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const schemasDir = path.resolve(moduleDir, "..", "schemas");

function loadSchema(fileName) {
  const filePath = path.join(schemasDir, fileName);
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export const RunOptionsSchema = loadSchema("run-options.schema.json");
export const ParsedResultSchema = loadSchema("parsed-result.schema.json");
export const SessionEventSchema = loadSchema("session-event.schema.json");
export const MCPServerConfigSchema = loadSchema("mcp-server-config.schema.json");
export const CustomAgentConfigSchema = loadSchema("custom-agent-config.schema.json");
export const SkillManifestSchema = loadSchema("skill-manifest.schema.json");
export const ProviderConfigSchema = loadSchema("provider-config.schema.json");
export const ToolDefinitionSchema = loadSchema("tool-definition.schema.json");
export const PermissionSchema = loadSchema("permission.schema.json");
export const HookPayloadsSchema = loadSchema("hook-payloads.schema.json");

export const SCHEMAS = Object.freeze({
  RunOptions: RunOptionsSchema,
  ParsedResult: ParsedResultSchema,
  SessionEvent: SessionEventSchema,
  MCPServerConfig: MCPServerConfigSchema,
  CustomAgentConfig: CustomAgentConfigSchema,
  SkillManifest: SkillManifestSchema,
  ProviderConfig: ProviderConfigSchema,
  ToolDefinition: ToolDefinitionSchema,
  Permission: PermissionSchema,
  HookPayloads: HookPayloadsSchema
});

/** Canonical catalog of known SessionEvent `type` values (see src/eventSchema.js for coverage sync). */
export const SESSION_EVENT_CATALOG = SessionEventSchema.catalog ?? [];
export const SESSION_EVENT_TYPES = SESSION_EVENT_CATALOG.map((entry) => entry.type);

export function getSchema(name) {
  const schema = SCHEMAS[name];
  if (!schema) throw new Error(`Unknown schema "${name}". Known schemas: ${Object.keys(SCHEMAS).join(", ")}`);
  return schema;
}

export function getDefinition(name, definitionName) {
  const schema = getSchema(name);
  const definition = schema.definitions?.[definitionName];
  if (!definition) throw new Error(`Schema "${name}" has no definition "${definitionName}".`);
  return definition;
}

function resolvePointer(root, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#")) return null;
  const segments = ref
    .slice(1)
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment).replace(/~1/g, "/").replace(/~0/g, "~"));
  let node = root;
  for (const segment of segments) {
    if (node === null || typeof node !== "object") return null;
    node = node[segment];
  }
  return node === undefined ? null : node;
}

function typeMatches(type, value) {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

function enumMatches(enumValues, value) {
  return enumValues.some((candidate) => {
    if (candidate === value) return true;
    if (typeof candidate === "object" && candidate !== null) {
      try {
        return JSON.stringify(candidate) === JSON.stringify(value);
      } catch {
        return false;
      }
    }
    return false;
  });
}

function describeType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function validateNode(root, schema, value, pathLabel, errors) {
  if (schema === true || schema === undefined) return;
  if (schema === false) {
    errors.push(`${pathLabel || "value"} is not allowed`);
    return;
  }
  if (typeof schema !== "object") return;

  if (schema.$ref) {
    const resolved = resolvePointer(root, schema.$ref);
    if (!resolved) {
      errors.push(`${pathLabel || "value"}: unresolved $ref ${schema.$ref}`);
      return;
    }
    validateNode(root, resolved, value, pathLabel, errors);
    return;
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) validateNode(root, sub, value, pathLabel, errors);
  }

  if (Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf)) {
    const variants = schema.oneOf || schema.anyOf;
    const matched = variants.some((variant) => {
      const subErrors = [];
      validateNode(root, variant, value, pathLabel, subErrors);
      return subErrors.length === 0;
    });
    if (!matched) errors.push(`${pathLabel || "value"} does not match any allowed schema variant`);
  }

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => typeMatches(type, value))) {
      errors.push(`${pathLabel || "value"} expected type ${types.join("|")} but received ${describeType(value)}`);
      return;
    }
  }

  if (Array.isArray(schema.enum) && !enumMatches(schema.enum, value)) {
    errors.push(`${pathLabel || "value"} must be one of ${JSON.stringify(schema.enum)}`);
  }

  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required ?? []) {
      // hasOwnProperty (not `key in value`) so a `required` name matching an inherited
      // Object.prototype member (e.g. "constructor", "toString") can't be satisfied by inheritance.
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        errors.push(`${pathLabel ? `${pathLabel}.` : ""}${key} is required`);
      }
    }
    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
          validateNode(root, propSchema, value[key], pathLabel ? `${pathLabel}.${key}` : key, errors);
        }
      }
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties ?? {}));
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) errors.push(`${pathLabel ? `${pathLabel}.` : ""}${key} is not an allowed property`);
      }
    }
  }

  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => validateNode(root, schema.items, item, `${pathLabel || "value"}[${index}]`, errors));
  }
}

/**
 * Lightweight, dependency-free JSON Schema (draft-07 subset) validator.
 * Supports: type, enum, required, properties, additionalProperties:false, items,
 * allOf/oneOf/anyOf, and local "#/definitions/..." $ref pointers. Does not support
 * external $ref, pattern/format keywords, or numeric range keywords -- sufficient for
 * validating the shapes exported by this module without adding a dependency like ajv.
 */
export function validate(schema, value) {
  const errors = [];
  validateNode(schema, schema, value, "", errors);
  return { valid: errors.length === 0, errors };
}

export function validateNamed(name, value) {
  return validate(getSchema(name), value);
}

export function assertValid(name, value) {
  const result = validateNamed(name, value);
  if (!result.valid) {
    throw new Error(`${name} failed schema validation:\n- ${result.errors.join("\n- ")}`);
  }
  return value;
}
