import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  loadAllCustomAgents,
  loadCustomAgentsFromDirectory,
  normalizeToolList,
  normalizeToolName,
  parseCustomAgentFile,
  parseFrontmatter as parseAgentFrontmatter,
  resolveInferSettings,
  selectActiveAgent
} from "../src/customAgents.js";
import {
  adaptClaudeSkillToAgent,
  loadClaudeAgentsFromDirectory,
  parseClaudeSubagentFile,
  parseClaudeSubagentFrontmatter
} from "../src/claudeAgentAdapter.js";
import {
  applyDisabledSkills,
  deduplicateSkillsByName,
  filterEnabledSkills,
  loadSkillsFromDirectories,
  loadSkillsFromDirectory,
  normalizeSkillFrontmatter,
  parseFrontmatter as parseSkillFrontmatter,
  parseSkillManifest
} from "../src/skills.js";

const readmeAgent = `---
name: readme-creator
description: Agent specializing in creating and improving README files
tools:
  - read
  - search
  - edit
model: gpt-4
disable-model-invocation: false
user-invocable: true
---

You are a documentation specialist focused on README files.
Your scope is limited to README files or other related documentation files only.
`;

const mcpAgent = `---
name: my-custom-agent-with-mcp
description: Custom agent description
tools: ['tool-a', 'tool-b', 'custom-mcp/tool-1']
mcp-servers:
  custom-mcp:
    type: 'local'
    command: 'some-command'
    args: ['--arg1', '--arg2']
    tools: ["*"]
    env:
      ENV_VAR_NAME: some-value
---

Prompt with suggestions for behavior and output
`;

const copilotSkill = `---
name: code-review
description: Specialized code review capabilities
---

# Code Review Guidelines

When reviewing code, always check for:
1. Security vulnerabilities
2. Performance issues
`;

const claudeSkill = `---
name: deploy
description: Deploy the application to production
context: fork
disable-model-invocation: true
allowed-tools:
  - bash
  - read
license: MIT
---

Deploy the application:
1. Run the test suite
2. Build the application
3. Push to the deployment target
`;

async function makeTempDir(prefix) {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

function deepFrontmatter() {
  const depth = 5000;
  let text = "---\n";
  for (let i = 0; i < depth; i += 1) text += `${" ".repeat(i)}k${i}:\n`;
  return `${text}${" ".repeat(depth)}leaf: value\n---\n\nbody text\n`;
}

test("custom agents, Claude adapters, and skill registry cover supported markdown conventions", async () => {
  const parsedReadme = parseAgentFrontmatter(readmeAgent);
  assert.deepEqual(parsedReadme.frontmatter, {
    name: "readme-creator",
    description: "Agent specializing in creating and improving README files",
    tools: ["read", "search", "edit"],
    model: "gpt-4",
    "disable-model-invocation": false,
    "user-invocable": true
  });
  assert.equal(parsedReadme.body, "You are a documentation specialist focused on README files.\nYour scope is limited to README files or other related documentation files only.");
  const parsedMcp = parseAgentFrontmatter(mcpAgent);
  assert.deepEqual(parsedMcp.frontmatter.tools, ["tool-a", "tool-b", "custom-mcp/tool-1"]);
  assert.equal(parsedMcp.frontmatter["mcp-servers"]["custom-mcp"].command, "some-command");
  assert.deepEqual(parsedMcp.frontmatter["mcp-servers"]["custom-mcp"].args, ["--arg1", "--arg2"]);
  assert.equal(parsedMcp.frontmatter["mcp-servers"]["custom-mcp"].env.ENV_VAR_NAME, "some-value");
  assert.deepEqual(parseAgentFrontmatter("# Heading\n\nPlain body text.\n"), { frontmatter: {}, body: "# Heading\n\nPlain body text." });
  assert.deepEqual(parseAgentFrontmatter(deepFrontmatter()), { frontmatter: {}, body: "body text" });
  assert.equal(normalizeToolName("Bash"), "execute");
  assert.equal(normalizeToolName("Grep"), "search");
  assert.equal(normalizeToolName("custom-mcp/some-tool"), "custom-mcp/some-tool");
  assert.equal(normalizeToolName("future-tool"), "future-tool");
  assert.deepEqual(normalizeToolList("read, edit,search"), ["read", "edit", "search"]);
  assert.deepEqual(resolveInferSettings({ infer: false }), { disableModelInvocation: true, userInvocable: true });
  assert.deepEqual(resolveInferSettings({ infer: false, disableModelInvocation: false }), { disableModelInvocation: false, userInvocable: true });
  assert.deepEqual(resolveInferSettings(), { disableModelInvocation: false, userInvocable: true });

  const customRoot = await makeTempDir("copilot-local-custom-agents-");
  const userRoot = await makeTempDir("copilot-local-user-agents-");
  try {
    const repoAgentsDir = path.join(customRoot, ".github", "agents");
    await mkdir(repoAgentsDir, { recursive: true });
    await writeFile(path.join(repoAgentsDir, "readme-creator.agent.md"), readmeAgent, "utf8");
    await writeFile(path.join(repoAgentsDir, "shared.agent.md"), "---\nname: shared\ndescription: repo version\n---\n\nRepo prompt\n", "utf8");
    await writeFile(path.join(userRoot, "shared.agent.md"), "---\nname: shared\ndescription: user version\n---\n\nUser prompt\n", "utf8");
    await writeFile(path.join(userRoot, "user-only.agent.md"), "---\nname: user-only\n---\n\nUser only prompt\n", "utf8");

    const parsedFile = await parseCustomAgentFile(path.join(repoAgentsDir, "readme-creator.agent.md"));
    assert.equal(parsedFile.config.name, "readme-creator");
    assert.equal(parsedFile.validation.valid, true);
    assert.deepEqual(await loadCustomAgentsFromDirectory(path.join(customRoot, "missing")), []);
    const merged = await loadAllCustomAgents({ cwd: customRoot, userDir: userRoot });
    assert.equal(merged.find((entry) => entry.config.name === "shared")?.config.description, "repo version");
    assert.ok(merged.some((entry) => entry.config.name === "user-only"));
    assert.deepEqual(selectActiveAgent(merged, "shared").agent.name, "shared");
    assert.match(selectActiveAgent(merged, "missing").error, /not found/);
  } finally {
    await rm(customRoot, { recursive: true, force: true });
    await rm(userRoot, { recursive: true, force: true });
  }

  const claudeExample = `---
name: code-reviewer
description: Expert code reviewer. Use proactively after code changes.
tools: [Read, Grep, Glob, Bash]
model: sonnet
color: blue
---
You are a senior code reviewer. Focus on code quality, security, and best practices.
`;
  const { frontmatter, body } = parseAgentFrontmatter(claudeExample);
  const claudeConfig = parseClaudeSubagentFrontmatter(frontmatter, body, { source: "D:\\fixtures\\code-reviewer.md" });
  assert.equal(claudeConfig.name, "code-reviewer");
  assert.deepEqual(claudeConfig.tools, ["Read", "Grep", "Glob", "Bash"]);
  assert.equal(claudeConfig.color, "blue");
  assert.equal(claudeConfig.sourceFormat, "claude-subagent-md");
  const claudeExtras = parseClaudeSubagentFrontmatter(parseAgentFrontmatter(`---
name: reviewer
description: Review code
disallowedTools: [Edit]
color: green
maxTurns: 3
background: true
permissionMode: bypass
memory: keep-notes
---
Review carefully.
`).frontmatter, "Review carefully.");
  assert.deepEqual(claudeExtras.disallowedTools, ["Edit"]);
  assert.equal(claudeExtras.maxTurns, 3);
  assert.equal(claudeExtras.background, true);
  assert.equal(claudeExtras.permissionMode, "bypass");
  assert.equal(claudeExtras.memory, "keep-notes");
  assert.deepEqual(adaptClaudeSkillToAgent({ name: "review-skill", description: "Review", body: "Review.", context: "fork", source: "D:\\skills\\review\\SKILL.md" }), {
    name: "review-skill",
    description: "Review",
    prompt: "Review.",
    sourceFormat: "claude-subagent-md",
    source: "D:\\skills\\review\\SKILL.md"
  });
  assert.equal(adaptClaudeSkillToAgent({ name: "inline", body: "Inline.", context: "inline" }), null);
  assert.deepEqual(adaptClaudeSkillToAgent({
    name: "restricted-skill",
    body: "Read only.",
    context: "fork",
    allowedTools: ["Read", "Grep"],
    disableModelInvocation: true
  }), {
    name: "restricted-skill",
    prompt: "Read only.",
    sourceFormat: "claude-subagent-md",
    tools: ["Read", "Grep"],
    disableModelInvocation: true
  });
  // Omitted allowedTools/disableModelInvocation must not appear at all (not even as
  // false/null), preserving the "omitted tools == all tools" semantics documented in
  // schemas/custom-agent-config.schema.json.
  const unrestricted = adaptClaudeSkillToAgent({ name: "open-skill", body: "Anything.", context: "fork" });
  assert.equal(Object.hasOwn(unrestricted, "tools"), false);
  assert.equal(Object.hasOwn(unrestricted, "disableModelInvocation"), false);

  const claudeDir = await makeTempDir("copilot-local-claude-agents-");
  try {
    await mkdir(path.join(claudeDir, "review"), { recursive: true });
    await writeFile(path.join(claudeDir, "review", "security.md"), "---\nname: security-reviewer\ndescription: Security specialist\n---\nReview for vulnerabilities.\n", "utf8");
    assert.equal((await parseClaudeSubagentFile(path.join(claudeDir, "review", "security.md"))).validation.valid, true);
    assert.equal((await loadClaudeAgentsFromDirectory(claudeDir))[0].config.name, "security-reviewer");
    assert.deepEqual(await loadClaudeAgentsFromDirectory(path.join(claudeDir, "missing")), []);
  } finally {
    await rm(claudeDir, { recursive: true, force: true });
  }

  assert.equal(parseSkillFrontmatter(copilotSkill).frontmatter.name, "code-review");
  const parsedClaudeSkill = parseSkillFrontmatter(claudeSkill);
  assert.equal(parsedClaudeSkill.frontmatter.context, "fork");
  assert.deepEqual(parsedClaudeSkill.frontmatter["allowed-tools"], ["bash", "read"]);
  assert.deepEqual(parseSkillFrontmatter("# No Frontmatter\n\nJust markdown."), { frontmatter: {}, body: "# No Frontmatter\n\nJust markdown." });
  assert.deepEqual(parseSkillFrontmatter(deepFrontmatter()), { frontmatter: {}, body: "body text" });
  assert.equal(normalizeSkillFrontmatter({}, "body", { fallbackName: "fallback" }).name, "fallback");

  const skillsParent = await makeTempDir("copilot-local-skills-");
  try {
    await mkdir(path.join(skillsParent, "code-review"), { recursive: true });
    await writeFile(path.join(skillsParent, "code-review", "SKILL.md"), copilotSkill, "utf8");
    await mkdir(path.join(skillsParent, "deploy"), { recursive: true });
    await writeFile(path.join(skillsParent, "deploy", "SKILL.md"), claudeSkill, "utf8");
    await mkdir(path.join(skillsParent, "empty"), { recursive: true });

    const manifest = await parseSkillManifest(path.join(skillsParent, "code-review", "SKILL.md"));
    assert.equal(manifest.manifest.name, "code-review");
    assert.equal(manifest.validation.valid, true);
    assert.deepEqual((await loadSkillsFromDirectory(skillsParent)).map((entry) => entry.manifest.name).sort(), ["code-review", "deploy"]);
    assert.deepEqual(await loadSkillsFromDirectory(path.join(skillsParent, "missing")), []);
    assert.deepEqual(deduplicateSkillsByName([
      { manifest: { name: "same", body: "first" } },
      { manifest: { name: "same", body: "second" } },
      { manifest: { name: "other", body: "other" } }
    ]).map((entry) => entry.manifest.body), ["first", "other"]);
    const disabled = applyDisabledSkills(await loadSkillsFromDirectories([skillsParent]), ["deploy"]);
    assert.equal(disabled.find((entry) => entry.manifest.name === "deploy").manifest.disabled, true);
    assert.equal(disabled.find((entry) => entry.manifest.name === "code-review").manifest.disabled, false);
    assert.deepEqual(filterEnabledSkills(disabled).map((entry) => entry.manifest.name), ["code-review"]);
  } finally {
    await rm(skillsParent, { recursive: true, force: true });
  }
});
