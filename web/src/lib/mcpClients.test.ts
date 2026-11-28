import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MCP_CLIENTS, MCP_VERSION, initCommand } from "./mcpClients";

const fromRepo = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

describe("the command the app prints", () => {
  it("names the release the package in this repository is at", () => {
    const pkg = JSON.parse(fromRepo("packages/mcp/package.json")) as { version: string };
    expect(MCP_VERSION).toBe(pkg.version);
  });

  it("offers only clients that release's init sets up, all of them", () => {
    const src = fromRepo("packages/mcp/src/clientConfig.ts");
    const list = /export const CLIENTS = \[([^\]]+)\]/.exec(src)?.[1] ?? "";
    const known = [...list.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
    expect(known.length).toBeGreaterThan(0);
    expect([...MCP_CLIENTS.map((c) => c.id)].sort()).toEqual([...known].sort());
  });

  it("is one line with the treasury and the client in it", () => {
    expect(initCommand("CABC", "opencode")).toBe(`npx -y eunomia-mcp@${MCP_VERSION} init --treasury CABC --client opencode`);
    expect(initCommand("CABC")).toBe(`npx -y eunomia-mcp@${MCP_VERSION} init --treasury CABC`);
  });
});
