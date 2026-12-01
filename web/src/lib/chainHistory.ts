// What the chain indexer kept of one treasury's events.
//
// The RPC forgets an event once it is older than its retention window — a few days at best —
// and the app's own ledger of them lives in the browser it was read in. So an owner who opened
// their treasury on a second device, or in a browser that had been cleared, was shown "places
// it may pay: 0" for a treasury with three approved payees, and "4 · now: ask it for something"
// under a ledger of things the agent had already bought. Both are derived from `payee_add` and
// `paid` events, and both events were simply out of reach.
//
// The indexer (workers/chain-indexer) has read every treasury event from mainnet into
// `chain_events` since the cutover. Its rows carry the RPC's own event id, so merging them into
// the device ledger is the same union-by-id a fresh RPC scan goes through — nothing is counted
// twice when both have the event.
import { paidLabel, formatEvent, type FeedEvent } from "./events";
import { supabase, supabaseConfigured } from "./supabase";

/** The network name the indexer writes its rows under (workers/chain-indexer/wrangler.jsonc). */
export const INDEXER_NETWORK = "mainnet";

/** The kinds the device ledger derives something from: what was paid, and who may be paid. */
const KINDS = ["paid", "payee_add", "payee_rm"] as const;

export interface ChainEventRow {
  id: string;
  kind: string;
  closed_at: string;
  tx_hash: string;
  contract_id: string;
  counterparty: string | null;
  /** raw token units, 7 decimals */
  amount: number | string | null;
}

/** An indexer row as the feed event the RPC scan would have produced for it (pure, testable).
 *  null for a kind the ledger has no use for, or a row too incomplete to stand for one. */
export function chainRowToFeedEvent(row: ChainEventRow): FeedEvent | null {
  if (!row.id || !row.closed_at || !row.counterparty) return null;
  const at = new Date(row.closed_at);
  if (Number.isNaN(at.getTime())) return null;
  const base = { id: row.id, txHash: row.tx_hash ?? "", at: at.toISOString(), treasuryId: row.contract_id };
  if (row.kind === "paid") {
    const raw = Number(row.amount);
    if (row.amount == null || !Number.isFinite(raw)) return null;
    return { ...base, kind: "paid", label: paidLabel(row.counterparty, raw), amountXlm: raw / 1e7 };
  }
  if (row.kind === "payee_add" || row.kind === "payee_rm") {
    return { ...base, ...formatEvent([row.kind], row.counterparty), payee: row.counterparty };
  }
  return null;
}

/** Every payment and payee change the indexer holds for one treasury, oldest first. Empty when
 *  the log is not configured or cannot be read: the RPC scan still runs, as it always did. */
export async function fetchChainHistory(treasuryId: string): Promise<FeedEvent[]> {
  if (!supabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from("chain_events")
      .select("id,kind,closed_at,tx_hash,contract_id,counterparty,amount")
      .eq("network", INDEXER_NETWORK)
      .eq("contract_id", treasuryId)
      .in("kind", KINDS as unknown as string[])
      .order("closed_at", { ascending: true })
      .limit(1000);
    if (error || !data) return [];
    return (data as ChainEventRow[]).map(chainRowToFeedEvent).filter((e): e is FeedEvent => e !== null);
  } catch {
    return [];
  }
}
