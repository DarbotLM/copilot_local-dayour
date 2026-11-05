import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  SCHEMAS,
  SESSION_EVENT_TYPES,
  assertValid,
  getDefinition,
  getSchema,
  validate,
  validateNamed
} from "../src/schema.js";
import {
  checkParserCoverage,
  classifyEventType,
  extractCatalogFromGeneratedSessionEvents,
  extractCatalogFromSchema,
  findGeneratedSessionEventsPath,
  findInstalledSessionEventsSchemaPath,
  formatCoverageReport,
  getSessionEventCatalogSourceCounts,
  loadCanonicalSessionEventCatalog
} from "../src/eventSchema.js";
import {
  buildObjectModelRegistry,
  formatObjectModelCoverage,
  getObjectModelCoverage,
  getObjectModelDiagnostics,
  getObjectModelDomains,
  getObjectModelEntry,
  getObjectModelGraph,
  getObjectModelJsonProjection,
  getObjectModelRelationships,
  listObjectModelEntries
} from "../src/objectModel.js";

test("schema registry, validator, and generated event catalog coverage stay measurable", async () => {
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    assert.equal(schema.$schema, "http://json-schema.org/draft-07/schema#", `${name} missing $schema`);
    assert.ok(schema.$id, `${name} missing $id`);
  }
  assert.equal(SESSION_EVENT_TYPES.length, 102);
  assert.ok(SESSION_EVENT_TYPES.includes("session.start"));
  assert.ok(SESSION_EVENT_TYPES.includes("tool.execution_complete"));
  assert.ok(SESSION_EVENT_TYPES.includes("session.mcp_servers_loaded"));
  assert.ok(SESSION_EVENT_TYPES.includes("session.usage_checkpoint"));
  assert.ok(SESSION_EVENT_TYPES.includes("mcp.headers_refresh_required"));

  assert.deepEqual(validateNamed("RunOptions", {
    prompt: "hello",
    model: "gpt-5.4",
    reasoningEffort: "high",
    mcpServers: { github: { type: "http", url: "https://example.com", tools: ["*"] } }
  }), { valid: true, errors: [] });
  assert.match(validateNamed("RunOptions", { reasoningEffort: "extreme" }).errors[0], /reasoningEffort must be one of/);
  assert.equal(validateNamed("MCPServerConfig", { command: "node", args: ["./server.js"] }).valid, true);
  assert.equal(validateNamed("MCPServerConfig", { type: "http", url: "https://example.com" }).valid, true);
  assert.equal(validateNamed("MCPServerConfig", { type: "http" }).valid, false);
  const badAgent = validateNamed("CustomAgentConfig", { description: "missing name/prompt" });
  assert.equal(badAgent.valid, false);
  assert.ok(badAgent.errors.some((message) => message.includes("name is required")));
  assert.ok(badAgent.errors.some((message) => message.includes("prompt is required")));

  const inheritedRequired = validate({ type: "object", required: ["constructor", "toString", "hasOwnProperty"] }, {});
  assert.equal(inheritedRequired.valid, false);
  assert.equal(inheritedRequired.errors.length, 3);
  assert.ok(inheritedRequired.errors.every((message) => message.endsWith("is required")));
  assert.equal(validate(getSchema("Permission"), { kind: "shell" }).valid, true);
  assert.equal(validate(getSchema("Permission"), { kind: "memory", fact: "Remember this" }).valid, true);
  assert.equal(validate(getSchema("Permission"), { kind: "extension-management", operation: "reload" }).valid, true);
  assert.equal(validate(getSchema("Permission"), { kind: "approve-once" }).valid, true);
  assert.equal(validate(getSchema("Permission"), { kind: "user-not-available" }).valid, true);
  assert.equal(validate(getSchema("Permission"), { kind: "approved" }).valid, true);
  assert.equal(validate(getSchema("Permission"), { kind: "not-a-real-kind" }).valid, false);
  assert.equal(validate(getSchema("HookPayloads"), { sessionId: "s1", timestamp: "2026-07-07T00:00:00.000Z", workingDirectory: "/repo", toolName: "read_file", toolArgs: {} }).valid, true);
  assert.equal(validate(getSchema("HookPayloads"), { sessionId: "s1", timestamp: new Date(), workingDirectory: "/repo", serverName: "github", toolName: "list_issues", arguments: {}, _meta: {} }).valid, true);
  assert.equal(validate(getSchema("HookPayloads"), { sessionId: "s1", timestamp: 1, workingDirectory: "/repo", toolName: "write_file", toolArgs: {}, error: "failed" }).valid, true);
  assert.equal(validate(getSchema("HookPayloads"), { permissionDecision: "allow" }).valid, true);
  assert.deepEqual(getDefinition("HookPayloads", "SessionStartHookInput").required, ["sessionId", "timestamp", "workingDirectory", "source"]);
  assert.deepEqual(getDefinition("HookPayloads", "PreMcpToolCallHookInput").required, ["sessionId", "timestamp", "workingDirectory", "serverName", "toolName", "arguments"]);
  assert.throws(() => assertValid("CustomAgentConfig", {}), /name is required/);

  const fakeSchema = {
    definitions: {
      SessionEvent: { oneOf: [{ $ref: "#/definitions/StartEvent" }, { $ref: "#/definitions/ToolEvent" }] },
      StartEvent: { description: "start", properties: { type: { const: "session.start" } } },
      ToolEvent: { description: "tool", properties: { type: { const: "tool.execution_start" } } }
    }
  };
  assert.deepEqual(extractCatalogFromSchema(fakeSchema), [
    { name: "StartEvent", type: "session.start", description: "start" },
    { name: "ToolEvent", type: "tool.execution_start", description: "tool" }
  ]);
  assert.deepEqual(extractCatalogFromSchema({
    definitions: {
      SessionEvent: { anyOf: [{ $ref: "#/definitions/AnyOfEvent" }] },
      AnyOfEvent: { description: "anyof", properties: { type: { const: "session.anyof_fixture" } } }
    }
  }), [
    { name: "AnyOfEvent", type: "session.anyof_fixture", description: "anyof" }
  ]);
  assert.deepEqual(extractCatalogFromSchema({ definitions: {} }), []);
  const fakeGeneratedSource = `export type SessionEvent =
  | StartEvent
  | ToolEvent;
export interface StartEvent {
  type: "session.start";
}
export interface ToolEvent {
  type: "tool.execution_start";
}
`;
  assert.deepEqual(extractCatalogFromGeneratedSessionEvents(fakeGeneratedSource), [
    { name: "StartEvent", type: "session.start" },
    { name: "ToolEvent", type: "tool.execution_start" }
  ]);

  const emptyRoot = await mkdtemp(path.join(os.tmpdir(), "copilot-local-schema-empty-"));
  const fakeRoot = await mkdtemp(path.join(os.tmpdir(), "copilot-local-schema-installed-"));
  try {
    assert.equal(findInstalledSessionEventsSchemaPath({ searchRoot: emptyRoot, maxParentLevels: 1 }), null);
    const schemaPath = path.join(fakeRoot, "node_modules", "@github", "copilot", "schemas", "session-events.schema.json");
    const generatedTypesPath = path.join(fakeRoot, "copilot-sdk", "nodejs", "src", "generated", "session-events.ts");
    await mkdir(path.dirname(schemaPath), { recursive: true });
    await mkdir(path.dirname(generatedTypesPath), { recursive: true });
    await writeFile(schemaPath, JSON.stringify(fakeSchema), "utf8");
    await writeFile(generatedTypesPath, fakeGeneratedSource, "utf8");
    assert.equal(findInstalledSessionEventsSchemaPath({ searchRoot: fakeRoot, maxParentLevels: 0 }), schemaPath);
    assert.equal(findGeneratedSessionEventsPath({ searchRoot: fakeRoot, maxParentLevels: 0 }), generatedTypesPath);
    const installed = await loadCanonicalSessionEventCatalog({ schemaPath, generatedTypesPath });
    assert.equal(installed.source, "installed");
    assert.deepEqual(installed.catalog.map((entry) => entry.type), ["session.start", "tool.execution_start"]);
    assert.deepEqual(installed.sourceCounts.map(({ source, count }) => ({ source, count })), [
      { source: "installed", count: 2 },
      { source: "sdk-generated", count: 2 },
      { source: "bundled", count: 102 }
    ]);
    assert.equal((await loadCanonicalSessionEventCatalog({ schemaPath, generatedTypesPath, prefer: "sdk-generated" })).source, "sdk-generated");
  } finally {
    await rm(emptyRoot, { recursive: true, force: true });
    await rm(fakeRoot, { recursive: true, force: true });
  }

  const bundled = await loadCanonicalSessionEventCatalog({ searchRoot: os.tmpdir(), maxParentLevels: 0 });
  assert.equal(bundled.source, "bundled");
  assert.equal(bundled.catalog.length, 102);
  assert.deepEqual((await getSessionEventCatalogSourceCounts({ searchRoot: emptyRoot, maxParentLevels: 0 })).map(({ source, count }) => ({ source, count })), [
    { source: "bundled", count: 102 }
  ]);
  assert.equal(classifyEventType("assistant.message"), "explicit");
  assert.equal(classifyEventType("session.tools_updated"), "generic-session-enriched");
  assert.equal(classifyEventType("session.idle"), "generic-session");
  assert.equal(classifyEventType("permission.requested"), "unhandled");
  const coverage = await checkParserCoverage({ searchRoot: os.tmpdir(), maxParentLevels: 0 });
  const tierCount = coverage.tiers.explicit.length + coverage.tiers.genericSessionEnriched.length + coverage.tiers.genericSession.length + coverage.tiers.unhandled.length;
  assert.equal(tierCount, coverage.totalKnownTypes);
  assert.equal(typeof coverage.coveragePercent, "number");
  assert.ok(coverage.coveragePercent >= 0 && coverage.coveragePercent <= 100);
  assert.match(formatCoverageReport(coverage), /Coverage/);

  const objectModelCoverage = getObjectModelCoverage();
  assert.equal(objectModelCoverage.totalEntries, 232);
  assert.equal(objectModelCoverage.completePublicCatalog, true);
  assert.equal(objectModelCoverage.completeSchemaBackedModel, false);
  assert.equal(objectModelCoverage.sessionEventEntries, SESSION_EVENT_TYPES.length);
  assert.deepEqual(objectModelCoverage.missingSchemaFiles, []);
  assert.ok(getObjectModelDomains().includes("session"));
  assert.ok(getObjectModelDomains().includes("events"));
  assert.equal(getObjectModelEntry("SessionConfig").domain, "session");
  assert.equal(getObjectModelEntry("SessionConfig").schemaBacked, false);
  assert.equal(getObjectModelEntry("ProviderConfig").schemaBacked, true);
  assert.ok(listObjectModelEntries({ domain: "events" }).length >= SESSION_EVENT_TYPES.length);
  assert.deepEqual(getObjectModelRelationships("MCPServerConfig").map((item) => item.target).sort(), ["MCPHTTPServerConfig", "MCPStdioServerConfig"]);
  const graph = getObjectModelGraph();
  assert.equal(graph.nodes.length, objectModelCoverage.totalEntries);
  assert.ok(graph.edges.some((edge) => edge.from === "SessionConfig" && edge.to === "ProviderConfig"));
  const projection = getObjectModelJsonProjection();
  assert.equal(projection.definitions.ProviderConfig.title, "ProviderConfig");
  assert.equal(projection.definitions.CopilotSession["x-schema-backed"], false);
  assert.ok(getObjectModelDiagnostics().some((diagnostic) => diagnostic.code === "partial-schema-backed-model"));
  assert.match(formatObjectModelCoverage(objectModelCoverage), /complete schema-backed model: no/);
  assert.throws(() => buildObjectModelRegistry([{ name: "A", domain: "x", kind: "x" }, { name: "A", domain: "x", kind: "x" }]), /Duplicate object model entry/);
});
