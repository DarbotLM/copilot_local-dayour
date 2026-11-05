import { randomUUID } from "node:crypto";
import { validateNamed } from "./schema.js";

function joinValidationErrors(errors) {
  return errors.map((message) => `- ${message}`).join("\n");
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasToJsonSchema(value) {
  return value !== null && value !== undefined && typeof value.toJSONSchema === "function";
}

function permissionError(name, result) {
  return new Error(`Tool "${name}" was not approved (kind: ${result?.kind ?? "unknown"})`);
}

function toolDefinitionError(errors) {
  return new Error(`ToolDefinition failed schema validation:\n${joinValidationErrors(errors)}`);
}

function assignIfDefined(target, key, value) {
  if (value !== undefined) target[key] = value;
}

function metadataForValidation(name, config, parameters) {
  const metadata = { name, parameters };
  assignIfDefined(metadata, "description", config?.description);
  assignIfDefined(metadata, "overridesBuiltInTool", config?.overridesBuiltInTool);
  assignIfDefined(metadata, "skipPermission", config?.skipPermission);
  return metadata;
}

function createInvocation(name, args, invocationOverrides, bridgeOptions) {
  return {
    sessionId: invocationOverrides.sessionId ?? bridgeOptions.sessionId ?? null,
    toolCallId: invocationOverrides.toolCallId ?? randomUUID(),
    toolName: name,
    arguments: args,
    traceparent: invocationOverrides.traceparent,
    tracestate: invocationOverrides.tracestate
  };
}

async function ensureApproved(tool, bridgeOptions, invocation) {
  if (tool.skipPermission === true || typeof bridgeOptions.onPermissionRequest !== "function") return;
  const result = await bridgeOptions.onPermissionRequest(
    { kind: "custom-tool", toolCallId: invocation.toolCallId, name: invocation.toolName },
    { sessionId: invocation.sessionId }
  );
  if (result?.kind !== "approved") throw permissionError(invocation.toolName, result);
}

export function toJsonSchema(parameters) {
  if (parameters === undefined || parameters === null) return { type: "object" };
  if (hasToJsonSchema(parameters)) return parameters.toJSONSchema();
  return isRecord(parameters) ? { ...parameters } : parameters;
}

export function defineTool(name, config) {
  if (typeof config?.handler !== "function") {
    throw new Error(`Tool "${name ?? ""}" requires a function handler.`);
  }
  const parameters = toJsonSchema(config.parameters);
  const result = validateNamed("ToolDefinition", metadataForValidation(name, config, parameters));
  if (!result.valid) throw toolDefinitionError(result.errors);
  return {
    name,
    description: config.description,
    parameters,
    handler: config.handler,
    overridesBuiltInTool: config.overridesBuiltInTool,
    skipPermission: config.skipPermission
  };
}

export function createToolExecutionBridge(bridgeOptions = {}) {
  const tools = new Map();

  function register(tool) {
    if (tools.has(tool.name) && tool.overridesBuiltInTool !== true && bridgeOptions.allowOverride !== true) {
      throw new Error(`Tool "${tool.name}" is already registered.`);
    }
    tools.set(tool.name, tool);
    return tool;
  }

  function unregister(name) {
    return tools.delete(name);
  }

  function get(name) {
    return tools.get(name);
  }

  function has(name) {
    return tools.has(name);
  }

  function list() {
    return Array.from(tools.values());
  }

  async function invoke(name, args, invocationOverrides = {}) {
    const tool = tools.get(name);
    if (!tool) throw new Error(`Unknown tool: ${name}`);
    const invocation = createInvocation(name, args, invocationOverrides, bridgeOptions);
    await ensureApproved(tool, bridgeOptions, invocation);
    return await tool.handler(args, invocation);
  }

  return {
    // In-process convenience bridge for host apps; wiring these handlers into a live copilot CLI
    // subprocess would naturally happen by exposing them through a local MCP stdio server instead.
    register,
    unregister,
    get,
    has,
    list,
    invoke
  };
}
