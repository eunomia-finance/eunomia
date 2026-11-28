// The eunomia-mcp release the app's commands name, and the AI clients its `init --client`
// sets up. One place: the Agent page, the creation form and the landing page all print the
// same command, and a command naming a release that is not on npm fails for everyone who
// copies it (mcpClients.test.ts holds this to the package's own version).

export const MCP_VERSION = "0.3.6";

/** The clients `eunomia-mcp init --client <id>` sets up by itself, in the order they are
 *  offered. `also` names the other programs the same choice sets up (they share a config);
 *  `local` names the model runners a client is the way to use as an agent. */
export const MCP_CLIENTS = [
  { id: "claude-code", label: "Claude Code" },
  { id: "claude-desktop", label: "Claude Desktop" },
  { id: "cursor", label: "Cursor" },
  { id: "codex", label: "Codex", also: "ChatGPT desktop" },
  { id: "gemini", label: "Gemini CLI" },
  { id: "vscode", label: "VS Code", also: "GitHub Copilot" },
  { id: "windsurf", label: "Windsurf" },
  { id: "opencode", label: "opencode", local: "Ollama, LM Studio" },
  { id: "kiro", label: "Kiro" },
  { id: "qwen", label: "Qwen Code" },
] as const;

export type McpClientId = (typeof MCP_CLIENTS)[number]["id"];

/** The command an owner runs on the agent's machine. */
export const initCommand = (treasury: string, client?: McpClientId) =>
  `npx -y eunomia-mcp@${MCP_VERSION} init --treasury ${treasury}${client ? ` --client ${client}` : ""}`;
