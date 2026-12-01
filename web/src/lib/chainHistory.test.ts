import { describe, expect, it } from "vitest";
import { chainRowToFeedEvent, type ChainEventRow } from "./chainHistory";
import { mergeLedger } from "./eventLedger";
import { payeesFromEvents } from "./payees";
import { agentScorecard } from "./analytics";

const T = "CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR";
const AGENT = "GC4PLHK23AGBTBDRO6JNEBERXLAG5MPFQFS6QARRY4KADS6PXCZO2BKU";

const row = (over: Partial<ChainEventRow>): ChainEventRow => ({
  id: "0281883891957989376-0000000001",
  kind: "paid",
  closed_at: "2026-11-23 13:54:46+00",
  tx_hash: "ec30a2bec11aca3af437e1043a8cf78bdc3a4734fab0b55360d093d922011fb7",
  contract_id: T,
  counterparty: AGENT,
  amount: "2000000",
  ...over,
});

describe("chainRowToFeedEvent", () => {
  it("reads a payment the way the RPC scan would have", () => {
    const e = chainRowToFeedEvent(row({}));
    expect(e).toMatchObject({
      id: "0281883891957989376-0000000001",
      kind: "paid",
      amountXlm: 0.2,
      treasuryId: T,
      at: "2026-11-23T13:54:46.000Z",
    });
    // the Overview finds the payee in the sentence; no task id is known, so none is claimed
    // (the amount is written in the machine's own number format, so either decimal mark)
    expect(e?.label).toMatch(/^Agent paid 0[.,]2 XLM to GC4P…2BKU$/);
  });

  it("carries the address of an approved or removed payee", () => {
    const add = chainRowToFeedEvent(row({ id: "1-0", kind: "payee_add", amount: null }));
    const rm = chainRowToFeedEvent(row({ id: "2-0", kind: "payee_rm", amount: null }));
    expect(add).toMatchObject({ kind: "payee_add", payee: AGENT });
    expect(rm).toMatchObject({ kind: "payee_rm", payee: AGENT });
    expect(add?.amountXlm).toBeUndefined();
  });

  it("leaves out what the ledger has no use for, and rows that cannot stand for an event", () => {
    expect(chainRowToFeedEvent(row({ kind: "session" }))).toBeNull();
    expect(chainRowToFeedEvent(row({ counterparty: null }))).toBeNull();
    expect(chainRowToFeedEvent(row({ amount: null }))).toBeNull();
    expect(chainRowToFeedEvent(row({ closed_at: "not a date" }))).toBeNull();
  });
});

describe("the indexer's rows in the device ledger", () => {
  const history = [
    row({ id: "0281882225510686720-0000000000", kind: "payee_add", amount: null, closed_at: "2026-11-23 13:22:26+00" }),
    row({}),
  ]
    .map(chainRowToFeedEvent)
    .filter((e) => e !== null);

  it("gives a fresh device the payees and the payments it could not scan for", () => {
    const ledger = mergeLedger([], history);
    expect(payeesFromEvents(ledger).map((p) => p.address)).toEqual([AGENT]);
    expect(agentScorecard(ledger).payments).toBe(1);
  });

  it("does not count an event twice when the RPC scan has it too", () => {
    // the same event as the RPC reports it: same id, richer label
    const fromRpc = { ...history[1], label: "Agent paid 0.2 XLM to GC4P…2BKU · task 1" };
    const ledger = mergeLedger(history, [fromRpc]);
    expect(agentScorecard(ledger).payments).toBe(1);
    expect(ledger.find((e) => e.kind === "paid")?.label).toContain("task 1");
  });
});
