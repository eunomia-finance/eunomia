// Call one of the server's tools from the command line, through the MCP protocol itself: the
// server is built from this environment exactly as `eunomia-mcp serve` builds it, an MCP
// client is connected to it in memory, and the tool is called by name with JSON arguments.
// What comes back is what a model would be handed.
//
//   npm run tool                                  list the tools
//   npm run tool -- check_budget
//   npm run tool -- quote_item '{"productId":"amazon-turkey","denomination":"25"}'
//
// It is the real server with the real credential: a tool that pays, pays. The environment is
// the server's own (EUNOMIA_TREASURY, EUNOMIA_HOME, ROZO_API_KEY, …; see `eunomia-mcp help`).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { contextFromEnv, createServer } from "../src/server.js";

const [name, rawArgs] = process.argv.slice(2);

const server = createServer(contextFromEnv(process.env));
const client = new Client({ name: "call-tool", version: "0" });
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

try {
  if (!name) {
    const { tools } = await client.listTools();
    for (const t of tools) console.log(t.name);
  } else {
    let args: Record<string, unknown> = {};
    if (rawArgs) {
      try {
        args = JSON.parse(rawArgs) as Record<string, unknown>;
      } catch {
        throw new Error(`The arguments are not JSON: ${rawArgs}`);
      }
    }
    const result = await client.callTool({ name, arguments: args });
    for (const part of result.content as Array<{ type: string; text?: string }>) {
      if (part.type === "text" && part.text !== undefined) console.log(part.text);
    }
    if (result.isError) process.exitCode = 1;
  }
} finally {
  await client.close();
  await server.close();
}
