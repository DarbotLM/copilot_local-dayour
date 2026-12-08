import assert from "node:assert/strict";
import { access, link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRequire } from "node:module";

import { buildCopilotSdkArgs } from "../src/index.js";
import {
  buildMcpServersConfigFile,
  cleanupTempMcpConfigFile,
  mergeMcpServerMaps,
  normalizeMcpServerConfig,
  writeTempMcpConfigFile
} from "../src/mcpConfig.js";
import { createToolExecutionBridge, defineTool, toJsonSchema } from "../src/tools.js";
import {
  SDK_ONLY_SESSION_CONFIG_FIELDS,
  lowerProviderConfig,
  lowerSdkSessionConfig,
  materializeCustomAgentsDirectory,
  materializeSkillsDirectory,
  serializeCustomAgentMarkdown
} from "../src/sdkConfig.js";
import { parseFrontmatter } from "../src/customAgents.js";

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function valueAfter(args, flag) {
  const index = args.indexOf(flag);
  assert.notEqual(index, -1, `missing ${flag}`);
  return args[index + 1];
}

async function makeTempDir(prefix) {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

test("MCP, local tools, and SDK config bridges materialize safely and cleanly", async () => {
  assert.deepEqual(normalizeMcpServerConfig("local-server", { command: "node", args: ["server.js"], tools: ["*"] }), {
    type: "local",
    command: "node",
    args: ["server.js"],
    tools: ["*"]
  });
  assert.deepEqual(normalizeMcpServerConfig("github", { type: "http", url: "https://example.com/mcp", headers: { Authorization: "token" }, tools: ["issues"] }), {
    type: "http",
    url: "https://example.com/mcp",
    headers: { Authorization: "token" },
    tools: ["issues"]
  });
  assert.throws(() => normalizeMcpServerConfig("broken-http", { type: "http" }), /MCP server "broken-http" failed schema validation/);
  assert.deepEqual(buildMcpServersConfigFile({ localA: { command: "node", args: ["a.js"] }, remoteB: { type: "sse", url: "https://example.com/b" } }), {
    mcpServers: {
      localA: { type: "local", command: "node", args: ["a.js"] },
      remoteB: { type: "sse", url: "https://example.com/b" }
    }
  });
  const protoServers = JSON.parse('{"__proto__": {"command": "node", "args": ["evil.js"]}, "normal": {"command": "node", "args": ["server.js"]}}');
  const protoConfig = buildMcpServersConfigFile(protoServers);
  assert.equal(Object.prototype.hasOwnProperty.call(protoConfig.mcpServers, "__proto__"), true);
  assert.deepEqual(Object.keys(protoConfig.mcpServers).sort(), ["__proto__", "normal"]);
  assert.equal(JSON.parse(JSON.stringify(protoConfig)).mcpServers.__proto__.args[0], "evil.js");
  assert.equal(Object.getPrototypeOf(protoConfig.mcpServers), Object.prototype);
  const mcpFile = await writeTempMcpConfigFile({ localA: { command: "node", args: ["server.js"] } }, { dir: os.tmpdir() });
  assert.deepEqual(JSON.parse(await readFile(mcpFile, "utf8")), { mcpServers: { localA: { type: "local", command: "node", args: ["server.js"] } } });
  if (process.platform !== "win32") assert.equal((await stat(mcpFile)).mode & 0o777, 0o600);
  await cleanupTempMcpConfigFile(mcpFile);
  assert.equal(await exists(mcpFile), false);
  await cleanupTempMcpConfigFile(mcpFile);
  const mcpRoot = await makeTempDir("copilot-local-mcp-test-");
  try {
    const sentinel = path.join(mcpRoot, "keep.json");
    await writeFile(sentinel, "keep", "utf8");
    for (const fileName of ["../keep.json", "..\\keep.json", "/keep.json", "C:\\keep.json", "stream:secret", ".", "..", "", "a\0b"]) {
      await assert.rejects(writeTempMcpConfigFile({}, { dir: mcpRoot, fileName }), /fileName must be/);
    }
    await cleanupTempMcpConfigFile(sentinel);
    assert.equal(await readFile(sentinel, "utf8"), "keep");
    assert.deepEqual(await readdir(mcpRoot), ["keep.json"]);
    const customFile = await writeTempMcpConfigFile({}, { dir: mcpRoot, fileName: "custom.json" });
    assert.equal(path.basename(customFile), "custom.json");
    await cleanupTempMcpConfigFile(customFile);
    assert.deepEqual(await readdir(mcpRoot), ["keep.json"]);
  } finally {
    await rm(mcpRoot, { recursive: true, force: true });
  }
  assert.deepEqual(mergeMcpServerMaps({ shared: { command: "a" } }, { shared: { command: "b" }, onlyB: { command: "c" } }), {
    shared: { command: "b" },
    onlyB: { command: "c" }
  });
  const protoMapA = JSON.parse('{"__proto__": {"command": "a"}, "onlyA": {"command": "keep-a"}}');
  const protoMapB = JSON.parse('{"__proto__": {"command": "b"}, "onlyB": {"command": "keep-b"}}');
  const mergedProtoMaps = mergeMcpServerMaps(protoMapA, protoMapB);
  assert.equal(Object.getPrototypeOf(mergedProtoMaps), Object.prototype);
  assert.equal(Object.prototype.hasOwnProperty.call(mergedProtoMaps, "__proto__"), true);
  assert.deepEqual(Object.keys(mergedProtoMaps).sort(), ["__proto__", "onlyA", "onlyB"]);
  assert.deepEqual(mergedProtoMaps.__proto__, { command: "b" });
  const expectedMergedProtoMaps = JSON.parse('{"__proto__": {"command": "b"}, "onlyA": {"command": "keep-a"}, "onlyB": {"command": "keep-b"}}');
  assert.deepEqual(mergedProtoMaps, expectedMergedProtoMaps);

  const rawSchema = { type: "object", properties: { value: { type: "string" } } };
  assert.deepEqual(toJsonSchema(rawSchema), rawSchema);
  assert.deepEqual(toJsonSchema({ toJSONSchema: () => rawSchema }), rawSchema);
  assert.throws(() => defineTool("missing-handler", {}), /requires a function handler/);
  assert.throws(() => defineTool(undefined, { handler() {} }), /ToolDefinition failed schema validation/);
  const bridge = createToolExecutionBridge({ sessionId: "session-123" });
  bridge.register(defineTool("echo", { parameters: rawSchema, handler: (args, invocation) => ({ args, invocation }) }));
  assert.deepEqual(await bridge.invoke("echo", { value: "hello" }, { toolCallId: "tool-123" }), {
    args: { value: "hello" },
    invocation: { sessionId: "session-123", toolCallId: "tool-123", toolName: "echo", arguments: { value: "hello" }, traceparent: undefined, tracestate: undefined }
  });
  let calls = 0;
  const guarded = createToolExecutionBridge({ onPermissionRequest: () => ({ kind: "denied-interactively-by-user" }) });
  guarded.register(defineTool("guarded", { handler: () => { calls += 1; } }));
  await assert.rejects(guarded.invoke("guarded", {}), /was not approved/);
  assert.equal(calls, 0);
  assert.throws(() => bridge.register(defineTool("echo", { handler() {} })), /already registered/);
  bridge.register(defineTool("echo", { handler() {}, overridesBuiltInTool: true }));

  assert.deepEqual(lowerProviderConfig({ type: "azure", baseUrl: "https://azure.example", apiKey: "sk", azure: { apiVersion: "2024-10-21" }, modelId: "gpt-4", wireModel: "deployment" }), {
    runOptions: {
      providerType: "azure",
      providerBaseUrl: "https://azure.example",
      providerApiKey: "sk",
      providerAzureApiVersion: "2024-10-21",
      providerModelId: "gpt-4",
      providerWireModel: "deployment"
    },
    warnings: []
  });
  assert.ok(lowerProviderConfig({ baseUrl: "https://example.com", headers: { "X-Test": "1" } }).warnings[0].includes("provider.headers"));
  const markdown = serializeCustomAgentMarkdown({ name: "researcher", description: "Read-only", tools: ["read"], prompt: "Research." });
  assert.equal(parseFrontmatter(markdown).frontmatter.name, "researcher");

  const agentsRoot = await makeTempDir("copilot-local-agents-");
  try {
    const result = await materializeCustomAgentsDirectory([{ name: "researcher", prompt: "Research things.", tools: ["grep"] }], { rootDir: agentsRoot });
    assert.equal(await exists(path.join(result.agentsDir, "researcher.agent.md")), true);
    await assert.rejects(materializeCustomAgentsDirectory([{ description: "bad" }], { rootDir: agentsRoot }), /failed schema validation/);
    await assert.rejects(materializeCustomAgentsDirectory([{ name: "../evil", prompt: "bad" }], { rootDir: agentsRoot }), /must not contain path separators/);
    await assert.rejects(materializeCustomAgentsDirectory([{ name: "agent:stream", prompt: "bad" }], { rootDir: agentsRoot }), /must not contain path separators/);
    await assert.rejects(materializeCustomAgentsDirectory([{ name: "researcher", prompt: "overwrite" }], { rootDir: agentsRoot }), /refusing to overwrite/);
    await materializeCustomAgentsDirectory([{ name: "researcher", prompt: "overwrite" }], { rootDir: agentsRoot, overwrite: true });
    assert.match(await readFile(path.join(result.agentsDir, "researcher.agent.md"), "utf8"), /overwrite/);
  } finally {
    await rm(agentsRoot, { recursive: true, force: true });
  }

  const skillsParent = await makeTempDir("copilot-local-skills-src-");
  const skillsRoot = await makeTempDir("copilot-local-skills-dst-");
  try {
    await mkdir(path.join(skillsParent, "keep-me"), { recursive: true });
    await writeFile(path.join(skillsParent, "keep-me", "SKILL.md"), "---\nname: keep-me\n---\n\nKeep.\n", "utf8");
    await mkdir(path.join(skillsParent, "drop-me"), { recursive: true });
    await writeFile(path.join(skillsParent, "drop-me", "SKILL.md"), "---\nname: drop-me\n---\n\nDrop.\n", "utf8");
    const result = await materializeSkillsDirectory([skillsParent], { rootDir: skillsRoot, disabledSkills: ["drop-me"] });
    assert.deepEqual(result.skills, ["keep-me"]);
    assert.equal(await exists(path.join(result.skillsDir, "keep-me", "SKILL.md")), true);
    assert.equal(await exists(path.join(result.skillsDir, "drop-me", "SKILL.md")), false);
    await assert.rejects(materializeSkillsDirectory([skillsParent], { rootDir: skillsRoot }), /refusing to overwrite/);
    await materializeSkillsDirectory([skillsParent], { rootDir: skillsRoot, overwrite: true });

    const maliciousParent = await makeTempDir("copilot-local-skills-malicious-");
    try {
      await mkdir(path.join(maliciousParent, "bad"), { recursive: true });
      await writeFile(path.join(maliciousParent, "bad", "SKILL.md"), "---\nname: ../evil\n---\n\nBad.\n", "utf8");
      await assert.rejects(materializeSkillsDirectory([maliciousParent], { rootDir: skillsRoot }), /must not contain path separators/);
    } finally {
      await rm(maliciousParent, { recursive: true, force: true });
    }
  } finally {
    await rm(skillsParent, { recursive: true, force: true });
    await rm(skillsRoot, { recursive: true, force: true });
  }

  const lowered = await lowerSdkSessionConfig({
    prompt: "hello",
    model: "gpt-5.4",
    contextTier: "long_context",
    workingDirectory: "D:\\repo",
    streaming: true,
    pluginDirectories: ["D:\\plugins\\one"],
    availableTools: ["read", "edit"],
    clientName: "app",
    onPermissionRequest: () => {},
    onMcpAuthRequest: () => {},
    cloud: { repository: "owner/repo" }
  });
  assert.equal(lowered.runOptions.cwd, "D:\\repo");
  assert.equal(lowered.runOptions.stream, true);
  assert.equal(lowered.runOptions.context, "long_context");
  assert.deepEqual(lowered.runOptions.plugins, ["D:\\plugins\\one"]);
  assert.equal(lowered.runOptions.cloud, undefined);
  assert.ok(lowered.warnings.some((message) => message.includes("clientName")));
  assert.ok(lowered.warnings.some((message) => message.includes("onMcpAuthRequest")));
  assert.ok(lowered.warnings.some((message) => message.includes("cloud")));
  assert.ok(SDK_ONLY_SESSION_CONFIG_FIELDS.includes("clientName"));
  assert.ok(SDK_ONLY_SESSION_CONFIG_FIELDS.includes("onMcpAuthRequest"));
  await lowered.cleanup();

  const beforeFailure = new Set(await readdir(os.tmpdir()));
  await assert.rejects(lowerSdkSessionConfig({
    mcpServers: { demo: { command: "node", args: ["server.js"] } },
    customAgents: [{ name: "good-agent", prompt: "ok" }, { name: "bad-agent" }]
  }), /bad-agent/);
  const newTempEntries = (await readdir(os.tmpdir())).filter((entry) =>
    !beforeFailure.has(entry) &&
    (entry.startsWith("copilot-local-mcp-") || entry.startsWith("copilot-local-agents-"))
  );
  assert.deepEqual(newTempEntries, []);

  const sdk = await buildCopilotSdkArgs({
    prompt: "hello",
    model: "gpt-5.4",
    contextTier: "long_context",
    agent: "researcher",
    provider: { type: "azure", baseUrl: "https://my-resource.openai.azure.com", azure: { apiVersion: "2024-10-21" } },
    mcpServers: { github: { type: "http", url: "https://api.githubcopilot.com/mcp/", tools: ["*"] } }
  });
  assert.equal(valueAfter(sdk.args, "-p"), "hello");
  assert.equal(valueAfter(sdk.args, "--model"), "gpt-5.4");
  assert.equal(valueAfter(sdk.args, "--context"), "long_context");
  assert.equal(valueAfter(sdk.args, "--agent"), "researcher");
  assert.equal(valueAfter(sdk.args, "--additional-mcp-config"), `@${sdk.tempPaths.mcpConfigFile}`);
  assert.equal(sdk.env.COPILOT_PROVIDER_TYPE, "azure");
  assert.equal(sdk.env.COPILOT_PROVIDER_AZURE_API_VERSION, "2024-10-21");
  await sdk.cleanup();
  assert.equal(await exists(sdk.tempPaths.mcpConfigFile), false);

  const require = createRequire(import.meta.url);
  const exportedSchema = require("copilot-local-adapter/schemas/run-options.schema.json");
  assert.equal(exportedSchema.title, "RunOptions");
});

test("materialization rejects linked destination directories and files even when overwrite is enabled", async () => {
  const parent = await makeTempDir("copilot-local-linked-destinations-");
  try {
    const outside = path.join(parent, "outside");
    const source = path.join(parent, "source");
    await mkdir(outside);
    await mkdir(path.join(source, "keep-me"), { recursive: true });
    const sentinel = path.join(outside, "keep.txt");
    await writeFile(sentinel, "unchanged");
    await writeFile(path.join(source, "keep-me", "SKILL.md"), "---\nname: keep-me\n---\n\nKeep.\n");
    const agents = [{ name: "researcher", prompt: "Research." }];
    const cases = [
      { segments: [".github"], materialize: (options) => materializeCustomAgentsDirectory(agents, options) },
      { segments: [".github", "agents"], materialize: (options) => materializeCustomAgentsDirectory(agents, options) },
      { segments: [".agents"], materialize: (options) => materializeSkillsDirectory([source], options) },
      { segments: [".agents", "skills"], materialize: (options) => materializeSkillsDirectory([source], options) },
      { segments: [".agents", "skills", "keep-me"], materialize: (options) => materializeSkillsDirectory([source], options) }
    ];
    for (const [index, { segments, materialize }] of cases.entries()) {
      const rootDir = path.join(parent, `directory-${index}`);
      const destination = path.join(rootDir, ...segments);
      await mkdir(path.dirname(destination), { recursive: true });
      await symlink(outside, destination, process.platform === "win32" ? "junction" : "dir");
      for (const overwrite of [false, true]) {
        await assert.rejects(materialize({ rootDir, overwrite }), /not a symlink/);
      }
      assert.deepEqual(await readdir(outside), ["keep.txt"]);
    }
    for (const kind of ["symlink", "hardlink"]) {
      for (const isSkill of [false, true]) {
        const rootDir = path.join(parent, `${kind}-${isSkill}`);
        const destination = isSkill
          ? path.join(rootDir, ".agents", "skills", "keep-me", "SKILL.md")
          : path.join(rootDir, ".github", "agents", "researcher.agent.md");
        await mkdir(path.dirname(destination), { recursive: true });
        if (kind === "symlink") await symlink(sentinel, destination, "file");
        else await link(sentinel, destination);
        for (const overwrite of [false, true]) {
          await assert.rejects(
            isSkill
              ? materializeSkillsDirectory([source], { rootDir, overwrite })
              : materializeCustomAgentsDirectory(agents, { rootDir, overwrite }),
            /must not be a symlink or hard link/
          );
        }
        assert.equal(await readFile(sentinel, "utf8"), "unchanged");
      }
    }
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
