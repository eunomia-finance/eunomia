// Pure budget arithmetic over a treasury snapshot. Mirrors the contract's checks so an
// agent can pre-flight a payment and read the same rejection vocabulary the chain uses;
// the treasury contract remains the final word at payment time.
//
// v5 codes are a superset of v4's (1–17 unchanged), so the names come from the v5 binding.
import { Errors } from "./bindings/treasuryV5.js";

export interface TreasurySnapshot {
  contractId: string;
  /** what `version()` answers: 4, 5, … — 0 for a treasury older than the call itself */
  version?: number;
  config: { admin: string; agent: string; token: string; daily_limit: bigint; per_task_limit: bigint };
  balance: bigint;
  locked: bigint;
  /** spend inside the rolling 24h window */
  daySpent: bigint;
  paused: boolean;
  session: { agent: string; valid_until: bigint; limit: bigint; spent: bigint } | null;
  reputationPolicy: { registry: string; minReputation: bigint } | null;
  /** pre-M2 treasury: no session / pause surface at all */
  legacy: boolean;
  /** v4 surfaces; absent on older treasuries, which have none of these limits */
  v4?: {
    /** 0 = no monthly limit */
    monthlyLimit: bigint;
    /** agent-moved value in the current UTC calendar month */
    monthSpent: bigint;
    month: number;
    /** 0 = uncapped */
    depositCap: bigint;
    /** payees the current Leash is restricted to; empty = any approved payee */
    sessionPayees: string[];
  };
  /** v5 surfaces. In v5 every agent has its own budget, so `session` above is THIS agent's
   *  budget (or null), never another agent's. */
  v5?: {
    /** when the owner wants to be asked before a payment goes */
    approval: { askEnabled: boolean; askAbove: bigint; askNewPayee: boolean };
    /** this agent's payments waiting for an answer */
    holds: { id: bigint; expires: number }[];
  };
}

export interface SessionView {
  agent: string;
  isThisAgent: boolean;
  active: boolean;
  /** unix seconds */
  validUntil: number;
  /** 0 once expired */
  expiresInSec: number;
  cap: bigint;
  spent: bigint;
  remaining: bigint;
}

export interface Reason {
  /** the treasury contract's error code (see `Errors` in the binding); 13 is the token
   *  contract's TrustlineMissing, raised from inside pay() */
  code: number;
  name: string;
  detail: string;
}

export interface Budget {
  contractId: string;
  token: string;
  paused: boolean;
  perPaymentCap: bigint;
  dailyLimit: bigint;
  daySpent: bigint;
  dailyRemaining: bigint;
  freeBalance: bigint;
  /** v4 calendar-month budget; null when the treasury has none */
  monthly: { limit: bigint; spent: bigint; remaining: bigint } | null;
  /** v4 task budget: the only payees the Leash may pay; empty = any approved payee */
  taskPayees: string[];
  session: SessionView | null;
  canSpend: boolean;
  spendableNow: bigint;
  blockers: string[];
  reputationPolicy: TreasurySnapshot["reputationPolicy"];
  /** v5: when the owner asked to be asked. null on older treasuries and when approvals are off. */
  approval: { askAbove: bigint | null; askNewPayee: boolean } | null;
  /** v5: how many of this agent's payments are waiting for the owner */
  waiting: number;
  decision?: {
    amount: bigint;
    allowed: boolean;
    reasons: Reason[];
    /** v5: true when the payment is within every limit but above the owner's approval
     *  threshold — it would be recorded and wait for the owner instead of being sent */
    heldForApproval?: boolean;
  };
}

const max0 = (v: bigint) => (v < 0n ? 0n : v);
const min = (...v: bigint[]) => v.reduce((a, b) => (a < b ? a : b));
const reason = (code: keyof typeof Errors, detail: string): Reason => ({
  code,
  name: Errors[code].message,
  detail,
});

export function computeBudget(
  s: TreasurySnapshot,
  agentPk: string | null,
  nowSec: number,
  amount?: bigint,
): Budget {
  const dailyRemaining = max0(s.config.daily_limit - s.daySpent);
  const freeBalance = max0(s.balance - s.locked);
  const monthly =
    s.v4 && s.v4.monthlyLimit > 0n
      ? { limit: s.v4.monthlyLimit, spent: s.v4.monthSpent, remaining: max0(s.v4.monthlyLimit - s.v4.monthSpent) }
      : null;
  const blockers: string[] = [];
  let session: SessionView | null = null;

  if (s.session) {
    const validUntil = Number(s.session.valid_until);
    const active = nowSec < validUntil; // the contract uses the same strict rule
    session = {
      agent: s.session.agent,
      isThisAgent: agentPk !== null && s.session.agent === agentPk,
      active,
      validUntil,
      expiresInSec: active ? validUntil - nowSec : 0,
      cap: s.session.limit,
      spent: s.session.spent,
      remaining: max0(s.session.limit - s.session.spent),
    };
  }

  if (s.paused) {
    blockers.push("Treasury is paused by its owner — no payments until it is resumed.");
  }
  // With no active Leash the contract's spender is the treasury's own agent (`cfg.agent`),
  // so that key needs no Leash at all.
  const rootSpends = agentPk !== null && agentPk === s.config.agent && !session?.active;

  if (agentPk === null) {
    blockers.push(
      "No agent credential configured — run `eunomia-mcp init --treasury <id>` and have the owner start a Leash for the printed public key.",
    );
  } else if (rootSpends) {
    // nothing to add: the root agent spends under the treasury's own limits
  } else if (!session) {
    blockers.push(
      "No active Leash for this treasury — the owner must start one for this agent's public key from the Eunomia dashboard.",
    );
  } else if (!session.isThisAgent) {
    blockers.push(
      "The active Leash belongs to another agent — the owner must revoke it and start one for this agent's public key.",
    );
  } else if (!session.active) {
    blockers.push(
      `The Leash expired at ${new Date(session.validUntil * 1000).toISOString()} — the owner must start a new one.`,
    );
  } else if (session.remaining === 0n) {
    blockers.push("The Leash's spending cap is used up — the owner must start a new one.");
  }
  if (dailyRemaining === 0n) {
    blockers.push("The treasury's rolling 24h limit is reached — wait for spend to roll off the window.");
  }
  if (monthly && monthly.remaining === 0n) {
    blockers.push("This month's budget is used up — spending resumes when the UTC month turns, or the owner raises it.");
  }
  if (freeBalance === 0n) {
    blockers.push("The treasury has no free balance — the owner must fund it.");
  }

  const canSpend = blockers.length === 0;
  const monthlyRemaining = monthly ? [monthly.remaining] : [];
  const spendableNow =
    !canSpend
      ? 0n
      : rootSpends
        ? min(s.config.per_task_limit, dailyRemaining, freeBalance, ...monthlyRemaining)
        : session
          ? min(s.config.per_task_limit, dailyRemaining, session.remaining, freeBalance, ...monthlyRemaining)
          : 0n;

  const b: Budget = {
    contractId: s.contractId,
    token: s.config.token,
    paused: s.paused,
    perPaymentCap: s.config.per_task_limit,
    dailyLimit: s.config.daily_limit,
    daySpent: s.daySpent,
    dailyRemaining,
    freeBalance,
    monthly,
    taskPayees: session?.active ? (s.v4?.sessionPayees ?? []) : [],
    session,
    canSpend,
    spendableNow,
    blockers,
    reputationPolicy: s.reputationPolicy,
    approval:
      s.v5 && (s.v5.approval.askEnabled || s.v5.approval.askNewPayee)
        ? { askAbove: s.v5.approval.askEnabled ? s.v5.approval.askAbove : null, askNewPayee: s.v5.approval.askNewPayee }
        : null,
    waiting: s.v5?.holds.filter((h) => h.expires > nowSec).length ?? 0,
  };

  if (amount !== undefined) {
    const reasons: Reason[] = [];
    if (amount <= 0n) {
      reasons.push(reason(1, "amount must be positive"));
    } else {
      if (s.paused) reasons.push(reason(9, "treasury paused"));
      if (amount > s.config.per_task_limit) {
        reasons.push(reason(3, `amount exceeds the per-payment cap (${s.config.per_task_limit} stroops)`));
      }
      if (amount > dailyRemaining) {
        reasons.push(reason(4, `amount exceeds what is left of the rolling 24h limit (${dailyRemaining} stroops)`));
      }
      if (session && session.isThisAgent && session.active && amount > session.remaining) {
        reasons.push(reason(10, `amount exceeds what is left of the Leash cap (${session.remaining} stroops)`));
      }
      if (monthly && amount > monthly.remaining) {
        reasons.push(reason(15, `amount exceeds what is left of this month's budget (${monthly.remaining} stroops)`));
      }
      if (amount > freeBalance) {
        reasons.push(reason(6, `amount exceeds the treasury's free balance (${freeBalance} stroops)`));
      }
    }
    const allowed = canSpend && reasons.length === 0;
    // The owner is never asked about their own payment (the contract's rule, mirrored).
    const asked = b.approval?.askAbove != null && amount > b.approval.askAbove && !rootSpends;
    b.decision = { amount, allowed, reasons, ...(allowed && asked ? { heldForApproval: true } : {}) };
  }
  return b;
}
