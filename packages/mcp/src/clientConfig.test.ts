import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { claudeCodeAddArgs, configPath, mergeServer, PINNED_PACKAGE, runClaude, serverEntry, storeConfigPaths } from "./clientConfig.js";
import { VERSION } from "./version.js";

const ENV = { EUNOMIA_TREASURY: "CTREASURY", EUNOMIA_NETWORK: "pubnet" };

test("the config is merged: other servers and settings survive", () => {
  const existing = JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x", args: [] } } });
  const out = JSON.parse(mergeServer(existing, serverEntry(ENV, "linux")));
  assert.equal(out.theme, "dark");
  assert.deepEqual(out.mcpServers.other, { command: "x", args: [] });
  assert.deepEqual(out.mcpServers.eunomia, { command: "npx", args: ["-y", PINNED_PACKAGE], env: ENV });
});

test("a client starts this exact release, never whatever is newest (fifth review, F6)", () => {
  assert.match(PINNED_PACKAGE, /^eunomia-mcp@\d+\.\d+\.\d+$/);
  for (const platform of ["linux", "darwin", "win32"] as const) {
    const { args } = serverEntry(ENV, platform);
    assert.equal(args.at(-1), PINNED_PACKAGE, platform);
    assert.ok(!args.includes("eunomia-mcp"), platform);
  }
});

test("the version in code is the version being published", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(VERSION, pkg.version);
});

test("a missing or empty config starts fresh", () => {
  assert.deepEqual(Object.keys(JSON.parse(mergeServer(null, serverEntry(ENV, "linux"))).mcpServers), ["eunomia"]);
  assert.deepEqual(Object.keys(JSON.parse(mergeServer("  ", serverEntry(ENV, "linux"))).mcpServers), ["eunomia"]);
});

test("a config that is not a JSON object is never overwritten", () => {
  assert.throws(() => mergeServer("[1,2]", serverEntry(ENV, "linux")), /not a JSON object/);
  assert.throws(() => mergeServer("{ broken", serverEntry(ENV, "linux")));
});

test("on Windows the desktop clients start npx through cmd", () => {
  assert.deepEqual(serverEntry(ENV, "win32").args, ["/c", "npx", "-y", PINNED_PACKAGE]);
  assert.equal(serverEntry(ENV, "win32").command, "cmd");
});

test("each client's config lives where the client reads it", () => {
  assert.match(configPath("claude-desktop", "win32", { APPDATA: "C:/Users/u/AppData/Roaming" }, "C:/Users/u"), /Roaming[\\/]Claude[\\/]claude_desktop_config\.json$/);
  assert.match(configPath("claude-desktop", "darwin", {}, "/Users/u"), /Library[\\/]Application Support[\\/]Claude[\\/]claude_desktop_config\.json$/);
  assert.match(configPath("claude-desktop", "linux", {}, "/home/u"), /\.config[\\/]Claude[\\/]claude_desktop_config\.json$/);
  assert.match(configPath("cursor", "linux", {}, "/home/u"), /\.cursor[\\/]mcp\.json$/);
});

test("the agent's secret never goes into a client config", () => {
  const entry = serverEntry(ENV, "linux");
  assert.ok(!JSON.stringify(entry).includes("SECRET"));
});

test("Claude Code starts the server the way the other clients do — through cmd on Windows", () => {
  assert.deepEqual(claudeCodeAddArgs(ENV, "linux").slice(-4), ["--", "npx", "-y", PINNED_PACKAGE]);
  assert.deepEqual(claudeCodeAddArgs(ENV, "win32").slice(-6), ["--", "cmd", "/c", "npx", "-y", PINNED_PACKAGE]);
  assert.deepEqual(claudeCodeAddArgs(ENV, "linux").slice(0, 9), ["mcp", "add", "--scope", "user", "eunomia", "-e", "EUNOMIA_TREASURY=CTREASURY", "-e", "EUNOMIA_NETWORK=pubnet"]);
});

test("runClaude: the native binary first; a Windows .cmd shim through cmd.exe, never with shell characters", () => {
  const calls: string[][] = [];
  const shim = ((file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (file === "claude") throw Object.assign(new Error("spawn"), { code: "ENOENT" });
    return Buffer.from("");
  }) as unknown as typeof import("node:child_process").execFileSync;
  runClaude(["mcp", "list"], "win32", shim);
  assert.deepEqual(calls[1], ["cmd.exe", "/d", "/s", "/c", "claude", "mcp", "list"]);
  assert.throws(() => runClaude(["-e", "X=a&calc"], "win32", shim), /reinterpret/);
  assert.throws(() => runClaude(["mcp", "list"], "linux", shim), /spawn/);
});

test("a packaged Claude Desktop on Windows gets the config in its own Roaming copy too", () => {
  const env = { LOCALAPPDATA: "C:/Users/u/AppData/Local" };
  const list = () => ["Claude_pzs8sxrjxfjjc", "Microsoft.WindowsStore_8wekyb3d8bbwe", "AnthropicPBC.Claude_abc123", "ClaudeNotes"];
  const got = storeConfigPaths("win32", env, "C:/Users/u", list).map((p) => p.split("\\").join("/"));
  assert.deepEqual(got, [
    "C:/Users/u/AppData/Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude_desktop_config.json",
    "C:/Users/u/AppData/Local/Packages/AnthropicPBC.Claude_abc123/LocalCache/Roaming/Claude/claude_desktop_config.json",
  ]);
  assert.deepEqual(storeConfigPaths("darwin", env, "/Users/u", list), []);
  assert.deepEqual(storeConfigPaths("win32", env, "C:/Users/u", () => []), []);
});

// ---- the clients added in 0.3.6 -------------------------------------------------------------

test("every client init sets up has a label and a next step", async () => {
  const { CLIENTS, CLIENT_LABEL, CLIENT_NEXT } = await import("./clientConfig.js");
  for (const c of CLIENTS) {
    assert.ok(CLIENT_LABEL[c], c);
    assert.ok(CLIENT_NEXT[c], c);
  }
});

test("each new client's config lives where its own documentation says", async () => {
  const { configPath } = await import("./clientConfig.js");
  const norm = (p: string) => p.split("\\").join("/");
  assert.equal(norm(configPath("gemini", "linux", {}, "/home/u")), "/home/u/.gemini/settings.json");
  assert.equal(norm(configPath("qwen", "darwin", {}, "/Users/u")), "/Users/u/.qwen/settings.json");
  assert.equal(norm(configPath("kiro", "linux", {}, "/home/u")), "/home/u/.kiro/settings/mcp.json");
  assert.equal(norm(configPath("windsurf", "win32", {}, "C:/Users/u")), "C:/Users/u/.codeium/windsurf/mcp_config.json");
  // opencode keeps ~/.config on Windows too
  assert.equal(norm(configPath("opencode", "win32", { APPDATA: "C:/Users/u/AppData/Roaming" }, "C:/Users/u")), "C:/Users/u/.config/opencode/opencode.json");
  assert.equal(norm(configPath("vscode", "win32", { APPDATA: "C:/Users/u/AppData/Roaming" }, "C:/Users/u")), "C:/Users/u/AppData/Roaming/Code/User/mcp.json");
  assert.equal(norm(configPath("vscode", "darwin", {}, "/Users/u")), "/Users/u/Library/Application Support/Code/User/mcp.json");
  assert.equal(norm(configPath("vscode", "linux", {}, "/home/u")), "/home/u/.config/Code/User/mcp.json");
});

test("VS Code: servers, each with its transport; what is there stays", async () => {
  const { mergeVsCode } = await import("./clientConfig.js");
  const existing = JSON.stringify({ inputs: [{ id: "k" }], servers: { other: { type: "http", url: "https://x" } } });
  const out = JSON.parse(mergeVsCode(existing, serverEntry(ENV, "linux")));
  assert.deepEqual(out.inputs, [{ id: "k" }]);
  assert.deepEqual(out.servers.other, { type: "http", url: "https://x" });
  assert.deepEqual(out.servers.eunomia, { type: "stdio", command: "npx", args: ["-y", PINNED_PACKAGE], env: ENV });
  assert.ok(!("mcpServers" in out));
  // an empty file — what VS Code leaves before a first server — starts fresh
  assert.deepEqual(Object.keys(JSON.parse(mergeVsCode("", serverEntry(ENV, "linux"))).servers), ["eunomia"]);
});

test("opencode: one command array and `environment`; under mcp.servers only when the file already uses it", async () => {
  const { mergeOpencode } = await import("./clientConfig.js");
  const entry = serverEntry(ENV, "win32");
  const server = { type: "local", command: ["cmd", "/c", "npx", "-y", PINNED_PACKAGE], environment: ENV };

  // the layout every release reads: a server straight under mcp; the model settings stay
  const legacy = JSON.parse(mergeOpencode(JSON.stringify({ model: "ollama/qwen", provider: { ollama: {} }, mcp: { other: { type: "local", command: ["x"] } } }), entry));
  assert.equal(legacy.model, "ollama/qwen");
  assert.deepEqual(legacy.provider, { ollama: {} });
  assert.deepEqual(legacy.mcp.other, { type: "local", command: ["x"] });
  assert.deepEqual(legacy.mcp.eunomia, server);

  // a file on the newer layout keeps it
  const v2 = JSON.parse(mergeOpencode(JSON.stringify({ mcp: { timeout: { startup: 5000 }, servers: { other: { type: "local", command: ["x"] } } } }), entry));
  assert.deepEqual(v2.mcp.servers.eunomia, server);
  assert.deepEqual(v2.mcp.servers.other, { type: "local", command: ["x"] });
  assert.deepEqual(v2.mcp.timeout, { startup: 5000 });
  assert.ok(!("eunomia" in v2.mcp));

  assert.deepEqual(JSON.parse(mergeOpencode(null, entry)).mcp.eunomia, server);
});

test("a settings file with comments in it is left alone, whichever client it belongs to", async () => {
  const { mergeFor } = await import("./clientConfig.js");
  for (const client of ["gemini", "vscode", "opencode", "kiro"] as const) {
    assert.throws(() => mergeFor(client, `{\n  // my settings\n  "a": 1\n}`, serverEntry(ENV, "linux")), client);
  }
});

test("Codex is set up with its own command, started the way the other clients start it", async () => {
  const { codexAddArgs } = await import("./clientConfig.js");
  assert.deepEqual(codexAddArgs(ENV, "linux"), ["mcp", "add", "eunomia", "--env", "EUNOMIA_TREASURY=CTREASURY", "--env", "EUNOMIA_NETWORK=pubnet", "--", "npx", "-y", PINNED_PACKAGE]);
  assert.deepEqual(codexAddArgs(ENV, "win32").slice(-6), ["--", "cmd", "/c", "npx", "-y", PINNED_PACKAGE]);
});

test("runCli: any program's .cmd shim goes through cmd.exe on Windows, never with shell characters", async () => {
  const { runCli } = await import("./clientConfig.js");
  const calls: string[][] = [];
  const shim = ((file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (file === "codex") throw Object.assign(new Error("spawn"), { code: "EINVAL" });
    return Buffer.from("");
  }) as unknown as typeof import("node:child_process").execFileSync;
  runCli("codex", ["mcp", "list"], "win32", shim);
  assert.deepEqual(calls[1], ["cmd.exe", "/d", "/s", "/c", "codex", "mcp", "list"]);
  assert.throws(() => runCli("codex", ["--env", "EUNOMIA_RPC_URL=https://x/?a=1&b=2"], "win32", shim), /reinterpret/);
});

test("the snippets are each client's own notation, and none carries a secret", async () => {
  const { snippetFor, CLIENTS, SNIPPET_ONLY } = await import("./clientConfig.js");
  const env = { ...ENV, EUNOMIA_HOME: String.raw`C:\Users\u\.eunomia` };

  const toml = snippetFor("codex", env, "linux");
  assert.match(toml, /^\[mcp_servers\.eunomia\]$/m);
  assert.match(toml, /^command = "npx"$/m);
  assert.ok(toml.includes(`args = ["-y", "${PINNED_PACKAGE}"]`));
  assert.match(toml, /^\[mcp_servers\.eunomia\.env\]$/m);
  // a Windows path keeps its backslashes, escaped the way TOML reads them
  assert.ok(toml.includes(String.raw`EUNOMIA_HOME = "C:\\Users\\u\\.eunomia"`));

  assert.deepEqual(JSON.parse(snippetFor("vscode", ENV, "linux")).servers.eunomia.type, "stdio");
  assert.deepEqual(JSON.parse(snippetFor("opencode", ENV, "linux")).mcp.eunomia.command, ["npx", "-y", PINNED_PACKAGE]);
  assert.deepEqual(JSON.parse(snippetFor("zed", ENV, "linux")).context_servers.eunomia.command, "npx");
  assert.deepEqual(JSON.parse(snippetFor("json", ENV, "win32")).mcpServers.eunomia.args, ["/c", "npx", "-y", PINNED_PACKAGE]);
  const goose = snippetFor("goose", ENV, "linux");
  assert.match(goose, /^extensions:\n {2}eunomia:/);
  assert.ok(goose.includes("type: stdio") && goose.includes("cmd: npx") && goose.includes(`args: ["-y","${PINNED_PACKAGE}"]`));
  assert.match(snippetFor("claude-code", ENV, "linux"), /^claude mcp add --scope user eunomia /);

  for (const c of [...CLIENTS, ...SNIPPET_ONLY]) assert.ok(!snippetFor(c, env, "linux").includes("SECRET"), c);
});
