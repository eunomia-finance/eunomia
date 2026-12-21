import { describe, expect, it } from "vitest";
import { liveAgents, rosterLeft, rosterRows } from "./agentRoster";
import type { AgentBudget, HeldPayment } from "./treasuryV5";

const NOW = 1_800_000_000;
const U = 10_000_000n;
const A = "GA".padEnd(56, "A");
const B = "GB".padEnd(56, "B");
const C = "GC".padEnd(56, "C");
const D = "GD".padEnd(56, "D");

const budget = (agent: string, over: Partial<AgentBudget> = {}): AgentBudget => ({
  agent,
  validUntil: NOW + 3600,
  limit: 10n * U,
  spent: 0n,
  payees: [],
  ...over,
});
const hold = (id: bigint, agent: string): HeldPayment => ({
  id,
  agent,
  to: D,
  amount: U,
  taskId: 0n,
  newPayee: false,
  payeeApproved: true,
  created: NOW - 60,
  expires: NOW + 600,
});

describe("rosterRows", () => {
  it("says what is left of each budget and how much of it is used", () => {
    const [row] = rosterRows({ agents: [budget(A, { spent: 25n * (U / 10n) })], holds: [] }, NOW);
    expect(row.state).toBe("open");
    expect(row.left).toBe(75n * (U / 10n));
    expect(row.usedPct).toBe(25);
  });

  it("tells a budget that is spent from one whose time ran out — neither lets its agent pay", () => {
    const rows = rosterRows(
      { agents: [budget(A, { spent: 10n * U }), budget(B, { validUntil: NOW - 1, spent: U })], holds: [] },
      NOW,
    );
    expect(rows.map((r) => [r.agent, r.state, r.left])).toEqual([
      [A, "spent", 0n],
      [B, "ended", 0n],
    ]);
    // What an ended budget had used is still shown; what it has left is nothing.
    expect(rows[1].usedPct).toBe(10);
  });

  it("ends a budget at the very second the contract does", () => {
    // The contract's check is `now < valid_until`.
    expect(rosterRows({ agents: [budget(A, { validUntil: NOW })], holds: [] }, NOW)[0].state).toBe("ended");
    expect(rosterRows({ agents: [budget(A, { validUntil: NOW + 1 })], holds: [] }, NOW)[0].state).toBe("open");
  });

  it("puts the agents that can pay first and keeps the order they were added in otherwise", () => {
    const rows = rosterRows(
      {
        agents: [budget(A, { validUntil: NOW - 5 }), budget(B), budget(C, { spent: 10n * U }), budget(D)],
        holds: [],
      },
      NOW,
    );
    expect(rows.map((r) => r.agent)).toEqual([B, D, C, A]);
  });

  it("counts the payments of each agent that wait for an answer", () => {
    const rows = rosterRows({ agents: [budget(A), budget(B)], holds: [hold(1n, A), hold(2n, A), hold(3n, B)] }, NOW);
    expect(rows.map((r) => r.waiting)).toEqual([2, 1]);
  });

  it("never reads more than the whole bar for a budget charged past its limit", () => {
    const [row] = rosterRows({ agents: [budget(A, { spent: 12n * U })], holds: [] }, NOW);
    expect(row.usedPct).toBe(100);
    expect(row.left).toBe(0n);
    expect(row.state).toBe("spent");
  });

  it("carries the payees a budget is narrowed to", () => {
    expect(rosterRows({ agents: [budget(A, { payees: [D] })], holds: [] }, NOW)[0].payees).toEqual([D]);
  });
});

describe("liveAgents and rosterLeft", () => {
  const agents = [budget(A, { spent: 4n * U }), budget(B, { spent: 10n * U }), budget(C, { validUntil: NOW - 1 }), budget(D)];

  it("counts only the agents that may pay right now", () => {
    expect(liveAgents({ agents }, NOW)).toBe(2);
    expect(liveAgents({ agents: [] }, NOW)).toBe(0);
  });

  it("adds up what the open budgets still allow", () => {
    expect(rosterLeft(rosterRows({ agents, holds: [] }, NOW))).toBe(16n * U);
  });
});
