import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-base";
import { USDC_ISSUER } from "../src/agents";
import { runAgents, type Env } from "../src/index";

const AGENT = Keypair.random().publicKey();
const SERVICE = Keypair.random().publicKey();
const TREASURY = "CADUYW6CJ7QYEL5QMFT43YBOT2QJ2LBEA34UYHJYMHWQQUNUADGNP7QO";
const NOW = Date.parse("2026-12-12T10:00:00Z");

const env: Env = {
  NETWORK: "mainnet",
  RPC_URL: "https://rpc.example",
  REGISTRY_ID: "C",
  SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "service-role",
  HORIZON_URL: "https://horizon.example",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const op = (id: string, amount: string) => ({
  id,
  paging_token: id,
  type: "invoke_host_function",
  transaction_successful: true,
  created_at: "2026-12-11T09:00:00Z",
  transaction_hash: `tx-${id}`,
  asset_balance_changes: [
    { type: "transfer", from: AGENT, to: SERVICE, amount, asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER },
  ],
});

/** Supabase by path prefix; every write is kept for the test to look at. */
function world(opts: { cursorTable?: Response; horizon?: () => Response }) {
  const writes: { table: string; rows: Record<string, unknown>[] }[] = [];
  const horizonCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const table = url.replace("https://db.example/rest/v1/", "").split("?")[0];
      if (init?.method === "POST") {
        writes.push({ table, rows: JSON.parse(init.body as string) as Record<string, unknown>[] });
        return new Response(null, { status: 201 });
      }
      if (table === "chain_events") {
        expect(url).toContain("kind=eq.session");
        return json([{ contract_id: TREASURY, counterparty: AGENT, closed_at: "2026-12-10T08:00:00Z" }]);
      }
      if (table === "chain_agent_cursor") return opts.cursorTable ?? json([]);
      throw new Error(`unexpected read: ${url}`);
    }),
  );
  const horizon = vi.fn(async (input: string | URL | Request) => {
    horizonCalls.push(String(input));
    return (opts.horizon ?? (() => json({ _embedded: { records: [op("100", "0.0070000"), op("101", "0.0020000")] } })))();
  }) as unknown as typeof fetch;
  return { writes, horizon, horizonCalls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runAgents", () => {
  it("stores what each agent paid and how far its account was read", async () => {
    const w = world({});
    const out = await runAgents(env, w.horizon, NOW);
    expect(out).toEqual({ agents: 1, rows: 2 });
    expect(w.horizonCalls).toEqual([`https://horizon.example/accounts/${AGENT}/operations?order=asc&limit=200&include_failed=true`]);

    const [events, cursors] = w.writes;
    expect(events.table).toBe("chain_events");
    expect(events.rows).toEqual([
      expect.objectContaining({ id: "ap-100-0", kind: "spent", contract_id: TREASURY, agent: AGENT, counterparty: SERVICE, amount: "70000", asset: "USDC" }),
      expect.objectContaining({ id: "ap-101-0", kind: "spent", amount: "20000" }),
    ]);
    expect(cursors.table).toBe("chain_agent_cursor");
    expect(cursors.rows).toEqual([{ network: "mainnet", agent: AGENT, cursor: "101", updated_at: "2026-12-12T10:00:00.000Z" }]);
  });

  it("continues from the stored cursor, and keeps it when nothing new happened", async () => {
    const w = world({
      cursorTable: json([{ agent: AGENT, cursor: "101", updated_at: "2026-12-12T09:45:00Z" }]),
      horizon: () => json({ _embedded: { records: [] } }),
    });
    expect(await runAgents(env, w.horizon, NOW)).toEqual({ agents: 1, rows: 0 });
    expect(w.horizonCalls[0]).toContain("&cursor=101");
    // no rows to write; the cursor stays where it was, with the time of this look
    expect(w.writes).toEqual([{ table: "chain_agent_cursor", rows: [expect.objectContaining({ cursor: "101", updated_at: "2026-12-12T10:00:00.000Z" })] }]);
  });

  it("an account Horizon will not give up is read again next run, from the same place", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w = world({ horizon: () => new Response("", { status: 503 }) });
    expect(await runAgents(env, w.horizon, NOW)).toEqual({ agents: 1, rows: 0 });
    expect(w.writes).toEqual([]);
  });

  it("waits, without failing the run, while the migration that gives it a table is not applied", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = world({ cursorTable: json({ code: "PGRST205", message: "Could not find the table" }, 404) });
    expect(await runAgents(env, w.horizon, NOW)).toEqual({ agents: 0, rows: 0 });
    expect(w.horizonCalls).toEqual([]);
    expect(w.writes).toEqual([]);
    expect(said.mock.calls[0][0]).toContain("migration 0009");
  });
});
