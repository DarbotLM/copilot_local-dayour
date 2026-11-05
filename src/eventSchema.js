import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { SESSION_EVENT_CATALOG, SESSION_EVENT_TYPES } from "./schema.js";

const SESSION_EVENT_SCHEMA_PACKAGES = [
  "@github/copilot",
  "@github/copilot-win32-x64",
  "@github/copilot-win32-arm64",
  "@github/copilot-darwin-x64",
  "@github/copilot-darwin-arm64",
  "@github/copilot-linux-x64",
  "@github/copilot-linux-arm64"
];

const GENERATED_SESSION_EVENTS_CANDIDATES = [
  ["copilot-sdk", "nodejs", "src", "generated", "session-events.ts"],
  ["node_modules", "@github", "copilot-sdk", "nodejs", "src", "generated", "session-events.ts"],
  ["node_modules", "@github", "copilot-sdk", "dist", "generated", "session-events.d.ts"]
];

const PARSE_JS_HANDLED_EVENT_TYPES = Object.freeze({
  explicit: Object.freeze([
    "assistant.message_delta",
    "assistant.message",
    "assistant.reasoning",
    "assistant.reasoning_delta",
    "assistant.usage",
    "tool.execution_start",
    "tool.execution_partial_result",
    "tool.execution_complete",
    "user.message",
    "assistant.turn_start",
    "assistant.turn_end",
    "assistant.intent",
    "result",
    "error"
  ]),
  genericSessionEnriched: Object.freeze([
    "session.tools_updated",
    "session.skills_loaded",
    "session.mcp_servers_loaded"
  ]),
  genericSessionPrefix: "session."
});

function buildCatalogEntry(name, definition) {
  const type = definition?.properties?.type?.const;
  if (typeof name !== "string" || !name || typeof type !== "string" || !type) return null;
  const entry = { name, type };
  if (typeof definition.description === "string" && definition.description) {
    entry.description = definition.description;
  }
  return entry;
}

export function findInstalledSessionEventsSchemaPath({ searchRoot = process.cwd(), maxParentLevels = 4 } = {}) {
  let currentDir = path.resolve(searchRoot);
  const steps = Math.max(0, maxParentLevels);

  for (let level = 0; level <= steps; level += 1) {
    for (const packageName of SESSION_EVENT_SCHEMA_PACKAGES) {
      const candidatePath = path.join(currentDir, "node_modules", ...packageName.split("/"), "schemas", "session-events.schema.json");
      if (existsSync(candidatePath)) return candidatePath;
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) break;
    currentDir = parentDir;
  }

  return null;
}

export function loadSessionEventsSchema(schemaPath) {
  return JSON.parse(readFileSync(schemaPath, "utf8"));
}

export function loadGeneratedSessionEventsSource(generatedTypesPath) {
  return readFileSync(generatedTypesPath, "utf8");
}

export function extractCatalogFromSchema(schemaJson) {
  const sessionEvent = schemaJson?.definitions?.SessionEvent;
  const variants = Array.isArray(sessionEvent?.oneOf)
    ? sessionEvent.oneOf
    : sessionEvent?.anyOf;
  const definitions = schemaJson?.definitions;
  if (!Array.isArray(variants) || !definitions || typeof definitions !== "object") return [];

  const catalog = [];
  for (const variant of variants) {
    const ref = variant?.$ref;
    if (typeof ref !== "string" || !ref.startsWith("#/definitions/")) continue;
    const name = ref.slice("#/definitions/".length);
    const definition = definitions[name];
    const entry = buildCatalogEntry(name, definition);
    if (entry) catalog.push(entry);
  }
  return catalog;
}

export function extractCatalogFromGeneratedSessionEvents(sourceText) {
  if (typeof sourceText !== "string" || !sourceText) return [];
  const unionMatch = sourceText.match(/export\s+type\s+SessionEvent\s*=([\s\S]*?);/);
  if (!unionMatch) return [];

  const names = [...unionMatch[1].matchAll(/\|\s+([A-Za-z_$][\w$]*)/g)].map((match) => match[1]);
  const catalog = [];
  for (const name of names) {
    const interfaceMatch = sourceText.match(new RegExp(`export\\s+interface\\s+${name}\\s+\\{([\\s\\S]*?)\\n\\}`));
    const type = interfaceMatch?.[1]?.match(/\n\s*type:\s*"([^"]+)";/)?.[1];
    const description = interfaceMatch?.[0]?.match(/\/\*\*\s*\n\s*\*\s*Session event "([^"]+)"/)?.[1];
    const entry = buildCatalogEntry(name, { description, properties: { type: { const: type } } });
    if (entry) catalog.push(entry);
  }
  return catalog;
}

export function findGeneratedSessionEventsPath({ searchRoot = process.cwd(), maxParentLevels = 4 } = {}) {
  let currentDir = path.resolve(searchRoot);
  const steps = Math.max(0, maxParentLevels);

  for (let level = 0; level <= steps; level += 1) {
    for (const segments of GENERATED_SESSION_EVENTS_CANDIDATES) {
      const candidatePath = path.join(currentDir, ...segments);
      if (existsSync(candidatePath)) return candidatePath;
    }

    const siblingCandidate = path.join(path.dirname(currentDir), "copilot-sdk", "nodejs", "src", "generated", "session-events.ts");
    if (existsSync(siblingCandidate)) return siblingCandidate;

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) break;
    currentDir = parentDir;
  }

  return null;
}

function installedCatalogResult(schemaPath) {
  const catalog = extractCatalogFromSchema(loadSessionEventsSchema(schemaPath));
  if (catalog.length === 0) return null;
  return {
    catalog,
    source: "installed",
    sourcePath: schemaPath
  };
}

function generatedCatalogResult(generatedTypesPath) {
  const catalog = extractCatalogFromGeneratedSessionEvents(loadGeneratedSessionEventsSource(generatedTypesPath));
  if (catalog.length === 0) return null;
  return {
    catalog,
    source: "sdk-generated",
    sourcePath: generatedTypesPath
  };
}

function bundledCatalogResult() {
  return {
    catalog: SESSION_EVENT_CATALOG,
    source: "bundled",
    sourcePath: null
  };
}

async function collectSessionEventCatalogSources(options = {}) {
  const sources = [];
  const add = (result) => {
    if (result?.catalog?.length > 0) sources.push(result);
  };

  if (options.schemaPath) {
    try {
      add(installedCatalogResult(options.schemaPath));
    } catch {
      // Ignore unreadable explicit schema for source-count reporting.
    }
  } else {
    const installedSchemaPath = findInstalledSessionEventsSchemaPath(options);
    if (installedSchemaPath) {
      try {
        add(installedCatalogResult(installedSchemaPath));
      } catch {
        // Ignore unreadable installed schema for source-count reporting.
      }
    }
  }

  if (options.generatedTypesPath) {
    try {
      add(generatedCatalogResult(options.generatedTypesPath));
    } catch {
      // Ignore unreadable explicit generated source for source-count reporting.
    }
  } else {
    const generatedTypesPath = findGeneratedSessionEventsPath(options);
    if (generatedTypesPath) {
      try {
        add(generatedCatalogResult(generatedTypesPath));
      } catch {
        // Ignore unreadable generated source for source-count reporting.
      }
    }
  }

  add(bundledCatalogResult());
  return sources;
}

export async function getSessionEventCatalogSourceCounts(options = {}) {
  return (await collectSessionEventCatalogSources(options)).map((source) => ({
    source: source.source,
    sourcePath: source.sourcePath,
    count: source.catalog.length
  }));
}

export async function loadCanonicalSessionEventCatalog(options = {}) {
  const sourceCounts = await getSessionEventCatalogSourceCounts(options);
  const sources = await collectSessionEventCatalogSources(options);
  const preferredOrder = options.prefer === "sdk-generated"
    ? ["sdk-generated", "installed", "bundled"]
    : ["installed", "sdk-generated", "bundled"];

  for (const source of preferredOrder) {
    const result = sources.find((candidate) => candidate.source === source);
    if (result) return { ...result, sourceCounts };
  }

  return { ...bundledCatalogResult(), sourceCounts };
}

export function getKnownSessionEventTypes(catalogResult) {
  if (Array.isArray(catalogResult)) return catalogResult.map((entry) => entry.type);
  if (catalogResult?.catalog) return catalogResult.catalog.map((entry) => entry.type);
  return [...SESSION_EVENT_TYPES];
}

export function getParseJsHandledEventTypes() {
  return {
    explicit: [...PARSE_JS_HANDLED_EVENT_TYPES.explicit],
    genericSessionEnriched: [...PARSE_JS_HANDLED_EVENT_TYPES.genericSessionEnriched],
    genericSessionPrefix: PARSE_JS_HANDLED_EVENT_TYPES.genericSessionPrefix
  };
}

export function classifyEventType(type, handled = getParseJsHandledEventTypes()) {
  if (handled.explicit.includes(type)) return "explicit";
  if (handled.genericSessionEnriched.includes(type)) return "generic-session-enriched";
  if (typeof type === "string" && type.startsWith(handled.genericSessionPrefix)) return "generic-session";
  return "unhandled";
}

function roundPercent(numerator, denominator) {
  if (!denominator) return 0;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

export async function checkParserCoverage(options = {}) {
  const catalogResult = await loadCanonicalSessionEventCatalog(options);
  const handled = getParseJsHandledEventTypes();
  const knownTypes = getKnownSessionEventTypes(catalogResult);
  const tiers = {
    explicit: [],
    genericSessionEnriched: [],
    genericSession: [],
    unhandled: []
  };

  for (const type of knownTypes) {
    const classification = classifyEventType(type, handled);
    if (classification === "explicit") {
      tiers.explicit.push(type);
      continue;
    }
    if (classification === "generic-session-enriched") {
      tiers.genericSessionEnriched.push(type);
      continue;
    }
    if (classification === "generic-session") {
      tiers.genericSession.push(type);
      continue;
    }
    tiers.unhandled.push(type);
  }

  const totalKnownTypes = knownTypes.length;
  const coveredCount = tiers.explicit.length + tiers.genericSessionEnriched.length + tiers.genericSession.length;
  const knownTypeSet = new Set(knownTypes);

  return {
    source: catalogResult.source,
    sourcePath: catalogResult.sourcePath,
    sourceCounts: catalogResult.sourceCounts ?? [],
    totalKnownTypes,
    tiers,
    coveragePercent: roundPercent(coveredCount, totalKnownTypes),
    extraHandledTypes: handled.explicit.filter((type) => !knownTypeSet.has(type))
  };
}

export function formatCoverageReport(coverageResult) {
  const total = coverageResult?.totalKnownTypes ?? 0;
  const explicitCount = coverageResult?.tiers?.explicit?.length ?? 0;
  const enrichedCount = coverageResult?.tiers?.genericSessionEnriched?.length ?? 0;
  const genericCount = coverageResult?.tiers?.genericSession?.length ?? 0;
  const unhandledCount = coverageResult?.tiers?.unhandled?.length ?? 0;
  const source = coverageResult?.source ?? "unknown";
  const counts = Array.isArray(coverageResult?.sourceCounts) && coverageResult.sourceCounts.length > 0
    ? `; source counts: ${coverageResult.sourceCounts.map((item) => `${item.source}=${item.count}`).join(", ")}`
    : "";

  return [
    `Session event parser coverage (source: ${source}, ${total} known types${counts})`,
    `  explicit: ${explicitCount} (${roundPercent(explicitCount, total).toFixed(1)}%)`,
    `  generic-session-enriched: ${enrichedCount} (${roundPercent(enrichedCount, total).toFixed(1)}%)`,
    `  generic-session: ${genericCount} (${roundPercent(genericCount, total).toFixed(1)}%)`,
    `  unhandled: ${unhandledCount} (${roundPercent(unhandledCount, total).toFixed(1)}%)`,
    `Coverage: ${(coverageResult?.coveragePercent ?? 0).toFixed(1)}%`
  ].join("\n");
}
