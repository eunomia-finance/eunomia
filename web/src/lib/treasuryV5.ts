// Treasury v5, as the app reads and drives it: a budget per agent, payments held for a yes or
// a no, and a second address that may answer.
//
// Three parts. Reading: one typed picture of the treasury (`readV5State`). Deciding: who the
// connected address is to it and what the contract will let that address do with each held
// payment (`roleOf`, `holdOptions`) — pure, so a screen can only offer what the chain would
// accept. Acting: one function per call, built the way userTreasury.ts builds v4's.
//
// The rules encoded here are the contract's own (contracts/treasury_v5/src/lib.rs,
// `approve_hold`, `decline_hold`, `pause_by`); a rule that changes there changes here.
import { Client as V5Client } from "./treasuryV5Client";
import type { SubmittableTx, TxExecutor } from "./executor";
import { sendTx, type PayResult, type V4Limits } from "./userTreasury";
import { tx } from "./i18n";
import { NETWORK_PASSPHRASE, RPC_URL } from "../config";

/** The contract's own bounds (lib.rs constants), for a form to count against. */
export const MAX_AGENTS = 8;
export const MAX_TASK_PAYEES = 16;
export const MAX_OPEN_HOLDS = 16;
export const MAX_HOLDS_PER_AGENT = 4;
export const MAX_BUMP = 16;
/** How long a held payment waits before it can only be declined. */
export const HOLD_SECONDS = 7 * 86_400;

/** One agent's budget. An entry whose time has passed is still listed (`budgetIsLive`). */
export interface AgentBudget {
  agent: string;
  /** UNIX seconds */
  validUntil: number;
  limit: bigint;
  spent: bigint;
  /** the payees this agent may pay; empty = any payee the treasury accepts */
  payees: string[];
}

/** A payment waiting for an answer. Nothing is reserved for it and no limit is charged. */
export interface HeldPayment {
  id: bigint;
  agent: string;
  to: string;
  amount: bigint;
  taskId: bigint;
  /** `to` was not an approved payee when the payment was asked for */
  newPayee: boolean;
  /** whether `to` is an approved payee now */
  payeeApproved: boolean;
  /** UNIX seconds */
  created: number;
  /** UNIX seconds; from then on it can only be declined */
  expires: number;
}

/** When the owner wants to be asked. */
export interface ApprovalRules {
  /** hold a payment above `askAbove` */
  askEnabled: boolean;
  /** the threshold on one payment; 0 with `askEnabled` asks for every payment */
  askAbove: bigint;
  /** hold a payment to an address not yet approved, instead of refusing it */
  askNewPayee: boolean;
}

export interface V5State {
  version: 5;
  admin: string;
  token: string;
  dailyLimit: bigint;
  perTaskLimit: bigint;
  balance: bigint;
  daySpent: bigint;
  /** reserved by open escrows */
  locked: bigint;
  paused: boolean;
  approval: ApprovalRules;
  approver: string | null;
  agents: AgentBudget[];
  holds: HeldPayment[];
  /** the monthly and deposit figures v4 introduced; `sessionPayees` is always empty here —
   *  in v5 a payee list belongs to an agent's budget */
  limits: V4Limits;
}

// ---- reading -------------------------------------------------------------------

/** The reads the state is built from — the contract client, or a stand-in in a test. */
export type V5Reads = Pick<
  V5Client,
  | "version"
  | "get_config"
  | "balance"
  | "day_spent"
  | "locked"
  | "is_paused"
  | "approval"
  | "approver"
  | "agents"
  | "budget"
  | "holds"
  | "get_hold"
  | "is_payee"
  | "this_month"
  | "monthly_limit"
  | "month_spent"
  | "deposit_cap"
>;

/** A client that only reads: simulations against the SDK's null account, no signer. */
export function readOnlyV5(contractId: string): V5Client {
  return new V5Client({ contractId, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });
}

/** What the treasury says it is: 5, 4, or 0 for one older than `version()` itself. */
export async function treasuryVersion(client: Pick<V5Reads, "version">): Promise<number> {
  try {
    return (await client.version()).result;
  } catch {
    return 0;
  }
}

/** The whole v5 picture in one read. A hold the list still names but whose entry is gone
 *  (declined a moment ago, or archived) is left out: there is nothing to answer. */
export async function readV5State(client: V5Reads): Promise<V5State> {
  const [cfg, balance, daySpent, locked, paused, approval, approver, agentIds, holdRefs, month] = await Promise.all([
    client.get_config(),
    client.balance(),
    client.day_spent(),
    client.locked(),
    client.is_paused(),
    client.approval(),
    client.approver(),
    client.agents(),
    client.holds(),
    client.this_month(),
  ]);
  const [monthlyLimit, monthSpent, depositCap, budgets, holds] = await Promise.all([
    client.monthly_limit(),
    client.month_spent({ month: month.result }),
    client.deposit_cap(),
    Promise.all(agentIds.result.map(async (agent) => ({ agent, budget: (await client.budget({ agent })).result }))),
    Promise.all(
      holdRefs.result.map(async (ref) => {
        const hold = (await client.get_hold({ id: ref.id })).result;
        if (!hold) return null;
        const payeeApproved = (await client.is_payee({ payee: hold.to })).result;
        return { id: ref.id, hold, payeeApproved };
      }),
    ),
  ]);
  const c = cfg.result;
  return {
    version: 5,
    admin: c.admin,
    token: c.token,
    dailyLimit: c.daily_limit,
    perTaskLimit: c.per_task_limit,
    balance: balance.result,
    daySpent: daySpent.result,
    locked: locked.result,
    paused: paused.result,
    approval: {
      askEnabled: approval.result.ask_enabled,
      askAbove: approval.result.ask_above,
      askNewPayee: approval.result.ask_new_payee,
    },
    approver: approver.result ?? null,
    agents: budgets.flatMap(({ agent, budget }) =>
      budget
        ? [{ agent, validUntil: Number(budget.valid_until), limit: budget.limit, spent: budget.spent, payees: budget.payees }]
        : [],
    ),
    holds: holds.flatMap((h) =>
      h
        ? [
            {
              id: h.id,
              agent: h.hold.agent,
              to: h.hold.to,
              amount: h.hold.amount,
              taskId: h.hold.task_id,
              newPayee: h.hold.new_payee,
              payeeApproved: h.payeeApproved,
              created: Number(h.hold.created),
              expires: Number(h.hold.expires),
            },
          ]
        : [],
    ),
    limits: {
      month: month.result,
      monthlyLimit: monthlyLimit.result,
      monthSpent: monthSpent.result,
      depositCap: depositCap.result,
      sessionPayees: [],
    },
  };
}

// ---- deciding ------------------------------------------------------------------

/** Whether a budget still lets its agent pay (the contract's own `<`). */
export function budgetIsLive(b: Pick<AgentBudget, "validUntil">, nowSec: number): boolean {
  return nowSec < b.validUntil;
}

/** What an agent may still move under its budget; 0 once its time has passed. */
export function budgetLeft(b: AgentBudget, nowSec: number): bigint {
  if (!budgetIsLive(b, nowSec)) return 0n;
  return b.limit > b.spent ? b.limit - b.spent : 0n;
}

/** Who the connected address is to this treasury.
 *
 *  The contract keeps the three apart: the owner has no budget and cannot be given one, and
 *  the approver cannot be an agent or the owner. `agent` is anyone with a budget entry, live
 *  or run out — an agent whose time has passed may still withdraw its own held request. */
export type Role = "owner" | "approver" | "agent" | "none";

export function roleOf(address: string | null, s: Pick<V5State, "admin" | "approver" | "agents">): Role {
  if (!address) return "none";
  if (address === s.admin) return "owner";
  if (s.approver !== null && address === s.approver) return "approver";
  if (s.agents.some((a) => a.agent === address)) return "agent";
  return "none";
}

/** Why a held payment cannot be released by this viewer, in the order the contract checks. */
export type ReleaseBlock =
  /** neither the owner nor the approver */
  | "not-yours"
  /** the treasury is paused: nothing is released until the owner resumes it */
  | "paused"
  /** it waited longer than a held payment may */
  | "expired"
  /** the payee was new when the payment was asked for: the question was the owner's */
  | "owner-only"
  /** the owner has removed the payee since: an approver cannot send money there */
  | "payee-removed"
  /** the agent that asked no longer holds a live budget to charge it to */
  | "budget-ended";

export interface HoldOptions {
  /** its time has passed: it can only be declined */
  expired: boolean;
  /** release this one payment */
  canApprove: boolean;
  /** release it and approve the address for good (the owner, for a payee not yet approved) */
  canApproveAndAddPayee: boolean;
  /** the owner, the approver, or the agent that asked; works while paused and once expired */
  canDecline: boolean;
  /** why `canApprove` is false; null when it is true */
  blocked: ReleaseBlock | null;
  /** releasing needs the owner to paste the payee's address from their own source first
   *  (`pastedPayeeMatches`): the address on the hold is one the agent wrote */
  needsPastedPayee: boolean;
}

/** What `viewer` may do with `hold`, by the contract's rules. Whether a limit would refuse
 *  the payment today is not decided here: every limit is checked again when it is released,
 *  and a release can fail on one exactly as the payment would. */
export function holdOptions(
  viewer: string | null,
  hold: HeldPayment,
  s: Pick<V5State, "admin" | "approver" | "agents" | "paused">,
  nowSec: number,
): HoldOptions {
  const role = roleOf(viewer, s);
  const expired = nowSec >= hold.expires;
  const canDecline = role === "owner" || role === "approver" || (viewer !== null && viewer === hold.agent);
  const asker = s.agents.find((a) => a.agent === hold.agent);
  let blocked: ReleaseBlock | null = null;
  if (role !== "owner" && role !== "approver") blocked = "not-yours";
  else if (s.paused) blocked = "paused";
  else if (expired) blocked = "expired";
  else if (role === "approver" && hold.newPayee) blocked = "owner-only";
  else if (role === "approver" && !hold.payeeApproved) blocked = "payee-removed";
  else if (!asker || !budgetIsLive(asker, nowSec)) blocked = "budget-ended";
  const canApprove = blocked === null;
  return {
    expired,
    canApprove,
    canApproveAndAddPayee: canApprove && role === "owner" && !hold.payeeApproved,
    canDecline,
    blocked,
    needsPastedPayee: canApprove && !hold.payeeApproved,
  };
}

/** The app's standing rule for an address an agent wrote (fifth review, F3): it is acted on
 *  only when the owner has pasted the same address from their own source. An agent can be
 *  talked into writing one made to look like a payee the owner knows — same first four
 *  characters, same last four — so nothing shorter than the whole address counts. */
export function pastedPayeeMatches(pasted: string, payee: string): boolean {
  return pasted.trim() !== "" && pasted.trim() === payee;
}

/** Whether these approval rules can be written. The contract refuses a negative threshold
 *  (#11); 0 with `askEnabled` is allowed and asks for every payment. */
export function approvalRulesValid(r: ApprovalRules): boolean {
  return r.askAbove >= 0n;
}

/** Why `candidate` cannot be given a budget, or null when it can (`set_budget`'s own rules,
 *  less the amount and the time, which the form validates as it does for a Leash). */
export type BudgetBlock = "is-owner" | "is-approver" | "too-many-agents" | "too-many-payees";

export function budgetBlock(
  candidate: string,
  payees: string[],
  s: Pick<V5State, "admin" | "approver" | "agents">,
  nowSec: number,
): BudgetBlock | null {
  if (candidate === s.admin) return "is-owner";
  if (s.approver !== null && candidate === s.approver) return "is-approver";
  if (payees.length > MAX_TASK_PAYEES) return "too-many-payees";
  // A budget that ran out its time gives up its place when a new agent needs one.
  const known = s.agents.some((a) => a.agent === candidate);
  if (!known && s.agents.filter((a) => budgetIsLive(a, nowSec)).length >= MAX_AGENTS) return "too-many-agents";
  return null;
}

/** The same, in the owner's words. The contract answers every one of these with a single code
 *  (#11, or #22 for the count), which says less. */
export function budgetBlockMsg(block: BudgetBlock): string {
  switch (block) {
    case "is-owner":
      return tx(
        "That is the treasury owner's address — the owner pays without a budget.",
        "Bu kasanın sahibinin adresi — sahip bütçesiz öder.",
      );
    case "is-approver":
      return tx(
        "That address is the second approver — whoever answers a held payment cannot also be an agent.",
        "Bu adres ikinci onaylayıcı — bekleyen ödemeyi cevaplayan kişi ajan olamaz.",
      );
    case "too-many-agents":
      return tx(
        `This treasury already has ${MAX_AGENTS} agents with a live budget — take one away first.`,
        `Bu kasada geçerli bütçesi olan ${MAX_AGENTS} ajan var — önce birinin bütçesini geri al.`,
      );
    case "too-many-payees":
      return tx(`A budget can name at most ${MAX_TASK_PAYEES} payees.`, `Bir bütçede en çok ${MAX_TASK_PAYEES} alıcı olabilir.`);
  }
}

/** Why `candidate` cannot be named approver, or null when it can: it has to be somebody
 *  else — not the owner, and not an agent (one whose budget has run out included: the
 *  contract looks at the list, not the clock). */
export type ApproverBlock = "is-owner" | "is-agent";

export function approverBlock(candidate: string, s: Pick<V5State, "admin" | "agents">): ApproverBlock | null {
  if (candidate === s.admin) return "is-owner";
  if (s.agents.some((a) => a.agent === candidate)) return "is-agent";
  return null;
}

export function approverBlockMsg(block: ApproverBlock): string {
  return block === "is-owner"
    ? tx(
        "That is the owner's own address — the owner can already answer every held payment.",
        "Bu kasanın sahibinin adresi — bekleyen her ödemeyi zaten sahip cevaplayabilir.",
      )
    : tx(
        "That address is one of this treasury's agents — an agent cannot also answer held payments.",
        "Bu adres kasanın ajanlarından biri — ajan aynı zamanda bekleyen ödemeleri cevaplayamaz.",
      );
}

// ---- acting --------------------------------------------------------------------

/** A v5 treasury client plus the executor that submits for it (userTreasury.Treasury's twin). */
export interface TreasuryV5 {
  client: V5Client;
  submit: (tx: SubmittableTx) => Promise<{ hash?: string }>;
}

/** A v5 treasury bound to a contract id and the session acting on it — the owner's, or an
 *  approver's. The same note as makeTreasury: a smart wallet is not a classic account, so
 *  its address is never handed to the client as a transaction source. */
export function makeTreasuryV5(contractId: string, executor: TxExecutor): TreasuryV5 {
  return {
    client: new V5Client({
      contractId,
      networkPassphrase: NETWORK_PASSPHRASE,
      rpcUrl: RPC_URL,
      ...(executor.kind === "passkey" ? {} : { publicKey: executor.address }),
      signTransaction: executor.signer.signTransaction,
    }),
    submit: executor.submit,
  };
}

/** Give `agent` a budget, or replace the one it has (its spend starts again from zero).
 *  Other agents are untouched. Owner-signed. */
export function setBudget(
  t: TreasuryV5,
  agent: string,
  validUntil: bigint,
  limit: bigint,
  payees: string[],
): Promise<PayResult> {
  return sendTx(
    () => t.client.set_budget({ agent, valid_until: validUntil, limit, payees }),
    "Budget update failed.",
    t.submit,
  );
}

/** Take one agent's budget away, with every payment of its that is waiting. Owner-signed;
 *  works while paused. */
export function revokeBudget(t: TreasuryV5, agent: string): Promise<PayResult> {
  return sendTx(() => t.client.revoke_budget({ agent }), "Budget revoke failed.", t.submit);
}

/** Take every agent's budget away and drop every held payment. Owner-signed; works while paused. */
export function revokeAll(t: TreasuryV5): Promise<PayResult> {
  return sendTx(() => t.client.revoke_all(), "Revoke failed.", t.submit);
}

/** Choose when a payment waits for a yes. Owner-signed. */
export function setApproval(t: TreasuryV5, r: ApprovalRules): Promise<PayResult> {
  return sendTx(
    () => t.client.set_approval({ ask_enabled: r.askEnabled, ask_above: r.askAbove, ask_new_payee: r.askNewPayee }),
    "Approval settings update failed.",
    t.submit,
  );
}

/** Name the second address that may release held payments to approved payees, decline them,
 *  and pause. Owner-signed. */
export function setApprover(t: TreasuryV5, approver: string): Promise<PayResult> {
  return sendTx(() => t.client.set_approver({ approver }), "Approver update failed.", t.submit);
}

/** Remove the second approver. Owner-signed; works while paused. */
export function clearApprover(t: TreasuryV5): Promise<PayResult> {
  return sendTx(() => t.client.clear_approver(), "Approver update failed.", t.submit);
}

/** Release a held payment as `by` (the owner or the approver). `addPayee` (owner only) also
 *  approves the address, so the next payment to it is not a new payee's. */
export function approveHold(t: TreasuryV5, by: string, id: bigint, addPayee: boolean): Promise<PayResult> {
  return sendTx(() => t.client.approve_hold({ by, id, add_payee: addPayee }), "Approval failed.", t.submit);
}

/** Say no to a held payment as `by`: nothing is paid and nothing was charged. */
export function declineHold(t: TreasuryV5, by: string, id: bigint): Promise<PayResult> {
  return sendTx(() => t.client.decline_hold({ by, id }), "Decline failed.", t.submit);
}

/** Freeze spending as `by` — the owner or the approver. Resuming is the owner's (`set_paused`). */
export function pauseBy(t: TreasuryV5, by: string): Promise<PayResult> {
  return sendTx(() => t.client.pause_by({ by }), "Pause failed.", t.submit);
}

/** Keep the treasury, the listed approved payees (and their caps) and the listed open escrows
 *  alive for the longest the network grants. Anyone may sign it; it changes nothing else. */
export function bump(t: TreasuryV5, payees: string[], escrows: bigint[]): Promise<PayResult> {
  return sendTx(() => t.client.bump({ payees, escrows }), "Could not extend the treasury's lifetime.", t.submit);
}

/** The lists `bump` takes, cut to what one call may carry: `MAX_BUMP` entries across the two.
 *  Returns one call's worth per element, in order — a treasury with more payees than that
 *  is kept alive over several signatures. */
export function bumpBatches(payees: string[], escrows: bigint[]): Array<{ payees: string[]; escrows: bigint[] }> {
  const items: Array<{ payee: string } | { escrow: bigint }> = [
    ...payees.map((payee) => ({ payee })),
    ...escrows.map((escrow) => ({ escrow })),
  ];
  // With nothing listed the call still extends the contract's own entry and code.
  if (items.length === 0) return [{ payees: [], escrows: [] }];
  const out: Array<{ payees: string[]; escrows: bigint[] }> = [];
  for (let i = 0; i < items.length; i += MAX_BUMP) {
    const slice = items.slice(i, i + MAX_BUMP);
    out.push({
      payees: slice.flatMap((x) => ("payee" in x ? [x.payee] : [])),
      escrows: slice.flatMap((x) => ("escrow" in x ? [x.escrow] : [])),
    });
  }
  return out;
}

/** The owner pays from a v5 treasury: through `pay`, as `agent`, inside the same limits and
 *  with no budget. Nothing of the owner's is ever held, so the answer is paid or refused. */
export function payAsOwner(t: TreasuryV5, owner: string, taskId: bigint, to: string, amount: bigint): Promise<PayResult> {
  return sendTx(
    () => t.client.pay({ agent: owner, task_id: taskId, to, amount }),
    "Payment failed.",
    t.submit,
  );
}
