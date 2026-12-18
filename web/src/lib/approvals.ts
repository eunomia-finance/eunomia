// The Approvals page, as data: everything waiting for an answer on one treasury, in one list,
// and the figures the person answering needs beside it.
//
// Three things wait for an owner. A payment the treasury held (v5: above the threshold, or to
// an address not approved yet). A request an agent filed because the rules refused a payment
// (exceptions.ts). And a budget an agent asked for by link (budgetRequestLink.ts) — which, when
// it is for buying one thing, carries the item and its price. A second approver sees the
// first kind only.
//
// Everything here is pure: the page is a function of an `ApprovalsModel`, so the owner's
// hook, the approver's hook and a test harness all draw the same screen.
import { catalogName } from "./agentSetup";
import type { BudgetRequest } from "./budgetRequestCodec";
import type { ExceptionRequest, OwnerAction } from "./exceptions";
import type { FeedEvent } from "./events";
import type { DeskOutcome } from "./holdDesk";
import { getLang, tx } from "./i18n";
import type { PurchaseItem } from "./purchaseRequestCodec";
import { holdOptions, type AgentBudget, type ApprovalRules, type HeldPayment, type HoldOptions, type V5State } from "./treasuryV5";

// ---- what waits ------------------------------------------------------------------

export interface HoldItem {
  kind: "hold";
  key: string;
  /** UNIX seconds it was asked for */
  at: number;
  /** stroops */
  amount: bigint;
  agent: string;
  hold: HeldPayment;
  options: HoldOptions;
}

export interface ExceptionItem {
  kind: "exception";
  key: string;
  at: number;
  amount: bigint;
  agent: string;
  request: ExceptionRequest;
  /** whether the treasury accepts the payee now */
  payeeAllowed: boolean;
  /** the one thing this page can do about it, if any (exceptions.ownerActionFor) */
  action: OwnerAction | null;
}

export interface BudgetItem {
  kind: "budget";
  key: string;
  at: number;
  amount: bigint;
  agent: string;
  request: BudgetRequest;
  /** the item the budget is for, when the link carried one that verified */
  item: PurchaseItem | null;
  /** an agent this treasury already works with; a stranger's key has to be pasted first */
  knownAgent: boolean;
  /** which of the named payees the treasury accepts; undefined while it is being read */
  payeesApproved: Record<string, boolean | undefined>;
  /** the link named an item that did not verify: said, not shown */
  itemProblems: string[];
}

export type WaitingItem = HoldItem | ExceptionItem | BudgetItem;

export type Tag = "purchase" | "budget" | "threshold" | "new-payee" | "exception";

export function tagOf(item: WaitingItem): Tag {
  if (item.kind === "budget") return item.item ? "purchase" : "budget";
  if (item.kind === "exception") return "exception";
  return item.hold.newPayee || !item.hold.payeeApproved ? "new-payee" : "threshold";
}

export function tagLabel(tag: Tag): string {
  switch (tag) {
    case "purchase":
      return tx("Purchase", "Satın alma");
    case "budget":
      return tx("Budget request", "Bütçe isteği");
    case "threshold":
      return tx("Above the threshold", "Eşiğin üstünde");
    case "new-payee":
      return tx("New payee", "Yeni alıcı");
    case "exception":
      return tx("Outside the rules", "Kural dışı");
  }
}

/** Newest first; a tie keeps the order it came in. */
export function sortWaiting<T extends { at: number }>(items: T[]): T[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => b.item.at - a.item.at || a.i - b.i)
    .map((x) => x.item);
}

/** The held payments of a v5 treasury as this viewer may answer them. */
export function holdItems(
  s: Pick<V5State, "admin" | "approver" | "agents" | "paused" | "holds">,
  viewer: string | null,
  nowSec: number,
): HoldItem[] {
  return s.holds.map((hold) => ({
    kind: "hold",
    key: `hold:${hold.id.toString()}`,
    at: hold.created,
    amount: hold.amount,
    agent: hold.agent,
    hold,
    options: holdOptions(viewer, hold, s, nowSec),
  }));
}

// ---- words -----------------------------------------------------------------------

/** "Agent 2" when the treasury has several, "The agent" when it has one: by its place in the
 *  treasury's own list, which is the order the owner added them in. */
export function agentName(agent: string, agents: readonly Pick<AgentBudget, "agent">[]): string {
  const i = agents.findIndex((a) => a.agent === agent);
  if (agents.length <= 1 || i < 0) return tx("The agent", "Ajan");
  return tx(`Agent ${i + 1}`, `Ajan ${i + 1}`);
}

/** What an item is called in the queue and at the head of its file. */
export function titleOf(item: WaitingItem): string {
  if (item.kind === "budget") {
    if (item.item) return `${item.item.name} · ${item.item.denomination} ${currencyWord(item.item.currency)}`;
    return item.request.task;
  }
  const to = item.kind === "hold" ? item.hold.to : item.request.payee;
  const known = catalogName(to);
  if (known) return known;
  const strange = item.kind === "hold" ? !item.hold.payeeApproved : !item.payeeAllowed;
  return strange
    ? tx("An address the treasury has never paid", "Kasanın hiç ödemediği bir adres")
    : `${to.slice(0, 4)}…${to.slice(-4)}`;
}

/** A face value's currency as people write it beside the number. */
export const currencyWord = (code: string): string => (code === "TRY" ? "TL" : code);

/** An amount in the treasury's token, written the way the reader's language writes numbers:
 *  at least two decimals, at most four. */
export function fmtAmount(stroops: bigint, lang: "en" | "tr" = getLang()): string {
  const neg = stroops < 0n;
  const v = neg ? -stroops : stroops;
  const whole = (v / 10_000_000n).toString();
  const four = (v % 10_000_000n).toString().padStart(7, "0").slice(0, 4);
  const frac = four.replace(/0{1,2}$/, "");
  const [group, point] = lang === "tr" ? [".", ","] : [",", "."];
  return `${neg ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, group)}${point}${frac}`;
}

/** A limit or a threshold, which people set in round numbers: "20", not "20,00" — and the
 *  full figure when it is not round. */
export function fmtRound(stroops: bigint, lang: "en" | "tr" = getLang()): string {
  if (stroops % 10_000_000n !== 0n) return fmtAmount(stroops, lang);
  return (stroops / 10_000_000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, lang === "tr" ? "." : ",");
}

/** "Agent 2's", and in Turkish the suffix its number takes: a treasury has at most eight
 *  agents, so the eight are written out rather than derived. */
export function agentGenitive(agent: string, agents: readonly Pick<AgentBudget, "agent">[], lang: "en" | "tr" = getLang()): string {
  const i = agents.findIndex((a) => a.agent === agent);
  const numbered = agents.length > 1 && i >= 0;
  if (lang === "en") return numbered ? `Agent ${i + 1}'s` : "The agent's";
  if (!numbered) return "Ajanın";
  const suffix = ["'in", "'nin", "'ün", "'ün", "'in", "'nın", "'nin", "'in"][i] ?? "'in";
  return `Ajan ${i + 1}${suffix}`;
}

/** When an answer was given, as a person would say it: the hour for today, "yesterday", the
 *  weekday within the week, the date beyond. */
export function dayOf(iso: string, now: Date, lang: "en" | "tr" = getLang()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const loc = lang === "tr" ? "tr-TR" : "en-GB";
  const midnight = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return lang === "tr" ? "Dün" : "Yesterday";
  if (days < 7) {
    const w = d.toLocaleDateString(loc, { weekday: "long" });
    return w.charAt(0).toLocaleUpperCase(loc) + w.slice(1);
  }
  return d.toLocaleDateString(loc, { day: "numeric", month: "short" });
}

/** The same for a figure that was read as a plain number (the feed's amounts). */
export function fmtNumber(n: number, lang: "en" | "tr" = getLang()): string {
  return fmtAmount(BigInt(Math.round(n * 10_000_000)), lang);
}

/** How long ago, in the two largest units that matter. */
export function agoOf(at: number, nowSec: number): string {
  const s = Math.max(0, nowSec - at);
  if (s < 60) return tx("just now", "az önce");
  if (s < 3600) return tx(`${Math.floor(s / 60)} min ago`, `${Math.floor(s / 60)} dk önce`);
  if (s < 86_400) return tx(`${Math.floor(s / 3600)} h ago`, `${Math.floor(s / 3600)} sa önce`);
  return tx(`${Math.floor(s / 86_400)} d ago`, `${Math.floor(s / 86_400)} gün önce`);
}

/** How long is left, e.g. "6 d 21 h": days and hours, hours and minutes, or minutes. */
export function leftOf(until: number, nowSec: number): string {
  const s = Math.max(0, until - nowSec);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return tx(`${d} d ${h} h`, `${d} gün ${h} sa`);
  if (h > 0) return tx(`${h} h ${m} min`, `${h} sa ${m} dk`);
  return tx(`${Math.max(m, 1)} min`, `${Math.max(m, 1)} dk`);
}

// ---- what approving would do -----------------------------------------------------

export interface Bar {
  before: bigint;
  after: bigint;
  limit: bigint;
  /** share of the limit already used, 0–100 */
  usedPct: number;
  /** share this payment adds, cut where the track ends */
  addPct: number;
  /** the payment does not fit: a release would be refused on this limit */
  over: boolean;
}

/** One before → after bar, or null when there is no limit to draw against. */
export function barFor(before: bigint, add: bigint, limit: bigint): Bar | null {
  if (limit <= 0n) return null;
  const pct = (v: bigint): number => Math.min(100, Number((v * 1000n) / limit) / 10);
  const usedPct = pct(before < 0n ? 0n : before);
  return {
    before,
    after: before + add,
    limit,
    usedPct,
    addPct: Math.max(0, Math.min(100 - usedPct, pct(add))),
    over: before + add > limit,
  };
}

/** The two bars under "If you approve": today's spend against the daily limit, and the
 *  asking agent's budget. The second is null when that agent has no live budget — the
 *  contract would refuse the release (`budget-ended`), which the file says in words. */
export function releaseBars(
  hold: Pick<HeldPayment, "agent" | "amount">,
  s: Pick<V5State, "daySpent" | "dailyLimit" | "agents">,
  nowSec: number,
): { day: Bar | null; budget: Bar | null } {
  const asker = s.agents.find((a) => a.agent === hold.agent);
  return {
    day: barFor(s.daySpent, hold.amount, s.dailyLimit),
    budget: asker && nowSec < asker.validUntil ? barFor(asker.spent, hold.amount, asker.limit) : null,
  };
}

// ---- what the feed says ----------------------------------------------------------

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();

/** Today's payments that went out without a question: every `paid` of the day that was not
 *  the release of a held payment (a release publishes `approved` in the same transaction). */
export function passedToday(events: readonly FeedEvent[], now: Date): { count: number; sum: number } {
  const released = new Set(events.filter((e) => e.kind === "approved" && e.txHash).map((e) => e.txHash));
  let count = 0;
  let sum = 0;
  for (const e of events) {
    if (e.kind !== "paid" || released.has(e.txHash)) continue;
    const at = new Date(e.at);
    if (Number.isNaN(at.getTime()) || !sameDay(at, now)) continue;
    count += 1;
    sum += e.amountXlm ?? 0;
  }
  return { count, sum };
}

/** What `agent` has paid `to` before, from the payments the app can still read: how many,
 *  and the largest. Null when it has none — the file then says nothing rather than "0". */
export function priorPayments(
  events: readonly FeedEvent[],
  agent: string,
  to: string,
): { count: number; largest: number } | null {
  const mine = events.filter((e) => e.kind === "paid" && e.to === to && (e.agent === undefined || e.agent === agent));
  if (mine.length === 0) return null;
  return { count: mine.length, largest: mine.reduce((m, e) => Math.max(m, e.amountXlm ?? 0), 0) };
}

/** A held payment that was answered, as far back as the events still reach. */
export interface Answered {
  holdId: string;
  /** ISO time of the answer */
  at: string;
  verdict: "approved" | "declined";
  /** who answered */
  by: string | null;
  /** who had asked; null when the `held` event is older than the app can read */
  agent: string | null;
  amount: number | null;
  txHash: string;
}

/** Answers, newest first, each paired with the `held` it answers by the hold's id. */
export function answeredHolds(events: readonly FeedEvent[], cap = 5): Answered[] {
  const asked = new Map<string, FeedEvent>();
  for (const e of events) if (e.kind === "held" && e.holdId !== undefined) asked.set(e.holdId, e);
  return events
    .filter((e) => (e.kind === "approved" || e.kind === "declined") && e.holdId !== undefined)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, cap)
    .map((e) => {
      const held = asked.get(e.holdId as string);
      return {
        holdId: e.holdId as string,
        at: e.at,
        verdict: e.kind as "approved" | "declined",
        by: e.by ?? null,
        agent: held?.agent ?? null,
        amount: held?.amountXlm ?? null,
        txHash: e.txHash,
      };
    });
}

/** Who answered, in the reader's words: "you", "the second approver", or the agent that
 *  withdrew its own request. */
export function answeredLine(a: Answered, viewer: string | null, approver: string | null): string {
  const yes = a.verdict === "approved";
  if (a.by !== null && a.by === viewer) return yes ? tx("you approved", "onayladın") : tx("you declined", "reddettin");
  if (a.by !== null && a.by === approver) {
    return yes ? tx("the second approver approved", "ikinci onaylayıcı onayladı") : tx("the second approver declined", "ikinci onaylayıcı reddetti");
  }
  if (a.by !== null && a.by === a.agent) return tx("the agent withdrew it", "ajan geri çekti");
  return yes ? tx("the owner approved", "sahip onayladı") : tx("declined", "reddedildi");
}

// ---- the model -------------------------------------------------------------------

export interface ApprovalsActions {
  approveHold: (id: bigint, opts: { addPayee: boolean; pasted?: string }) => Promise<DeskOutcome>;
  declineHold: (id: bigint) => Promise<DeskOutcome>;
  /** approve the payee of an exception request — the owner, after pasting the address */
  approvePayee?: (payee: string) => Promise<DeskOutcome>;
  /** resume a paused treasury — the owner */
  resume?: () => Promise<DeskOutcome>;
  approveBudget?: (r: BudgetRequest) => Promise<DeskOutcome>;
  dismissBudget?: () => void;
  updateRules?: (r: { askEnabled: boolean; askAbove: string; askNewPayee: boolean }) => Promise<DeskOutcome>;
  nameApprover?: (address: string) => Promise<DeskOutcome>;
  removeApprover?: () => Promise<DeskOutcome>;
  /** freeze spending — what a second approver may do; resuming is the owner's */
  pause?: () => Promise<DeskOutcome>;
}

export interface ApprovalsModel {
  viewer: "owner" | "approver" | "agent";
  viewerAddress: string | null;
  treasuryId: string;
  tokenCode: string;
  nowSec: number;
  /** the first read has not come back yet */
  loading: boolean;
  /** a read that failed, in words; "" when none did */
  error: string;
  /** when the owner is asked, and who else may answer; null on a treasury older than v5,
   *  which has no threshold and no second approver */
  rules: (ApprovalRules & { approver: string | null }) | null;
  paused: boolean;
  dailyLimit: bigint;
  daySpent: bigint;
  agents: AgentBudget[];
  items: WaitingItem[];
  answered: Answered[];
  /** today's payments that went without a question; null when the feed has not been read */
  passed: { count: number; sum: number } | null;
  /** the payments the app can still read, for "paid this payee before" */
  history: FeedEvent[];
  /** the wallet action in flight, if any */
  busy: string | null;
  actions: ApprovalsActions;
}

/** How many things wait — the number on the tab. */
export const waitingCount = (items: readonly WaitingItem[]): number => items.length;
