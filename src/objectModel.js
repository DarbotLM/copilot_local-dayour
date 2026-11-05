import { SCHEMAS, SESSION_EVENT_CATALOG } from "./schema.js";

function entry(name, domain, kind, extra = {}) {
  return Object.freeze({ name, domain, kind, ...extra });
}

function schemaEntry(name, domain, extra = {}) {
  return entry(name, domain, "schema", {
    schemaName: name,
    schemaBacked: true,
    source: "copilot-local-adapter/schemas",
    ...extra
  });
}

function sdkEntry(name, domain, kind = "interface", extra = {}) {
  return entry(name, domain, kind, {
    schemaBacked: false,
    source: extra.source ?? "@github/copilot-sdk/nodejs/src/index.ts",
    ...extra
  });
}

export const COPILOT_SDK_OBJECT_MODEL_VERSION = "2026-07-07";

// Complete public Node SDK catalog from D:\Github\copilot-sdk\nodejs\src\index.ts, plus the
// copilot_local runtime/schemas that adapt that SDK surface to the local Copilot CLI.
export const COPILOT_SDK_OBJECT_MODEL_ENTRIES = Object.freeze([
  schemaEntry("RunOptions", "runtime", {
    description: "copilot_local run/build args surface."
  }),
  schemaEntry("ParsedResult", "runtime", {
    description: "parseCopilotJsonl result shape."
  }),
  schemaEntry("SessionEvent", "events", {
    description: "Canonical Copilot CLI session event envelope/catalog.",
    discriminant: "type",
    subtypes: SESSION_EVENT_CATALOG.map((item) => item.name)
  }),
  schemaEntry("MCPServerConfig", "mcp", {
    description: "SDK-compatible stdio/http/sse MCP server config union.",
    discriminant: "type",
    subtypes: ["MCPStdioServerConfig", "MCPHTTPServerConfig"]
  }),
  schemaEntry("CustomAgentConfig", "agents", {
    description: "SDK-compatible custom agent config and parsed .agent.md/Claude agent shape."
  }),
  schemaEntry("SkillManifest", "skills", {
    description: "Normalized SKILL.md manifest."
  }),
  schemaEntry("ProviderConfig", "providers", {
    description: "SDK BYOK provider config lowered to COPILOT_PROVIDER_* env vars."
  }),
  schemaEntry("ToolDefinition", "tools", {
    description: "Tool metadata/schema bridge compatible with raw JSON Schema or Zod-like toJSONSchema()."
  }),
  schemaEntry("Permission", "permissions", {
    description: "Permission request/result payload union."
  }),
  schemaEntry("HookPayloads", "hooks", {
    description: "Session hook input/output payload union."
  }),

  sdkEntry("CopilotClient", "client", "class"),
  sdkEntry("RuntimeConnection", "client", "union"),
  sdkEntry("StdioRuntimeConnection", "client"),
  sdkEntry("TcpRuntimeConnection", "client"),
  sdkEntry("UriRuntimeConnection", "client"),
  sdkEntry("CopilotRequestHandler", "client", "class"),
  sdkEntry("CopilotWebSocketHandler", "client", "class"),
  sdkEntry("CopilotWebSocketCloseStatus", "client", "enum"),
  sdkEntry("CopilotWebSocketForwarder", "client", "class"),
  sdkEntry("CopilotClientMode", "client", "union"),
  sdkEntry("CopilotClientOptions", "client"),
  sdkEntry("CloudSessionOptions", "cloud"),
  sdkEntry("CloudSessionRepository", "cloud"),
  sdkEntry("RemoteSessionMode", "cloud", "union"),
  sdkEntry("CapiSessionOptions", "cloud"),

  sdkEntry("CopilotSession", "session", "class"),
  sdkEntry("SessionConfig", "session", "interface", {
    relationships: [
      { type: "uses", target: "ProviderConfig" },
      { type: "uses", target: "MCPServerConfig" },
      { type: "uses", target: "CustomAgentConfig" },
      { type: "uses", target: "Tool" },
      { type: "uses", target: "CommandDefinition" },
      { type: "uses", target: "SessionHooks" }
    ]
  }),
  sdkEntry("SessionConfigBase", "session"),
  sdkEntry("ResumeSessionConfig", "session"),
  sdkEntry("MessageOptions", "session"),
  sdkEntry("SessionContext", "session"),
  sdkEntry("SessionMetadata", "session"),
  sdkEntry("ForegroundSessionInfo", "session"),
  sdkEntry("SessionListFilter", "session"),
  sdkEntry("SessionUiApi", "session"),
  sdkEntry("SessionCapabilities", "session"),
  sdkEntry("InfiniteSessionConfig", "session"),
  sdkEntry("MemoryConfiguration", "session"),
  sdkEntry("LargeToolOutputConfig", "session"),
  sdkEntry("UiInputOptions", "session"),

  sdkEntry("SessionEventType", "events", "type"),
  sdkEntry("SessionEventPayload", "events", "type"),
  sdkEntry("SessionEventHandler", "events", "function-type"),
  sdkEntry("TypedSessionEventHandler", "events", "function-type"),
  sdkEntry("SessionLifecycleEvent", "lifecycle", "union"),
  sdkEntry("SessionLifecycleEventMetadata", "lifecycle"),
  sdkEntry("SessionLifecycleEventType", "lifecycle", "union"),
  sdkEntry("SessionLifecycleHandler", "lifecycle", "function-type"),
  sdkEntry("TypedSessionLifecycleHandler", "lifecycle", "function-type"),
  sdkEntry("SessionCreatedEvent", "lifecycle", "event"),
  sdkEntry("SessionUpdatedEvent", "lifecycle", "event"),
  sdkEntry("SessionDeletedEvent", "lifecycle", "event"),
  sdkEntry("SessionForegroundEvent", "lifecycle", "event"),
  sdkEntry("SessionBackgroundEvent", "lifecycle", "event"),

  sdkEntry("Tool", "tools"),
  sdkEntry("ToolHandler", "tools", "function-type"),
  sdkEntry("ToolInvocation", "tools"),
  sdkEntry("ToolTelemetry", "tools"),
  sdkEntry("ToolResultObject", "tools"),
  sdkEntry("ZodSchema", "tools"),
  sdkEntry("BuiltInTools", "tools", "enum"),
  sdkEntry("ToolSet", "tools", "class"),

  sdkEntry("CommandContext", "commands"),
  sdkEntry("CommandDefinition", "commands"),
  sdkEntry("CommandHandler", "commands", "function-type"),

  sdkEntry("PermissionHandler", "permissions", "function-type"),
  sdkEntry("PermissionRequest", "permissions"),
  sdkEntry("PermissionRequestResult", "permissions", "union"),

  sdkEntry("AutoModeSwitchHandler", "permissions", "function-type"),
  sdkEntry("AutoModeSwitchRequest", "permissions"),
  sdkEntry("AutoModeSwitchResponse", "permissions"),
  sdkEntry("ExitPlanModeHandler", "permissions", "function-type"),
  sdkEntry("ExitPlanModeRequest", "permissions"),
  sdkEntry("ExitPlanModeResult", "permissions"),

  sdkEntry("ElicitationHandler", "elicitation", "function-type"),
  sdkEntry("ElicitationParams", "elicitation"),
  sdkEntry("ElicitationContext", "elicitation"),
  sdkEntry("ElicitationResult", "elicitation"),
  sdkEntry("ElicitationSchema", "elicitation"),
  sdkEntry("ElicitationSchemaField", "elicitation"),
  sdkEntry("ElicitationFieldValue", "elicitation"),

  sdkEntry("SessionHooks", "hooks"),
  sdkEntry("SystemMessageConfig", "system-message", "union"),
  sdkEntry("SystemMessageAppendConfig", "system-message"),
  sdkEntry("SystemMessageReplaceConfig", "system-message"),
  sdkEntry("SystemMessageCustomizeConfig", "system-message"),
  sdkEntry("SystemMessageSection", "system-message", "union"),
  sdkEntry("SectionOverride", "system-message"),
  sdkEntry("SectionOverrideAction", "system-message", "union"),
  sdkEntry("SectionTransformFn", "system-message", "function-type"),
  sdkEntry("SYSTEM_MESSAGE_SECTIONS", "system-message", "const"),

  sdkEntry("MCPStdioServerConfig", "mcp", "interface", { extends: "MCPServerConfig" }),
  sdkEntry("MCPHTTPServerConfig", "mcp", "interface", { extends: "MCPServerConfig" }),
  sdkEntry("DefaultAgentConfig", "agents"),
  sdkEntry("NamedProviderConfig", "providers"),
  sdkEntry("ProviderModelConfig", "providers"),
  sdkEntry("ProviderTokenArgs", "providers"),
  sdkEntry("BearerTokenProvider", "providers", "function-type"),
  sdkEntry("ModelInfo", "models"),
  sdkEntry("ModelCapabilities", "models"),
  sdkEntry("ModelCapabilitiesOverride", "models"),
  sdkEntry("ModelPolicy", "models"),
  sdkEntry("ModelBilling", "models"),
  sdkEntry("ModelBillingTokenPrices", "models"),
  sdkEntry("ModelBillingTokenPricesLongContext", "models"),

  sdkEntry("Canvas", "canvas", "class"),
  sdkEntry("CanvasError", "canvas", "class"),
  sdkEntry("CanvasAction", "canvas"),
  sdkEntry("CanvasDeclaration", "canvas"),
  sdkEntry("CanvasHostContext", "canvas"),
  sdkEntry("CanvasHostContextCapabilities", "canvas"),
  sdkEntry("CanvasJsonSchema", "canvas"),
  sdkEntry("CanvasOptions", "canvas"),

  sdkEntry("SessionFsConfig", "session-fs"),
  sdkEntry("SessionFsProvider", "session-fs"),
  sdkEntry("SessionFsFileInfo", "session-fs"),
  sdkEntry("SessionFsSqliteProvider", "session-fs"),
  sdkEntry("SessionFsSqliteQueryResult", "session-fs"),
  sdkEntry("SessionFsSqliteQueryType", "session-fs", "union"),
  sdkEntry("createSessionFsAdapter", "session-fs", "function"),

  sdkEntry("ExtensionInfo", "extensions"),
  sdkEntry("GetAuthStatusResponse", "extensions"),
  sdkEntry("GetStatusResponse", "extensions"),

  sdkEntry("GitHubTelemetryNotification", "telemetry"),
  sdkEntry("GitHubTelemetryEvent", "telemetry"),
  sdkEntry("GitHubTelemetryClientInfo", "telemetry"),
  sdkEntry("TelemetryConfig", "telemetry"),
  sdkEntry("TraceContext", "telemetry"),
  sdkEntry("TraceContextProvider", "telemetry", "function-type"),
  sdkEntry("CopilotRequestContext", "telemetry")
]);

export const COPILOT_SDK_EVENT_MODEL_ENTRIES = Object.freeze(
  SESSION_EVENT_CATALOG.map((event) =>
    sdkEntry(event.name, "events", "event", {
      eventType: event.type,
      description: event.description,
      extends: "SessionEvent",
      source: "@github/copilot*/schemas/session-events.schema.json"
    })
  )
);

export const COPILOT_SDK_OBJECT_MODEL = Object.freeze([
  ...COPILOT_SDK_OBJECT_MODEL_ENTRIES,
  ...COPILOT_SDK_EVENT_MODEL_ENTRIES
]);

export function buildObjectModelRegistry(entries = COPILOT_SDK_OBJECT_MODEL) {
  const registry = new Map();
  for (const item of entries) {
    if (!item?.name) throw new Error("Object model entries must include a name.");
    if (registry.has(item.name)) throw new Error(`Duplicate object model entry: ${item.name}`);
    registry.set(item.name, item);
  }

  for (const item of registry.values()) {
    if (item.extends && !registry.has(item.extends)) {
      throw new Error(`Object model entry "${item.name}" extends unknown "${item.extends}".`);
    }
    for (const relationship of item.relationships ?? []) {
      if (relationship.target && !registry.has(relationship.target)) {
        throw new Error(`Object model entry "${item.name}" references unknown "${relationship.target}".`);
      }
    }
  }

  return registry;
}

const REGISTRY = buildObjectModelRegistry();

export function getObjectModelEntry(name) {
  return REGISTRY.get(name) ?? null;
}

export function listObjectModelEntries({ domain, kind, schemaBacked } = {}) {
  return [...REGISTRY.values()].filter((item) => {
    if (domain && item.domain !== domain) return false;
    if (kind && item.kind !== kind) return false;
    if (schemaBacked !== undefined && Boolean(item.schemaBacked) !== schemaBacked) return false;
    return true;
  });
}

export function getObjectModelDomains() {
  return [...new Set([...REGISTRY.values()].map((item) => item.domain))].sort();
}

export function getObjectModelRelationships(name) {
  const item = getObjectModelEntry(name);
  if (!item) return [];
  return Object.freeze([
    ...(item.extends ? [{ type: "extends", target: item.extends }] : []),
    ...(item.subtypes ?? []).map((target) => ({ type: "subtype", target })),
    ...(item.relationships ?? [])
  ]);
}

export function getObjectModelGraph() {
  const nodes = [...REGISTRY.values()].map((item) =>
    Object.freeze({
      id: item.name,
      domain: item.domain,
      kind: item.kind,
      schemaBacked: Boolean(item.schemaBacked),
      source: item.source,
      eventType: item.eventType,
      description: item.description
    })
  );
  const edges = [];
  for (const item of REGISTRY.values()) {
    for (const relationship of getObjectModelRelationships(item.name)) {
      edges.push(Object.freeze({
        from: item.name,
        to: relationship.target,
        type: relationship.type
      }));
    }
  }
  return Object.freeze({ nodes: Object.freeze(nodes), edges: Object.freeze(edges) });
}

export function getObjectModelJsonProjection() {
  const definitions = {};
  for (const item of REGISTRY.values()) {
    if (item.schemaBacked && item.schemaName && SCHEMAS[item.schemaName]) {
      definitions[item.name] = SCHEMAS[item.schemaName];
      continue;
    }
    definitions[item.name] = {
      title: item.name,
      description: item.description ?? `${item.name} (${item.domain}/${item.kind})`,
      "x-domain": item.domain,
      "x-kind": item.kind,
      "x-source": item.source,
      "x-schema-backed": false,
      ...(item.extends ? { "x-extends": item.extends } : {}),
      ...(item.eventType ? { "x-event-type": item.eventType } : {})
    };
  }

  return Object.freeze({
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: "https://copilot-local-adapter/objectmodel/copilot-sdk-objectmodel.schema.json",
    title: "CopilotSdkObjectModel",
    description: "clippy-om-style JSON projection of the copilot_local modeled @github/copilot-sdk public surface.",
    definitions
  });
}

export function getObjectModelDiagnostics() {
  const diagnostics = [];
  const graph = getObjectModelGraph();
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.to)) {
      diagnostics.push({
        level: "error",
        code: "unknown-edge-target",
        message: `Object model edge from ${edge.from} references unknown target ${edge.to}.`,
        path: [edge.from, edge.type, edge.to]
      });
    }
  }

  const coverage = getObjectModelCoverage();
  if (!coverage.completeSchemaBackedModel) {
    diagnostics.push({
      level: "info",
      code: "partial-schema-backed-model",
      message: "Public SDK catalog is complete, but many entries are interface-only rather than schema-backed.",
      path: ["coverage", "completeSchemaBackedModel"]
    });
  }

  return Object.freeze(diagnostics.map((diagnostic) => Object.freeze(diagnostic)));
}

export function getObjectModelCoverage() {
  const entries = [...REGISTRY.values()];
  const schemaNames = new Set(Object.keys(SCHEMAS));
  const schemaBacked = entries.filter((item) => item.schemaBacked === true);
  const sdkPublic = entries.filter((item) => item.source === "@github/copilot-sdk/nodejs/src/index.ts");
  const eventEntries = entries.filter((item) => item.extends === "SessionEvent" && item.eventType);
  const missingSchemaFiles = schemaBacked
    .map((item) => item.schemaName)
    .filter((name) => !schemaNames.has(name));

  return Object.freeze({
    totalEntries: entries.length,
    domains: getObjectModelDomains(),
    schemaBackedEntries: schemaBacked.length,
    sdkPublicCatalogEntries: sdkPublic.length,
    sessionEventEntries: eventEntries.length,
    schemaCoveragePercent: Number(((schemaBacked.length / entries.length) * 100).toFixed(1)),
    missingSchemaFiles,
    completePublicCatalog: missingSchemaFiles.length === 0 && eventEntries.length === SESSION_EVENT_CATALOG.length,
    completeSchemaBackedModel: schemaBacked.length === entries.length
  });
}

export function formatObjectModelCoverage(coverage = getObjectModelCoverage()) {
  return [
    `Copilot SDK object model: ${coverage.totalEntries} entries across ${coverage.domains.length} domains`,
    `  schema-backed entries: ${coverage.schemaBackedEntries} (${coverage.schemaCoveragePercent}%)`,
    `  SDK public catalog entries: ${coverage.sdkPublicCatalogEntries}`,
    `  SessionEvent subtype entries: ${coverage.sessionEventEntries}`,
    `  complete public catalog: ${coverage.completePublicCatalog ? "yes" : "no"}`,
    `  complete schema-backed model: ${coverage.completeSchemaBackedModel ? "yes" : "no"}`
  ].join("\n");
}
