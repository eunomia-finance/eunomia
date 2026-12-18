// The public usage page's numbers: what the chain indexer read off Stellar mainnet, shaped
// into one lane per treasury and one column per day (or week, or month, once the days no
// longer fit). Nothing here is counted by hand and nothing is estimated — a mark on the page
// is one row of `chain_events`, and it links to the transaction it was read from.
//
// Three kinds of row matter:
//   paid     money left a treasury under its rules (to an agent's float, or to a payee)
//   spent    an agent paid a service from its own account with task money
//   refused  an agent asked the treasury to pay and the contract said no, on the ledger
// The first two are payments. Repeat use — the thing the page is there to show — is a
// treasury with a payment on two or more distinct UTC days.
import { INDEXER_NETWORK } from "./chainHistory";
import { supabase, supabaseConfigured } from "./supabase";

export interface UsageRow {
  id: string;
  kind: string;
  closed_at: string;
  tx_hash: string;
  contract_id: string;
  /** the agent a `spent` or `refused` row is about; null on a treasury's own events */
  agent: string | null;
}

export type ColumnUnit = "day" | "week" | "month";

export interface UsageMark {
  kind: "payment" | "refusal";
  txHash: string;
  /** ms since the epoch */
  at: number;
  /** a payment made on a later day than the treasury's first: the treasury came back */
  later: boolean;
}

export interface UsageCell {
  payments: number;
  refusals: number;
  /** the marks to draw, capped (see `cellCap`); payments first, oldest first */
  marks: UsageMark[];
  /** how many marks the cap left out */
  more: number;
}

export interface UsageLane {
  treasuryId: string;
  /** first four and last four characters of the treasury's address */
  short: string;
  cells: UsageCell[];
  payments: number;
  refusals: number;
  /** distinct UTC days with a payment */
  days: number;
  /** paid on two or more days */
  returned: boolean;
  /** two or more agents each paid from their own account */
  team: boolean;
}

export interface UsageColumn {
  /** start of the day, the week (Monday) or the month, UTC, ms */
  start: number;
  payments: number;
  refusals: number;
}

export interface Usage {
  unit: ColumnUnit;
  columns: UsageColumn[];
  /** the most active treasuries: most days paid on first, then most payments */
  lanes: UsageLane[];
  /** the treasuries that did not fit, summed; null when every treasury has a lane */
  rest: { treasuries: number; cells: { payments: number; refusals: number }[] } | null;
  /** treasuries with at least one payment */
  treasuries: number;
  /** …of which paid on two or more days */
  returned: number;
  payments: number;
  refusals: number;
  /** the newest row read, ms; null when there is none */
  lastAt: number | null;
}

export const MAX_LANES = 12;
/** Days are columns while the activity spans this many days or fewer. */
export const MAX_DAY_COLUMNS = 14;
/** …then weeks, while it spans this many weeks or fewer; months after that. */
export const MAX_WEEK_COLUMNS = 12;
/** Marks drawn in one cell before the rest becomes "+N", so one busy day cannot make a row
 *  as tall as the page. */
export const CELL_CAP = 24;

const DAY_MS = 86_400_000;
const PAYMENT_KINDS = new Set(["paid", "spent"]);
const REFUSAL_KIND = "refused";

const dayStart = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;
/** The Monday that starts the UTC week `ms` falls in (1 January 1970 was a Thursday). */
const weekStart = (ms: number): number => {
  const day = Math.floor(ms / DAY_MS);
  return (day - ((day + 3) % 7)) * DAY_MS;
};
const monthStart = (ms: number): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};
const nextMonth = (ms: number): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

const START: Record<ColumnUnit, (ms: number) => number> = { day: dayStart, week: weekStart, month: monthStart };
const NEXT: Record<ColumnUnit, (ms: number) => number> = {
  day: (ms) => ms + DAY_MS,
  week: (ms) => ms + 7 * DAY_MS,
  month: nextMonth,
};

/** Days while they fit, then weeks, then months. */
export function columnUnit(firstMs: number, lastMs: number): ColumnUnit {
  const days = (dayStart(lastMs) - dayStart(firstMs)) / DAY_MS + 1;
  if (days <= MAX_DAY_COLUMNS) return "day";
  const weeks = (weekStart(lastMs) - weekStart(firstMs)) / (7 * DAY_MS) + 1;
  return weeks <= MAX_WEEK_COLUMNS ? "week" : "month";
}

export const shortId = (id: string): string => (id.length > 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id);

interface Seen {
  kind: "payment" | "refusal";
  at: number;
  txHash: string;
  treasury: string;
  spentBy: string | null;
}

/** Rows as the page's lanes, columns and totals (pure). Rows of other kinds, of no treasury or
 *  with a date that cannot be read are left out; a row seen twice is counted once. */
export function buildUsage(rows: UsageRow[], opts: { maxLanes?: number; cellCap?: number } = {}): Usage {
  const maxLanes = opts.maxLanes ?? MAX_LANES;
  const cellCap = opts.cellCap ?? CELL_CAP;

  const ids = new Set<string>();
  const seen: Seen[] = [];
  for (const r of rows) {
    const kind = PAYMENT_KINDS.has(r.kind) ? "payment" : r.kind === REFUSAL_KIND ? "refusal" : null;
    if (!kind || !r.contract_id || !r.id || ids.has(r.id)) continue;
    const at = Date.parse(r.closed_at);
    if (!Number.isFinite(at)) continue;
    ids.add(r.id);
    seen.push({ kind, at, txHash: r.tx_hash ?? "", treasury: r.contract_id, spentBy: r.kind === "spent" ? r.agent : null });
  }
  seen.sort((a, b) => a.at - b.at);

  if (seen.length === 0) {
    return { unit: "day", columns: [], lanes: [], rest: null, treasuries: 0, returned: 0, payments: 0, refusals: 0, lastAt: null };
  }

  const first = seen[0].at;
  const last = seen[seen.length - 1].at;
  const unit = columnUnit(first, last);
  const starts: number[] = [];
  for (let s = START[unit](first); s <= last; s = NEXT[unit](s)) starts.push(s);
  const columnOf = new Map(starts.map((s, i) => [s, i]));

  const byTreasury = new Map<string, Seen[]>();
  for (const s of seen) {
    const list = byTreasury.get(s.treasury);
    if (list) list.push(s);
    else byTreasury.set(s.treasury, [s]);
  }

  const all: UsageLane[] = [];
  for (const [treasuryId, list] of byTreasury) {
    const paidDays = new Set<number>();
    const agents = new Set<string>();
    for (const s of list) {
      if (s.kind !== "payment") continue;
      paidDays.add(dayStart(s.at));
      if (s.spentBy) agents.add(s.spentBy);
    }
    const firstDay = paidDays.size > 0 ? Math.min(...paidDays) : Number.POSITIVE_INFINITY;
    const pay: UsageMark[][] = starts.map(() => []);
    const no: UsageMark[][] = starts.map(() => []);
    for (const s of list) {
      const col = columnOf.get(START[unit](s.at));
      if (col === undefined) continue;
      const mark: UsageMark = { kind: s.kind, txHash: s.txHash, at: s.at, later: s.kind === "payment" && dayStart(s.at) > firstDay };
      (s.kind === "payment" ? pay : no)[col].push(mark);
    }
    const cells: UsageCell[] = starts.map((_, i) => capCell(pay[i], no[i], cellCap));
    all.push({
      treasuryId,
      short: shortId(treasuryId),
      cells,
      payments: cells.reduce((n, c) => n + c.payments, 0),
      refusals: cells.reduce((n, c) => n + c.refusals, 0),
      days: paidDays.size,
      returned: paidDays.size >= 2,
      team: agents.size >= 2,
    });
  }
  // Most active first, and what the page means by active is coming back: the treasury that
  // paid on more days leads, then the one that paid more often; then by address, so the
  // order does not move between two reads of the same rows.
  all.sort((a, b) => b.days - a.days || b.payments - a.payments || b.refusals - a.refusals || (a.treasuryId < b.treasuryId ? -1 : 1));

  const lanes = all.slice(0, maxLanes);
  const others = all.slice(maxLanes);
  const rest =
    others.length === 0
      ? null
      : {
          treasuries: others.length,
          cells: starts.map((_, i) => ({
            payments: others.reduce((n, l) => n + l.cells[i].payments, 0),
            refusals: others.reduce((n, l) => n + l.cells[i].refusals, 0),
          })),
        };

  const columns: UsageColumn[] = starts.map((start, i) => ({
    start,
    payments: all.reduce((n, l) => n + l.cells[i].payments, 0),
    refusals: all.reduce((n, l) => n + l.cells[i].refusals, 0),
  }));
  const paying = all.filter((l) => l.payments > 0);

  return {
    unit,
    columns,
    lanes,
    rest,
    treasuries: paying.length,
    returned: paying.filter((l) => l.returned).length,
    payments: columns.reduce((n, c) => n + c.payments, 0),
    refusals: columns.reduce((n, c) => n + c.refusals, 0),
    lastAt: last,
  };
}

/** One cell's marks under the cap. A refusal is the rarer and the more telling mark, so up to
 *  four of them keep their place when a busy day's payments would push them out. */
function capCell(payments: UsageMark[], refusals: UsageMark[], cap: number): UsageCell {
  const total = payments.length + refusals.length;
  if (total <= cap) return { payments: payments.length, refusals: refusals.length, marks: [...payments, ...refusals], more: 0 };
  const keptRefusals = refusals.slice(0, Math.min(refusals.length, 4, cap));
  const keptPayments = payments.slice(0, cap - keptRefusals.length);
  const marks = [...keptPayments, ...keptRefusals];
  return { payments: payments.length, refusals: refusals.length, marks, more: total - marks.length };
}

/** The columns that have at least one mark, as indexes into `usage.columns` — what a narrow
 *  screen shows, where an empty day is a column it has no room for. */
export function activeColumns(usage: Usage): number[] {
  return usage.columns.flatMap((c, i) => (c.payments + c.refusals > 0 ? [i] : []));
}

/** A column's heading: the day ("23 Kas" / "Nov 23"), the Monday its week starts on, or the
 *  month with its year. Always the UTC date — the columns are cut on UTC days. */
export function columnLabel(start: number, unit: ColumnUnit, lang: "en" | "tr"): string {
  const locale = lang === "tr" ? "tr-TR" : "en-US";
  const parts: Intl.DateTimeFormatOptions = unit === "month" ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" };
  return new Intl.DateTimeFormat(locale, { ...parts, timeZone: "UTC" }).format(new Date(start));
}

// ---- reading ---------------------------------------------------------------------------

const PAGE = 1000;
/** A ceiling on what one visit reads: 20,000 rows. Past that the page needs the indexer to
 *  keep the per-day counts itself. */
const MAX_PAGES = 20;

export type UsageRead = { ok: true; rows: UsageRow[]; complete: boolean } | { ok: false };

/** Every payment and refusal the indexer holds for mainnet, newest first (so that if the
 *  ceiling is ever reached it is the oldest rows that are missing, and `complete` says so).
 *  `ok: false` when the log is not configured in this build or cannot be read — the page then
 *  says so and shows no number at all. */
export async function fetchUsageRows(): Promise<UsageRead> {
  if (!supabaseConfigured || !supabase) return { ok: false };
  try {
    const rows: UsageRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data, error } = await supabase
        .from("chain_events")
        .select("id,kind,closed_at,tx_hash,contract_id,agent")
        .eq("network", INDEXER_NETWORK)
        .in("kind", ["paid", "spent", "refused"])
        .order("closed_at", { ascending: false })
        .order("id", { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (error || !data) return { ok: false };
      rows.push(...(data as UsageRow[]));
      if (data.length < PAGE) return { ok: true, rows, complete: true };
    }
    return { ok: true, rows, complete: false };
  } catch {
    return { ok: false };
  }
}
