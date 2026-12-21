// A v5 treasury's agents as the Agent page lists them: one row per budget, with what is left
// of it, whether it still lets its agent pay, and how many of its payments wait for a yes.
// Pure, so the page draws what the chain says and nothing else.
import { budgetIsLive, budgetLeft, type V5State } from "./treasuryV5";

export type RosterState =
  /** may pay */
  | "open"
  /** its time has not passed, but the whole budget is spent */
  | "spent"
  /** its time has passed; the entry stays listed until the owner takes it away or renews it */
  | "ended";

export interface RosterRow {
  agent: string;
  state: RosterState;
  /** UNIX seconds */
  validUntil: number;
  limit: bigint;
  spent: bigint;
  /** what it may still move; 0 once spent or ended */
  left: bigint;
  /** how much of the budget is used, 0–100 */
  usedPct: number;
  /** the payees it is narrowed to; empty = any payee the treasury accepts */
  payees: string[];
  /** payments of this agent's that are held for approval */
  waiting: number;
}

/** How many agents may pay right now. */
export function liveAgents(s: Pick<V5State, "agents">, nowSec: number): number {
  return s.agents.filter((a) => budgetIsLive(a, nowSec) && a.limit > a.spent).length;
}

const ORDER: Record<RosterState, number> = { open: 0, spent: 1, ended: 2 };

/** The rows, the agents that can pay first; within a group, the order they were added in. */
export function rosterRows(s: Pick<V5State, "agents" | "holds">, nowSec: number): RosterRow[] {
  return s.agents
    .map((a, i) => {
      const left = budgetLeft(a, nowSec);
      const state: RosterState = !budgetIsLive(a, nowSec) ? "ended" : left === 0n ? "spent" : "open";
      const spent = a.spent < a.limit ? a.spent : a.limit;
      return {
        i,
        row: {
          agent: a.agent,
          state,
          validUntil: a.validUntil,
          limit: a.limit,
          spent: a.spent,
          left,
          usedPct: a.limit > 0n ? Number((spent * 10_000n) / a.limit) / 100 : 0,
          payees: a.payees,
          waiting: s.holds.filter((h) => h.agent === a.agent).length,
        } satisfies RosterRow,
      };
    })
    .sort((x, y) => ORDER[x.row.state] - ORDER[y.row.state] || x.i - y.i)
    .map((x) => x.row);
}

/** What the open budgets add up to: the most the agents could still move between them, before
 *  the treasury's own limits are counted. */
export function rosterLeft(rows: RosterRow[]): bigint {
  return rows.reduce((sum, r) => sum + r.left, 0n);
}
