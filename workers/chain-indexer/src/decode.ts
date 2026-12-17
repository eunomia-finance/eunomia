// Pure mapping from a Stellar RPC event to the rows the indexer stores. No I/O here, so the
// shapes the treasury and registry contracts publish are pinned by tests, not by hope.
import { scValToNative, xdr } from "@stellar/stellar-base";

/** The subset of an RPC `getEvents` entry the indexer reads. */
export interface RpcEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  contractId: string;
  topic: string[]; // base64 XDR ScVal
  value: string; // base64 XDR ScVal
}

export interface EventRow {
  id: string;
  network: string;
  ledger: number;
  closed_at: string;
  tx_hash: string;
  contract_id: string;
  kind: string;
  counterparty: string | null;
  amount: string | null;
  /** v5 only, and absent on every other row: the agent a `held` or a v5 `paid` names in its
   *  topics. Kept so a team treasury's agents can be told apart. */
  agent?: string | null;
  /** v5 only: the id of the held payment a `held`, `approved` or `declined` is about, so the
   *  question and its answer can be paired long after the RPC has forgotten both. */
  ref?: string | null;
}

/** Whether a row carries what only a v5 treasury publishes. Such rows are stored in a request
 *  of their own (index.ts): a bulk insert needs every row to have the same columns, and the
 *  `ref` column arrives with migration 0010 — until a v5 treasury exists no row has it, so the
 *  indexer runs unchanged whether or not that migration has been applied. */
export const hasV5Fields = (row: EventRow): boolean => row.agent !== undefined || row.ref !== undefined;

export interface Registration {
  network: string;
  treasury_id: string;
  owner: string;
  registered_at: string;
}

/** Treasury event topics the indexer keeps (contracts/treasury/src/lib.rs `publish` calls). */
export const TREASURY_KINDS = [
  "paid",
  "session",
  "revoked",
  "withdrawn",
  "limits",
  "escrowed",
  "released",
  "refunded",
  "cancelled",
  "payee_add",
  "payee_rm",
  "paused",
  "agent",
  // v4
  "deposit",
  "monthly",
  "payee_cap",
  "budget",
  // v5: a payment held for approval, released, declined. Twenty kinds is every topic slot
  // one getEvents request has (index.ts `filters`); the next one needs a second request.
  "held",
  "approved",
  "declined",
] as const;

const decode = (b64: string): unknown => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));

export const symbolTopic = (name: string): string => xdr.ScVal.scvSymbol(name).toXDR("base64");

const str = (v: unknown): string | null => (v === undefined || v === null ? null : String(v));

/** The registry's `regd` event: topics (regd, owner), value treasury. Null for anything else. */
export function toRegistration(e: RpcEvent, network: string): Registration | null {
  const topics = e.topic.map(decode);
  if (String(topics[0]) !== "regd") return null;
  return {
    network,
    treasury_id: String(decode(e.value)),
    owner: String(topics[1]),
    registered_at: e.ledgerClosedAt,
  };
}

/** A treasury event as a stored row. Payloads are tuples whose first element is the address
 *  the event is about and, where present, the second is the amount — except `session`
 *  (agent, valid_until, limit) and `limits` (daily, per_task), and the v4 events, which put
 *  their address in the second topic: `deposit` (from) -> amount, `payee_cap` (payee) -> cap,
 *  `budget` (agent) -> (valid_until, limit, payees), and `monthly` -> limit. The v5 events
 *  fit the general rule: `held` (id, agent) -> (payee, amount, new_payee), `approved` (id) ->
 *  (by, add_payee), `declined` (id) -> by; v5's `paid` adds the agent as a third topic and
 *  keeps its value. */
export function toEventRow(e: RpcEvent, network: string): EventRow {
  const kind = String(decode(e.topic[0]));
  const value = decode(e.value);
  const tuple = Array.isArray(value) ? value : [value];
  let counterparty: string | null = null;
  let amount: string | null = null;
  // What v5 says in its topics and v4 never did. `topic` reads one, or null when it is absent
  // or not what the event should carry there.
  const topic = (i: number): unknown => (e.topic[i] ? decode(e.topic[i]) : null);
  const idTopic = (i: number): string | null => {
    const v = topic(i);
    return typeof v === "bigint" || typeof v === "number" ? String(v) : null;
  };
  const addressTopic = (i: number): string | null => {
    const v = topic(i);
    return typeof v === "string" && /^[GC][A-Z2-7]{55}$/.test(v) ? v : null;
  };
  let v5: { agent: string | null; ref: string | null } | null = null;
  switch (kind) {
    case "held":
      // (held, id, agent) -> (payee, amount, new_payee)
      counterparty = str(tuple[0]);
      amount = typeof tuple[1] === "bigint" || typeof tuple[1] === "number" ? String(tuple[1]) : null;
      v5 = { agent: addressTopic(2), ref: idTopic(1) };
      break;
    case "approved":
    case "declined":
      // (approved, id) -> (by, add_payee) · (declined, id) -> by
      counterparty = str(tuple[0]);
      v5 = { agent: null, ref: idTopic(1) };
      break;
    case "paid": {
      // v4: (paid, task) -> (payee, amount). v5 adds the agent as a third topic.
      counterparty = str(tuple[0]);
      amount = typeof tuple[1] === "bigint" || typeof tuple[1] === "number" ? String(tuple[1]) : null;
      const agent = addressTopic(2);
      if (agent) v5 = { agent, ref: null };
      break;
    }
    case "session":
      counterparty = str(tuple[0]);
      amount = str(tuple[2]);
      break;
    case "limits":
      amount = str(tuple[0]); // daily limit
      break;
    case "monthly":
      amount = str(tuple[0]);
      break;
    case "deposit":
    case "payee_cap":
      counterparty = e.topic[1] ? str(decode(e.topic[1])) : null;
      amount = str(tuple[0]);
      break;
    case "budget":
      counterparty = e.topic[1] ? str(decode(e.topic[1])) : null;
      amount = str(tuple[1]); // the budget's cap
      break;
    case "paused":
      break;
    case "revoked":
      // v5 names the agent whose budget was taken away; v4 (one Leash) and v5's
      // revoke-everything carry nothing.
      counterparty = typeof tuple[0] === "string" ? tuple[0] : null;
      break;
    default:
      counterparty = str(tuple[0]);
      amount = typeof tuple[1] === "bigint" || typeof tuple[1] === "number" ? String(tuple[1]) : null;
  }
  return {
    id: e.id,
    network,
    ledger: e.ledger,
    closed_at: e.ledgerClosedAt,
    tx_hash: e.txHash,
    contract_id: e.contractId,
    kind,
    counterparty,
    amount,
    ...(v5 ?? {}),
  };
}
