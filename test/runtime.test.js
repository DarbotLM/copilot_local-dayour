import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildCopilotArgs,
  buildCopilotEnv,
  buildCopilotHeaders,
  buildCopilotSdkArgs,
  copilotLogin,
  discoverCopilotApiUrl,
  isCopilotAuthError,
  listCopilotLocalModels,
  loginCopilotLocal,
  resolveCopilotToken,
  runCopilotLogin,
  runLogin,
  validateCopilotToken
} from "../src/index.js";
import { parseCopilotJsonl } from "../src/parse.js";
import {
  COPILOT_LOCAL_MODELS,
  DEFAULT_COPILOT_LOCAL_MODEL,
  listFallbackModels
} from "../src/models.js";

function valueAfter(args, flag) {
  const index = args.indexOf(flag);
  assert.notEqual(index, -1, `missing ${flag}`);
  return args[index + 1];
}

function line(event) {
  return JSON.stringify(event);
}

test("runtime args/env, parser, auth/model fallbacks, and root export aliases stay compatible", async () => {
  const args = buildCopilotArgs({
    prompt: "hello",
    model: "gpt-5.4",
    agent: "researcher",
    resumeSessionId: "session-123",
    addDirs: ["D:\\repo", "D:\\shared"],
    addCwd: false,
    reasoningEffort: "high",
    context: "long_context",
    allowAllTools: false,
    allowTools: ["read_file", "edit_file"],
    denyTools: ["dangerous_tool"],
    allowAllPaths: true,
    allowUrls: ["https://example.com"],
    denyUrls: ["https://blocked.example"],
    additionalMcpConfigs: ["@D:\\repo\\mcp.json"],
    disableBuiltinMcps: true,
    disableMcpServers: ["legacy-server"],
    enableAllGithubMcpTools: true,
    addGithubMcpTools: ["get_issue"],
    addGithubMcpToolsets: ["repos"],
    hostname: "ghe.example.com",
    attachments: ["D:\\repo\\trace.log", "D:\\repo\\screenshot.png"]
  });

  assert.equal(valueAfter(args, "-p"), "hello");
  assert.equal(valueAfter(args, "--model"), "gpt-5.4");
  assert.equal(valueAfter(args, "--agent"), "researcher");
  assert.ok(args.includes("--resume=session-123"));
  assert.equal(valueAfter(args, "--reasoning-effort"), "high");
  assert.equal(valueAfter(args, "--context"), "long_context");
  assert.equal(valueAfter(args, "--hostname"), "ghe.example.com");
  assert.ok(!args.includes("--allow-all-tools"));
  assert.ok(args.includes("--allow-all-paths"));
  assert.ok(args.includes("--allow-tool=read_file"));
  assert.ok(args.includes("--allow-tool=edit_file"));
  assert.ok(args.includes("--deny-tool=dangerous_tool"));
  assert.ok(args.includes("--allow-url=https://example.com"));
  assert.ok(args.includes("--deny-url=https://blocked.example"));
  assert.ok(args.includes("--disable-builtin-mcps"));
  assert.ok(args.includes("--enable-all-github-mcp-tools"));
  assert.deepEqual(args.filter((arg, index) => args[index - 1] === "--add-dir"), ["D:\\repo", "D:\\shared"]);
  assert.deepEqual(args.filter((arg, index) => args[index - 1] === "--attachment"), ["D:\\repo\\trace.log", "D:\\repo\\screenshot.png"]);
  assert.deepEqual(args.filter((arg, index) => args[index - 1] === "--additional-mcp-config"), ["@D:\\repo\\mcp.json"]);
  assert.deepEqual(args.filter((arg, index) => args[index - 1] === "--disable-mcp-server"), ["legacy-server"]);
  assert.deepEqual(args.filter((arg, index) => args[index - 1] === "--add-github-mcp-tool"), ["get_issue"]);
  assert.deepEqual(args.filter((arg, index) => args[index - 1] === "--add-github-mcp-toolset"), ["repos"]);

  const env = buildCopilotEnv({
    providerType: "azure",
    providerBaseUrl: "https://example.azure.com",
    providerAzureApiVersion: "2024-10-21",
    offline: true
  });
  assert.equal(env.COPILOT_PROVIDER_TYPE, "azure");
  assert.equal(env.COPILOT_PROVIDER_BASE_URL, "https://example.azure.com");
  assert.equal(env.COPILOT_PROVIDER_AZURE_API_VERSION, "2024-10-21");
  assert.equal(env.COPILOT_OFFLINE, "true");

  const parsed = parseCopilotJsonl([
    line({ type: "assistant.message_delta", id: "msg-1", timestamp: "2026-06-24T00:00:00.000Z", data: { deltaContent: "Hel", messageId: "assistant-1" } }),
    line({ type: "assistant.message", id: "msg-2", data: { content: "lo", messageId: "assistant-1", outputTokens: 2, toolRequests: [{ id: "tool-1", name: "read_file", arguments: { path: "README.md" } }] } }),
    line({ type: "assistant.usage", data: { inputTokens: 10, outputTokens: 4, cachedInputTokens: 3, model: "gpt-5.4" } }),
    line({ type: "session.skills_loaded", data: { sessionId: "session-from-event", skills: [{ id: "docx", displayName: "Word" }, "xlsx"] } }),
    line({ type: "session.mcp_servers_loaded", data: { servers: [{ serverName: "github", displayName: "GitHub" }, "browser"] } }),
    line({ type: "custom.future_event", id: "unknown-1", data: { ok: true } }),
    line({ type: "result", sessionId: "session-from-result", exitCode: 0, usage: { premiumRequests: 2, totalApiDurationMs: 1234, sessionDurationMs: 5678, codeChanges: { linesAdded: 1, linesRemoved: 2, filesModified: ["README.md"] } } })
  ].join("\n"));

  assert.equal(parsed.sessionId, "session-from-result");
  assert.equal(parsed.exitCode, 0);
  assert.equal(parsed.summary, "Hello");
  assert.deepEqual(parsed.usage, { inputTokens: 10, outputTokens: 6, cachedInputTokens: 3 });
  assert.equal(parsed.premiumRequests, 2);
  assert.equal(parsed.model, "gpt-5.4");
  assert.equal(parsed.events.length, 7);
  assert.equal(parsed.messages.length, 2);
  assert.equal(parsed.tools[0].phase, "request");
  assert.deepEqual(parsed.skills.map((skill) => skill.name), ["docx", "xlsx"]);
  assert.deepEqual(parsed.mcpServers.map((server) => server.name), ["github", "browser"]);
  assert.equal(parsed.unknownEvents[0].type, "custom.future_event");
  assert.deepEqual(parsed.codeChanges, { linesAdded: 1, linesRemoved: 2, filesModified: ["README.md"] });
  assert.equal(parsed.totalApiDurationMs, 1234);
  assert.equal(parsed.sessionDurationMs, 5678);

  assert.equal(validateCopilotToken("ghp_example").valid, false);
  assert.deepEqual(validateCopilotToken("github_pat_example"), { valid: true });
  assert.equal(isCopilotAuthError("401 Unauthorized"), true);
  assert.equal(isCopilotAuthError(null, "", "Copilot subscription required"), true);
  assert.equal(isCopilotAuthError("tool execution failed for another reason"), false);
  assert.equal(typeof buildCopilotHeaders, "function");
  assert.equal(typeof resolveCopilotToken, "function");
  assert.equal(typeof discoverCopilotApiUrl, "function");
  assert.equal(typeof buildCopilotSdkArgs, "function");
  assert.equal(loginCopilotLocal, copilotLogin);
  assert.equal(runCopilotLogin, copilotLogin);
  assert.equal(runLogin, copilotLogin);

  const modelIds = new Set(COPILOT_LOCAL_MODELS.map((model) => model.id));
  assert.ok(modelIds.has(DEFAULT_COPILOT_LOCAL_MODEL));
  assert.ok(modelIds.has("claude-opus-4.8"));
  assert.ok(modelIds.has("gpt-5.5"));
  assert.ok(modelIds.has("gpt-5.4"));
  assert.ok(modelIds.has("gpt-5.3-codex"));
  assert.ok(modelIds.has("gemini-3.5-flash"));
  const firstFallback = listFallbackModels();
  const secondFallback = listFallbackModels();
  assert.notEqual(firstFallback, secondFallback);
  firstFallback.pop();
  assert.equal(secondFallback.length, COPILOT_LOCAL_MODELS.length);
  assert.deepEqual(await listCopilotLocalModels({ tokenSource: "env", env: {}, timeoutMs: 1 }), listFallbackModels());
});
