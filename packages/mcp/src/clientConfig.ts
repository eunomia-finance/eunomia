// `eunomia-mcp init --client <name>` writes the MCP client's config itself. Copy-paste was
// where setup went wrong in every recorded session: a docs placeholder left in, a hidden
// character pasted along, a JSON comma lost. The file is merged, never replaced — other
// servers in it stay as they were — and the previous version is kept beside it as .bak.
//
// Any program that speaks MCP can start this server; the clients named here are the ones
// whose config this file knows how to write. For the rest, `snippetFor` prints the entry in
// that client's own notation, to paste. Each shape below was read from the client's own
// documentation or config schema on 2026-11-28, and the ones installed on the release
// machine (Gemini CLI, VS Code, opencode) were checked against the real program.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { VERSION } from "./version.js";

/** The clients `init --client` sets up by itself. */
export const CLIENTS = ["claude-code", "claude-desktop", "cursor", "codex", "gemini", "vscode", "windsurf", "opencode", "kiro", "qwen"] as const;
export type ClientName = (typeof CLIENTS)[number];

/** The clients `config --client` can print an entry for but `init` does not write: their
 *  config is YAML, or JSON with comments, or kept where only the program itself can say. */
export const SNIPPET_ONLY = ["zed", "goose", "json"] as const;
export type SnippetName = ClientName | (typeof SNIPPET_ONLY)[number];

export const CLIENT_LABEL: Record<ClientName, string> = {
  "claude-code": "Claude Code",
  "claude-desktop": "Claude Desktop",
  cursor: "Cursor",
  // One config for three programs: the docs say the Codex CLI, the Codex IDE extension and
  // the ChatGPT desktop app share it.
  codex: "Codex (CLI, IDE extension, ChatGPT desktop)",
  gemini: "Gemini CLI",
  vscode: "VS Code (GitHub Copilot)",
  windsurf: "Windsurf",
  // The usual way to run a local or open-source model (Ollama, LM Studio, …) as an agent.
  opencode: "opencode",
  kiro: "Kiro",
  qwen: "Qwen Code",
};

/** What the owner does after `init` so the client picks the server up. */
export const CLIENT_NEXT: Record<ClientName, string> = {
  "claude-code": "Start a new session to load it.",
  "claude-desktop": "Quit Claude Desktop completely and open it again to load it.",
  cursor: "Restart Cursor to load it.",
  codex: "Start a new Codex session (in the ChatGPT desktop app or the IDE extension: restart it) to load it.",
  gemini: "Start a new Gemini CLI session to load it. It connects only in a folder you have trusted (`gemini trust`).",
  vscode: "Reload the VS Code window, then start the server from the MCP view if it is not running.",
  windsurf: "Press refresh in Cascade's MCP panel (or restart Windsurf) to load it.",
  opencode: "Start a new opencode session to load it.",
  kiro: "Restart Kiro to load it.",
  qwen: "Start a new Qwen Code session to load it.",
};

export interface ServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** What a client config starts: this exact release, not whatever is newest.
 *
 *  The client runs this line every time it starts, in the process that holds the agent's
 *  key. Unpinned, each start installed the latest release and whatever its dependency ranges
 *  resolved to that day — a bad publish anywhere in the tree would have reached every agent
 *  on its next restart (fifth review, F6). Pinned, an upgrade is something the operator does:
 *  run `init --client` again with the release they chose. The package ships a shrinkwrap, so
 *  the version also fixes everything beneath it. */
export const PINNED_PACKAGE = `eunomia-mcp@${VERSION}`;

/** How the client should start the server. On Windows a program spawning `npx` directly
 *  finds no executable (it is npx.cmd), so it goes through cmd. */
export function serverEntry(env: Record<string, string>, platform: NodeJS.Platform = process.platform): ServerEntry {
  return platform === "win32"
    ? { command: "cmd", args: ["/c", "npx", "-y", PINNED_PACKAGE], env }
    : { command: "npx", args: ["-y", PINNED_PACKAGE], env };
}

/** The `claude mcp add` arguments for this server — started the same way as in the other
 *  clients, so through cmd on Windows, where a bare `npx` does not start. */
export function claudeCodeAddArgs(env: Record<string, string>, platform: NodeJS.Platform = process.platform): string[] {
  const entry = serverEntry(env, platform);
  const args = ["mcp", "add", "--scope", "user", "eunomia"];
  for (const [k, v] of Object.entries(env)) args.push("-e", `${k}=${v}`);
  args.push("--", entry.command, ...entry.args);
  return args;
}

/** The `codex mcp add` arguments: `codex mcp add <name> --env K=V … -- <command> [args]`
 *  (developers.openai.com/codex/mcp). Codex owns ~/.codex/config.toml; its own command is
 *  the supported way in, as `claude mcp add` is for Claude Code. */
export function codexAddArgs(env: Record<string, string>, platform: NodeJS.Platform = process.platform): string[] {
  const entry = serverEntry(env, platform);
  const args = ["mcp", "add", "eunomia"];
  for (const [k, v] of Object.entries(env)) args.push("--env", `${k}=${v}`);
  args.push("--", entry.command, ...entry.args);
  return args;
}

/** Characters cmd.exe gives a meaning to. An argument carrying one is never handed to it. */
const CMD_META = /[&|<>^%"!\r\n]/;

/** Run another program's command line. The native executable is started directly. On
 *  Windows an npm install is a .cmd shim, which Node refuses to start without a shell
 *  (EINVAL), so that one goes through cmd.exe — and only with arguments cmd.exe will not
 *  reinterpret. Never a shell otherwise. */
export function runCli(bin: string, args: string[], platform: NodeJS.Platform = process.platform, exec: typeof execFileSync = execFileSync): void {
  try {
    exec(bin, args, { stdio: "ignore" });
    return;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (platform !== "win32" || (code !== "ENOENT" && code !== "EINVAL")) throw e;
  }
  if (args.some((a) => CMD_META.test(a))) throw new Error("an argument holds a character cmd.exe would reinterpret");
  exec("cmd.exe", ["/d", "/s", "/c", bin, ...args], { stdio: "ignore" });
}

/** Run the `claude` CLI — see runCli. */
export function runClaude(args: string[], platform: NodeJS.Platform = process.platform, exec: typeof execFileSync = execFileSync): void {
  runCli("claude", args, platform, exec);
}

/** The clients whose config is a file this module writes. */
export type FileClient = Exclude<ClientName, "claude-code" | "codex">;

/** Where each client keeps its MCP servers. */
export function configPath(client: FileClient, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  /** the per-user application-data folder: Roaming / Application Support / .config */
  const appData = () =>
    platform === "win32"
      ? (env.APPDATA ?? join(home, "AppData", "Roaming"))
      : platform === "darwin"
        ? join(home, "Library", "Application Support")
        : join(home, ".config");
  switch (client) {
    case "cursor":
      return join(home, ".cursor", "mcp.json");
    case "claude-desktop":
      return join(appData(), "Claude", "claude_desktop_config.json");
    case "gemini":
      return join(home, ".gemini", "settings.json");
    case "qwen":
      return join(home, ".qwen", "settings.json");
    case "kiro":
      return join(home, ".kiro", "settings", "mcp.json");
    case "windsurf":
      return join(home, ".codeium", "windsurf", "mcp_config.json");
    case "vscode":
      // the default profile's user configuration ("MCP: Open User Configuration")
      return join(appData(), "Code", "User", "mcp.json");
    case "opencode":
      // ~/.config on every platform, Windows included
      return join(home, ".config", "opencode", "opencode.json");
  }
}

/** Parse an existing config, or start an empty one. Throws on anything that is not a JSON
 *  object rather than overwrite something we cannot read — a settings file with comments in
 *  it, for one. */
function parseObject(existing: string | null): Record<string, unknown> {
  if (!existing || !existing.trim()) return {};
  const parsed: unknown = JSON.parse(existing);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("the existing config is not a JSON object — fix or move it, then run init again");
  }
  return parsed as Record<string, unknown>;
}
const objectAt = (doc: Record<string, unknown>, key: string): Record<string, unknown> =>
  doc[key] && typeof doc[key] === "object" && !Array.isArray(doc[key]) ? (doc[key] as Record<string, unknown>) : {};
const print = (doc: unknown) => `${JSON.stringify(doc, null, 2)}\n`;

/** `existing` with the eunomia server set under `key`, everything else untouched. The
 *  notation most clients share: `{ "mcpServers": { name: { command, args, env } } }`. */
export function mergeServer(existing: string | null, entry: ServerEntry, name = "eunomia", key = "mcpServers"): string {
  const doc = parseObject(existing);
  return print({ ...doc, [key]: { ...objectAt(doc, key), [name]: entry } });
}

/** VS Code's notation: `servers`, and every entry says its transport. */
export function mergeVsCode(existing: string | null, entry: ServerEntry, name = "eunomia"): string {
  const doc = parseObject(existing);
  return print({ ...doc, servers: { ...objectAt(doc, "servers"), [name]: { type: "stdio", ...entry } } });
}

/** opencode's notation: the command and its arguments are one array, the variables are
 *  `environment`. Its schema keeps servers under `mcp.servers`; the older layout, a server
 *  straight under `mcp`, is still accepted and is what releases before that change read. So:
 *  a file that already has `mcp.servers` gets the entry there, any other gets it under `mcp`,
 *  which every release understands. */
export function mergeOpencode(existing: string | null, entry: ServerEntry, name = "eunomia"): string {
  const doc = parseObject(existing);
  const mcp = objectAt(doc, "mcp");
  const server = { type: "local", command: [entry.command, ...entry.args], environment: entry.env };
  const hasServers = mcp.servers && typeof mcp.servers === "object" && !Array.isArray(mcp.servers);
  const next = hasServers ? { ...mcp, servers: { ...(mcp.servers as Record<string, unknown>), [name]: server } } : { ...mcp, [name]: server };
  return print({ ...doc, mcp: next });
}

/** The merged file for a client, from what is there now. */
export function mergeFor(client: FileClient, existing: string | null, entry: ServerEntry): string {
  if (client === "vscode") return mergeVsCode(existing, entry);
  if (client === "opencode") return mergeOpencode(existing, entry);
  return mergeServer(existing, entry);
}

/** The server's entry in a client's own notation, to paste — for a client `init` does not
 *  write, or when writing failed. */
export function snippetFor(client: SnippetName, env: Record<string, string>, platform: NodeJS.Platform = process.platform): string {
  const entry = serverEntry(env, platform);
  switch (client) {
    case "claude-code":
      return `claude ${claudeCodeAddArgs(env, platform).join(" ")}`;
    case "codex": {
      // TOML basic strings take the same escapes JSON does
      const q = (s: string) => JSON.stringify(s);
      const vars = Object.entries(env).map(([k, v]) => `${k} = ${q(v)}`);
      return [`# ~/.codex/config.toml`, `[mcp_servers.eunomia]`, `command = ${q(entry.command)}`, `args = [${entry.args.map(q).join(", ")}]`, ``, `[mcp_servers.eunomia.env]`, ...vars].join("\n");
    }
    case "vscode":
      return mergeVsCode(null, entry).trimEnd();
    case "opencode":
      return mergeOpencode(null, entry).trimEnd();
    case "zed":
      // Zed: settings.json → "context_servers"
      return mergeServer(null, entry, "eunomia", "context_servers").trimEnd();
    case "goose":
      // Goose: ~/.config/goose/config.yaml → extensions (JSON flow style is valid YAML)
      return [
        `extensions:`,
        `  eunomia:`,
        `    name: Eunomia`,
        `    type: stdio`,
        `    cmd: ${entry.command}`,
        `    args: ${JSON.stringify(entry.args)}`,
        `    envs: ${JSON.stringify(entry.env)}`,
        `    enabled: true`,
        `    timeout: 300`,
      ].join("\n");
    default:
      // the notation Claude Desktop, Cursor, Gemini CLI, Windsurf, Kiro, Qwen Code, Cline,
      // LM Studio and the JetBrains assistants all read
      return mergeServer(null, entry).trimEnd();
  }
}

export interface WriteResult {
  client: ClientName;
  /** the file written, or the command run */
  where: string;
  backup?: string;
}

export function writeClientConfig(client: ClientName, env: Record<string, string>): WriteResult {
  if (client === "claude-code") {
    // Claude Code owns its config; `claude mcp add` is the supported way in.
    const args = claudeCodeAddArgs(env);
    // `claude mcp add` refuses a name that is taken, and the name is taken whenever `init`
    // runs again for a new release. The old entry goes first; none to remove is fine.
    try {
      runClaude(["mcp", "remove", "--scope", "user", "eunomia"]);
    } catch {
      // nothing was registered under that name
    }
    runClaude(args);
    return { client, where: `claude ${args.join(" ")}` };
  }
  if (client === "codex") {
    const args = codexAddArgs(env);
    try {
      runCli("codex", ["mcp", "remove", "eunomia"]);
    } catch {
      // nothing was registered under that name
    }
    runCli("codex", args);
    return { client, where: `codex ${args.join(" ")}` };
  }
  const paths = client === "claude-desktop" ? [configPath(client), ...storeConfigPaths()] : [configPath(client)];
  let backup: string | undefined;
  for (const path of paths) {
    const existing = existsSync(path) ? readFileSync(path, "utf8") : null;
    const next = mergeFor(client, existing, serverEntry(env));
    mkdirSync(dirname(path), { recursive: true });
    if (existing !== null) {
      copyFileSync(path, `${path}.bak`);
      chmodSync(`${path}.bak`, 0o600);
      backup ??= `${path}.bak`;
    }
    writeFileSync(path, next, { mode: 0o600 });
    // The entry carries EUNOMIA_RPC_URL, which for a keyed provider is a credential, and the
    // .bak beside it may hold other servers' secrets: owner-only, both (review L7).
    chmodSync(path, 0o600);
  }
  return { client, where: paths.join(" and "), ...(backup ? { backup } : {}) };
}

/** Claude Desktop installed from the Microsoft Store (or the current Windows installer, which
 *  is the same package) does not read %APPDATA%\Claude: Windows gives a packaged app its own
 *  copy of Roaming under the package folder, and a file written to the real one by another
 *  program is never seen. Both builders who chose Claude Desktop in the first beta session
 *  had this install, ran `init` without an error, and got a Claude with no Eunomia tools. The
 *  config goes to every such package folder as well as the classic path. */
export function storeConfigPaths(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
  list: (dir: string) => string[] = (dir) => (existsSync(dir) ? readdirSync(dir) : []),
): string[] {
  if (platform !== "win32") return [];
  const packages = join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Packages");
  return list(packages)
    .filter((name) => /^(AnthropicPBC\.)?Claude(Desktop)?_[a-z0-9]+$/i.test(name))
    .map((name) => join(packages, name, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json"));
}
