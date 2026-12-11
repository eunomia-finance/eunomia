// What the agents did with their task money, and what the treasuries refused.
//
// The treasury's own events end where the float begins: the contract publishes `paid` when it
// hands an agent its task money and nothing after that, because what follows is not a
// treasury call — the agent pays a service from its own account and returns the rest with a
// plain token transfer. And a payment the contract refuses publishes nothing at all: a failed
// transaction has no events. So the two things the product is for — an agent buying
// something, and a rule saying no — were both invisible to an indexer that only read events.
// Repeat use was undercounted for the same reason: a float taken on Monday and spent on
// Tuesday is one treasury payment and two days of use.
//
// Horizon has both. Every operation an agent's account took part in is listed there, failed
// ones included, with the token movements inside a contract call. This module turns those
// into rows of the same table the events go to:
//
//   spent    the agent paid somebody (a service) from its own account
//   swept    the agent returned unspent money to its treasury
//   refused  the agent called the treasury's `pay` and the transaction failed
//
// Which accounts are agents comes from the chain too: the `session` event a treasury
// publishes when its owner authorises one (v5 publishes it for every budget).
//
// No I/O in the mapping, so the shapes are pinned by tests.
import { scValToNative, xdr } from "@stellar/stellar-base";
import type { EventRow } from "./decode";

/** Circle's USDC on Stellar. Issuer and all: anyone can issue an asset called USDC. */
export const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

/** One asset movement inside a contract call, as Horizon reports it. */
export interface BalanceChange {
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  type?: string;
  from?: string;
  to?: string;
  amount?: string;
}

/** A record of Horizon's /operations, reduced to what is read here. A classic payment carries
 *  its asset and parties on the record itself; a contract call carries its token movements
 *  in `asset_balance_changes` and what was called in `parameters` (contract, function, args). */
export interface HorizonOp extends BalanceChange {
  id: string;
  paging_token: string;
  type: string;
  transaction_successful?: boolean;
  created_at: string;
  transaction_hash: string;
  asset_balance_changes?: BalanceChange[] | null;
  parameters?: { type: string; value: string }[] | null;
}

/** An agent and the treasuries that authorised it, oldest first. */
export interface AgentScope {
  agent: string;
  treasuries: { id: string; since: string }[];
}

/** A row of `chain_events` for something an agent did: which agent, and in what it paid. */
export interface AgentRow extends EventRow {
  agent: string;
  asset: "XLM" | "USDC" | null;
}

/** The ledger an operation's paging token points at (a TOID: the ledger is its high 32 bits). */
export function ledgerOf(pagingToken: string): number {
  return /^\d+$/.test(pagingToken) ? Number(BigInt(pagingToken) >> 32n) : 0;
}

/** Horizon's "0.0070000" as raw token units (7 decimals), the unit every other row uses. */
export function toRaw(amount: string | undefined): string | null {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount ?? "");
  if (!m) return null;
  const raw = BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
  return raw > 0n ? raw.toString() : null;
}

const assetOf = (c: BalanceChange): "XLM" | "USDC" | null =>
  c.asset_type === "native" ? "XLM" : c.asset_code === "USDC" && c.asset_issuer === USDC_ISSUER ? "USDC" : null;

/** The treasury an agent was working for at `at`: the latest one that had authorised it by
 *  then, or its first when the time is before any (clock skew between the two sources). */
export function treasuryAt(scope: AgentScope, at: string): string | null {
  let found: string | null = scope.treasuries[0]?.id ?? null;
  for (const t of scope.treasuries) if (t.since <= at) found = t.id;
  return found;
}

const decoded = (p: { value: string } | undefined): unknown => {
  try {
    return p ? scValToNative(xdr.ScVal.fromXDR(p.value, "base64")) : undefined;
  } catch {
    return undefined;
  }
};

/** A failed call of `pay` on one of the agent's treasuries, or null. The payee and amount are
 *  read off the end of the arguments, which is the same in v4 `pay(task, to, amount)` and v5
 *  `pay(agent, task, to, amount)`. */
function refusal(op: HorizonOp, scope: AgentScope): { treasury: string; to: string | null; amount: string | null } | null {
  const p = op.parameters ?? [];
  if (op.type !== "invoke_host_function" || op.transaction_successful !== false || p.length < 3) return null;
  const treasury = String(decoded(p[0]) ?? "");
  if (!scope.treasuries.some((t) => t.id === treasury) || decoded(p[1]) !== "pay") return null;
  const amount = decoded(p[p.length - 1]);
  const to = decoded(p[p.length - 2]);
  return {
    treasury,
    to: typeof to === "string" ? to : null,
    amount: typeof amount === "bigint" && amount > 0n ? amount.toString() : null,
  };
}

/** The rows one operation of an agent's account stands for. Pure. What the agent received is
 *  left out — the treasury's `paid` event is the record of that, and it would be counted twice. */
export function toAgentRows(op: HorizonOp, scope: AgentScope, network: string): AgentRow[] {
  const base = {
    network,
    ledger: ledgerOf(op.paging_token),
    closed_at: op.created_at,
    tx_hash: op.transaction_hash,
    agent: scope.agent,
  };

  const refused = refusal(op, scope);
  if (refused) {
    return [{ ...base, id: `rf-${op.id}`, contract_id: refused.treasury, kind: "refused", counterparty: refused.to, amount: refused.amount, asset: null }];
  }
  if (op.transaction_successful === false) return [];

  const moves: BalanceChange[] =
    op.type === "invoke_host_function"
      ? (op.asset_balance_changes ?? []).filter((c) => c.type === "transfer")
      : op.type === "payment"
        ? [op]
        : [];
  const rows: AgentRow[] = [];
  moves.forEach((m, i) => {
    const asset = assetOf(m);
    const amount = toRaw(m.amount);
    if (m.from !== scope.agent || !m.to || m.to === scope.agent || !asset || !amount) return;
    const home = scope.treasuries.find((t) => t.id === m.to)?.id;
    const treasury = home ?? treasuryAt(scope, op.created_at);
    if (!treasury) return;
    rows.push({
      ...base,
      // the id the app gives the same movement (web/src/lib/agentSpending.ts)
      id: `ap-${op.id}-${i}`,
      contract_id: treasury,
      kind: home ? "swept" : "spent",
      counterparty: m.to,
      amount,
      asset,
    });
  });
  return rows;
}

/** A treasury's `session` rows as agent scopes: every agent with the treasuries that
 *  authorised it, oldest first. */
export function agentScopes(sessions: { contract_id: string; counterparty: string | null; closed_at: string }[]): AgentScope[] {
  const byAgent = new Map<string, AgentScope>();
  const ordered = [...sessions].sort((a, b) => (a.closed_at < b.closed_at ? -1 : a.closed_at > b.closed_at ? 1 : 0));
  for (const s of ordered) {
    if (!s.counterparty) continue;
    const scope = byAgent.get(s.counterparty) ?? { agent: s.counterparty, treasuries: [] };
    if (!scope.treasuries.some((t) => t.id === s.contract_id)) scope.treasuries.push({ id: s.contract_id, since: s.closed_at });
    byAgent.set(s.counterparty, scope);
  }
  return [...byAgent.values()];
}

/** Which agents to read this run: the ones read longest ago first (never-read before all),
 *  at most `limit` — each one is a request to Horizon, and a run has a budget of those. */
export function dueAgents(scopes: AgentScope[], cursors: Map<string, { updated_at: string }>, limit: number): AgentScope[] {
  const last = (s: AgentScope) => cursors.get(s.agent)?.updated_at ?? "";
  return [...scopes].sort((a, b) => (last(a) < last(b) ? -1 : last(a) > last(b) ? 1 : 0)).slice(0, limit);
}

/** One page of an agent account's operations after `cursor`, oldest first, failed included.
 *  An account that does not exist (never funded) has none. */
export async function fetchAgentOps(
  horizon: string,
  agent: string,
  cursor: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<HorizonOp[]> {
  const url = `${horizon}/accounts/${agent}/operations?order=asc&limit=200&include_failed=true${cursor ? `&cursor=${cursor}` : ""}`;
  const res = await fetchFn(url);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`horizon ${res.status} reading an agent's operations`);
  const body = (await res.json()) as { _embedded?: { records?: HorizonOp[] } };
  return body._embedded?.records ?? [];
}
