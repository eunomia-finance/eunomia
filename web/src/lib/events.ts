// Real-time contract event synchronisation (Level 2). Soroban has no push stream, so
// we cursor-poll the RPC's getEvents for the contracts a view follows and surface them as
// a live activity feed.
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { tx } from "./i18n";

export interface FeedEvent {
  id: string;
  kind: string; // topic symbol: paid / attested / escrowed / payee_add / paused / …
  label: string; // human summary
  txHash: string;
  at: string; // ISO timestamp (ledgerClosedAt)
  amountXlm?: number; // for `paid` events — the XLM amount, used by analytics
  treasuryId?: string; // emitting contract (or the activity row's treasury) — per-treasury filters
  payee?: string; // for payee_add / payee_rm — the whitelisted/removed address
  // v5 — a payment held for approval and what became of it. Read from the event itself, so a
  // screen can pair a `held` with its `approved` or `declined` without parsing a sentence.
  holdId?: string; // held / approved / declined — the hold's id
  agent?: string; // held, budget, a v5 paid, a v5 revoked — the agent the event is about
  to?: string; // held — where the payment would go; paid — where it went
  by?: string; // approved / declined — who answered: the owner, the approver, or the asking agent
  newPayee?: boolean; // held — the address was not an approved payee
  addPayee?: boolean; // approved — the address was approved along with the payment
}

const short = (s: unknown) => {
  const a = String(s);
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
};
const xlm = (v: unknown) => (Number(v) / 1e7).toLocaleString(undefined, { maximumFractionDigits: 4 });
// 32-byte big-endian field element (e.g. periodId) -> its integer value.
export const bytesToInt = (b: unknown): string => {
  if (b instanceof Uint8Array) {
    let n = 0n;
    for (const x of b) n = (n << 8n) | BigInt(x);
    return n.toString();
  }
  return String(b ?? "");
};

/** The sentence for a `paid` event. The task id is optional: the indexer's rows do not carry
 *  one, and a payment read back from there should not say "task undefined". */
export function paidLabel(to: unknown, rawAmount: unknown, task?: unknown): string {
  const base = `Agent paid ${xlm(rawAmount)} XLM to ${short(to)}`;
  return task == null ? base : `${base} · task ${task}`;
}

/** Pure formatter: decoded topic symbols + data -> a human label. Testable in isolation. */
export function formatEvent(topics: unknown[], data: unknown): { kind: string; label: string } {
  const kind = String(topics[0] ?? "event");
  const d = data as unknown[];
  switch (kind) {
    case "paid":
      return { kind, label: paidLabel(d?.[0], d?.[1], topics[1]) };
    case "attested":
      return { kind, label: tx(`ZK compliance attested · period ${bytesToInt(d?.[1])}`, `ZK uyumluluk kanıtlandı · dönem ${bytesToInt(d?.[1])}`) };
    case "escrowed":
      return { kind, label: tx(
          `Escrow #${topics[1]} opened · ${xlm(d?.[1])} XLM for ${short(d?.[0])}`,
          `Emanet #${topics[1]} açıldı · ${xlm(d?.[1])} XLM · ${short(d?.[0])} için`,
        ) };
    case "released":
      return { kind, label: tx(`Escrow #${topics[1]} released to ${short(d?.[0])}`, `Emanet #${topics[1]} bırakıldı · ${short(d?.[0])}`) };
    case "refunded":
      return { kind, label: tx(`Escrow #${topics[1]} refunded`, `Emanet #${topics[1]} iade edildi`) };
    case "payee_add":
      return { kind, label: tx(`Payee approved: ${short(data)}`, `Alıcı onaylandı: ${short(data)}`) };
    case "payee_rm":
      return { kind, label: tx(`Payee removed: ${short(data)}`, `Alıcı kaldırıldı: ${short(data)}`) };
    case "paused":
      return { kind, label: data ? tx("Treasury paused", "Kasa durduruldu") : tx("Treasury resumed", "Kasa devam ediyor") };
    case "revoked":
      // v5 names the agent whose budget was taken away; v4's one Leash, and v5's
      // revoke-everything, carry nothing.
      return typeof data === "string"
        ? { kind, label: tx(`Budget revoked: ${short(data)}`, `Bütçe iptal edildi: ${short(data)}`) }
        : { kind, label: "Leash revoked" };
    case "budget":
      // (budget, agent) -> (valid_until, limit, payees): v4's task budget and v5's agent budget
      return { kind, label: tx(
          `Budget for ${short(topics[1])}: ${xlm(d?.[1])} XLM`,
          `${short(topics[1])} için bütçe: ${xlm(d?.[1])} XLM`,
        ) };
    case "held":
      // (held, id, agent) -> (to, amount, new_payee): asked for, not sent
      return { kind, label: tx(
          `Payment #${topics[1]} held for approval · ${xlm(d?.[1])} XLM to ${short(d?.[0])}${d?.[2] ? " · new payee" : ""}`,
          `Ödeme #${topics[1]} bekletildi · ${short(d?.[0])} adresine ${xlm(d?.[1])} XLM${d?.[2] ? " · yeni alıcı" : ""}`,
        ) };
    case "approved":
      // (approved, id) -> (by, add_payee); the `paid` for the same payment follows it
      return { kind, label: tx(
          `Held payment #${topics[1]} approved by ${short(d?.[0])}${d?.[1] ? " · payee approved too" : ""}`,
          `Bekleyen ödeme #${topics[1]} onaylandı · ${short(d?.[0])}${d?.[1] ? " · alıcı da onaylandı" : ""}`,
        ) };
    case "declined":
      // (declined, id) -> by
      return { kind, label: tx(
          `Held payment #${topics[1]} declined by ${short(data)}`,
          `Bekleyen ödeme #${topics[1]} reddedildi · ${short(data)}`,
        ) };
    case "approval": {
      // (approval,) -> (ask_enabled, ask_above, ask_new_payee)
      const above = d?.[0]
        ? Number(d?.[1]) > 0
          ? tx(`ask above ${xlm(d?.[1])} XLM`, `${xlm(d?.[1])} XLM üstünü sor`)
          : tx("ask for every payment", "her ödemeyi sor")
        : tx("no amount to ask above", "tutara göre sorma");
      const fresh = d?.[2] ? tx("ask about a new payee", "yeni alıcıyı sor") : tx("refuse a new payee", "yeni alıcıyı reddet");
      return { kind, label: tx(`Approval rules: ${above} · ${fresh}`, `Onay kuralları: ${above} · ${fresh}`) };
    }
    case "approver":
      // (approver,) -> the address, or nothing when it was removed
      return typeof data === "string"
        ? { kind, label: tx(`Second approver: ${short(data)}`, `İkinci onaylayıcı: ${short(data)}`) }
        : { kind, label: tx("Second approver removed", "İkinci onaylayıcı kaldırıldı") };
    case "agent":
      return { kind, label: tx(`Root agent rotated to ${short(data)}`, `Kök ajan değişti: ${short(data)}`) };
    default:
      return { kind, label: kind };
  }
}

/** What a v5 event says beyond its sentence: which hold, which agent, who answered. Pure, and
 *  empty for every kind that has none of it — v4's events pass through untouched. */
export function holdFields(
  kind: string,
  topics: unknown[],
  data: unknown,
): Pick<FeedEvent, "holdId" | "agent" | "to" | "by" | "newPayee" | "addPayee"> {
  const d = data as unknown[];
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  switch (kind) {
    case "held":
      return { holdId: String(topics[1]), agent: str(topics[2]), to: str(d?.[0]), newPayee: Boolean(d?.[2]) };
    case "approved":
      return { holdId: String(topics[1]), by: str(d?.[0]), addPayee: Boolean(d?.[1]) };
    case "declined":
      return { holdId: String(topics[1]), by: str(data) };
    case "budget":
      return { agent: str(topics[1]) };
    case "paid": {
      // v5 adds the agent as a third topic; v4's `paid` has two. Where it went is the first
      // value in both, kept whole so a page can count the payments one payee has had.
      const to = str(d?.[0]);
      return { ...(topics.length > 2 ? { agent: str(topics[2]) } : {}), ...(to ? { to } : {}) };
    }
    case "revoked":
      return typeof data === "string" ? { agent: data } : {};
    default:
      return {};
  }
}

/** One page of getEvents, decoded into feed items, for the contracts named — plus either
 *  startLedger or a cursor. */
export async function fetchEventsPage(
  server: rpc.Server,
  o: { contractIds: string[]; startLedger?: number; cursor?: string; limit?: number },
): Promise<{ events: FeedEvent[]; cursor: string; latestLedger: number }> {
  // An empty filter would not mean "nothing": it would ask for every contract's events.
  if (o.contractIds.length === 0) throw new Error("fetchEventsPage: no contracts to watch.");
  const filters = [{ type: "contract" as const, contractIds: o.contractIds }];
  const res = await server.getEvents(
    o.cursor
      ? { cursor: o.cursor, filters, limit: o.limit }
      : { startLedger: o.startLedger ?? 0, filters, limit: o.limit },
  );

  const events = res.events.map((e): FeedEvent => {
    const topics = e.topic.map((t) => scValToNative(t));
    const data = scValToNative(e.value);
    const { kind, label } = formatEvent(topics, data);
    const d = data as unknown[];
    const amountXlm = kind === "paid" || kind === "held" ? Number(d?.[1]) / 1e7 : undefined;
    const payee = kind === "payee_add" || kind === "payee_rm" ? String(data) : undefined;
    return {
      id: e.id,
      kind,
      label,
      txHash: e.txHash,
      at: e.ledgerClosedAt,
      amountXlm,
      treasuryId: e.contractId?.toString(),
      payee,
      ...holdFields(kind, topics, data),
    };
  });
  return {
    events,
    cursor: (res as { cursor?: string }).cursor ?? "",
    latestLedger: (res as { latestLedger?: number }).latestLedger ?? 0,
  };
}

/** The ledger a getEvents paging cursor points at (the TOID's high 32 bits).
 *  Returns 0 when the cursor is empty/unparsable — callers then fall back to the
 *  maxPages guard, so a format change can never loop forever. */
export function cursorLedger(cursor: string): number {
  const toid = cursor.split("-")[0];
  if (!toid || !/^\d+$/.test(toid)) return 0;
  return Number(BigInt(toid) >> 32n);
}

/** Drop duplicate event ids, keeping each id's first occurrence. */
export function dedupeById(list: FeedEvent[]): FeedEvent[] {
  const seen = new Set<string>();
  return list.filter((e) => (seen.has(e.id) ? false : seen.add(e.id)));
}

/** Page from the fetcher's starting point all the way to the chain head. Termination is
 *  head-based (cursor ledger vs latestLedger), NOT events-length-based: an empty page can
 *  just be a quiet scan window, and the RPC returns a cursor even at head. The newest
 *  events are therefore never silently dropped; `truncated` reports the rare case where
 *  the maxPages guard tripped before reaching head (history incomplete at the OLD end
 *  of what was read — the caller should surface, not ignore, partial totals). */
export async function pageToHead(
  fetchPage: (
    cursor?: string,
  ) => Promise<{ events: FeedEvent[]; cursor: string; latestLedger: number }>,
  maxPages = 50,
): Promise<{ events: FeedEvent[]; cursor: string; truncated: boolean }> {
  let page = await fetchPage();
  let events = page.events;
  let pages = 1;
  const behindHead = () =>
    Boolean(page.cursor) && page.latestLedger > 0 && cursorLedger(page.cursor) <= page.latestLedger;
  while (pages < maxPages && behindHead()) {
    const before = cursorLedger(page.cursor);
    page = await fetchPage(page.cursor);
    events = [...events, ...page.events];
    pages++;
    // Head-stall: once the RPC has caught up to head it hands back an empty page whose
    // cursor no longer advances. Without this, `behindHead()` (cursor ledger == latest)
    // stays true and we spin to maxPages, reporting spurious truncation. Both conditions
    // are required — an empty page whose cursor DID advance is just a quiet scan window.
    if (page.events.length === 0 && cursorLedger(page.cursor) <= before) break;
  }
  // Only a real maxPages cut-off means history was left unread at the old end.
  return { events, cursor: page.cursor, truncated: pages >= maxPages && behindHead() };
}

/** getEvents from `startLedger` (or an incremental `cursor`) up to the chain head. */
export async function fetchAllEvents(
  server: rpc.Server,
  opts: { contractIds: string[]; startLedger?: number; cursor?: string },
): Promise<{ events: FeedEvent[]; cursor: string; truncated: boolean }> {
  return pageToHead((c) => {
    const cursor = c ?? opts.cursor;
    return fetchEventsPage(
      server,
      cursor
        ? { cursor, contractIds: opts.contractIds, limit: 1000 }
        : { startLedger: opts.startLedger, contractIds: opts.contractIds, limit: 1000 },
    );
  });
}
