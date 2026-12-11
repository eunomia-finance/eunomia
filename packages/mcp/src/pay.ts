// One payment, three verdicts, one vocabulary. Pre-flight catches what a simulation would
// only report as an auth failure (no credential, wrong Leash); the simulation is the
// contract running the policy against live state; the ledger is the final word. Whatever
// refuses, the agent gets the contract's own error code.
//
// A v5 treasury has a fourth: *held*. The owner can ask to be asked — above an amount, or for
// an address not yet approved — and then a payment that passes every limit is recorded
// instead of sent, and waits for a yes or a no. That is not a refusal and not a payment:
// nothing moved, nothing was charged, and paying again would only queue a second question.
import { rpc } from "@stellar/stellar-sdk";
import type { Client } from "./bindings/treasury.js";
import type { Client as V5Client } from "./bindings/treasuryV5.js";
import { computeBudget, type Budget, type Reason, type TreasurySnapshot } from "./budget.js";
import { contractCodeFromMessage, errText, reasonFromCode, reasonFromErrorName, reasonsFromDiagnostics } from "./errors.js";
import type { ServerContext } from "./server.js";
import { lacksTrustline } from "./receiver.js";
import { diagnosticsOf, INCLUSION_FEE, makeSigningClient, makeSigningV5Client } from "./signer.js";
import { isPayee, makeClient, payeeCapRemaining, readTreasury } from "./treasury.js";

export interface PayArgs {
  to: string;
  /** stroops */
  amount: bigint;
  /** attribution id the treasury records this spend against (task_spent) */
  taskId: bigint;
}

export type PayOutcome =
  | { paid: true; txHash: string; ledger: number; to: string; amount: bigint; taskId: bigint }
  | {
      paid: false;
      /** `held` (v5): recorded on-chain and waiting for the owner's approval */
      stage: "preflight" | "simulation" | "submit" | "pending" | "onchain" | "held";
      reasons: Reason[];
      blockers: string[];
      message: string;
      txHash?: string;
      ledger?: number;
      /** `held` only: the id to ask about with check_hold */
      holdId?: bigint;
      to: string;
      amount: bigint;
      taskId: bigint;
    };

export interface PayDeps {
  readClient?: Client;
  signingClient?: Client;
  /** the signing client for a v5 treasury */
  signingV5Client?: V5Client;
  now?: () => number;
  lacksTrustline?: (tokenId: string, payee: string) => Promise<boolean>;
}

/** The agent's own key is the payee this check catches most: `eunomia-mcp init` funds it
 *  with XLM only, so it holds no trustline for an issued token. */
const SELF_PAYEE_NOTE =
  "this is the agent's own key, which `eunomia-mcp init` funds with XLM only — it has no trustline for the treasury's token. " +
  "Pay the service you are buying from, not yourself";

/** The token contract's TrustlineMissingError (errors.ts). */
export const TRUSTLINE_MISSING = 13;

export function requireTreasury(ctx: ServerContext): string {
  if (!ctx.treasuryId) {
    throw new Error("No treasury configured — set EUNOMIA_TREASURY or run `eunomia-mcp init --treasury <id>`.");
  }
  return ctx.treasuryId;
}

/** What the contract would say, computed off-chain: limit reasons from the budget
 *  arithmetic plus the whitelist answer. Blockers are the things no code can express. */
export async function preflightReasons(
  ctx: ServerContext,
  args: PayArgs,
  deps: PayDeps = {},
): Promise<{ reasons: Reason[]; blockers: string[]; budget: Budget; snapshot: TreasurySnapshot; newPayee: boolean }> {
  const treasuryId = requireTreasury(ctx);
  const client = deps.readClient ?? makeClient(ctx.net, treasuryId);
  const now = deps.now ?? ctx.now ?? (() => Math.floor(Date.now() / 1000));
  const agentPk = ctx.credential?.agentPublicKey ?? null;
  const [snap, allowedPayee] = await Promise.all([readTreasury(client, treasuryId, agentPk), isPayee(client, args.to)]);
  const budget = computeBudget(snap, agentPk, now(), args.amount);
  const reasons = [...(budget.decision?.reasons ?? [])];
  // With a reputation gate the contract may still admit an unlisted payee; only the
  // whitelist-only case is a certain refusal — and on a v5 treasury whose owner asked to be
  // asked about new payees it is not a refusal at all: the payment is held for the owner.
  // (Not for the owner's own key, which the contract refuses rather than asks.)
  const asksAboutNewPayees = budget.approval?.askNewPayee === true && agentPk !== snap.config.admin;
  const newPayee = !allowedPayee && !snap.reputationPolicy;
  if (newPayee && !asksAboutNewPayees) reasons.push(reasonFromCode(2));
  // v4: a task budget names its payees, and a payee may carry its own monthly cap.
  if (budget.taskPayees.length > 0 && !budget.taskPayees.includes(args.to)) reasons.push(reasonFromCode(17));
  if (snap.v4) {
    const left = await payeeCapRemaining(client, args.to, snap.v4.month);
    if (left !== null && args.amount > left) {
      reasons.push(reasonFromCode(14, `amount exceeds what is left of this payee's monthly cap (${left} stroops)`));
    }
  }
  const lacks = deps.lacksTrustline ?? ((token: string, payee: string) => lacksTrustline(ctx.net, token, payee));
  if (await lacks(snap.config.token, args.to)) {
    const self = args.to === ctx.credential?.agentPublicKey;
    reasons.push(reasonFromCode(TRUSTLINE_MISSING, self ? SELF_PAYEE_NOTE : undefined));
  }
  return { reasons, blockers: budget.blockers, budget, snapshot: snap, newPayee: newPayee && asksAboutNewPayees };
}

type Verdict = { isErr(): boolean; unwrapErr(): { message: string }; unwrap(): unknown };

/** What both versions' `pay` transactions have in common, as far as this file uses them. */
interface Sendable {
  simulation?: rpc.Api.SimulateTransactionResponse;
  result: unknown;
  signAndSend(opts: { watcher: { onSubmitted: (r?: { hash?: string }) => void } }): Promise<{
    sendTransactionResponse?: { hash?: string };
    getTransactionResponse?: unknown;
    result: unknown;
  }>;
}

/** The id of the hold a v5 `pay` opened, or null when it paid (or the answer is not v5's). */
export function heldId(result: unknown): bigint | null {
  try {
    const payment = (result as Verdict).unwrap() as { tag?: string; values?: readonly unknown[] } | undefined;
    if (payment?.tag !== "Held") return null;
    const id = payment.values?.[0];
    return typeof id === "bigint" ? id : null;
  } catch {
    return null;
  }
}

export async function payFromTreasury(ctx: ServerContext, args: PayArgs, deps: PayDeps = {}): Promise<PayOutcome> {
  const treasuryId = requireTreasury(ctx);
  const base = { to: args.to, amount: args.amount, taskId: args.taskId };
  const pre = await preflightReasons(ctx, args, deps);
  if (pre.blockers.length > 0 || !ctx.credential) {
    return {
      paid: false,
      stage: "preflight",
      reasons: pre.reasons,
      blockers: pre.blockers,
      message: `Not attempted: ${pre.blockers.join(" ")}`,
      ...base,
    };
  }
  // A payee that cannot hold the token is refused by the token contract whatever the policy
  // says. Nothing to simulate, and nothing the owner could approve.
  if (pre.reasons.some((r) => r.code === TRUSTLINE_MISSING)) {
    return {
      paid: false,
      stage: "preflight",
      reasons: pre.reasons.filter((r) => r.code === TRUSTLINE_MISSING),
      blockers: [],
      message: "Not attempted: the payee has no trustline for the treasury's token, so the token contract would refuse the transfer (#13).",
      ...base,
    };
  }

  // v5 names the paying agent in the call (each agent has its own budget); v4 does not.
  const call = { task_id: args.taskId, to: args.to, amount: args.amount };
  const tx = (
    (pre.snapshot.version ?? 0) >= 5
      ? await (deps.signingV5Client ?? makeSigningV5Client(ctx.net, treasuryId, ctx.credential)).pay(
          { agent: ctx.credential.agentPublicKey, ...call },
          { fee: INCLUSION_FEE },
        )
      : await (deps.signingClient ?? makeSigningClient(ctx.net, treasuryId, ctx.credential)).pay(call, { fee: INCLUSION_FEE })
  ) as unknown as Sendable;

  // The contract ran inside the RPC's host. A refusal arrives as a simulation error whose
  // text carries `Error(Contract, #N)` — read the code from there. (The binding also wraps
  // it as Err, but the error enum has no doc comments, so that message is empty.)
  const refused = (msg: string): PayOutcome => {
    const code = contractCodeFromMessage(msg);
    return {
      paid: false,
      stage: "simulation",
      reasons: code ? [reasonFromCode(code)] : [],
      blockers: [],
      message: code ? "Refused by the treasury contract (simulation)." : `Simulation failed: ${msg.slice(0, 300)}`,
      ...base,
    };
  };
  const sim = tx.simulation;
  if (sim && rpc.Api.isSimulationError(sim)) return refused(sim.error);
  let verdict: Verdict;
  try {
    verdict = tx.result as unknown as Verdict;
  } catch (e) {
    return refused(errText(e));
  }
  if (verdict.isErr()) {
    const r = reasonFromErrorName(verdict.unwrapErr().message);
    return {
      paid: false,
      stage: "simulation",
      reasons: r ? [r] : [],
      blockers: [],
      message: "Refused by the treasury contract (simulation).",
      ...base,
    };
  }

  let sent: Awaited<ReturnType<Sendable["signAndSend"]>>;
  // The network may have accepted the transaction before signAndSend throws — it gives up
  // polling after its timeout, or the RPC drops mid-poll. Such a payment can still land, so
  // it must not be reported as a plain failure an agent would answer by paying again.
  let submittedHash = "";
  try {
    sent = await tx.signAndSend({
      watcher: { onSubmitted: (r) => void (submittedHash = r?.hash ?? "") },
    });
  } catch (e) {
    if (submittedHash) {
      return {
        paid: false,
        stage: "pending",
        reasons: [],
        blockers: [],
        message: `Submitted, but not confirmed yet (${errText(e).slice(0, 200)}). Check the transaction before paying again — it may already have gone through.`,
        txHash: submittedHash,
        ...base,
      };
    }
    return {
      paid: false,
      stage: "submit",
      reasons: [],
      blockers: [],
      message: `Submission failed: ${errText(e).slice(0, 300)}`,
      ...base,
    };
  }
  const txHash = sent.sendTransactionResponse?.hash ?? "";
  const resp = sent.getTransactionResponse as { status: string; ledger?: number } | undefined;
  const ledger = resp?.ledger ?? 0;
  if (resp?.status === rpc.Api.GetTransactionStatus.SUCCESS) {
    // A v5 treasury may have recorded the payment instead of sending it. The ledger's own
    // answer decides; the simulation's is the fallback when the response carries none.
    const holdId = heldId(sent.result) ?? heldId(tx.result);
    if (holdId === null) return { paid: true, txHash, ledger, ...base };
    ctx.holds?.add(treasuryId, {
      id: holdId.toString(),
      to: args.to,
      amount: args.amount.toString(),
      taskId: args.taskId.toString(),
      txHash,
      ledger,
      at: (deps.now ?? ctx.now ?? (() => Math.floor(Date.now() / 1000)))(),
    });
    const why = pre.newPayee
      ? "the owner has not approved this address yet and asked to be asked about new ones"
      : "it is above the amount the owner wants to be asked about";
    return {
      paid: false,
      stage: "held",
      reasons: [],
      blockers: [],
      message:
        `Not paid yet: the treasury recorded this payment and is waiting for its owner's approval (${why}). ` +
        "Nothing was sent and nothing was charged. Do not pay again — ask with check_hold; the owner can release it for up to seven days.",
      txHash,
      ledger,
      holdId,
      ...base,
    };
  }

  // Included but failed: state moved between simulation and apply (another spender, a
  // revoke). The ledger recorded the refusal; read the code out of it.
  return {
    paid: false,
    stage: "onchain",
    reasons: reasonsFromDiagnostics(diagnosticsOf(resp)),
    blockers: [],
    message: "Refused by the treasury contract on-chain.",
    txHash,
    ledger,
    ...base,
  };
}
