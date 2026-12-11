// The relay's daily fee budget as a Durable Object: one instance, so every worker instance
// charges the same counters. The accounting is src/lib/relayBudget.ts; this is only the
// storage and the wire format between the worker and the object.
//
// The same object keeps the watchdog's notes (src/lib/watchdog.ts): what the last run saw, so
// the operator is told about a change and not about a state. It is the one piece of storage
// this worker has, and the notes are a few hundred bytes under their own key prefix.
import { budgetDay, budgetKey, isLane, releaseIn, reserveIn, type FeeBudget } from "../src/lib/relayBudget";
import { isNoteKey, type NoteStore } from "../src/lib/watchdog";

interface DurableObjectStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

interface DurableObjectState {
  storage: DurableObjectStorage;
}

export interface BudgetNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init: RequestInit): Promise<Response> };
}

interface Wire {
  op?: "reserve" | "release" | "note-get" | "note-put";
  stroops?: string;
  limit?: string;
  lane?: string;
  /** a watchdog note's key and, on note-put, its value */
  key?: string;
  value?: string;
}

/** The longest note the object stores: the watchdog's state is a handful of short entries. */
const MAX_NOTE_BYTES = 8 * 1024;

export class RelayBudget {
  private readonly state: DurableObjectState;
  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(req: Request): Promise<Response> {
    const { op, stroops, limit, lane, key: noteKey, value } = (await req.json()) as Wire;
    const store = { get: (k: string) => this.state.storage.get<string>(k), put: (k: string, v: string) => this.state.storage.put(k, v) };
    // Notes live under `watch:` and nowhere else: a note key can never name a day's counter.
    if (op === "note-get" || op === "note-put") {
      if (!isNoteKey(noteKey)) return Response.json({ ok: false });
      if (op === "note-get") return Response.json({ ok: true, value: (await store.get(noteKey)) ?? null });
      if (typeof value !== "string" || value.length > MAX_NOTE_BYTES) return Response.json({ ok: false });
      await store.put(noteKey, value);
      return Response.json({ ok: true });
    }
    // Only the worker can reach this object, but a lane becomes a storage key: one that does
    // not look like a lane is refused rather than written.
    if (lane !== undefined && !isLane(lane)) return Response.json({ ok: false });
    if (stroops === undefined) return Response.json({ ok: false });
    const key = budgetKey(budgetDay(Date.now()), lane);
    if (op === "release") {
      await releaseIn(store, key, BigInt(stroops));
      return Response.json({ ok: true });
    }
    if (limit === undefined) return Response.json({ ok: false });
    return Response.json({ ok: await reserveIn(store, key, BigInt(stroops), BigInt(limit)) });
  }
}

/** The watchdog's notes, kept in the same `relay` instance. A read that fails is an empty
 *  note (the watchdog then starts from "nothing seen yet"); a write that fails throws, so the
 *  run shows as failed instead of silently forgetting what it told the operator. */
export function durableNotes(ns: BudgetNamespace): NoteStore {
  const stub = ns.get(ns.idFromName("relay"));
  const call = async (wire: Wire): Promise<{ ok?: boolean; value?: string | null }> => {
    const res = await stub.fetch("https://relay-budget/note", { method: "POST", body: JSON.stringify(wire) });
    return (await res.json()) as { ok?: boolean; value?: string | null };
  };
  return {
    async get(key) {
      try {
        return (await call({ op: "note-get", key })).value ?? undefined;
      } catch {
        return undefined;
      }
    },
    async put(key, value) {
      if (!(await call({ op: "note-put", key, value })).ok) throw new Error("the note was not stored");
    },
  };
}

/** The budget the relay sees, backed by the single `relay` instance of the object. A failed
 *  call to the object counts as a refusal: an unreachable budget is no budget. */
export function durableBudget(ns: BudgetNamespace): FeeBudget {
  const stub = ns.get(ns.idFromName("relay"));
  const call = async (wire: Wire): Promise<boolean> => {
    const res = await stub.fetch("https://relay-budget/charge", { method: "POST", body: JSON.stringify(wire) });
    return ((await res.json()) as { ok?: boolean }).ok === true;
  };
  return {
    async reserve(stroops, limit, lane) {
      try {
        return await call({ op: "reserve", stroops: stroops.toString(), limit: limit.toString(), ...(lane ? { lane } : {}) });
      } catch (e) {
        console.error("[relay] budget unreachable:", e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    async release(stroops, lane) {
      try {
        await call({ op: "release", stroops: stroops.toString(), ...(lane ? { lane } : {}) });
      } catch (e) {
        // The charge stays booked: the day ends a little early, which is the safe direction.
        console.error("[relay] could not release a charge:", e instanceof Error ? e.message : String(e));
      }
    },
  };
}
