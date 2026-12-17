// Exception requests this agent filed, so `pay` can close the one it just satisfied and
// `check_exception` can name requests without a chain scan. The chain (the agent account's
// data entries) stays the source of truth; this is a bookmark list.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface ExceptionRecord {
  /** `<treasury8>.<ts36>` — the data-entry name without the `eunomia.x.` prefix */
  id: string;
  to: string;
  /** stroops, decimal string */
  amount: string;
  taskId: string;
  reasonCodes: number[];
  /** unix seconds */
  requestedAt: number;
  txHash: string;
}

export interface ExceptionStore {
  load(treasuryId: string): ExceptionRecord[];
  save(treasuryId: string, records: ExceptionRecord[]): void;
}

export function memoryExceptionStore(): ExceptionStore {
  const m = new Map<string, ExceptionRecord[]>();
  return {
    load: (id) => [...(m.get(id) ?? [])],
    save: (id, r) => void m.set(id, [...r]),
  };
}

export function fileExceptionStore(dir: string): ExceptionStore {
  const file = (id: string) => join(dir, `${id}.exceptions.json`);
  return {
    load(id) {
      try {
        if (!existsSync(file(id))) return [];
        const parsed: unknown = JSON.parse(readFileSync(file(id), "utf8"));
        return Array.isArray(parsed)
          ? (parsed as ExceptionRecord[]).filter((r) => r && typeof r.id === "string")
          : [];
      } catch {
        return [];
      }
    },
    save(id, records) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(id), JSON.stringify(records, null, 2));
    },
  };
}

/** A payment a v5 treasury recorded and is holding for its owner's approval. The chain is the
 *  truth about whether it still waits; this remembers what was asked and in which ledger, so
 *  the answer can be looked up after the hold itself is gone. */
export interface HoldRecord {
  /** the treasury's hold id, decimal string */
  id: string;
  to: string;
  /** stroops, decimal string */
  amount: string;
  taskId: string;
  /** the transaction that opened it */
  txHash: string;
  ledger: number;
  /** unix seconds */
  at: number;
}

export interface HoldStore {
  load(treasuryId: string): HoldRecord[];
  add(treasuryId: string, record: HoldRecord): void;
}

export function memoryHoldStore(): HoldStore {
  const m = new Map<string, HoldRecord[]>();
  return {
    load: (id) => [...(m.get(id) ?? [])],
    add: (id, r) => void m.set(id, [...(m.get(id) ?? []).filter((x) => x.id !== r.id), r]),
  };
}

/** Kept short: a hold lasts seven days, so old records answer nothing. */
const HOLD_RECORDS_KEPT = 50;

export function fileHoldStore(dir: string): HoldStore {
  const file = (id: string) => join(dir, `${id}.holds.json`);
  const load = (id: string): HoldRecord[] => {
    try {
      if (!existsSync(file(id))) return [];
      const parsed: unknown = JSON.parse(readFileSync(file(id), "utf8"));
      return Array.isArray(parsed) ? (parsed as HoldRecord[]).filter((r) => r && typeof r.id === "string") : [];
    } catch {
      return [];
    }
  };
  return {
    load,
    add(id, record) {
      mkdirSync(dir, { recursive: true });
      const rest = load(id).filter((x) => x.id !== record.id);
      writeFileSync(file(id), JSON.stringify([...rest, record].slice(-HOLD_RECORDS_KEPT), null, 2));
    },
  };
}

/** What the agent bought through call_service — the part of "what did it spend on" the chain
 *  cannot answer: a float payment on-chain names only the address paid, never the service. */
export interface PurchaseRecord {
  /** unix seconds */
  at: number;
  /** catalog id when the call came from find_services, else null */
  service: string | null;
  url: string;
  /** stroops, decimal string */
  amount: string;
  payTo: string;
  txHash: string | null;
  /** HTTP status of the paid request */
  status: number;
}

export interface PurchaseLog {
  load(treasuryId: string): PurchaseRecord[];
  append(treasuryId: string, record: PurchaseRecord): void;
}

export function memoryPurchaseLog(): PurchaseLog {
  const m = new Map<string, PurchaseRecord[]>();
  return {
    load: (id) => [...(m.get(id) ?? [])],
    append: (id, r) => void m.set(id, [...(m.get(id) ?? []), r]),
  };
}

export function filePurchaseLog(dir: string): PurchaseLog {
  const file = (id: string) => join(dir, `${id}.purchases.json`);
  const load = (id: string): PurchaseRecord[] => {
    try {
      if (!existsSync(file(id))) return [];
      const parsed: unknown = JSON.parse(readFileSync(file(id), "utf8"));
      return Array.isArray(parsed) ? (parsed as PurchaseRecord[]) : [];
    } catch {
      return [];
    }
  };
  return {
    load,
    append(id, record) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(id), JSON.stringify([...load(id), record], null, 2));
    },
  };
}

/** Where a real-world purchase stands, as far as this machine has seen it:
 *    invoiced   the seller's invoice exists; the bridge order does not yet
 *    ordered    both exist and agree; nothing has been signed
 *    paying     a payment was signed and handed to the network; its answer is not in
 *    paid       the payment is on the ledger; the bridge and the seller do the rest
 *    delivered  the seller delivered
 *    failed     it ended without delivery — `ended` says why
 *    expired    it ran out of time before anything was paid */
export type ItemOrderState = "invoiced" | "ordered" | "paying" | "paid" | "delivered" | "failed" | "expired";

export const ITEM_ORDER_OPEN: readonly ItemOrderState[] = ["invoiced", "ordered", "paying", "paid"];

/** One purchase from a seller that is paid on another chain: one invoice, one bridge order,
 *  at most one payment. It is written down before each step that could cost money, so a
 *  second attempt — the model retrying, the process restarting — picks this purchase up
 *  where it stands instead of paying for it again.
 *
 *  `invoice.accessToken` reads the order back at the seller, code included. It is a secret
 *  of the same kind as the agent's key and is never returned by a tool. */
export interface ItemOrder {
  /** our own id; the bridge order is created under it */
  id: string;
  /** what makes two calls the same purchase: product, denomination, recipient */
  key: string;
  /** unix seconds */
  at: number;
  state: ItemOrderState;
  item: {
    seller: string;
    productId: string;
    name: string;
    denomination: string;
    currency: string;
    /** the number or account a top-up goes to; null for a code */
    recipient: string | null;
  };
  invoice?: {
    id: string;
    accessToken: string;
    /** where on Base the seller is paid */
    address: string;
    /** six-decimal units, decimal string */
    units: string;
    /** unix seconds */
    expiresAt: number;
  };
  bridge?: {
    id: string;
    /** the bridge's Stellar address */
    receiver: string;
    memo: string;
    /** what leaves Stellar, in stroops, decimal string */
    sourceAmount: string;
    /** unix seconds */
    expiresAt: number;
  };
  /** the last payment signed for this purchase */
  payment?: {
    txHash: string;
    /** unix second after which the network can no longer include it */
    validUntil: number;
    ledger?: number;
  };
  /** why it ended (failed, expired), or why the last attempt to pay did not go out */
  ended?: string;
  /** unix seconds */
  deliveredAt?: number;
}

export interface ItemOrderStore {
  load(treasuryId: string): ItemOrder[];
  /** insert, or replace the record with the same id */
  put(treasuryId: string, order: ItemOrder): void;
}

export function memoryItemOrderStore(): ItemOrderStore {
  const m = new Map<string, ItemOrder[]>();
  return {
    load: (id) => (m.get(id) ?? []).map((o) => structuredClone(o)),
    put: (id, o) => void m.set(id, [...(m.get(id) ?? []).filter((x) => x.id !== o.id), structuredClone(o)]),
  };
}

/** Finished purchases kept for reference; one still in flight is never dropped. */
const ITEM_ORDERS_KEPT = 50;

/** `<treasury>.orders.json`, owner-only: it holds the access tokens of the orders in it. */
export function fileItemOrderStore(dir: string): ItemOrderStore {
  const file = (id: string) => join(dir, `${id}.orders.json`);
  const load = (id: string): ItemOrder[] => {
    if (!existsSync(file(id))) return [];
    // Unlike the bookmark lists above, an unreadable file is not "no purchases": answering
    // so would let a purchase in flight be started, and paid for, a second time.
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file(id), "utf8"));
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`the purchase record ${file(id)} cannot be read — nothing is bought until it is repaired or moved aside, because a purchase in it may already be paid`);
    }
    return (parsed as ItemOrder[]).filter((o) => o && typeof o.id === "string");
  };
  return {
    load,
    put(id, order) {
      mkdirSync(dir, { recursive: true });
      const rest = load(id).filter((x) => x.id !== order.id);
      const open = rest.filter((o) => ITEM_ORDER_OPEN.includes(o.state));
      const done = rest.filter((o) => !ITEM_ORDER_OPEN.includes(o.state)).slice(-ITEM_ORDERS_KEPT);
      const next = [...done, ...open, order].sort((a, b) => a.at - b.at);
      writeFileSync(file(id), JSON.stringify(next, null, 2), { mode: 0o600 });
      chmodSync(file(id), 0o600);
    },
  };
}
