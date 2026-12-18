import { describe, expect, it } from "vitest";
import {
  agentGenitive,
  agentName,
  agoOf,
  answeredHolds,
  answeredLine,
  barFor,
  dayOf,
  fmtAmount,
  fmtNumber,
  fmtRound,
  holdItems,
  leftOf,
  passedToday,
  priorPayments,
  releaseBars,
  sortWaiting,
  tagOf,
  titleOf,
  type BudgetItem,
  type ExceptionItem,
} from "./approvals";
import type { FeedEvent } from "./events";
import type { AgentBudget, HeldPayment } from "./treasuryV5";

const U = 10_000_000n;
const NOW = 1_800_000_000;
const OWNER = "GOWNER";
const APPROVER = "GAPPROVER";
const A1 = "GAGENT1";
const A2 = "GAGENT2";
const SHOP = "GDK3AVW3YE6UL3J4WLNKBMP65KSY32YPUKIOC6PXW65XJ3LEG3YIDXXB"; // the service catalog
const STRANGER = "GBX7QO4ZCC5DEW2F3KHTZL5N6JSXMVRAPQW4YFHUOEJ3DGTK5ICN2SAL";

const agents: AgentBudget[] = [
  { agent: A1, validUntil: NOW + 1000, limit: 15n * U, spent: 3n * U, payees: [] },
  { agent: A2, validUntil: NOW - 1, limit: 10n * U, spent: 0n, payees: [] },
];
const hold = (over: Partial<HeldPayment> = {}): HeldPayment => ({
  id: 3n,
  agent: A1,
  to: SHOP,
  amount: 5n * U,
  taskId: 14n,
  newPayee: false,
  payeeApproved: true,
  created: NOW - 60,
  expires: NOW + 600,
  ...over,
});
const state = (holds: HeldPayment[]) => ({ admin: OWNER, approver: APPROVER, agents, paused: false, holds });

describe("what waits", () => {
  it("turns a treasury's holds into items with what the viewer may do", () => {
    const [mine] = holdItems(state([hold()]), OWNER, NOW);
    expect(mine).toMatchObject({ kind: "hold", key: "hold:3", at: NOW - 60, amount: 5n * U, agent: A1 });
    expect(mine.options.canApprove).toBe(true);
    const [theirs] = holdItems(state([hold({ newPayee: true, payeeApproved: false })]), APPROVER, NOW);
    expect(theirs.options).toMatchObject({ canApprove: false, blocked: "owner-only", canDecline: true });
  });

  it("names the reason a hold waits, and a budget by whether it buys something", () => {
    const [threshold] = holdItems(state([hold()]), OWNER, NOW);
    const [fresh] = holdItems(state([hold({ newPayee: true, payeeApproved: false, to: STRANGER })]), OWNER, NOW);
    expect(tagOf(threshold)).toBe("threshold");
    expect(tagOf(fresh)).toBe("new-payee");
    const budget = { kind: "budget", item: null } as unknown as BudgetItem;
    expect(tagOf(budget)).toBe("budget");
    expect(tagOf({ ...budget, item: {} } as unknown as BudgetItem)).toBe("purchase");
    expect(tagOf({ kind: "exception" } as unknown as ExceptionItem)).toBe("exception");
  });

  it("calls an item by the catalog's name, by the item bought, or says the address is new", () => {
    const [known] = holdItems(state([hold()]), OWNER, NOW);
    const [fresh] = holdItems(state([hold({ newPayee: true, payeeApproved: false, to: STRANGER })]), OWNER, NOW);
    expect(titleOf(known)).toBe("Service catalog (ROZO MPP Router)");
    expect(titleOf(fresh)).toBe("An address the treasury has never paid");
    const bought = { kind: "budget", item: { name: "Amazon.com.tr gift card", denomination: "25", currency: "TRY" }, request: { task: "x" } };
    expect(titleOf(bought as unknown as BudgetItem)).toBe("Amazon.com.tr gift card · 25 TL");
  });

  it("puts the newest first and keeps the order of a tie", () => {
    const list = [{ at: 5, n: "a" }, { at: 9, n: "b" }, { at: 5, n: "c" }];
    expect(sortWaiting(list).map((x) => x.n)).toEqual(["b", "a", "c"]);
  });
});

describe("words", () => {
  it("numbers the agents only when there are several", () => {
    expect(agentName(A2, agents)).toBe("Agent 2");
    expect(agentName(A1, agents.slice(0, 1))).toBe("The agent");
    expect(agentName("GSOMEONE", agents)).toBe("The agent");
  });

  it("gives each agent's number the Turkish suffix it takes", () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ agent: `G${i}` }));
    expect(eight.map((a) => agentGenitive(a.agent, eight, "tr"))).toEqual([
      "Ajan 1'in", "Ajan 2'nin", "Ajan 3'ün", "Ajan 4'ün", "Ajan 5'in", "Ajan 6'nın", "Ajan 7'nin", "Ajan 8'in",
    ]);
    expect(agentGenitive("G0", eight.slice(0, 1), "tr")).toBe("Ajanın");
    expect(agentGenitive("G1", eight, "en")).toBe("Agent 2's");
  });

  it("writes an amount with two to four decimals, in the reader's notation", () => {
    expect(fmtAmount(5n * U, "tr")).toBe("5,00");
    expect(fmtAmount(5_300_000n, "tr")).toBe("0,53");
    expect(fmtAmount(20_000n, "tr")).toBe("0,002");
    expect(fmtAmount(85_000n, "en")).toBe("0.0085");
    expect(fmtAmount(12_345n * U + 6_000_000n, "tr")).toBe("12.345,60");
    expect(fmtAmount(12_345n * U, "en")).toBe("12,345.00");
    expect(fmtAmount(-U, "en")).toBe("-1.00");
    expect(fmtNumber(3.73, "tr")).toBe("3,73");
  });

  it("writes a round limit round, and any other in full", () => {
    expect(fmtRound(20n * U, "tr")).toBe("20");
    expect(fmtRound(2_500n * U, "tr")).toBe("2.500");
    expect(fmtRound(25_000_000n, "tr")).toBe("2,50");
  });

  it("says how long ago and how long is left in the units that matter", () => {
    expect(agoOf(NOW - 30, NOW)).toBe("just now");
    expect(agoOf(NOW - 12 * 60, NOW)).toBe("12 min ago");
    expect(agoOf(NOW - 2 * 3600 - 5, NOW)).toBe("2 h ago");
    expect(agoOf(NOW - 8 * 86_400, NOW)).toBe("8 d ago");
    expect(leftOf(NOW + 6 * 86_400 + 21 * 3600 + 59, NOW)).toBe("6 d 21 h");
    expect(leftOf(NOW + 3 * 3600 + 10 * 60, NOW)).toBe("3 h 10 min");
    expect(leftOf(NOW + 20, NOW)).toBe("1 min");
    expect(leftOf(NOW - 5, NOW)).toBe("1 min");
  });

  it("names the day of an answer the way a person would", () => {
    const now = new Date(2026, 11, 18, 15, 0, 0);
    expect(dayOf(new Date(2026, 11, 17, 9, 0).toISOString(), now, "tr")).toBe("Dün");
    expect(dayOf(new Date(2026, 11, 17, 23, 59).toISOString(), now, "en")).toBe("Yesterday");
    expect(dayOf(new Date(2026, 11, 15, 9, 0).toISOString(), now, "tr")).toBe("Salı");
    expect(dayOf(new Date(2026, 11, 18, 9, 5).toISOString(), now, "en")).toBe("09:05");
    expect(dayOf(new Date(2026, 10, 2, 9, 0).toISOString(), now, "en")).toBe("2 Nov");
    expect(dayOf("not a date", now, "en")).toBe("");
  });
});

describe("what approving would do", () => {
  it("draws what is used and what the payment adds, cut where the track ends", () => {
    expect(barFor(32n * (U / 10n), 5n * U, 20n * U)).toMatchObject({ usedPct: 16, addPct: 25, over: false, after: 82n * (U / 10n) });
    expect(barFor(18n * U, 5n * U, 20n * U)).toMatchObject({ usedPct: 90, addPct: 10, over: true });
    expect(barFor(25n * U, U, 20n * U)).toMatchObject({ usedPct: 100, addPct: 0, over: true });
    expect(barFor(0n, U, 0n)).toBeNull();
  });

  it("charges the day and the asking agent's live budget, and draws no budget that has run out", () => {
    const s = { daySpent: 3n * U, dailyLimit: 20n * U, agents };
    const bars = releaseBars({ agent: A1, amount: 5n * U }, s, NOW);
    expect(bars.day).toMatchObject({ before: 3n * U, after: 8n * U });
    expect(bars.budget).toMatchObject({ before: 3n * U, after: 8n * U, limit: 15n * U });
    expect(releaseBars({ agent: A2, amount: U }, s, NOW).budget).toBeNull();
    expect(releaseBars({ agent: "GNOBODY", amount: U }, s, NOW).budget).toBeNull();
  });
});

describe("what the feed says", () => {
  const today = new Date(2026, 11, 18, 15, 0, 0);
  const at = (h: number, day = 18) => new Date(2026, 11, day, h, 0, 0).toISOString();
  const paid = (id: string, over: Partial<FeedEvent> = {}): FeedEvent => ({ id, kind: "paid", label: "", txHash: `tx-${id}`, at: at(10), amountXlm: 1, agent: A1, to: SHOP, ...over });

  it("counts today's payments that were not the release of a held one", () => {
    const events: FeedEvent[] = [
      paid("1"),
      paid("2", { amountXlm: 0.5 }),
      paid("3", { txHash: "release", amountXlm: 5 }),
      { id: "4", kind: "approved", label: "", txHash: "release", at: at(11), holdId: "3", by: OWNER },
      paid("5", { at: at(10, 17) }),
      { id: "6", kind: "payee_add", label: "", txHash: "tx-6", at: at(9) },
    ];
    expect(passedToday(events, today)).toEqual({ count: 2, sum: 1.5 });
    expect(passedToday([], today)).toEqual({ count: 0, sum: 0 });
  });

  it("counts what an agent paid one payee before, and says nothing when it never did", () => {
    const events = [paid("1"), paid("2", { amountXlm: 0.2 }), paid("3", { agent: A2 }), paid("4", { to: STRANGER }), paid("5", { agent: undefined, amountXlm: 3 })];
    expect(priorPayments(events, A1, SHOP)).toEqual({ count: 3, largest: 3 });
    expect(priorPayments(events, A1, "GNEVER")).toBeNull();
  });

  it("pairs an answer with the question it answers, newest first", () => {
    const events: FeedEvent[] = [
      { id: "h1", kind: "held", label: "", txHash: "t1", at: at(8), holdId: "1", agent: A1, amountXlm: 3 },
      { id: "a1", kind: "approved", label: "", txHash: "t2", at: at(9), holdId: "1", by: OWNER },
      { id: "d0", kind: "declined", label: "", txHash: "t3", at: at(12), holdId: "0", by: APPROVER },
    ];
    expect(answeredHolds(events)).toEqual([
      { holdId: "0", at: at(12), verdict: "declined", by: APPROVER, agent: null, amount: null, txHash: "t3" },
      { holdId: "1", at: at(9), verdict: "approved", by: OWNER, agent: A1, amount: 3, txHash: "t2" },
    ]);
    expect(answeredHolds(events, 1)).toHaveLength(1);
  });

  it("says who answered in the reader's own terms", () => {
    const base = { holdId: "1", at: "", agent: A1, amount: 1, txHash: "" };
    expect(answeredLine({ ...base, verdict: "approved", by: OWNER }, OWNER, APPROVER)).toBe("you approved");
    expect(answeredLine({ ...base, verdict: "declined", by: OWNER }, OWNER, APPROVER)).toBe("you declined");
    expect(answeredLine({ ...base, verdict: "approved", by: APPROVER }, OWNER, APPROVER)).toBe("the second approver approved");
    expect(answeredLine({ ...base, verdict: "declined", by: A1 }, OWNER, APPROVER)).toBe("the agent withdrew it");
    expect(answeredLine({ ...base, verdict: "approved", by: OWNER }, APPROVER, APPROVER)).toBe("the owner approved");
  });
});
