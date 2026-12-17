// Eunomia chain indexer: on a cron, page Stellar RPC events for the registry and every
// known treasury and write them to Supabase (migration 0006). The RPC keeps ~7 days of
// events, so a stored cursor makes each run continue exactly where the previous one stopped.
// Measures what the app log cannot: payments agents make through eunomia-mcp.
//
// Events are not the whole story: what an agent buys from its own account, and a payment the
// treasury refuses, publish none. Those are read from Horizon after the events (agents.ts,
// migration 0009).
import {
  TREASURY_KINDS,
  hasV5Fields,
  symbolTopic,
  toEventRow,
  toRegistration,
  type EventRow,
  type RpcEvent,
} from "./decode";
import { agentScopes, dueAgents, fetchAgentOps, toAgentRows, type AgentRow, type HorizonOp } from "./agents";

/** How far back a `session` event still makes its agent one to follow. A Leash lasts 30 days
 *  by default; past this the account is read no more (its rows stay). */
const AGENT_WINDOW_DAYS = 45;
/** Agents read per run: each is one request to Horizon, and a Worker invocation has a budget
 *  of outgoing requests. The ones read longest ago go first, so a larger set is covered over
 *  consecutive runs. */
const AGENTS_PER_RUN = 20;
const HORIZON = "https://horizon.stellar.org";

export interface Env {
  NETWORK: string; // "mainnet" — the label stored with every row
  /** Horizon, for what agents did from their own accounts; defaults to the public mainnet one */
  HORIZON_URL?: string;
  RPC_URL: string;
  /** a second provider, asked when the first cannot serve a call; optional (secret) */
  RPC_URL_2?: string;
  REGISTRY_ID: string;
  SUPABASE_URL: string; // secret
  SUPABASE_SERVICE_ROLE_KEY: string; // secret
}

const PAGE_LIMIT = 500;
const MAX_PAGES = 40; // per run; a backlog drains over the next runs

interface EventsPage {
  events: RpcEvent[];
  cursor?: string;
  latestLedger: number;
}

/** The ledger a getEvents paging cursor points at (TOID's high 32 bits); 0 if unparsable. */
export function cursorLedger(cursor: string | null | undefined): number {
  const toid = String(cursor ?? "").split("-")[0];
  if (!toid || !/^\d+$/.test(toid)) return 0;
  return Number(BigInt(toid) >> 32n);
}

/** One JSON-RPC read, from the first provider that can serve it. Every call here is a read, and
 *  a paging cursor is an event id — the same on any provider — so a run may be answered by
 *  either one page by page. A provider that answers with an error is believed: only one that
 *  cannot be reached, or cannot serve (5xx, 429), sends the call on to the next. */
export async function rpc<T>(
  env: Pick<Env, "RPC_URL" | "RPC_URL_2">,
  method: string,
  params: unknown,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const urls = [...new Set([env.RPC_URL, env.RPC_URL_2].map((u) => (u ?? "").trim()).filter(Boolean))];
  let unreachable: unknown;
  for (const url of urls) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
    } catch (e) {
      // The URL carries the provider's key and a fetch error can quote it: keep the name only.
      unreachable = new Error(`${method}: provider unreachable (${e instanceof Error ? e.name : "error"})`);
      continue;
    }
    if (res.status >= 500 || res.status === 429) {
      unreachable = new Error(`${method}: provider answered ${res.status}`);
      continue;
    }
    const body = (await res.json()) as { result?: T; error?: { message: string } };
    if (body.error || !body.result) throw new Error(`${method}: ${body.error?.message ?? res.status}`);
    return body.result;
  }
  throw unreachable ?? new Error(`${method}: no RPC provider configured`);
}

/** Topic filters: the registry's `regd`, and treasury topics from any contract (narrowed to
 *  known treasuries afterwards). RPC allows 5 filters of 5 topic patterns each — with the
 *  twenty kinds of v4 and v5 that is every slot; a further kind needs a second request. */
function filters(env: Env) {
  const any = (names: readonly string[]) => names.map((n) => [symbolTopic(n), "**"]);
  const kinds = [...TREASURY_KINDS];
  return [
    { type: "contract", contractIds: [env.REGISTRY_ID], topics: any(["regd"]) },
    { type: "contract", topics: any(kinds.slice(0, 5)) },
    { type: "contract", topics: any(kinds.slice(5, 10)) },
    { type: "contract", topics: any(kinds.slice(10, 15)) },
    { type: "contract", topics: any(kinds.slice(15)) },
  ];
}

async function db(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`supabase ${path}: ${res.status} ${await res.text()}`);
  return res;
}

const upsert = (env: Env, table: string, rows: object[], conflict: string, ignore = true) =>
  rows.length === 0
    ? Promise.resolve()
    : db(env, `${table}?on_conflict=${conflict}`, {
        method: "POST",
        headers: { prefer: `resolution=${ignore ? "ignore" : "merge"}-duplicates,return=minimal` },
        body: JSON.stringify(rows),
      });

async function knownTreasuries(env: Env): Promise<Set<string>> {
  const res = await db(env, `chain_treasuries?network=eq.${env.NETWORK}&select=treasury_id`);
  const rows = (await res.json()) as { treasury_id: string }[];
  return new Set(rows.map((r) => r.treasury_id));
}

async function loadCursor(env: Env): Promise<string | null> {
  const res = await db(env, `chain_cursor?network=eq.${env.NETWORK}&select=cursor`);
  const rows = (await res.json()) as { cursor: string | null }[];
  return rows[0]?.cursor ?? null;
}

export async function run(env: Env): Promise<{ pages: number; registrations: number; events: number }> {
  // Set at deploy (wrangler.jsonc). Without them a run would fail somewhere less legible.
  if (!env.RPC_URL || !env.REGISTRY_ID) throw new Error("RPC_URL and REGISTRY_ID must be set");
  const known = await knownTreasuries(env);
  let cursor = await loadCursor(env);
  let startLedger: number | undefined;
  if (!cursor) {
    // First run: start at the oldest ledger the RPC still retains.
    const health = await rpc<{ oldestLedger: number }>(env, "getHealth", {});
    startLedger = health.oldestLedger + 1;
  }

  let pages = 0;
  let registrations = 0;
  let stored = 0;
  let latestLedger = 0;
  for (; pages < MAX_PAGES; pages++) {
    const page = await rpc<EventsPage>(env, "getEvents", {
      ...(cursor ? {} : { startLedger }),
      filters: filters(env),
      pagination: cursor ? { cursor, limit: PAGE_LIMIT } : { limit: PAGE_LIMIT },
    });
    latestLedger = page.latestLedger;

    const regs = page.events.flatMap((e) => {
      if (e.contractId !== env.REGISTRY_ID) return [];
      const r = toRegistration(e, env.NETWORK);
      return r ? [r] : [];
    });
    for (const r of regs) known.add(r.treasury_id);
    // A re-registration fills owner/time on a row seeded from the app log, so merge.
    await upsert(env, "chain_treasuries", regs, "network,treasury_id", false);

    const rows: EventRow[] = page.events
      .filter((e) => e.contractId !== env.REGISTRY_ID && known.has(e.contractId))
      .map((e) => toEventRow(e, env.NETWORK));
    // Two requests, because one insert needs every row to have the same columns: the rows
    // only a v5 treasury produces carry two more (decode.ts, hasV5Fields).
    await upsert(env, "chain_events", rows.filter((r) => !hasV5Fields(r)), "network,id");
    await upsert(env, "chain_events", rows.filter(hasV5Fields), "network,id");

    registrations += regs.length;
    stored += rows.length;
    const advanced = page.cursor && page.cursor !== cursor;
    if (page.cursor) cursor = page.cursor;
    // Save progress every page, so a failure mid-backlog never re-reads or skips a page.
    await upsert(
      env,
      "chain_cursor",
      [{ network: env.NETWORK, cursor, last_ledger: latestLedger, updated_at: new Date().toISOString() }],
      "network",
      false,
    );
    // A short page is not the end: the RPC scans a bounded ledger range per call. Stop only
    // once the cursor has reached the head (or stopped moving).
    if (!advanced || cursorLedger(cursor) >= latestLedger) break;
  }
  return { pages: pages + 1, registrations, events: stored };
}

/** Read what the agents did from their own accounts since the last run — payments to
 *  services, money returned, payments the treasury refused (see agents.ts) — and store it
 *  beside the events. Which accounts are agents comes from the `session` rows already stored.
 *
 *  Everything is written in two requests at the end, rows first and cursors after: a run that
 *  dies in between reads the same operations again next time and writes the same ids. */
export async function runAgents(
  env: Env,
  fetchFn: typeof fetch = fetch,
  nowMs: number = Date.now(),
): Promise<{ agents: number; rows: number }> {
  const since = new Date(nowMs - AGENT_WINDOW_DAYS * 86_400_000).toISOString();
  const sessions = (await (
    await db(
      env,
      `chain_events?network=eq.${env.NETWORK}&kind=eq.session&closed_at=gte.${encodeURIComponent(since)}` +
        "&select=contract_id,counterparty,closed_at&order=closed_at.asc&limit=5000",
    )
  ).json()) as { contract_id: string; counterparty: string | null; closed_at: string }[];
  const scopes = agentScopes(sessions);
  if (scopes.length === 0) return { agents: 0, rows: 0 };

  let stored: { agent: string; cursor: string | null; updated_at: string }[];
  try {
    stored = (await (
      await db(env, `chain_agent_cursor?network=eq.${env.NETWORK}&select=agent,cursor,updated_at`)
    ).json()) as typeof stored;
  } catch (err: unknown) {
    // The one failure that is expected once: this code deployed before migration 0009 gave
    // it somewhere to write. The events were stored as always; say so and wait.
    if (String(err).includes(": 404 ")) {
      console.error(JSON.stringify({ ok: false, agents: "not indexed: migration 0009 (chain_agent_cursor) is not applied" }));
      return { agents: 0, rows: 0 };
    }
    throw err;
  }
  const cursors = new Map(stored.map((c) => [c.agent, c]));

  const horizon = (env.HORIZON_URL ?? "").trim() || HORIZON;
  const rows: AgentRow[] = [];
  const moved: { network: string; agent: string; cursor: string | null; updated_at: string }[] = [];
  const due = dueAgents(scopes, cursors, AGENTS_PER_RUN);
  for (const scope of due) {
    const cursor = cursors.get(scope.agent)?.cursor ?? null;
    let ops: HorizonOp[];
    try {
      ops = await fetchAgentOps(horizon, scope.agent, cursor, fetchFn);
    } catch (err: unknown) {
      // One account Horizon would not give up must not cost the others their turn; it is
      // read again next run from the same cursor.
      console.error(JSON.stringify({ ok: false, agent: scope.agent, error: String(err) }));
      continue;
    }
    for (const op of ops) rows.push(...toAgentRows(op, scope, env.NETWORK));
    moved.push({
      network: env.NETWORK,
      agent: scope.agent,
      cursor: ops.length > 0 ? ops[ops.length - 1].paging_token : cursor,
      updated_at: new Date(nowMs).toISOString(),
    });
  }

  await upsert(env, "chain_events", rows, "network,id");
  await upsert(env, "chain_agent_cursor", moved, "network,agent", false);
  return { agents: due.length, rows: rows.length };
}

/** How far the indexer has got: when it last wrote, and the chain head it saw then. */
export async function status(env: Env): Promise<{ updatedAt: string | null; lastLedger: number | null }> {
  const res = await db(env, `chain_cursor?network=eq.${env.NETWORK}&select=updated_at,last_ledger`);
  const rows = (await res.json()) as { updated_at: string | null; last_ledger: number | null }[];
  return { updatedAt: rows[0]?.updated_at ?? null, lastLedger: rows[0]?.last_ledger ?? null };
}

export default {
  // This worker has no public URL (wrangler.jsonc): the only caller is the app worker, through
  // its service binding, asking whether the cron is still writing (web/src/lib/watchdog.ts).
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/status") {
      return new Response("Not found", { status: 404 });
    }
    try {
      return Response.json(await status(env), { headers: { "cache-control": "no-store" } });
    } catch (err: unknown) {
      console.error(JSON.stringify({ ok: false, status: "unreadable", error: String(err) }));
      return Response.json({ error: "unavailable" }, { status: 503 });
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    // Log, then rethrow: a failed run must show as a failed cron invocation, not a quiet one.
    ctx.waitUntil(
      // Events first, then what the agents did from their own accounts: the second reads the
      // `session` rows the first has just stored.
      run(env)
        .then(async (events) => ({ ...events, ...(await runAgents(env)) }))
        .then(
        (r) => console.log(JSON.stringify({ ok: true, network: env.NETWORK, ...r })),
        (err: unknown) => {
          console.error(JSON.stringify({ ok: false, network: env.NETWORK, error: String(err) }));
          throw err;
        },
      ),
    );
  },
} satisfies ExportedHandler<Env>;
