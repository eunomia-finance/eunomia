// The MCP tools. Reads (check_budget, list_allowed_payees, check_payee) hit the chain
// fresh on every call — an agent asking "may I spend?" must never be answered from a
// stale snapshot. Writes (pay, request_exception, check_exception) are signed by the
// agent's Leash key on this machine. Every tool returns the same JSON as text (for
// clients that only render text) and as structuredContent.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { computeBudget, type Budget } from "./budget.js";
import { isValidContractId } from "./credential.js";
import { errText, reasonFromCode } from "./errors.js";
import { closeException, readExceptionEntry, submitException } from "./exception.js";
import { EXCEPTION_PREFIX, exceptionIdOf } from "./exceptionCodec.js";
import { contractUrl, fromStroops, toStroops, txUrl, type NetworkName } from "./format.js";
import { checkHold, withdrawHold, type HoldStatus } from "./holds.js";
import { payFromTreasury, preflightReasons, TRUSTLINE_MISSING, type PayOutcome } from "./pay.js";
import { lacksTrustline } from "./receiver.js";
import { listAllowedPayees } from "./payees.js";
import type { ServerContext } from "./server.js";
import { isPayee, makeClient, readTreasury } from "./treasury.js";
import { treasuryUnit } from "./unit.js";
import { checkRequirement, type PaymentRequirements } from "./x402.js";

const amt = (v: bigint) => fromStroops(v);

/** Budget → transport-safe JSON: every bigint becomes a decimal string in the token's
 *  units, with the raw stroops kept alongside where an agent would compute with them.
 *  `unit` names that token ("USDC", "XLM"); null when the chain could not be asked. */
export function serializeBudget(b: Budget, net: NetworkName, unit: string | null = null): Record<string, unknown> {
  return {
    treasury: b.contractId,
    token: b.token,
    unit,
    paused: b.paused,
    perPaymentCap: amt(b.perPaymentCap),
    perPaymentCapStroops: b.perPaymentCap.toString(),
    dailyLimit: amt(b.dailyLimit),
    daySpent: amt(b.daySpent),
    dailyRemaining: amt(b.dailyRemaining),
    freeBalance: amt(b.freeBalance),
    monthly: b.monthly && {
      limit: amt(b.monthly.limit),
      spent: amt(b.monthly.spent),
      remaining: amt(b.monthly.remaining),
    },
    // A task budget's payee list; empty means the Leash may pay any approved payee.
    taskPayees: b.taskPayees,
    session: b.session && {
      agent: b.session.agent,
      isThisAgent: b.session.isThisAgent,
      active: b.session.active,
      validUntil: new Date(b.session.validUntil * 1000).toISOString(),
      expiresInSec: b.session.expiresInSec,
      cap: amt(b.session.cap),
      spent: amt(b.session.spent),
      remaining: amt(b.session.remaining),
    },
    canSpend: b.canSpend,
    spendableNow: amt(b.spendableNow),
    spendableNowStroops: b.spendableNow.toString(),
    blockers: b.blockers,
    reputationPolicy: b.reputationPolicy && {
      registry: b.reputationPolicy.registry,
      minReputation: b.reputationPolicy.minReputation.toString(),
    },
    // v5: when the owner wants to be asked before a payment goes. A payment above `askAbove`,
    // or to an address not yet approved when `askNewPayee` is set, is recorded and waits.
    approval: b.approval && {
      askAbove: b.approval.askAbove === null ? null : amt(b.approval.askAbove),
      askNewPayee: b.approval.askNewPayee,
    },
    waitingForOwner: b.waiting,
    decision: b.decision && {
      amount: amt(b.decision.amount),
      allowed: b.decision.allowed,
      reasons: b.decision.reasons,
      ...(b.decision.heldForApproval
        ? {
            heldForApproval: true,
            note: "Within every limit, but above the amount the owner wants to be asked about: pay will record it and it will wait for the owner's approval.",
          }
        : {}),
    },
    links: { contract: contractUrl(net, b.contractId) },
    note: `Every amount here is a decimal string${unit ? ` in ${unit}` : " in the treasury's token"}. Numbers are pre-flight reads; the treasury contract enforces the same rules on-chain at payment time.`,
  };
}

/** What the owner can do about each contract error code, in dashboard terms. */
const OWNER_ACTION: Record<number, string> = {
  2: "Approve payee — Dashboard → Payments → approve this address (add_payee).",
  3: "Raise the per-payment limit — Dashboard → Settings → limits (set_limits).",
  4: "Raise the daily limit or wait for spend to roll off — Dashboard → Settings → limits.",
  5: "Approve the payee explicitly — the reputation gate did not admit it.",
  6: "Fund the treasury — Dashboard → Overview → fund.",
  9: "Resume the treasury — Dashboard → Settings → pause toggle.",
  10: "Start a bigger Leash — Dashboard → Agent → revoke, then authorise this key with a higher cap.",
  14: "Raise this payee's monthly cap — Dashboard → Payments (set_payee_cap), or wait for the month to turn.",
  15: "Raise the monthly budget — Dashboard → Settings → limits (set_monthly_limit), or wait for the month to turn.",
  17: "Approve a task budget that includes this payee — the agent can request one; the owner approves it once.",
};
export const ownerActionsFor = (codes: number[]): string[] =>
  codes.map((c) => OWNER_ACTION[c] ?? `Resolve contract error #${c}.`);

/** PayOutcome → transport-safe JSON with the explorer link and the agent's next step. */
export function serializeOutcome(o: PayOutcome, net: NetworkName, unit: string | null = null): Record<string, unknown> {
  const base = { paid: o.paid, to: o.to, amount: amt(o.amount), unit, amountStroops: o.amount.toString(), taskId: o.taskId.toString() };
  if (o.paid) return { ...base, txHash: o.txHash, ledger: o.ledger, links: { tx: txUrl(net, o.txHash) } };
  if (o.stage === "held") {
    return {
      ...base,
      stage: "held",
      held: true,
      holdId: o.holdId?.toString() ?? null,
      message: o.message,
      txHash: o.txHash,
      ledger: o.ledger,
      links: o.txHash ? { tx: txUrl(net, o.txHash) } : {},
      nextStep: "check_hold",
      note: "Waiting is not a refusal and not a payment. Carry on with what does not need this purchase, and check back; do not send the payment again.",
    };
  }
  const policyRefusal = o.reasons.length > 0;
  return {
    ...base,
    stage: o.stage,
    reasons: o.reasons,
    blockers: o.blockers,
    message: o.message,
    ...(o.txHash ? { txHash: o.txHash, ledger: o.ledger, links: { tx: txUrl(net, o.txHash) } } : { links: {} }),
    nextStep: policyRefusal
      ? "request_exception"
      : o.blockers.length > 0
        ? "wait for the owner (see blockers)"
        : o.stage === "pending"
          ? "check the transaction before retrying — it may already have paid"
          : "retry later",
    ...(policyRefusal && {
      note: "This refusal is the treasury's policy working — the same rule the contract enforces on-chain.",
    }),
  };
}

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const ok = (v: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(v, null, 2) }],
  structuredContent: v,
});
const fail = (msg: string): ToolResult => ({ isError: true, content: [{ type: "text", text: msg }] });

const NO_TREASURY =
  "No treasury configured. Set EUNOMIA_TREASURY to the treasury's contract id (C…) or run `eunomia-mcp init --treasury <id>`.";
// A placeholder pasted from the docs (`<C…>`) used to reach the agent as a bare "Invalid contract ID".
export const badTreasury = (id: string) =>
  `EUNOMIA_TREASURY is "${id}", which is not a treasury id (C…, 56 characters). Copy your treasury id from the Eunomia dashboard, put it in the MCP config and restart the client.`;
const NO_CREDENTIAL = "No agent credential — run `eunomia-mcp init --treasury <id>` first.";

const x402Schema = z
  .object({
    scheme: z.string(),
    network: z.string(),
    amount: z.string(),
    asset: z.string(),
    payTo: z.string(),
    maxTimeoutSeconds: z.number().optional(),
    extra: z.record(z.unknown()).optional(),
  })
  .passthrough();

export function registerTools(server: McpServer, ctx: ServerContext): void {
  const now = ctx.now ?? (() => Math.floor(Date.now() / 1000));

  server.registerTool(
    "check_budget",
    {
      title: "Check budget",
      description:
        "What this agent may spend from its Eunomia treasury right now: per-payment cap, rolling 24h limit, Leash session cap and expiry, pause state, free balance — all in the treasury's token, named in `unit` (e.g. \"USDC\"). Pass `amount` (e.g. \"2.5\") to pre-flight a specific payment and get the contract's rejection reasons before paying.",
      inputSchema: {
        amount: z.string().optional().describe('Amount in the treasury\'s token (7 decimals), e.g. "2.5"'),
      },
    },
    async ({ amount }) => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      try {
        const client = makeClient(ctx.net, ctx.treasuryId);
        const snap = await readTreasury(client, ctx.treasuryId, ctx.credential?.agentPublicKey ?? null);
        const budget = computeBudget(
          snap,
          ctx.credential?.agentPublicKey ?? null,
          now(),
          amount !== undefined ? toStroops(amount) : undefined,
        );
        const unit = await treasuryUnit(ctx.net, ctx.treasuryId, snap.config.token);
        return ok({ agentPublicKey: ctx.credential?.agentPublicKey ?? null, ...serializeBudget(budget, ctx.net.name, unit) });
      } catch (e) {
        return fail(`check_budget failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "list_allowed_payees",
    {
      title: "List allowed payees",
      description:
        "Addresses this treasury will pay: the owner-approved whitelist (each address re-verified on-chain) plus the reputation gate if one is set. Anything not allowed is refused by the contract, not by this server.",
      inputSchema: {},
    },
    async () => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      try {
        const client = makeClient(ctx.net, ctx.treasuryId);
        const snap = await readTreasury(client, ctx.treasuryId);
        const listing = await listAllowedPayees(ctx.net, client, ctx.treasuryId, ctx.cache, snap.reputationPolicy);
        return ok({
          treasury: ctx.treasuryId,
          payees: listing.payees,
          reputationPolicy: listing.reputationPolicy && {
            registry: listing.reputationPolicy.registry,
            minReputation: listing.reputationPolicy.minReputation.toString(),
          },
          coverage: listing.coverage,
          links: { contract: contractUrl(ctx.net.name, ctx.treasuryId) },
        });
      } catch (e) {
        return fail(`list_allowed_payees failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "check_payee",
    {
      title: "Check a payee",
      description:
        'Exact on-chain answer to "will the treasury pay this address?" (is_payee). Use it before paying anyone not returned by list_allowed_payees.',
      inputSchema: { address: z.string().describe("Stellar G… or C… address") },
    },
    async ({ address }) => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      try {
        const client = makeClient(ctx.net, ctx.treasuryId);
        const [allowed, snap] = await Promise.all([isPayee(client, address), readTreasury(client, ctx.treasuryId)]);
        const canReceive = !(await lacksTrustline(ctx.net, snap.config.token, address));
        return ok({
          treasury: ctx.treasuryId,
          address,
          allowed,
          canReceive,
          ...(canReceive ? {} : { receiveNote: reasonFromCode(TRUSTLINE_MISSING).detail }),
          via: allowed ? "whitelist" : "none",
          reputationPolicy: snap.reputationPolicy && {
            registry: snap.reputationPolicy.registry,
            minReputation: snap.reputationPolicy.minReputation.toString(),
          },
          note: allowed
            ? "The contract will accept payments to this address, subject to the limits in check_budget."
            : "Not whitelisted. If a reputation gate is set, the contract may still pay it when its score meets the threshold; otherwise a payment will be refused on-chain (PayeeNotWhitelisted).",
        });
      } catch (e) {
        return fail(`check_payee failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "pay",
    {
      title: "Pay from the treasury",
      description:
        'Pay a payee from the Eunomia treasury with this agent\'s Leash key. Give `to` + `amount` (treasury token, e.g. "2.5"), or pass an x402 payment option (`x402` = one element of a 402 response\'s `accepts[]`: scheme "exact", this network, the treasury\'s asset) and it is settled through the treasury\'s on-chain pay(). Refusals come back with the contract\'s own error codes — they are policy, not failures; call request_exception to ask the owner. On a treasury whose owner asked to be asked (a payment above an amount, or to an address not yet approved) the answer can be `held`: recorded, not sent, waiting for the owner — do not pay again, follow it with check_hold.',
      inputSchema: {
        to: z.string().optional().describe("Payee address (G… or C…)"),
        amount: z.string().optional().describe('Amount in the treasury\'s token (the `unit` check_budget reports), e.g. "2.5"'),
        taskId: z.number().int().nonnegative().optional().describe("Attribution id recorded on-chain (task_spent); default 0"),
        x402: x402Schema
          .optional()
          .describe("An x402 v2 payment requirement (from PAYMENT-REQUIRED / accepts[]) to settle via the treasury"),
      },
    },
    async ({ to, amount, taskId, x402 }) => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      try {
        let target: string;
        let stroops: bigint;
        if (x402) {
          const snap = await readTreasury(makeClient(ctx.net, ctx.treasuryId), ctx.treasuryId);
          const problems = checkRequirement(x402 as PaymentRequirements, ctx.net.name, snap.config.token);
          if (problems.length > 0) {
            return ok({
              paid: false,
              stage: "preflight",
              reasons: [],
              blockers: problems,
              message: "This x402 option cannot be settled by this treasury.",
              x402,
            });
          }
          target = x402.payTo;
          stroops = BigInt(x402.amount);
        } else {
          if (!to || amount === undefined) return fail("Give `to` and `amount`, or an `x402` payment requirement.");
          target = to;
          stroops = toStroops(amount);
        }
        const outcome = await payFromTreasury(ctx, { to: target, amount: stroops, taskId: BigInt(taskId ?? 0) }, { now });
        // A request the owner just honoured is done: clear it so the dashboard stays clean.
        const closed: Array<{ id: string; txHash: string }> = [];
        if (outcome.paid) {
          const keep = [];
          for (const r of ctx.exceptions.load(ctx.treasuryId)) {
            if (r.to !== target || r.amount !== stroops.toString()) {
              keep.push(r);
              continue;
            }
            try {
              closed.push({ id: r.id, txHash: (await closeException(ctx, EXCEPTION_PREFIX + r.id)).txHash });
            } catch {
              keep.push(r);
            }
          }
          if (closed.length > 0) ctx.exceptions.save(ctx.treasuryId, keep);
        }
        return ok({
          agentPublicKey: ctx.credential?.agentPublicKey ?? null,
          ...serializeOutcome(outcome, ctx.net.name, await treasuryUnit(ctx.net, ctx.treasuryId)),
          closedExceptions: closed,
        });
      } catch (e) {
        return fail(`pay failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "request_exception",
    {
      title: "Request an exception",
      description:
        "Ask the treasury owner to allow a payment the policy refuses (unapproved payee, over a limit). The request is written to this agent's own Stellar account as a data entry the owner's dashboard shows; the owner resolves it with an on-chain action (approve payee, raise limits, new Leash). Poll check_exception, then pay.",
      inputSchema: {
        to: z.string().describe("Payee address (G… or C…)"),
        amount: z.string().describe('Amount in the treasury\'s token, e.g. "15"'),
        taskId: z.number().int().nonnegative().optional(),
      },
    },
    async ({ to, amount, taskId }) => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      try {
        const stroops = toStroops(amount);
        const task = BigInt(taskId ?? 0);
        const pre = await preflightReasons(ctx, { to, amount: stroops, taskId: task }, { now });
        if (!ctx.credential || pre.blockers.length > 0) {
          return ok({ requested: false, allowed: false, blockers: pre.blockers, message: "Not filed: no usable Leash for this agent." });
        }
        if (pre.reasons.length === 0) {
          return ok({ requested: false, allowed: true, message: "This payment is inside the policy — call pay." });
        }
        // A task budget's payee list is changed by a new budget, not by an exception.
        if (pre.reasons.some((r) => r.code === 17)) {
          return ok({
            requested: false,
            allowed: false,
            reasons: pre.reasons,
            message: "Not filed: this payee is outside the task budget — ask for a budget that names it.",
            nextStep: "request_budget",
          });
        }
        const noTrustline = pre.reasons.find((r) => r.code === TRUSTLINE_MISSING);
        if (noTrustline) {
          return ok({
            requested: false,
            allowed: false,
            reasons: [noTrustline],
            message: "Not filed: the owner cannot approve this — the payee has no trustline for the treasury's token.",
          });
        }
        const requestedAt = now();
        const codes = pre.reasons.map((r) => r.code);
        const filed = await submitException(ctx, { payee: to, amount: stroops, taskId: task, reasonCodes: codes, requestedAt });
        const records = ctx.exceptions.load(ctx.treasuryId);
        records.push({ id: filed.id, to, amount: stroops.toString(), taskId: task.toString(), reasonCodes: codes, requestedAt, txHash: filed.txHash });
        ctx.exceptions.save(ctx.treasuryId, records);
        return ok({
          requested: true,
          id: filed.id,
          txHash: filed.txHash,
          ledger: filed.ledger,
          to,
          amount: amt(stroops),
          unit: await treasuryUnit(ctx.net, ctx.treasuryId, pre.budget.token),
          amountStroops: stroops.toString(),
          taskId: task.toString(),
          reasons: pre.reasons,
          status: "pending",
          ownerActions: ownerActionsFor(codes),
          howOwnerSeesIt:
            "Eunomia dashboard → treasury → Agent → 'Exception requests' (read from this agent's account on-chain).",
          checkWith: "check_exception",
          links: { tx: txUrl(ctx.net.name, filed.txHash) },
        });
      } catch (e) {
        return fail(`request_exception failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "check_exception",
    {
      title: "Check an exception request",
      description:
        "Status of a request filed with request_exception: `approved` when the treasury would now accept that payment (call pay), `pending` otherwise, `closed` when the entry is gone. `close: true` removes the entry (after paying, or to withdraw the request).",
      inputSchema: { id: z.string().describe("The id request_exception returned"), close: z.boolean().optional() },
    },
    async ({ id, close }) => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      if (!ctx.credential) return fail(NO_CREDENTIAL);
      try {
        const name = id.startsWith(EXCEPTION_PREFIX) ? id : EXCEPTION_PREFIX + id;
        const shortId = exceptionIdOf(name);
        const entry = await readExceptionEntry(ctx.net, ctx.credential.agentPublicKey, name);
        if (!entry) return ok({ id: shortId, found: false, status: "closed", nextStep: "file a new request if still needed" });
        const pre = await preflightReasons(ctx, { to: entry.payee, amount: entry.amount, taskId: entry.taskId }, { now });
        const approved = pre.blockers.length === 0 && pre.reasons.length === 0;
        let closedTx: string | undefined;
        if (close) {
          closedTx = (await closeException(ctx, name)).txHash;
          ctx.exceptions.save(ctx.treasuryId, ctx.exceptions.load(ctx.treasuryId).filter((r) => r.id !== shortId));
        }
        return ok({
          id: shortId,
          found: true,
          status: close ? "closed" : approved ? "approved" : "pending",
          request: {
            to: entry.payee,
            amount: amt(entry.amount),
            unit: await treasuryUnit(ctx.net, ctx.treasuryId, pre.budget.token),
            amountStroops: entry.amount.toString(),
            taskId: entry.taskId.toString(),
            requestedAt: new Date(entry.requestedAt * 1000).toISOString(),
            reasonsAtRequest: entry.reasonCodes.map((c) => reasonFromCode(c)),
          },
          reasonsNow: pre.reasons,
          blockers: pre.blockers,
          nextStep: close ? "done" : approved ? "call pay with the same to/amount" : "wait — the owner has not resolved it yet",
          ...(closedTx ? { closedTx, links: { tx: txUrl(ctx.net.name, closedTx) } } : {}),
        });
      } catch (e) {
        return fail(`check_exception failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "check_hold",
    {
      title: "Check a payment waiting for approval",
      description:
        "Where a payment stands that the treasury recorded instead of sending (pay answered `held`): `waiting` — the owner has not answered; `paid` — released, the payee has the money; `declined` — the owner said no; `expired` — seven days passed; `gone` — neither waiting nor answered that this server can see (the agent's budget was taken away, or the answer is more than a week old). Give the `holdId` pay returned, or nothing to list this agent's waiting payments. `withdraw: true` takes a waiting request back.",
      inputSchema: {
        holdId: z.string().regex(/^\d+$/).optional().describe("The holdId pay returned"),
        withdraw: z.boolean().optional().describe("Withdraw this request: the treasury forgets it"),
      },
    },
    async ({ holdId, withdraw }) => {
      if (!ctx.treasuryId) return fail(NO_TREASURY);
      if (!isValidContractId(ctx.treasuryId)) return fail(badTreasury(ctx.treasuryId));
      if (!ctx.credential) return fail(NO_CREDENTIAL);
      try {
        const unit = await treasuryUnit(ctx.net, ctx.treasuryId);
        if (holdId === undefined) {
          if (withdraw) return fail("Give the `holdId` of the request to withdraw.");
          const snap = await readTreasury(makeClient(ctx.net, ctx.treasuryId), ctx.treasuryId, ctx.credential.agentPublicKey);
          if (!snap.v5) return ok({ treasury: ctx.treasuryId, waiting: [], note: "This treasury sends or refuses; it never holds a payment for approval." });
          const waiting = [];
          for (const h of snap.v5.holds) waiting.push(serializeHold(await checkHold(ctx, h.id, { now }), ctx.net.name, unit));
          return ok({ treasury: ctx.treasuryId, waiting });
        }
        const id = BigInt(holdId);
        const status = await checkHold(ctx, id, { now });
        if (!withdraw) return ok({ treasury: ctx.treasuryId, ...serializeHold(status, ctx.net.name, unit) });
        if (status.status !== "waiting" && status.status !== "expired") {
          return ok({ treasury: ctx.treasuryId, withdrawn: false, ...serializeHold(status, ctx.net.name, unit), note: "Nothing to withdraw: it is no longer waiting." });
        }
        if (!status.mine) return fail("That payment was asked for by another agent's key; only the one that asked can withdraw it.");
        const { txHash } = await withdrawHold(ctx, id);
        return ok({ treasury: ctx.treasuryId, withdrawn: true, holdId, txHash, links: { tx: txUrl(ctx.net.name, txHash) } });
      } catch (e) {
        return fail(`check_hold failed: ${errText(e)}`);
      }
    },
  );
}

/** HoldStatus → transport-safe JSON with what the agent should do next. */
export function serializeHold(s: HoldStatus, net: NetworkName, unit: string | null = null): Record<string, unknown> {
  const base = { holdId: s.id.toString(), status: s.status };
  switch (s.status) {
    case "waiting":
    case "expired":
      return {
        ...base,
        to: s.to,
        amount: amt(s.amount),
        unit,
        amountStroops: s.amount.toString(),
        taskId: s.taskId.toString(),
        expiresAt: new Date(s.expiresAt * 1000).toISOString(),
        newPayee: s.newPayee,
        nextStep:
          s.status === "waiting"
            ? "wait for the owner — do not pay again; check back later"
            : "it can no longer be released — withdraw it (withdraw: true), and pay again if the purchase is still needed",
      };
    case "paid":
      return { ...base, releasedBy: s.by, txHash: s.txHash, links: { tx: txUrl(net, s.txHash) }, nextStep: "done — the payee has been paid" };
    case "declined":
      return {
        ...base,
        declinedBy: s.by,
        txHash: s.txHash,
        links: { tx: txUrl(net, s.txHash) },
        nextStep: "the owner said no to this payment — do not send it again; tell the owner what it was for if it still matters",
      };
    case "gone":
      return {
        ...base,
        nextStep: "check_budget — if this agent's budget was taken away, nothing of it can be released; otherwise the answer is older than a week",
      };
  }
}
