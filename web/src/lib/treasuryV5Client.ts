import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





/**
 * A payment that passed every limit and is waiting for a yes or a no. Nothing is reserved
 * for it and no limit is charged until it is released.
 */
export interface Hold {
  agent: string;
  amount: i128;
  created: u64;
  /**
 * After this (UNIX seconds) it can only be declined.
 */
expires: u64;
  /**
 * `to` was not an approved payee when the payment was asked for.
 */
new_payee: boolean;
  task_id: u64;
  to: string;
}

export const Errors = {
  1: {message:"InvalidAmount"},
  2: {message:"PayeeNotWhitelisted"},
  3: {message:"ExceedsTaskLimit"},
  4: {message:"ExceedsDailyLimit"},
  5: {message:"BelowReputationThreshold"},
  6: {message:"InsufficientFreeBalance"},
  7: {message:"EscrowNotFound"},
  8: {message:"DeadlineNotReached"},
  9: {message:"Paused"},
  /**
   * The agent's own budget would be exceeded (v4: the Leash's cap).
   */
  10: {message:"ExceedsSessionLimit"},
  11: {message:"InvalidLimits"},
  12: {message:"InvalidDeadline"},
  14: {message:"ExceedsPayeeCap"},
  15: {message:"ExceedsMonthlyLimit"},
  16: {message:"ExceedsDepositCap"},
  /**
   * The agent's budget names its payees, and this is not one of them.
   */
  17: {message:"PayeeOutsideTaskBudget"},
  18: {message:"HoldNotFound"},
  /**
   * Too many payments are waiting for the owner (in all, or from this agent).
   */
  19: {message:"TooManyHolds"},
  /**
   * The caller may not do this: not the owner, or an approver reaching past its role.
   */
  20: {message:"NotAuthorized"},
  /**
   * The caller has no budget on this treasury, or it has run out its time.
   */
  21: {message:"NoActiveBudget"},
  22: {message:"TooManyAgents"},
  /**
   * The held payment waited longer than a held payment may.
   */
  23: {message:"HoldExpired"}
}


/**
 * One agent's credential: time-bound, spend-capped, and optionally narrowed to named payees.
 * Setting it again for the same agent replaces it and starts `spent` from zero.
 */
export interface Budget {
  limit: i128;
  /**
 * The payees this agent may pay. Empty = any payee the treasury accepts.
 */
payees: Array<string>;
  spent: i128;
  valid_until: u64;
}


export interface Config {
  /**
 * Owner of the funds; the only one who can change the policy.
 */
admin: string;
  /**
 * Always the owner in v5; the field stays so the struct reads as v4's did. v4 let a
 * second key spend with no budget of its own (the "root agent"); in v5 every key but the
 * owner's spends under a budget the owner gave it and can take away.
 */
agent: string;
  /**
 * Max total spend allowed inside any rolling 24-hour window, across every agent. A
 * payment counts for 24 to 25 hours: never less than the day, sometimes up to an hour
 * more.
 */
daily_limit: i128;
  /**
 * Max spend allowed in a SINGLE payment (a per-PAYMENT cap, checked per call).
 * `TaskSpent` accumulates spend per `task_id` for attribution only — it is NOT
 * capped against this limit, so several sub-cap payments to the same task_id are
 * allowed; the real cumulative bound is the rolling 24h `daily_limit`.
 */
per_task_limit: i128;
  /**
 * SEP-41 / SAC token the treasury holds and spends (e.g. USDC).
 */
token: string;
}


/**
 * An outcome-bound payment: `amount` is reserved (locked) in the treasury for
 * `payee` against `task_id`, releasable on approval or refundable after `deadline`
 * (UNIX seconds). The funds never leave until release — refund just unlocks them.
 */
export interface Escrow {
  /**
 * Who committed it — the only agent that may refund it after the deadline.
 */
agent: string;
  amount: i128;
  deadline: u64;
  payee: string;
  task_id: u64;
}

export type DataKey = {tag: "Config", values: void} | {tag: "Payee", values: readonly [string]} | {tag: "HourSpent", values: readonly [u64]} | {tag: "TaskSpent", values: readonly [u64]} | {tag: "RepRegistry", values: void} | {tag: "MinReputation", values: void} | {tag: "WhitelistRoot", values: void} | {tag: "EscrowEntry", values: readonly [u64]} | {tag: "NextEscrowId", values: void} | {tag: "Locked", values: void} | {tag: "Paused", values: void} | {tag: "DepositCap", values: void} | {tag: "MonthlyLimit", values: void} | {tag: "MonthSpent", values: readonly [u32]} | {tag: "PayeeCap", values: readonly [string]} | {tag: "PayeeSpent", values: readonly [string, u32]} | {tag: "Budget", values: readonly [string]} | {tag: "Agents", values: void} | {tag: "Approval", values: void} | {tag: "Approver", values: void} | {tag: "Hold", values: readonly [u64]} | {tag: "NextHoldId", values: void} | {tag: "OpenHolds", values: void};


/**
 * What the treasury keeps in its instance to list the open holds without an indexer.
 */
export interface HoldRef {
  agent: string;
  expires: u64;
  id: u64;
}

/**
 * What `pay` did with a payment the policy allows.
 */
export type Payment = {tag: "Paid", values: void} | {tag: "Held", values: readonly [u64]};


/**
 * When the owner wants to be asked. Off by default: a v5 treasury nobody has configured
 * behaves like a v4 one.
 */
export interface Approval {
  /**
 * The threshold, in the treasury's token. 0 with `ask_enabled` = ask for every payment.
 */
ask_above: i128;
  /**
 * Hold a payment above `ask_above`.
 */
ask_enabled: boolean;
  /**
 * Hold a payment to an address the owner has not approved, instead of refusing it (#2).
 */
ask_new_payee: boolean;
}

export interface Client {
  /**
   * Construct and simulate a pay transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `agent` asks the treasury to pay `amount` to `to` for `task_id`.
   * 
   * The contract enforces the policy and refuses any violation on-chain — in this order:
   * paused (#9), amount (#1), a live budget for this agent (#21), an accepted payee
   * (#2 / #5), the per-payment cap (#3), the agent's budget (#10) and its payee list
   * (#17), the rolling 24h limit (#4), the payee's monthly cap (#14), the monthly limit
   * (#15), the free balance (#6).
   * 
   * A payment that passes all of that is sent — unless the owner asked to be asked
   * (`set_approval`): above the threshold, or to an address not yet approved, it is held
   * instead and `Payment::Held(id)` comes back. A held payment reserves nothing and is
   * charged to no limit; everything is checked again when it is released.
   * 
   * The owner pays through here too, as `agent`, inside the same limits and with no
   * budget — and is never asked to approve their own payment: nothing of the owner's is
   * held, and a payee the owner has not approved is refused, since approving it (or
   * withdrawing) is the owner's t
   */
  pay: ({agent, task_id, to, amount}: {agent: string, task_id: u64, to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Payment>>>

  /**
   * Construct and simulate a bump transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Keep the treasury and what the owner wrote into it alive. Anyone may call it (and
   * pays for it): it extends the contract's own entry and code, and each listed approved
   * payee, payee cap and open escrow to the longest lifetime the network grants. It
   * changes nothing else — it cannot create an entry that is not there.
   */
  bump: ({payees, escrows}: {payees: Array<string>, escrows: Array<u64>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a holds transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The payments waiting for an answer (ids, who asked, until when). May still list a
   * hold whose time has passed: it leaves the list when the next payment is held, when it
   * is declined, or when its agent's budget is revoked. Compare `expires` with the ledger
   * time before offering one for release.
   */
  holds: (options?: MethodOptions) => Promise<AssembledTransaction<Array<HoldRef>>>

  /**
   * Construct and simulate a agents transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Every agent with a budget entry, including ones whose time has run out (callers
   * compare `valid_until` to now; the contract itself ignores an expired budget).
   */
  agents: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a budget transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `agent`'s stored budget, if any — including an expired one.
   */
  budget: ({agent}: {agent: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Budget>>>

  /**
   * Construct and simulate a locked transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Total funds currently reserved by open escrows (treasury balance minus this
   * is the spendable free balance).
   */
  locked: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  balance: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a deposit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Fund the treasury from `from`, refusing anything that would take its balance above the
   * deposit cap. The cap is the beta's exposure bound while the code is unaudited.
   * 
   * A plain token transfer to the treasury's address does not pass through here — no
   * contract can refuse incoming SAC transfers — so the cap binds the app, the factory and
   * every client that funds through `deposit`, not a sender determined to go around it.
   */
  deposit: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a approval transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  approval: (options?: MethodOptions) => Promise<AssembledTransaction<Approval>>

  /**
   * Construct and simulate a approver transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  approver: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_hold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_hold: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Hold>>>

  /**
   * Construct and simulate a is_payee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_payee: ({payee}: {payee: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a pause_by transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freeze spending — the owner or the approver. Stopping is the safe direction, so the
   * second person on a team may do it; starting again is the owner's (`set_paused`).
   */
  pause_by: ({by}: {by: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a add_payee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Approve a payee. Admin-only.
   */
  add_payee: ({payee}: {payee: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a day_spent transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Spend inside the rolling 24-hour window (the "daily" allowance).
   */
  day_spent: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a payee_cap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The monthly cap on `payee`, or 0 when it has none.
   */
  payee_cap: ({payee}: {payee: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

  /**
   * Construct and simulate a get_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_escrow: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Escrow>>>

  /**
   * Construct and simulate a revoke_all transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Take every agent's budget away and drop every held payment — one signature that
   * leaves only the owner able to move anything. Admin-only; works while paused.
   */
  revoke_all: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_budget transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Give `agent` a budget: it may move up to `limit` until `valid_until`, to `payees`
   * only when the list is not empty (each must still be a payee the treasury accepts).
   * Admin-only. Setting it again for the same agent replaces the budget and starts its
   * spend from zero (rotation); other agents are untouched.
   * 
   * The owner has no budget and cannot be given one, and the approver cannot be an agent:
   * the one who answers a question must not be the one who asks it.
   */
  set_budget: ({agent, valid_until, limit, payees}: {agent: string, valid_until: u64, limit: i128, payees: Array<string>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_limits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Update the spending limits, effective immediately. Admin-only. If the new
   * daily limit is below what the window already holds, spending resumes once
   * the window drains — that is the intended behaviour.
   */
  set_limits: ({daily_limit, per_task_limit}: {daily_limit: i128, per_task_limit: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freeze/unfreeze spending (pay, approve_hold, create_escrow, release_escrow).
   * Admin-only. Exit paths — refund_escrow, admin_withdraw, declining a hold, revoking a
   * budget, and every admin setter — keep working while paused, so an incident can always
   * be unwound.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a task_spent transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cumulative spend recorded against `task_id` — an attribution ledger, not a cap.
   * (The per-call limit is `Config.per_task_limit`; the cumulative bound is the daily window.)
   */
  task_spent: ({task_id}: {task_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a this_month transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The current UTC calendar month as `year * 12 + (month - 1)` — the key every monthly
   * figure is stored under, so clients never re-derive the calendar themselves.
   */
  this_month: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a deposit_cap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Most this treasury takes in through `deposit` (0 = uncapped). Fixed at deploy.
   */
  deposit_cap: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a month_spent transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Agent-moved value in `month` (see `this_month`), escrow commitments included.
   */
  month_spent: ({month}: {month: u32}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a payee_spent transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What `payee` has been paid (or had committed in escrow) in `month`.
   */
  payee_spent: ({payee, month}: {payee: string, month: u32}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a approve_hold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Release a held payment: `by` is the owner or the approver. Every limit is checked
   * again now and the payment is charged now, to the budget of the agent that asked — so
   * a release can fail on a limit exactly as the payment would, and the agent must still
   * hold a live budget.
   * 
   * A payment that was held because its payee was new can be released by the owner only —
   * whatever has happened to that address since: the question was the owner's.
   * `add_payee` (owner only) approves the address as well, so the next payment to it is
   * not a new payee's; without it this one payment goes and the address stays unapproved.
   * 
   * Nobody releases their own request.
   */
  approve_hold: ({by, id, add_payee}: {by: string, id: u64, add_payee: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a decline_hold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Say no to a held payment: nothing is paid and nothing was charged. `by` is the owner,
   * the approver, or the agent that asked (withdrawing its own request). Works while
   * paused, and on an expired hold.
   */
  decline_hold: ({by, id}: {by: string, id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a period_spent transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Total agent-moved value inside the closed UTC day `period_id`
   * (`period_id = timestamp / 86400`) — the figure a compliance proof commits to.
   * 
   * Deliberately NOT `day_spent`: the rolling window answers "how much allowance is
   * left right now" and changes every hour, so a proof could never bind to it. This
   * sums the 24 fixed buckets of one calendar day, giving a value that is final once
   * the day closes. (The buckets are not extended: about four months on, reading a day
   * needs its entries restored first — the value does not change, the read costs more.)
   * 
   * "Moved" includes escrow commitments, not just settled payments — `create_escrow`
   * charges the same buckets, because locking the balance is the agent exercising its
   * budget whether or not the funds ever leave. A held payment is in it only once it is
   * released, on the day of the release.
   */
  period_spent: ({period_id}: {period_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a remove_payee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Remove a payee from the approved set. Admin-only.
   */
  remove_payee: ({payee}: {payee: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_approval transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Choose when a payment waits for a yes: above an amount (`ask_enabled` + `ask_above`,
   * where 0 asks for every payment), and/or when it goes to an address not yet approved
   * (`ask_new_payee`; without it such a payment is refused, as in v4). Admin-only.
   * 
   * The threshold sits *inside* the limits: a payment a limit refuses is still refused,
   * never held. And it is a threshold on one payment, not on a sum: an agent can make
   * several payments just under it, and what bounds those is what always did — its
   * budget, the daily limit, the monthly limit and the payee caps.
   */
  set_approval: ({ask_enabled, ask_above, ask_new_payee}: {ask_enabled: boolean, ask_above: i128, ask_new_payee: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_approver transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Name a second address that may release held payments to approved payees, decline
   * them, and pause. Admin-only. It can do nothing else: not withdraw, not approve a new
   * payee, not change a limit, not add or remove an agent, not resume after a pause.
   * 
   * It has to be somebody else: not the owner (who can already do all of it), and not an
   * agent — an approver that also spends would be answering its fellow agents' questions
   * with a key that sits on an agent's machine.
   */
  set_approver: ({approver}: {approver: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a create_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `agent` reserves `amount` for `payee` against a future-delivered task. The funds
   * stay in the treasury (locked, not transferred) until the owner releases them or they
   * are refunded after `deadline`. Subject to the same payee gate and limits as a direct
   * payment, all charged here, at commitment time (see the reasoning inline below).
   * 
   * Nothing leaves the treasury without the owner's own `release_escrow`, so an escrow is
   * never held for approval — and its payee must already be one the treasury accepts.
   * 
   * The deadline can be at most as far out as the network keeps an entry alive, less a
   * week: an escrow must never be archived while the lock still counts it.
   */
  create_escrow: ({agent, task_id, payee, amount, deadline}: {agent: string, task_id: u64, payee: string, amount: i128, deadline: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a monthly_limit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  monthly_limit: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a refund_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * After the deadline, the agent that committed an escrow reclaims it — the lock is
   * released back to the treasury's free balance. No transfer, no spend recorded,
   * and the agent's budget is NOT restored (conservative: the cap bounds what an agent
   * may commit). Deliberately works while paused (exit path).
   */
  refund_escrow: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a revoke_budget transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Take `agent`'s budget away, now, together with every payment of its that is waiting
   * for approval. Admin-only; deliberately works while paused (incident response).
   */
  revoke_budget: ({agent}: {agent: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_payee_cap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Most `payee` may receive per UTC calendar month. Admin-only; 0 removes the cap. The cap
   * does not approve the payee — it narrows what an approved (or reputation-gated) payee
   * can be paid. Capping the agent's own float address is what bounds money that has left
   * the treasury's protection.
   */
  set_payee_cap: ({payee, cap}: {payee: string, cap: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a admin_withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Owner reclaims free (unlocked) funds with their own signature. Deliberately
   * exempt from pause, the payee gate, and the rolling window: those bound
   * *delegated* agent spending, and the exit path must work exactly when limits
   * are exhausted or spending is frozen. Escrow-locked funds stay locked (the
   * commitment to payees survives; refund is the escape hatch for those).
   */
  admin_withdraw: ({to, amount}: {to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a clear_approver transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Remove the second approver. Admin-only; works while paused.
   */
  clear_approver: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a release_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin (the owner / hirer) approves delivery → release the locked funds to the
   * payee. The rolling window was already charged when the escrow was created, so
   * release does not check or charge it again; the spend is accounted per task
   * exactly like a direct `pay`.
   */
  release_escrow: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a whitelist_root transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The payee-set Merkle root this treasury publishes, or `None` if the owner never
   * declared one (in which case no compliance proof can be checked against it).
   */
  whitelist_root: (options?: MethodOptions) => Promise<AssembledTransaction<Option<Buffer>>>

  /**
   * Construct and simulate a set_monthly_limit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Most the agents may move per UTC calendar month, across every payee. Admin-only;
   * 0 removes the monthly limit. Like the daily limit, lowering it below what the month
   * already holds simply stops spending until the month turns.
   */
  set_monthly_limit: ({limit}: {limit: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_whitelist_root transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Publish the Merkle root of the payee set that compliance proofs are checked
   * against. Admin-only: the root IS the owner's policy statement, so an agent that
   * could write it would be choosing the payee set its own proof is verified against.
   * 
   * The root is not derived from `DataKey::Payee` — the whitelist is a key-per-payee
   * map with no on-chain enumeration, and the circuit's Poseidon hash has no host
   * implementation to rebuild it with. The owner computes it off-chain and anchors it
   * here; the event makes every change auditable.
   */
  set_whitelist_root: ({root}: {root: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a admin_cancel_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin unilaterally cancels an open escrow — the lock returns to the free
   * balance, nothing is paid, no deadline needed. This is the incident-response
   * path: a compromised agent could otherwise tie up the treasury in escrows it
   * alone can refund. Deliberately works while paused (exit path); the agent's budget is
   * NOT restored (consistent with refund).
   */
  admin_cancel_escrow: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_reputation_policy transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The active reputation gate, if any: `(registry, min_reputation)`.
   */
  get_reputation_policy: (options?: MethodOptions) => Promise<AssembledTransaction<Option<readonly [string, i128]>>>

  /**
   * Construct and simulate a set_reputation_policy transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set (or update) the reputation gate. Admin-only. With `min_reputation > 0`,
   * a payee that is NOT on the whitelist can still be paid when its score from
   * `registry` is >= `min_reputation` — turning the static allowlist into an
   * earned-trust gate. Set `min_reputation = 0` to disable (whitelist-only).
   */
  set_reputation_policy: ({registry, min_reputation}: {registry: string, min_reputation: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, token, daily_limit, per_task_limit, deposit_cap}: {admin: string, token: string, daily_limit: i128, per_task_limit: i128, deposit_cap: i128},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({admin, token, daily_limit, per_task_limit, deposit_cap}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAIxBIHBheW1lbnQgdGhhdCBwYXNzZWQgZXZlcnkgbGltaXQgYW5kIGlzIHdhaXRpbmcgZm9yIGEgeWVzIG9yIGEgbm8uIE5vdGhpbmcgaXMgcmVzZXJ2ZWQKZm9yIGl0IGFuZCBubyBsaW1pdCBpcyBjaGFyZ2VkIHVudGlsIGl0IGlzIHJlbGVhc2VkLgAAAAAAAAAESG9sZAAAAAcAAAAAAAAABWFnZW50AAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAdjcmVhdGVkAAAAAAYAAAAyQWZ0ZXIgdGhpcyAoVU5JWCBzZWNvbmRzKSBpdCBjYW4gb25seSBiZSBkZWNsaW5lZC4AAAAAAAdleHBpcmVzAAAAAAYAAAA+YHRvYCB3YXMgbm90IGFuIGFwcHJvdmVkIHBheWVlIHdoZW4gdGhlIHBheW1lbnQgd2FzIGFza2VkIGZvci4AAAAAAAluZXdfcGF5ZWUAAAAAAAABAAAAAAAAAAd0YXNrX2lkAAAAAAYAAAAAAAAAAnRvAAAAAAAT",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAFgAAAAAAAAANSW52YWxpZEFtb3VudAAAAAAAAAEAAAAAAAAAE1BheWVlTm90V2hpdGVsaXN0ZWQAAAAAAgAAAAAAAAAQRXhjZWVkc1Rhc2tMaW1pdAAAAAMAAAAAAAAAEUV4Y2VlZHNEYWlseUxpbWl0AAAAAAAABAAAAAAAAAAYQmVsb3dSZXB1dGF0aW9uVGhyZXNob2xkAAAABQAAAAAAAAAXSW5zdWZmaWNpZW50RnJlZUJhbGFuY2UAAAAABgAAAAAAAAAORXNjcm93Tm90Rm91bmQAAAAAAAcAAAAAAAAAEkRlYWRsaW5lTm90UmVhY2hlZAAAAAAACAAAAAAAAAAGUGF1c2VkAAAAAAAJAAAAP1RoZSBhZ2VudCdzIG93biBidWRnZXQgd291bGQgYmUgZXhjZWVkZWQgKHY0OiB0aGUgTGVhc2gncyBjYXApLgAAAAATRXhjZWVkc1Nlc3Npb25MaW1pdAAAAAAKAAAAAAAAAA1JbnZhbGlkTGltaXRzAAAAAAAACwAAAAAAAAAPSW52YWxpZERlYWRsaW5lAAAAAAwAAAAAAAAAD0V4Y2VlZHNQYXllZUNhcAAAAAAOAAAAAAAAABNFeGNlZWRzTW9udGhseUxpbWl0AAAAAA8AAAAAAAAAEUV4Y2VlZHNEZXBvc2l0Q2FwAAAAAAAAEAAAAEFUaGUgYWdlbnQncyBidWRnZXQgbmFtZXMgaXRzIHBheWVlcywgYW5kIHRoaXMgaXMgbm90IG9uZSBvZiB0aGVtLgAAAAAAABZQYXllZU91dHNpZGVUYXNrQnVkZ2V0AAAAAAARAAAAAAAAAAxIb2xkTm90Rm91bmQAAAASAAAASVRvbyBtYW55IHBheW1lbnRzIGFyZSB3YWl0aW5nIGZvciB0aGUgb3duZXIgKGluIGFsbCwgb3IgZnJvbSB0aGlzIGFnZW50KS4AAAAAAAAMVG9vTWFueUhvbGRzAAAAEwAAAFFUaGUgY2FsbGVyIG1heSBub3QgZG8gdGhpczogbm90IHRoZSBvd25lciwgb3IgYW4gYXBwcm92ZXIgcmVhY2hpbmcgcGFzdCBpdHMgcm9sZS4AAAAAAAANTm90QXV0aG9yaXplZAAAAAAAABQAAABGVGhlIGNhbGxlciBoYXMgbm8gYnVkZ2V0IG9uIHRoaXMgdHJlYXN1cnksIG9yIGl0IGhhcyBydW4gb3V0IGl0cyB0aW1lLgAAAAAADk5vQWN0aXZlQnVkZ2V0AAAAAAAVAAAAAAAAAA1Ub29NYW55QWdlbnRzAAAAAAAAFgAAADdUaGUgaGVsZCBwYXltZW50IHdhaXRlZCBsb25nZXIgdGhhbiBhIGhlbGQgcGF5bWVudCBtYXkuAAAAAAtIb2xkRXhwaXJlZAAAAAAX",
        "AAAAAAAABABgYWdlbnRgIGFza3MgdGhlIHRyZWFzdXJ5IHRvIHBheSBgYW1vdW50YCB0byBgdG9gIGZvciBgdGFza19pZGAuCgpUaGUgY29udHJhY3QgZW5mb3JjZXMgdGhlIHBvbGljeSBhbmQgcmVmdXNlcyBhbnkgdmlvbGF0aW9uIG9uLWNoYWluIOKAlCBpbiB0aGlzIG9yZGVyOgpwYXVzZWQgKCM5KSwgYW1vdW50ICgjMSksIGEgbGl2ZSBidWRnZXQgZm9yIHRoaXMgYWdlbnQgKCMyMSksIGFuIGFjY2VwdGVkIHBheWVlCigjMiAvICM1KSwgdGhlIHBlci1wYXltZW50IGNhcCAoIzMpLCB0aGUgYWdlbnQncyBidWRnZXQgKCMxMCkgYW5kIGl0cyBwYXllZSBsaXN0CigjMTcpLCB0aGUgcm9sbGluZyAyNGggbGltaXQgKCM0KSwgdGhlIHBheWVlJ3MgbW9udGhseSBjYXAgKCMxNCksIHRoZSBtb250aGx5IGxpbWl0CigjMTUpLCB0aGUgZnJlZSBiYWxhbmNlICgjNikuCgpBIHBheW1lbnQgdGhhdCBwYXNzZXMgYWxsIG9mIHRoYXQgaXMgc2VudCDigJQgdW5sZXNzIHRoZSBvd25lciBhc2tlZCB0byBiZSBhc2tlZAooYHNldF9hcHByb3ZhbGApOiBhYm92ZSB0aGUgdGhyZXNob2xkLCBvciB0byBhbiBhZGRyZXNzIG5vdCB5ZXQgYXBwcm92ZWQsIGl0IGlzIGhlbGQKaW5zdGVhZCBhbmQgYFBheW1lbnQ6OkhlbGQoaWQpYCBjb21lcyBiYWNrLiBBIGhlbGQgcGF5bWVudCByZXNlcnZlcyBub3RoaW5nIGFuZCBpcwpjaGFyZ2VkIHRvIG5vIGxpbWl0OyBldmVyeXRoaW5nIGlzIGNoZWNrZWQgYWdhaW4gd2hlbiBpdCBpcyByZWxlYXNlZC4KClRoZSBvd25lciBwYXlzIHRocm91Z2ggaGVyZSB0b28sIGFzIGBhZ2VudGAsIGluc2lkZSB0aGUgc2FtZSBsaW1pdHMgYW5kIHdpdGggbm8KYnVkZ2V0IOKAlCBhbmQgaXMgbmV2ZXIgYXNrZWQgdG8gYXBwcm92ZSB0aGVpciBvd24gcGF5bWVudDogbm90aGluZyBvZiB0aGUgb3duZXIncyBpcwpoZWxkLCBhbmQgYSBwYXllZSB0aGUgb3duZXIgaGFzIG5vdCBhcHByb3ZlZCBpcyByZWZ1c2VkLCBzaW5jZSBhcHByb3ZpbmcgaXQgKG9yCndpdGhkcmF3aW5nKSBpcyB0aGUgb3duZXIncyB0AAAAA3BheQAAAAAEAAAAAAAAAAVhZ2VudAAAAAAAABMAAAAAAAAAB3Rhc2tfaWQAAAAABgAAAAAAAAACdG8AAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAH0AAAAAdQYXltZW50AAAAAAM=",
        "AAAAAQAAAKhPbmUgYWdlbnQncyBjcmVkZW50aWFsOiB0aW1lLWJvdW5kLCBzcGVuZC1jYXBwZWQsIGFuZCBvcHRpb25hbGx5IG5hcnJvd2VkIHRvIG5hbWVkIHBheWVlcy4KU2V0dGluZyBpdCBhZ2FpbiBmb3IgdGhlIHNhbWUgYWdlbnQgcmVwbGFjZXMgaXQgYW5kIHN0YXJ0cyBgc3BlbnRgIGZyb20gemVyby4AAAAAAAAABkJ1ZGdldAAAAAAABAAAAAAAAAAFbGltaXQAAAAAAAALAAAARlRoZSBwYXllZXMgdGhpcyBhZ2VudCBtYXkgcGF5LiBFbXB0eSA9IGFueSBwYXllZSB0aGUgdHJlYXN1cnkgYWNjZXB0cy4AAAAAAAZwYXllZXMAAAAAA+oAAAATAAAAAAAAAAVzcGVudAAAAAAAAAsAAAAAAAAAC3ZhbGlkX3VudGlsAAAAAAY=",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAABQAAADtPd25lciBvZiB0aGUgZnVuZHM7IHRoZSBvbmx5IG9uZSB3aG8gY2FuIGNoYW5nZSB0aGUgcG9saWN5LgAAAAAFYWRtaW4AAAAAAAATAAAA60Fsd2F5cyB0aGUgb3duZXIgaW4gdjU7IHRoZSBmaWVsZCBzdGF5cyBzbyB0aGUgc3RydWN0IHJlYWRzIGFzIHY0J3MgZGlkLiB2NCBsZXQgYQpzZWNvbmQga2V5IHNwZW5kIHdpdGggbm8gYnVkZ2V0IG9mIGl0cyBvd24gKHRoZSAicm9vdCBhZ2VudCIpOyBpbiB2NSBldmVyeSBrZXkgYnV0IHRoZQpvd25lcidzIHNwZW5kcyB1bmRlciBhIGJ1ZGdldCB0aGUgb3duZXIgZ2F2ZSBpdCBhbmQgY2FuIHRha2UgYXdheS4AAAAABWFnZW50AAAAAAAAEwAAAKpNYXggdG90YWwgc3BlbmQgYWxsb3dlZCBpbnNpZGUgYW55IHJvbGxpbmcgMjQtaG91ciB3aW5kb3csIGFjcm9zcyBldmVyeSBhZ2VudC4gQQpwYXltZW50IGNvdW50cyBmb3IgMjQgdG8gMjUgaG91cnM6IG5ldmVyIGxlc3MgdGhhbiB0aGUgZGF5LCBzb21ldGltZXMgdXAgdG8gYW4gaG91cgptb3JlLgAAAAAAC2RhaWx5X2xpbWl0AAAAAAsAAAEvTWF4IHNwZW5kIGFsbG93ZWQgaW4gYSBTSU5HTEUgcGF5bWVudCAoYSBwZXItUEFZTUVOVCBjYXAsIGNoZWNrZWQgcGVyIGNhbGwpLgpgVGFza1NwZW50YCBhY2N1bXVsYXRlcyBzcGVuZCBwZXIgYHRhc2tfaWRgIGZvciBhdHRyaWJ1dGlvbiBvbmx5IOKAlCBpdCBpcyBOT1QKY2FwcGVkIGFnYWluc3QgdGhpcyBsaW1pdCwgc28gc2V2ZXJhbCBzdWItY2FwIHBheW1lbnRzIHRvIHRoZSBzYW1lIHRhc2tfaWQgYXJlCmFsbG93ZWQ7IHRoZSByZWFsIGN1bXVsYXRpdmUgYm91bmQgaXMgdGhlIHJvbGxpbmcgMjRoIGBkYWlseV9saW1pdGAuAAAAAA5wZXJfdGFza19saW1pdAAAAAAACwAAAD1TRVAtNDEgLyBTQUMgdG9rZW4gdGhlIHRyZWFzdXJ5IGhvbGRzIGFuZCBzcGVuZHMgKGUuZy4gVVNEQykuAAAAAAAABXRva2VuAAAAAAAAEw==",
        "AAAAAQAAAO5BbiBvdXRjb21lLWJvdW5kIHBheW1lbnQ6IGBhbW91bnRgIGlzIHJlc2VydmVkIChsb2NrZWQpIGluIHRoZSB0cmVhc3VyeSBmb3IKYHBheWVlYCBhZ2FpbnN0IGB0YXNrX2lkYCwgcmVsZWFzYWJsZSBvbiBhcHByb3ZhbCBvciByZWZ1bmRhYmxlIGFmdGVyIGBkZWFkbGluZWAKKFVOSVggc2Vjb25kcykuIFRoZSBmdW5kcyBuZXZlciBsZWF2ZSB1bnRpbCByZWxlYXNlIOKAlCByZWZ1bmQganVzdCB1bmxvY2tzIHRoZW0uAAAAAAAAAAAABkVzY3JvdwAAAAAABQAAAEpXaG8gY29tbWl0dGVkIGl0IOKAlCB0aGUgb25seSBhZ2VudCB0aGF0IG1heSByZWZ1bmQgaXQgYWZ0ZXIgdGhlIGRlYWRsaW5lLgAAAAAABWFnZW50AAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAhkZWFkbGluZQAAAAYAAAAAAAAABXBheWVlAAAAAAAAEwAAAAAAAAAHdGFza19pZAAAAAAG",
        "AAAAAAAAATxLZWVwIHRoZSB0cmVhc3VyeSBhbmQgd2hhdCB0aGUgb3duZXIgd3JvdGUgaW50byBpdCBhbGl2ZS4gQW55b25lIG1heSBjYWxsIGl0IChhbmQKcGF5cyBmb3IgaXQpOiBpdCBleHRlbmRzIHRoZSBjb250cmFjdCdzIG93biBlbnRyeSBhbmQgY29kZSwgYW5kIGVhY2ggbGlzdGVkIGFwcHJvdmVkCnBheWVlLCBwYXllZSBjYXAgYW5kIG9wZW4gZXNjcm93IHRvIHRoZSBsb25nZXN0IGxpZmV0aW1lIHRoZSBuZXR3b3JrIGdyYW50cy4gSXQKY2hhbmdlcyBub3RoaW5nIGVsc2Ug4oCUIGl0IGNhbm5vdCBjcmVhdGUgYW4gZW50cnkgdGhhdCBpcyBub3QgdGhlcmUuAAAABGJ1bXAAAAACAAAAAAAAAAZwYXllZXMAAAAAA+oAAAATAAAAAAAAAAdlc2Nyb3dzAAAAA+oAAAAGAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAAFwAAAAAAAAAAAAAABkNvbmZpZwAAAAAAAQAAAAAAAAAFUGF5ZWUAAAAAAAABAAAAEwAAAAEAAADcU3BlbmQgYnVja2V0ZWQgcGVyIGhvdXIgKGB0aW1lc3RhbXAgLyAzNjAwYCkg4oCUIHRoZSByb2xsaW5nIDI0aCB3aW5kb3cgc3Vtcwp0aGUgbGFzdCAyNSBidWNrZXRzLiBPbGQgYnVja2V0cyBhcmUgc2ltcGx5IG5ldmVyIHJlYWQgYWdhaW47IHBlcnNpc3RlbnQKbWluLVRUTCBmYXIgZXhjZWVkcyAyNGgsIHNvIGFuIGluLXdpbmRvdyBidWNrZXQgY2FuIG5ldmVyIGJlIGFyY2hpdmVkLgAAAAlIb3VyU3BlbnQAAAAAAAABAAAABgAAAAEAAAAAAAAACVRhc2tTcGVudAAAAAAAAAEAAAAGAAAAAAAAAAAAAAALUmVwUmVnaXN0cnkAAAAAAAAAAAAAAAANTWluUmVwdXRhdGlvbgAAAAAAAAAAAABOUG9zZWlkb24gTWVya2xlIHJvb3Qgb3ZlciB0aGUgcGF5ZWUgc2V0IGEgY29tcGxpYW5jZSBwcm9vZiBpcyBjaGVja2VkIGFnYWluc3QuAAAAAAANV2hpdGVsaXN0Um9vdAAAAAAAAAEAAAAAAAAAC0VzY3Jvd0VudHJ5AAAAAAEAAAAGAAAAAAAAAAAAAAAMTmV4dEVzY3Jvd0lkAAAAAAAAAAAAAAAGTG9ja2VkAAAAAAAAAAAAAAAAAAZQYXVzZWQAAAAAAAAAAABWTW9zdCB0aGlzIHRyZWFzdXJ5IG1heSBob2xkIGFmdGVyIGEgYGRlcG9zaXRgLiBTZXQgb25jZSBpbiB0aGUgY29uc3RydWN0b3IsIG5vIHNldHRlci4AAAAAAApEZXBvc2l0Q2FwAAAAAAAAAAAAU01vc3QgdGhlIGFnZW50cyBtYXkgbW92ZSBpbiBvbmUgVVRDIGNhbGVuZGFyIG1vbnRoICgwIC8gYWJzZW50ID0gbm8gbW9udGhseSBsaW1pdCkuAAAAAAxNb250aGx5TGltaXQAAAABAAAAPEFnZW50LW1vdmVkIHZhbHVlIHBlciBtb250aCwga2V5ZWQgYnkgYG1vbnRoX29mKHRpbWVzdGFtcClgLgAAAApNb250aFNwZW50AAAAAAABAAAABAAAAAEAAABTTW9zdCBvbmUgcGF5ZWUgbWF5IHJlY2VpdmUgcGVyIFVUQyBjYWxlbmRhciBtb250aCAoYWJzZW50ID0gb25seSB0aGUgb3RoZXIgbGltaXRzKS4AAAAACFBheWVlQ2FwAAAAAQAAABMAAAABAAAAAAAAAApQYXllZVNwZW50AAAAAAACAAAAEwAAAAQAAAABAAAAE09uZSBhZ2VudCdzIGJ1ZGdldC4AAAAABkJ1ZGdldAAAAAAAAQAAABMAAAAAAAAAOkV2ZXJ5IGFnZW50IHRoYXQgaGFzIGEgYnVkZ2V0IGVudHJ5LCBhdCBtb3N0IGBNQVhfQUdFTlRTYC4AAAAAAAZBZ2VudHMAAAAAAAAAAAAAAAAACEFwcHJvdmFsAAAAAAAAAAAAAAAIQXBwcm92ZXIAAAABAAAAAAAAAARIb2xkAAAAAQAAAAYAAAAAAAAAAAAAAApOZXh0SG9sZElkAAAAAAAAAAAATFRoZSBob2xkcyB0aGF0IGhhdmUgbm90IGJlZW4gcmVsZWFzZWQgb3IgZGVjbGluZWQsIGF0IG1vc3QgYE1BWF9PUEVOX0hPTERTYC4AAAAJT3BlbkhvbGRzAAAA",
        "AAAAAQAAAFJXaGF0IHRoZSB0cmVhc3VyeSBrZWVwcyBpbiBpdHMgaW5zdGFuY2UgdG8gbGlzdCB0aGUgb3BlbiBob2xkcyB3aXRob3V0IGFuIGluZGV4ZXIuAAAAAAAAAAAAB0hvbGRSZWYAAAAAAwAAAAAAAAAFYWdlbnQAAAAAAAATAAAAAAAAAAdleHBpcmVzAAAAAAYAAAAAAAAAAmlkAAAAAAAG",
        "AAAAAgAAADBXaGF0IGBwYXlgIGRpZCB3aXRoIGEgcGF5bWVudCB0aGUgcG9saWN5IGFsbG93cy4AAAAAAAAAB1BheW1lbnQAAAAAAgAAAAAAAAAFU2VudC4AAAAAAAAEUGFpZAAAAAEAAABOUmVjb3JkZWQgdW5kZXIgdGhpcyBpZDsgaXQgbW92ZXMgd2hlbiB0aGUgb3duZXIgKG9yIHRoZSBhcHByb3ZlcikgcmVsZWFzZXMgaXQuAAAAAAAESGVsZAAAAAEAAAAG",
        "AAAAAAAAASNUaGUgcGF5bWVudHMgd2FpdGluZyBmb3IgYW4gYW5zd2VyIChpZHMsIHdobyBhc2tlZCwgdW50aWwgd2hlbikuIE1heSBzdGlsbCBsaXN0IGEKaG9sZCB3aG9zZSB0aW1lIGhhcyBwYXNzZWQ6IGl0IGxlYXZlcyB0aGUgbGlzdCB3aGVuIHRoZSBuZXh0IHBheW1lbnQgaXMgaGVsZCwgd2hlbiBpdAppcyBkZWNsaW5lZCwgb3Igd2hlbiBpdHMgYWdlbnQncyBidWRnZXQgaXMgcmV2b2tlZC4gQ29tcGFyZSBgZXhwaXJlc2Agd2l0aCB0aGUgbGVkZ2VyCnRpbWUgYmVmb3JlIG9mZmVyaW5nIG9uZSBmb3IgcmVsZWFzZS4AAAAABWhvbGRzAAAAAAAAAAAAAAEAAAPqAAAH0AAAAAdIb2xkUmVmAA==",
        "AAAAAQAAAGxXaGVuIHRoZSBvd25lciB3YW50cyB0byBiZSBhc2tlZC4gT2ZmIGJ5IGRlZmF1bHQ6IGEgdjUgdHJlYXN1cnkgbm9ib2R5IGhhcyBjb25maWd1cmVkCmJlaGF2ZXMgbGlrZSBhIHY0IG9uZS4AAAAAAAAACEFwcHJvdmFsAAAAAwAAAFVUaGUgdGhyZXNob2xkLCBpbiB0aGUgdHJlYXN1cnkncyB0b2tlbi4gMCB3aXRoIGBhc2tfZW5hYmxlZGAgPSBhc2sgZm9yIGV2ZXJ5IHBheW1lbnQuAAAAAAAACWFza19hYm92ZQAAAAAAAAsAAAAhSG9sZCBhIHBheW1lbnQgYWJvdmUgYGFza19hYm92ZWAuAAAAAAAAC2Fza19lbmFibGVkAAAAAAEAAABVSG9sZCBhIHBheW1lbnQgdG8gYW4gYWRkcmVzcyB0aGUgb3duZXIgaGFzIG5vdCBhcHByb3ZlZCwgaW5zdGVhZCBvZiByZWZ1c2luZyBpdCAoIzIpLgAAAAAAAA1hc2tfbmV3X3BheWVlAAAAAAAAAQ==",
        "AAAAAAAAAJ1FdmVyeSBhZ2VudCB3aXRoIGEgYnVkZ2V0IGVudHJ5LCBpbmNsdWRpbmcgb25lcyB3aG9zZSB0aW1lIGhhcyBydW4gb3V0IChjYWxsZXJzCmNvbXBhcmUgYHZhbGlkX3VudGlsYCB0byBub3c7IHRoZSBjb250cmFjdCBpdHNlbGYgaWdub3JlcyBhbiBleHBpcmVkIGJ1ZGdldCkuAAAAAAAABmFnZW50cwAAAAAAAAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAAD1gYWdlbnRgJ3Mgc3RvcmVkIGJ1ZGdldCwgaWYgYW55IOKAlCBpbmNsdWRpbmcgYW4gZXhwaXJlZCBvbmUuAAAAAAAABmJ1ZGdldAAAAAAAAQAAAAAAAAAFYWdlbnQAAAAAAAATAAAAAQAAA+gAAAfQAAAABkJ1ZGdldAAA",
        "AAAAAAAAAGtUb3RhbCBmdW5kcyBjdXJyZW50bHkgcmVzZXJ2ZWQgYnkgb3BlbiBlc2Nyb3dzICh0cmVhc3VyeSBiYWxhbmNlIG1pbnVzIHRoaXMKaXMgdGhlIHNwZW5kYWJsZSBmcmVlIGJhbGFuY2UpLgAAAAAGbG9ja2VkAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAAAAAAAHYmFsYW5jZQAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAaZGdW5kIHRoZSB0cmVhc3VyeSBmcm9tIGBmcm9tYCwgcmVmdXNpbmcgYW55dGhpbmcgdGhhdCB3b3VsZCB0YWtlIGl0cyBiYWxhbmNlIGFib3ZlIHRoZQpkZXBvc2l0IGNhcC4gVGhlIGNhcCBpcyB0aGUgYmV0YSdzIGV4cG9zdXJlIGJvdW5kIHdoaWxlIHRoZSBjb2RlIGlzIHVuYXVkaXRlZC4KCkEgcGxhaW4gdG9rZW4gdHJhbnNmZXIgdG8gdGhlIHRyZWFzdXJ5J3MgYWRkcmVzcyBkb2VzIG5vdCBwYXNzIHRocm91Z2ggaGVyZSDigJQgbm8KY29udHJhY3QgY2FuIHJlZnVzZSBpbmNvbWluZyBTQUMgdHJhbnNmZXJzIOKAlCBzbyB0aGUgY2FwIGJpbmRzIHRoZSBhcHAsIHRoZSBmYWN0b3J5IGFuZApldmVyeSBjbGllbnQgdGhhdCBmdW5kcyB0aHJvdWdoIGBkZXBvc2l0YCwgbm90IGEgc2VuZGVyIGRldGVybWluZWQgdG8gZ28gYXJvdW5kIGl0LgAAAAAAB2RlcG9zaXQAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAAAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAAAAAAAIYXBwcm92YWwAAAAAAAAAAQAAB9AAAAAIQXBwcm92YWw=",
        "AAAAAAAAAAAAAAAIYXBwcm92ZXIAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAAAAAAAIZ2V0X2hvbGQAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPoAAAH0AAAAARIb2xk",
        "AAAAAAAAAAAAAAAIaXNfcGF5ZWUAAAABAAAAAAAAAAVwYXllZQAAAAAAABMAAAABAAAAAQ==",
        "AAAAAAAAAKZGcmVlemUgc3BlbmRpbmcg4oCUIHRoZSBvd25lciBvciB0aGUgYXBwcm92ZXIuIFN0b3BwaW5nIGlzIHRoZSBzYWZlIGRpcmVjdGlvbiwgc28gdGhlCnNlY29uZCBwZXJzb24gb24gYSB0ZWFtIG1heSBkbyBpdDsgc3RhcnRpbmcgYWdhaW4gaXMgdGhlIG93bmVyJ3MgKGBzZXRfcGF1c2VkYCkuAAAAAAAIcGF1c2VfYnkAAAABAAAAAAAAAAJieQAAAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAABxBcHByb3ZlIGEgcGF5ZWUuIEFkbWluLW9ubHkuAAAACWFkZF9wYXllZQAAAAAAAAEAAAAAAAAABXBheWVlAAAAAAAAEwAAAAA=",
        "AAAAAAAAAEBTcGVuZCBpbnNpZGUgdGhlIHJvbGxpbmcgMjQtaG91ciB3aW5kb3cgKHRoZSAiZGFpbHkiIGFsbG93YW5jZSkuAAAACWRheV9zcGVudAAAAAAAAAAAAAABAAAACw==",
        "AAAAAAAAAAAAAAAJaXNfcGF1c2VkAAAAAAAAAAAAAAEAAAAB",
        "AAAAAAAAADJUaGUgbW9udGhseSBjYXAgb24gYHBheWVlYCwgb3IgMCB3aGVuIGl0IGhhcyBub25lLgAAAAAACXBheWVlX2NhcAAAAAAAAAEAAAAAAAAABXBheWVlAAAAAAAAEwAAAAEAAAAL",
        "AAAAAAAAAAAAAAAKZ2V0X2NvbmZpZwAAAAAAAAAAAAEAAAfQAAAABkNvbmZpZwAA",
        "AAAAAAAAAAAAAAAKZ2V0X2VzY3JvdwAAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6AAAB9AAAAAGRXNjcm93AAA=",
        "AAAAAAAAAJ5UYWtlIGV2ZXJ5IGFnZW50J3MgYnVkZ2V0IGF3YXkgYW5kIGRyb3AgZXZlcnkgaGVsZCBwYXltZW50IOKAlCBvbmUgc2lnbmF0dXJlIHRoYXQKbGVhdmVzIG9ubHkgdGhlIG93bmVyIGFibGUgdG8gbW92ZSBhbnl0aGluZy4gQWRtaW4tb25seTsgd29ya3Mgd2hpbGUgcGF1c2VkLgAAAAAACnJldm9rZV9hbGwAAAAAAAAAAAAA",
        "AAAAAAAAAcZHaXZlIGBhZ2VudGAgYSBidWRnZXQ6IGl0IG1heSBtb3ZlIHVwIHRvIGBsaW1pdGAgdW50aWwgYHZhbGlkX3VudGlsYCwgdG8gYHBheWVlc2AKb25seSB3aGVuIHRoZSBsaXN0IGlzIG5vdCBlbXB0eSAoZWFjaCBtdXN0IHN0aWxsIGJlIGEgcGF5ZWUgdGhlIHRyZWFzdXJ5IGFjY2VwdHMpLgpBZG1pbi1vbmx5LiBTZXR0aW5nIGl0IGFnYWluIGZvciB0aGUgc2FtZSBhZ2VudCByZXBsYWNlcyB0aGUgYnVkZ2V0IGFuZCBzdGFydHMgaXRzCnNwZW5kIGZyb20gemVybyAocm90YXRpb24pOyBvdGhlciBhZ2VudHMgYXJlIHVudG91Y2hlZC4KClRoZSBvd25lciBoYXMgbm8gYnVkZ2V0IGFuZCBjYW5ub3QgYmUgZ2l2ZW4gb25lLCBhbmQgdGhlIGFwcHJvdmVyIGNhbm5vdCBiZSBhbiBhZ2VudDoKdGhlIG9uZSB3aG8gYW5zd2VycyBhIHF1ZXN0aW9uIG11c3Qgbm90IGJlIHRoZSBvbmUgd2hvIGFza3MgaXQuAAAAAAAKc2V0X2J1ZGdldAAAAAAABAAAAAAAAAAFYWdlbnQAAAAAAAATAAAAAAAAAAt2YWxpZF91bnRpbAAAAAAGAAAAAAAAAAVsaW1pdAAAAAAAAAsAAAAAAAAABnBheWVlcwAAAAAD6gAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAMlVcGRhdGUgdGhlIHNwZW5kaW5nIGxpbWl0cywgZWZmZWN0aXZlIGltbWVkaWF0ZWx5LiBBZG1pbi1vbmx5LiBJZiB0aGUgbmV3CmRhaWx5IGxpbWl0IGlzIGJlbG93IHdoYXQgdGhlIHdpbmRvdyBhbHJlYWR5IGhvbGRzLCBzcGVuZGluZyByZXN1bWVzIG9uY2UKdGhlIHdpbmRvdyBkcmFpbnMg4oCUIHRoYXQgaXMgdGhlIGludGVuZGVkIGJlaGF2aW91ci4AAAAAAAAKc2V0X2xpbWl0cwAAAAAAAgAAAAAAAAALZGFpbHlfbGltaXQAAAAACwAAAAAAAAAOcGVyX3Rhc2tfbGltaXQAAAAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAQdGcmVlemUvdW5mcmVlemUgc3BlbmRpbmcgKHBheSwgYXBwcm92ZV9ob2xkLCBjcmVhdGVfZXNjcm93LCByZWxlYXNlX2VzY3JvdykuCkFkbWluLW9ubHkuIEV4aXQgcGF0aHMg4oCUIHJlZnVuZF9lc2Nyb3csIGFkbWluX3dpdGhkcmF3LCBkZWNsaW5pbmcgYSBob2xkLCByZXZva2luZyBhCmJ1ZGdldCwgYW5kIGV2ZXJ5IGFkbWluIHNldHRlciDigJQga2VlcCB3b3JraW5nIHdoaWxlIHBhdXNlZCwgc28gYW4gaW5jaWRlbnQgY2FuIGFsd2F5cwpiZSB1bndvdW5kLgAAAAAKc2V0X3BhdXNlZAAAAAAAAQAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAA==",
        "AAAAAAAAAKxDdW11bGF0aXZlIHNwZW5kIHJlY29yZGVkIGFnYWluc3QgYHRhc2tfaWRgIOKAlCBhbiBhdHRyaWJ1dGlvbiBsZWRnZXIsIG5vdCBhIGNhcC4KKFRoZSBwZXItY2FsbCBsaW1pdCBpcyBgQ29uZmlnLnBlcl90YXNrX2xpbWl0YDsgdGhlIGN1bXVsYXRpdmUgYm91bmQgaXMgdGhlIGRhaWx5IHdpbmRvdy4pAAAACnRhc2tfc3BlbnQAAAAAAAEAAAAAAAAAB3Rhc2tfaWQAAAAABgAAAAEAAAAL",
        "AAAAAAAAAKFUaGUgY3VycmVudCBVVEMgY2FsZW5kYXIgbW9udGggYXMgYHllYXIgKiAxMiArIChtb250aCAtIDEpYCDigJQgdGhlIGtleSBldmVyeSBtb250aGx5CmZpZ3VyZSBpcyBzdG9yZWQgdW5kZXIsIHNvIGNsaWVudHMgbmV2ZXIgcmUtZGVyaXZlIHRoZSBjYWxlbmRhciB0aGVtc2VsdmVzLgAAAAAAAAp0aGlzX21vbnRoAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAE5Nb3N0IHRoaXMgdHJlYXN1cnkgdGFrZXMgaW4gdGhyb3VnaCBgZGVwb3NpdGAgKDAgPSB1bmNhcHBlZCkuIEZpeGVkIGF0IGRlcGxveS4AAAAAAAtkZXBvc2l0X2NhcAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAE1BZ2VudC1tb3ZlZCB2YWx1ZSBpbiBgbW9udGhgIChzZWUgYHRoaXNfbW9udGhgKSwgZXNjcm93IGNvbW1pdG1lbnRzIGluY2x1ZGVkLgAAAAAAAAttb250aF9zcGVudAAAAAABAAAAAAAAAAVtb250aAAAAAAAAAQAAAABAAAACw==",
        "AAAAAAAAAENXaGF0IGBwYXllZWAgaGFzIGJlZW4gcGFpZCAob3IgaGFkIGNvbW1pdHRlZCBpbiBlc2Nyb3cpIGluIGBtb250aGAuAAAAAAtwYXllZV9zcGVudAAAAAACAAAAAAAAAAVwYXllZQAAAAAAABMAAAAAAAAABW1vbnRoAAAAAAAABAAAAAEAAAAL",
        "AAAAAAAAAoNSZWxlYXNlIGEgaGVsZCBwYXltZW50OiBgYnlgIGlzIHRoZSBvd25lciBvciB0aGUgYXBwcm92ZXIuIEV2ZXJ5IGxpbWl0IGlzIGNoZWNrZWQKYWdhaW4gbm93IGFuZCB0aGUgcGF5bWVudCBpcyBjaGFyZ2VkIG5vdywgdG8gdGhlIGJ1ZGdldCBvZiB0aGUgYWdlbnQgdGhhdCBhc2tlZCDigJQgc28KYSByZWxlYXNlIGNhbiBmYWlsIG9uIGEgbGltaXQgZXhhY3RseSBhcyB0aGUgcGF5bWVudCB3b3VsZCwgYW5kIHRoZSBhZ2VudCBtdXN0IHN0aWxsCmhvbGQgYSBsaXZlIGJ1ZGdldC4KCkEgcGF5bWVudCB0aGF0IHdhcyBoZWxkIGJlY2F1c2UgaXRzIHBheWVlIHdhcyBuZXcgY2FuIGJlIHJlbGVhc2VkIGJ5IHRoZSBvd25lciBvbmx5IOKAlAp3aGF0ZXZlciBoYXMgaGFwcGVuZWQgdG8gdGhhdCBhZGRyZXNzIHNpbmNlOiB0aGUgcXVlc3Rpb24gd2FzIHRoZSBvd25lcidzLgpgYWRkX3BheWVlYCAob3duZXIgb25seSkgYXBwcm92ZXMgdGhlIGFkZHJlc3MgYXMgd2VsbCwgc28gdGhlIG5leHQgcGF5bWVudCB0byBpdCBpcwpub3QgYSBuZXcgcGF5ZWUnczsgd2l0aG91dCBpdCB0aGlzIG9uZSBwYXltZW50IGdvZXMgYW5kIHRoZSBhZGRyZXNzIHN0YXlzIHVuYXBwcm92ZWQuCgpOb2JvZHkgcmVsZWFzZXMgdGhlaXIgb3duIHJlcXVlc3QuAAAAAAxhcHByb3ZlX2hvbGQAAAADAAAAAAAAAAJieQAAAAAAEwAAAAAAAAACaWQAAAAAAAYAAAAAAAAACWFkZF9wYXllZQAAAAAAAAEAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAMZTYXkgbm8gdG8gYSBoZWxkIHBheW1lbnQ6IG5vdGhpbmcgaXMgcGFpZCBhbmQgbm90aGluZyB3YXMgY2hhcmdlZC4gYGJ5YCBpcyB0aGUgb3duZXIsCnRoZSBhcHByb3Zlciwgb3IgdGhlIGFnZW50IHRoYXQgYXNrZWQgKHdpdGhkcmF3aW5nIGl0cyBvd24gcmVxdWVzdCkuIFdvcmtzIHdoaWxlCnBhdXNlZCwgYW5kIG9uIGFuIGV4cGlyZWQgaG9sZC4AAAAAAAxkZWNsaW5lX2hvbGQAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAA0dUb3RhbCBhZ2VudC1tb3ZlZCB2YWx1ZSBpbnNpZGUgdGhlIGNsb3NlZCBVVEMgZGF5IGBwZXJpb2RfaWRgCihgcGVyaW9kX2lkID0gdGltZXN0YW1wIC8gODY0MDBgKSDigJQgdGhlIGZpZ3VyZSBhIGNvbXBsaWFuY2UgcHJvb2YgY29tbWl0cyB0by4KCkRlbGliZXJhdGVseSBOT1QgYGRheV9zcGVudGA6IHRoZSByb2xsaW5nIHdpbmRvdyBhbnN3ZXJzICJob3cgbXVjaCBhbGxvd2FuY2UgaXMKbGVmdCByaWdodCBub3ciIGFuZCBjaGFuZ2VzIGV2ZXJ5IGhvdXIsIHNvIGEgcHJvb2YgY291bGQgbmV2ZXIgYmluZCB0byBpdC4gVGhpcwpzdW1zIHRoZSAyNCBmaXhlZCBidWNrZXRzIG9mIG9uZSBjYWxlbmRhciBkYXksIGdpdmluZyBhIHZhbHVlIHRoYXQgaXMgZmluYWwgb25jZQp0aGUgZGF5IGNsb3Nlcy4gKFRoZSBidWNrZXRzIGFyZSBub3QgZXh0ZW5kZWQ6IGFib3V0IGZvdXIgbW9udGhzIG9uLCByZWFkaW5nIGEgZGF5Cm5lZWRzIGl0cyBlbnRyaWVzIHJlc3RvcmVkIGZpcnN0IOKAlCB0aGUgdmFsdWUgZG9lcyBub3QgY2hhbmdlLCB0aGUgcmVhZCBjb3N0cyBtb3JlLikKCiJNb3ZlZCIgaW5jbHVkZXMgZXNjcm93IGNvbW1pdG1lbnRzLCBub3QganVzdCBzZXR0bGVkIHBheW1lbnRzIOKAlCBgY3JlYXRlX2VzY3Jvd2AKY2hhcmdlcyB0aGUgc2FtZSBidWNrZXRzLCBiZWNhdXNlIGxvY2tpbmcgdGhlIGJhbGFuY2UgaXMgdGhlIGFnZW50IGV4ZXJjaXNpbmcgaXRzCmJ1ZGdldCB3aGV0aGVyIG9yIG5vdCB0aGUgZnVuZHMgZXZlciBsZWF2ZS4gQSBoZWxkIHBheW1lbnQgaXMgaW4gaXQgb25seSBvbmNlIGl0IGlzCnJlbGVhc2VkLCBvbiB0aGUgZGF5IG9mIHRoZSByZWxlYXNlLgAAAAAMcGVyaW9kX3NwZW50AAAAAQAAAAAAAAAJcGVyaW9kX2lkAAAAAAAABgAAAAEAAAAL",
        "AAAAAAAAADFSZW1vdmUgYSBwYXllZSBmcm9tIHRoZSBhcHByb3ZlZCBzZXQuIEFkbWluLW9ubHkuAAAAAAAADHJlbW92ZV9wYXllZQAAAAEAAAAAAAAABXBheWVlAAAAAAAAEwAAAAA=",
        "AAAAAAAAAi5DaG9vc2Ugd2hlbiBhIHBheW1lbnQgd2FpdHMgZm9yIGEgeWVzOiBhYm92ZSBhbiBhbW91bnQgKGBhc2tfZW5hYmxlZGAgKyBgYXNrX2Fib3ZlYCwKd2hlcmUgMCBhc2tzIGZvciBldmVyeSBwYXltZW50KSwgYW5kL29yIHdoZW4gaXQgZ29lcyB0byBhbiBhZGRyZXNzIG5vdCB5ZXQgYXBwcm92ZWQKKGBhc2tfbmV3X3BheWVlYDsgd2l0aG91dCBpdCBzdWNoIGEgcGF5bWVudCBpcyByZWZ1c2VkLCBhcyBpbiB2NCkuIEFkbWluLW9ubHkuCgpUaGUgdGhyZXNob2xkIHNpdHMgKmluc2lkZSogdGhlIGxpbWl0czogYSBwYXltZW50IGEgbGltaXQgcmVmdXNlcyBpcyBzdGlsbCByZWZ1c2VkLApuZXZlciBoZWxkLiBBbmQgaXQgaXMgYSB0aHJlc2hvbGQgb24gb25lIHBheW1lbnQsIG5vdCBvbiBhIHN1bTogYW4gYWdlbnQgY2FuIG1ha2UKc2V2ZXJhbCBwYXltZW50cyBqdXN0IHVuZGVyIGl0LCBhbmQgd2hhdCBib3VuZHMgdGhvc2UgaXMgd2hhdCBhbHdheXMgZGlkIOKAlCBpdHMKYnVkZ2V0LCB0aGUgZGFpbHkgbGltaXQsIHRoZSBtb250aGx5IGxpbWl0IGFuZCB0aGUgcGF5ZWUgY2Fwcy4AAAAAAAxzZXRfYXBwcm92YWwAAAADAAAAAAAAAAthc2tfZW5hYmxlZAAAAAABAAAAAAAAAAlhc2tfYWJvdmUAAAAAAAALAAAAAAAAAA1hc2tfbmV3X3BheWVlAAAAAAAAAQAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAc9OYW1lIGEgc2Vjb25kIGFkZHJlc3MgdGhhdCBtYXkgcmVsZWFzZSBoZWxkIHBheW1lbnRzIHRvIGFwcHJvdmVkIHBheWVlcywgZGVjbGluZQp0aGVtLCBhbmQgcGF1c2UuIEFkbWluLW9ubHkuIEl0IGNhbiBkbyBub3RoaW5nIGVsc2U6IG5vdCB3aXRoZHJhdywgbm90IGFwcHJvdmUgYSBuZXcKcGF5ZWUsIG5vdCBjaGFuZ2UgYSBsaW1pdCwgbm90IGFkZCBvciByZW1vdmUgYW4gYWdlbnQsIG5vdCByZXN1bWUgYWZ0ZXIgYSBwYXVzZS4KCkl0IGhhcyB0byBiZSBzb21lYm9keSBlbHNlOiBub3QgdGhlIG93bmVyICh3aG8gY2FuIGFscmVhZHkgZG8gYWxsIG9mIGl0KSwgYW5kIG5vdCBhbgphZ2VudCDigJQgYW4gYXBwcm92ZXIgdGhhdCBhbHNvIHNwZW5kcyB3b3VsZCBiZSBhbnN3ZXJpbmcgaXRzIGZlbGxvdyBhZ2VudHMnIHF1ZXN0aW9ucwp3aXRoIGEga2V5IHRoYXQgc2l0cyBvbiBhbiBhZ2VudCdzIG1hY2hpbmUuAAAAAAxzZXRfYXBwcm92ZXIAAAABAAAAAAAAAAhhcHByb3ZlcgAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAdtBdG9taWMgaW5pdCBhdCBkZXBsb3kgdGltZSAobm8gZnJvbnQtcnVubmFibGUgYGluaXRpYWxpemVgKS4KTGltaXRzIGFyZSB2YWxpZGF0ZWQgaGVyZSBzbyBhIHRyZWFzdXJ5IGNhbiBuZXZlciBleGlzdCB3aXRoIGEgcG9saWN5CnRoYXQgY29udHJhZGljdHMgaXRzZWxmIChlLmcuIHBlci1wYXltZW50IGFib3ZlIGRhaWx5KS4KCmBkZXBvc2l0X2NhcGAgKDAgPSBub25lKSBpcyBmaXhlZCBmb3IgdGhlIHRyZWFzdXJ5J3MgbGlmZTogbm90aGluZyBjYW4gcmFpc2UgaXQsIHNvIGEKZmFjdG9yeSB0aGF0IHBpbnMgb25lIGhhbmRzIG91dCB0cmVhc3VyaWVzIHRoZSBvd25lciBjYW5ub3Qgb3Zlci1mdW5kIHRocm91Z2ggYGRlcG9zaXRgLgoKVGhlcmUgaXMgb25lIGtleSB3aXRob3V0IGEgYnVkZ2V0LCB0aGUgb3duZXIncy4gdjQncyBjb25zdHJ1Y3RvciBhbHNvIHRvb2sgYSAicm9vdAphZ2VudCI7IHY1IGhhcyBub25lIHRvIHRha2UuAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAABQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAC2RhaWx5X2xpbWl0AAAAAAsAAAAAAAAADnBlcl90YXNrX2xpbWl0AAAAAAALAAAAAAAAAAtkZXBvc2l0X2NhcAAAAAALAAAAAA==",
        "AAAAAAAAApBgYWdlbnRgIHJlc2VydmVzIGBhbW91bnRgIGZvciBgcGF5ZWVgIGFnYWluc3QgYSBmdXR1cmUtZGVsaXZlcmVkIHRhc2suIFRoZSBmdW5kcwpzdGF5IGluIHRoZSB0cmVhc3VyeSAobG9ja2VkLCBub3QgdHJhbnNmZXJyZWQpIHVudGlsIHRoZSBvd25lciByZWxlYXNlcyB0aGVtIG9yIHRoZXkKYXJlIHJlZnVuZGVkIGFmdGVyIGBkZWFkbGluZWAuIFN1YmplY3QgdG8gdGhlIHNhbWUgcGF5ZWUgZ2F0ZSBhbmQgbGltaXRzIGFzIGEgZGlyZWN0CnBheW1lbnQsIGFsbCBjaGFyZ2VkIGhlcmUsIGF0IGNvbW1pdG1lbnQgdGltZSAoc2VlIHRoZSByZWFzb25pbmcgaW5saW5lIGJlbG93KS4KCk5vdGhpbmcgbGVhdmVzIHRoZSB0cmVhc3VyeSB3aXRob3V0IHRoZSBvd25lcidzIG93biBgcmVsZWFzZV9lc2Nyb3dgLCBzbyBhbiBlc2Nyb3cgaXMKbmV2ZXIgaGVsZCBmb3IgYXBwcm92YWwg4oCUIGFuZCBpdHMgcGF5ZWUgbXVzdCBhbHJlYWR5IGJlIG9uZSB0aGUgdHJlYXN1cnkgYWNjZXB0cy4KClRoZSBkZWFkbGluZSBjYW4gYmUgYXQgbW9zdCBhcyBmYXIgb3V0IGFzIHRoZSBuZXR3b3JrIGtlZXBzIGFuIGVudHJ5IGFsaXZlLCBsZXNzIGEKd2VlazogYW4gZXNjcm93IG11c3QgbmV2ZXIgYmUgYXJjaGl2ZWQgd2hpbGUgdGhlIGxvY2sgc3RpbGwgY291bnRzIGl0LgAAAA1jcmVhdGVfZXNjcm93AAAAAAAABQAAAAAAAAAFYWdlbnQAAAAAAAATAAAAAAAAAAd0YXNrX2lkAAAAAAYAAAAAAAAABXBheWVlAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAhkZWFkbGluZQAAAAYAAAABAAAD6QAAAAYAAAAD",
        "AAAAAAAAAAAAAAANbW9udGhseV9saW1pdAAAAAAAAAAAAAABAAAACw==",
        "AAAAAAAAAS1BZnRlciB0aGUgZGVhZGxpbmUsIHRoZSBhZ2VudCB0aGF0IGNvbW1pdHRlZCBhbiBlc2Nyb3cgcmVjbGFpbXMgaXQg4oCUIHRoZSBsb2NrIGlzCnJlbGVhc2VkIGJhY2sgdG8gdGhlIHRyZWFzdXJ5J3MgZnJlZSBiYWxhbmNlLiBObyB0cmFuc2Zlciwgbm8gc3BlbmQgcmVjb3JkZWQsCmFuZCB0aGUgYWdlbnQncyBidWRnZXQgaXMgTk9UIHJlc3RvcmVkIChjb25zZXJ2YXRpdmU6IHRoZSBjYXAgYm91bmRzIHdoYXQgYW4gYWdlbnQKbWF5IGNvbW1pdCkuIERlbGliZXJhdGVseSB3b3JrcyB3aGlsZSBwYXVzZWQgKGV4aXQgcGF0aCkuAAAAAAAADXJlZnVuZF9lc2Nyb3cAAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAKJUYWtlIGBhZ2VudGAncyBidWRnZXQgYXdheSwgbm93LCB0b2dldGhlciB3aXRoIGV2ZXJ5IHBheW1lbnQgb2YgaXRzIHRoYXQgaXMgd2FpdGluZwpmb3IgYXBwcm92YWwuIEFkbWluLW9ubHk7IGRlbGliZXJhdGVseSB3b3JrcyB3aGlsZSBwYXVzZWQgKGluY2lkZW50IHJlc3BvbnNlKS4AAAAAAA1yZXZva2VfYnVkZ2V0AAAAAAAAAQAAAAAAAAAFYWdlbnQAAAAAAAATAAAAAA==",
        "AAAAAAAAAR9Nb3N0IGBwYXllZWAgbWF5IHJlY2VpdmUgcGVyIFVUQyBjYWxlbmRhciBtb250aC4gQWRtaW4tb25seTsgMCByZW1vdmVzIHRoZSBjYXAuIFRoZSBjYXAKZG9lcyBub3QgYXBwcm92ZSB0aGUgcGF5ZWUg4oCUIGl0IG5hcnJvd3Mgd2hhdCBhbiBhcHByb3ZlZCAob3IgcmVwdXRhdGlvbi1nYXRlZCkgcGF5ZWUKY2FuIGJlIHBhaWQuIENhcHBpbmcgdGhlIGFnZW50J3Mgb3duIGZsb2F0IGFkZHJlc3MgaXMgd2hhdCBib3VuZHMgbW9uZXkgdGhhdCBoYXMgbGVmdAp0aGUgdHJlYXN1cnkncyBwcm90ZWN0aW9uLgAAAAANc2V0X3BheWVlX2NhcAAAAAAAAAIAAAAAAAAABXBheWVlAAAAAAAAEwAAAAAAAAADY2FwAAAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAW5Pd25lciByZWNsYWltcyBmcmVlICh1bmxvY2tlZCkgZnVuZHMgd2l0aCB0aGVpciBvd24gc2lnbmF0dXJlLiBEZWxpYmVyYXRlbHkKZXhlbXB0IGZyb20gcGF1c2UsIHRoZSBwYXllZSBnYXRlLCBhbmQgdGhlIHJvbGxpbmcgd2luZG93OiB0aG9zZSBib3VuZAoqZGVsZWdhdGVkKiBhZ2VudCBzcGVuZGluZywgYW5kIHRoZSBleGl0IHBhdGggbXVzdCB3b3JrIGV4YWN0bHkgd2hlbiBsaW1pdHMKYXJlIGV4aGF1c3RlZCBvciBzcGVuZGluZyBpcyBmcm96ZW4uIEVzY3Jvdy1sb2NrZWQgZnVuZHMgc3RheSBsb2NrZWQgKHRoZQpjb21taXRtZW50IHRvIHBheWVlcyBzdXJ2aXZlczsgcmVmdW5kIGlzIHRoZSBlc2NhcGUgaGF0Y2ggZm9yIHRob3NlKS4AAAAAAA5hZG1pbl93aXRoZHJhdwAAAAAAAgAAAAAAAAACdG8AAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAADtSZW1vdmUgdGhlIHNlY29uZCBhcHByb3Zlci4gQWRtaW4tb25seTsgd29ya3Mgd2hpbGUgcGF1c2VkLgAAAAAOY2xlYXJfYXBwcm92ZXIAAAAAAAAAAAAA",
        "AAAAAAAAAQVBZG1pbiAodGhlIG93bmVyIC8gaGlyZXIpIGFwcHJvdmVzIGRlbGl2ZXJ5IOKGkiByZWxlYXNlIHRoZSBsb2NrZWQgZnVuZHMgdG8gdGhlCnBheWVlLiBUaGUgcm9sbGluZyB3aW5kb3cgd2FzIGFscmVhZHkgY2hhcmdlZCB3aGVuIHRoZSBlc2Nyb3cgd2FzIGNyZWF0ZWQsIHNvCnJlbGVhc2UgZG9lcyBub3QgY2hlY2sgb3IgY2hhcmdlIGl0IGFnYWluOyB0aGUgc3BlbmQgaXMgYWNjb3VudGVkIHBlciB0YXNrCmV4YWN0bHkgbGlrZSBhIGRpcmVjdCBgcGF5YC4AAAAAAAAOcmVsZWFzZV9lc2Nyb3cAAAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAJtUaGUgcGF5ZWUtc2V0IE1lcmtsZSByb290IHRoaXMgdHJlYXN1cnkgcHVibGlzaGVzLCBvciBgTm9uZWAgaWYgdGhlIG93bmVyIG5ldmVyCmRlY2xhcmVkIG9uZSAoaW4gd2hpY2ggY2FzZSBubyBjb21wbGlhbmNlIHByb29mIGNhbiBiZSBjaGVja2VkIGFnYWluc3QgaXQpLgAAAAAOd2hpdGVsaXN0X3Jvb3QAAAAAAAAAAAABAAAD6AAAA+4AAAAg",
        "AAAAAAAAAN9Nb3N0IHRoZSBhZ2VudHMgbWF5IG1vdmUgcGVyIFVUQyBjYWxlbmRhciBtb250aCwgYWNyb3NzIGV2ZXJ5IHBheWVlLiBBZG1pbi1vbmx5OwowIHJlbW92ZXMgdGhlIG1vbnRobHkgbGltaXQuIExpa2UgdGhlIGRhaWx5IGxpbWl0LCBsb3dlcmluZyBpdCBiZWxvdyB3aGF0IHRoZSBtb250aAphbHJlYWR5IGhvbGRzIHNpbXBseSBzdG9wcyBzcGVuZGluZyB1bnRpbCB0aGUgbW9udGggdHVybnMuAAAAABFzZXRfbW9udGhseV9saW1pdAAAAAAAAAEAAAAAAAAABWxpbWl0AAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAg9QdWJsaXNoIHRoZSBNZXJrbGUgcm9vdCBvZiB0aGUgcGF5ZWUgc2V0IHRoYXQgY29tcGxpYW5jZSBwcm9vZnMgYXJlIGNoZWNrZWQKYWdhaW5zdC4gQWRtaW4tb25seTogdGhlIHJvb3QgSVMgdGhlIG93bmVyJ3MgcG9saWN5IHN0YXRlbWVudCwgc28gYW4gYWdlbnQgdGhhdApjb3VsZCB3cml0ZSBpdCB3b3VsZCBiZSBjaG9vc2luZyB0aGUgcGF5ZWUgc2V0IGl0cyBvd24gcHJvb2YgaXMgdmVyaWZpZWQgYWdhaW5zdC4KClRoZSByb290IGlzIG5vdCBkZXJpdmVkIGZyb20gYERhdGFLZXk6OlBheWVlYCDigJQgdGhlIHdoaXRlbGlzdCBpcyBhIGtleS1wZXItcGF5ZWUKbWFwIHdpdGggbm8gb24tY2hhaW4gZW51bWVyYXRpb24sIGFuZCB0aGUgY2lyY3VpdCdzIFBvc2VpZG9uIGhhc2ggaGFzIG5vIGhvc3QKaW1wbGVtZW50YXRpb24gdG8gcmVidWlsZCBpdCB3aXRoLiBUaGUgb3duZXIgY29tcHV0ZXMgaXQgb2ZmLWNoYWluIGFuZCBhbmNob3JzIGl0CmhlcmU7IHRoZSBldmVudCBtYWtlcyBldmVyeSBjaGFuZ2UgYXVkaXRhYmxlLgAAAAASc2V0X3doaXRlbGlzdF9yb290AAAAAAABAAAAAAAAAARyb290AAAD7gAAACAAAAAA",
        "AAAAAAAAAV5BZG1pbiB1bmlsYXRlcmFsbHkgY2FuY2VscyBhbiBvcGVuIGVzY3JvdyDigJQgdGhlIGxvY2sgcmV0dXJucyB0byB0aGUgZnJlZQpiYWxhbmNlLCBub3RoaW5nIGlzIHBhaWQsIG5vIGRlYWRsaW5lIG5lZWRlZC4gVGhpcyBpcyB0aGUgaW5jaWRlbnQtcmVzcG9uc2UKcGF0aDogYSBjb21wcm9taXNlZCBhZ2VudCBjb3VsZCBvdGhlcndpc2UgdGllIHVwIHRoZSB0cmVhc3VyeSBpbiBlc2Nyb3dzIGl0CmFsb25lIGNhbiByZWZ1bmQuIERlbGliZXJhdGVseSB3b3JrcyB3aGlsZSBwYXVzZWQgKGV4aXQgcGF0aCk7IHRoZSBhZ2VudCdzIGJ1ZGdldCBpcwpOT1QgcmVzdG9yZWQgKGNvbnNpc3RlbnQgd2l0aCByZWZ1bmQpLgAAAAAAE2FkbWluX2NhbmNlbF9lc2Nyb3cAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAEFUaGUgYWN0aXZlIHJlcHV0YXRpb24gZ2F0ZSwgaWYgYW55OiBgKHJlZ2lzdHJ5LCBtaW5fcmVwdXRhdGlvbilgLgAAAAAAABVnZXRfcmVwdXRhdGlvbl9wb2xpY3kAAAAAAAAAAAAAAQAAA+gAAAPtAAAAAgAAABMAAAAL",
        "AAAAAAAAASpTZXQgKG9yIHVwZGF0ZSkgdGhlIHJlcHV0YXRpb24gZ2F0ZS4gQWRtaW4tb25seS4gV2l0aCBgbWluX3JlcHV0YXRpb24gPiAwYCwKYSBwYXllZSB0aGF0IGlzIE5PVCBvbiB0aGUgd2hpdGVsaXN0IGNhbiBzdGlsbCBiZSBwYWlkIHdoZW4gaXRzIHNjb3JlIGZyb20KYHJlZ2lzdHJ5YCBpcyA+PSBgbWluX3JlcHV0YXRpb25gIOKAlCB0dXJuaW5nIHRoZSBzdGF0aWMgYWxsb3dsaXN0IGludG8gYW4KZWFybmVkLXRydXN0IGdhdGUuIFNldCBgbWluX3JlcHV0YXRpb24gPSAwYCB0byBkaXNhYmxlICh3aGl0ZWxpc3Qtb25seSkuAAAAAAAVc2V0X3JlcHV0YXRpb25fcG9saWN5AAAAAAAAAgAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAA5taW5fcmVwdXRhdGlvbgAAAAAACwAAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    pay: this.txFromJSON<Result<Payment>>,
        bump: this.txFromJSON<Result<void>>,
        holds: this.txFromJSON<Array<HoldRef>>,
        agents: this.txFromJSON<Array<string>>,
        budget: this.txFromJSON<Option<Budget>>,
        locked: this.txFromJSON<i128>,
        balance: this.txFromJSON<i128>,
        deposit: this.txFromJSON<Result<void>>,
        version: this.txFromJSON<u32>,
        approval: this.txFromJSON<Approval>,
        approver: this.txFromJSON<Option<string>>,
        get_hold: this.txFromJSON<Option<Hold>>,
        is_payee: this.txFromJSON<boolean>,
        pause_by: this.txFromJSON<Result<void>>,
        add_payee: this.txFromJSON<null>,
        day_spent: this.txFromJSON<i128>,
        is_paused: this.txFromJSON<boolean>,
        payee_cap: this.txFromJSON<i128>,
        get_config: this.txFromJSON<Config>,
        get_escrow: this.txFromJSON<Option<Escrow>>,
        revoke_all: this.txFromJSON<null>,
        set_budget: this.txFromJSON<Result<void>>,
        set_limits: this.txFromJSON<Result<void>>,
        set_paused: this.txFromJSON<null>,
        task_spent: this.txFromJSON<i128>,
        this_month: this.txFromJSON<u32>,
        deposit_cap: this.txFromJSON<i128>,
        month_spent: this.txFromJSON<i128>,
        payee_spent: this.txFromJSON<i128>,
        approve_hold: this.txFromJSON<Result<void>>,
        decline_hold: this.txFromJSON<Result<void>>,
        period_spent: this.txFromJSON<i128>,
        remove_payee: this.txFromJSON<null>,
        set_approval: this.txFromJSON<Result<void>>,
        set_approver: this.txFromJSON<Result<void>>,
        create_escrow: this.txFromJSON<Result<u64>>,
        monthly_limit: this.txFromJSON<i128>,
        refund_escrow: this.txFromJSON<Result<void>>,
        revoke_budget: this.txFromJSON<null>,
        set_payee_cap: this.txFromJSON<Result<void>>,
        admin_withdraw: this.txFromJSON<Result<void>>,
        clear_approver: this.txFromJSON<null>,
        release_escrow: this.txFromJSON<Result<void>>,
        whitelist_root: this.txFromJSON<Option<Buffer>>,
        set_monthly_limit: this.txFromJSON<Result<void>>,
        set_whitelist_root: this.txFromJSON<null>,
        admin_cancel_escrow: this.txFromJSON<Result<void>>,
        get_reputation_policy: this.txFromJSON<Option<readonly [string, i128]>>,
        set_reputation_policy: this.txFromJSON<null>
  }
}