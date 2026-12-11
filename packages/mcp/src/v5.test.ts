// A v5 treasury as the package sees it: a budget per agent in the place v4's one Leash had,
// and a fourth answer to `pay` — held for the owner's approval.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Address, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { Ok } from "@stellar/stellar-sdk/contract";
import { computeBudget } from "./budget.js";
import { memoryCache } from "./cache.js";
import { reasonFromCode } from "./errors.js";
import { checkHold, findHoldAnswer } from "./holds.js";
import { NETWORKS } from "./network.js";
import { payArgs } from "./onchain.js";
import { heldId, payFromTreasury, preflightReasons } from "./pay.js";
import type { ServerContext } from "./server.js";
import { memoryExceptionStore, memoryHoldStore } from "./store.js";
import { serializeBudget, serializeHold, serializeOutcome } from "./tools.js";
import { readTreasury } from "./treasury.js";

const AGENT = Keypair.random().publicKey();
const OTHER_AGENT = Keypair.random().publicKey();
const OWNER = Keypair.random().publicKey();
const SHOP = Keypair.random().publicKey();
const TREASURY = "CADUYW6CJ7QYEL5QMFT43YBOT2QJ2LBEA34UYHJYMHWQQUNUADGNP7QO";
const NOW = 1_800_000_000;
const USDC = (n: number) => BigInt(Math.round(n * 1e7));

const cred = {
  version: 1 as const,
  network: "pubnet" as const,
  treasuryId: TREASURY,
  agentPublicKey: AGENT,
  agentSecret: "S",
  createdAt: "x",
};

const r = (v: unknown) => Promise.resolve({ result: v });

/** A treasury that says it is v5: no `get_session`, a budget per agent, approval settings. */
function v5Client(over: Record<string, unknown> = {}) {
  return {
    version: () => r(5),
    get_config: () => r({ admin: OWNER, agent: OWNER, token: "CTOKEN", daily_limit: USDC(100), per_task_limit: USDC(10) }),
    balance: () => r(USDC(500)),
    day_spent: () => r(0n),
    locked: () => r(0n),
    get_reputation_policy: () => r(undefined),
    is_paused: () => r(false),
    is_payee: () => r(true),
    this_month: () => r(24323),
    monthly_limit: () => r(0n),
    month_spent: () => r(0n),
    deposit_cap: () => r(USDC(100)),
    payee_cap: () => r(0n),
    approval: () => r({ ask_enabled: true, ask_above: USDC(2), ask_new_payee: true }),
    holds: () =>
      r([
        { id: 3n, agent: AGENT, expires: BigInt(NOW + 600) },
        { id: 4n, agent: OTHER_AGENT, expires: BigInt(NOW + 600) },
      ]),
    budget: ({ agent }: { agent: string }) =>
      r(agent === AGENT ? { valid_until: BigInt(NOW + 3600), limit: USDC(50), spent: USDC(5), payees: [] } : undefined),
    ...over,
  } as never;
}

function ctx(over: Partial<ServerContext> = {}): ServerContext {
  return {
    net: { ...NETWORKS.pubnet, rpcUrl: "https://rpc.invalid" },
    treasuryId: TREASURY,
    credential: cred,
    cache: memoryCache(),
    exceptions: memoryExceptionStore(),
    holds: memoryHoldStore(),
    now: () => NOW,
    ...over,
  };
}

test("readTreasury: on v5 the session is this agent's own budget, never another agent's", async () => {
  const mine = await readTreasury(v5Client(), TREASURY, AGENT);
  assert.equal(mine.version, 5);
  assert.deepEqual(mine.session, { agent: AGENT, valid_until: BigInt(NOW + 3600), limit: USDC(50), spent: USDC(5) });
  assert.deepEqual(mine.v5?.approval, { askEnabled: true, askAbove: USDC(2), askNewPayee: true });
  assert.deepEqual(mine.v5?.holds, [{ id: 3n, expires: NOW + 600 }]); // the other agent's hold is not listed

  const stranger = await readTreasury(v5Client(), TREASURY, Keypair.random().publicKey());
  assert.equal(stranger.session, null);
  assert.deepEqual(stranger.v5?.holds, []);
  assert.equal((await readTreasury(v5Client(), TREASURY, null)).session, null);
});

test("readTreasury: a budget's payee list is where v4's task budget was", async () => {
  const client = v5Client({
    budget: () => r({ valid_until: BigInt(NOW + 3600), limit: USDC(50), spent: 0n, payees: [SHOP] }),
  });
  const snap = await readTreasury(client, TREASURY, AGENT);
  assert.deepEqual(snap.v4?.sessionPayees, [SHOP]);
  assert.deepEqual(computeBudget(snap, AGENT, NOW).taskPayees, [SHOP]);
});

test("computeBudget: says when the owner wants to be asked, and that this amount would wait", async () => {
  const snap = await readTreasury(v5Client(), TREASURY, AGENT);
  const small = computeBudget(snap, AGENT, NOW, USDC(2));
  assert.deepEqual(small.approval, { askAbove: USDC(2), askNewPayee: true });
  assert.equal(small.waiting, 1);
  assert.equal(small.decision?.allowed, true);
  assert.equal(small.decision?.heldForApproval, undefined); // at the threshold: goes without a prompt

  const big = computeBudget(snap, AGENT, NOW, USDC(2) + 1n);
  assert.equal(big.decision?.allowed, true);
  assert.equal(big.decision?.heldForApproval, true);

  // What a limit refuses is refused, not held: over the per-payment cap is not a question.
  const over = computeBudget(snap, AGENT, NOW, USDC(11));
  assert.equal(over.decision?.allowed, false);
  assert.equal(over.decision?.heldForApproval, undefined);

  const out = serializeBudget(big, "pubnet", "USDC") as Record<string, any>;
  assert.deepEqual(out.approval, { askAbove: "2", askNewPayee: true });
  assert.equal(out.waitingForOwner, 1);
  assert.equal(out.decision.heldForApproval, true);
  assert.doesNotThrow(() => JSON.stringify(out));
});

test("computeBudget: a treasury that does not ask reads as it always did", async () => {
  const quiet = v5Client({ approval: () => r({ ask_enabled: false, ask_above: 0n, ask_new_payee: false }) });
  const b = computeBudget(await readTreasury(quiet, TREASURY, AGENT), AGENT, NOW, USDC(9));
  assert.equal(b.approval, null);
  assert.equal(b.decision?.heldForApproval, undefined);
  // An agent with no budget on a v5 treasury is told what to ask the owner for.
  const none = computeBudget(await readTreasury(quiet, TREASURY, OTHER_AGENT), OTHER_AGENT, NOW);
  assert.equal(none.canSpend, false);
  assert.match(none.blockers.join(" "), /No active Leash/);
});

test("preflight: an unapproved payee is a question for the owner when they asked to be asked, a refusal when not", async () => {
  const unapproved = { is_payee: () => r(false) };
  const asks = await preflightReasons(ctx(), { to: SHOP, amount: USDC(1), taskId: 0n }, {
    readClient: v5Client(unapproved),
    lacksTrustline: async () => false,
  });
  assert.deepEqual(asks.reasons, []);
  assert.equal(asks.newPayee, true);

  const refuses = await preflightReasons(ctx(), { to: SHOP, amount: USDC(1), taskId: 0n }, {
    readClient: v5Client({ ...unapproved, approval: () => r({ ask_enabled: true, ask_above: 0n, ask_new_payee: false }) }),
    lacksTrustline: async () => false,
  });
  assert.deepEqual(refuses.reasons.map((x) => x.code), [2]);
  assert.equal(refuses.newPayee, false);
});

/** What the v5 binding hands back for `pay`: a transaction whose result is Ok(Payment). */
function signingV5(payment: unknown, seen: { args?: unknown } = {}) {
  return {
    pay: async (args: unknown) => {
      seen.args = args;
      return {
        simulation: {},
        result: new Ok(payment),
        signAndSend: async () => ({
          sendTransactionResponse: { hash: "ab".repeat(32) },
          getTransactionResponse: { status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 777 },
          result: new Ok(payment),
        }),
      };
    },
  } as never;
}

test("pay on v5 names the agent, and a payment that went through is paid as before", async () => {
  const seen: { args?: unknown } = {};
  const out = await payFromTreasury(ctx(), { to: SHOP, amount: USDC(1), taskId: 7n }, {
    readClient: v5Client(),
    signingV5Client: signingV5({ tag: "Paid", values: undefined }, seen),
    lacksTrustline: async () => false,
  });
  assert.deepEqual(seen.args, { agent: AGENT, task_id: 7n, to: SHOP, amount: USDC(1) });
  assert.equal(out.paid, true);
});

test("pay on v5: a held payment is neither paid nor refused, and is remembered", async () => {
  const c = ctx();
  const out = await payFromTreasury(c, { to: SHOP, amount: USDC(5), taskId: 7n }, {
    readClient: v5Client(),
    signingV5Client: signingV5({ tag: "Held", values: [12n] }),
    lacksTrustline: async () => false,
  });
  assert.equal(out.paid, false);
  if (out.paid) return;
  assert.equal(out.stage, "held");
  assert.equal(out.holdId, 12n);
  assert.deepEqual(out.reasons, []);
  assert.match(out.message, /above the amount the owner wants to be asked about/);
  assert.match(out.message, /Do not pay again/);
  assert.deepEqual(c.holds?.load(TREASURY), [
    { id: "12", to: SHOP, amount: USDC(5).toString(), taskId: "7", txHash: "ab".repeat(32), ledger: 777, at: NOW },
  ]);

  const json = serializeOutcome(out, "pubnet", "USDC") as Record<string, any>;
  assert.equal(json.paid, false);
  assert.equal(json.held, true);
  assert.equal(json.holdId, "12");
  assert.equal(json.nextStep, "check_hold");
  assert.equal(json.reasons, undefined); // nothing here to file an exception about
  assert.doesNotThrow(() => JSON.stringify(json));
});

test("pay on v5: the message says why it waits when the payee is new", async () => {
  const out = await payFromTreasury(ctx(), { to: SHOP, amount: USDC(1), taskId: 0n }, {
    readClient: v5Client({ is_payee: () => r(false) }),
    signingV5Client: signingV5({ tag: "Held", values: [1n] }),
    lacksTrustline: async () => false,
  });
  assert.equal(out.paid, false);
  if (!out.paid) assert.match(out.message, /has not approved this address yet/);
});

test("heldId reads the treasury's answer and nothing else", () => {
  assert.equal(heldId(new Ok({ tag: "Held", values: [9n] })), 9n);
  assert.equal(heldId(new Ok({ tag: "Paid", values: undefined })), null);
  assert.equal(heldId(new Ok(undefined)), null); // a v4 treasury's pay returns nothing
  assert.equal(heldId(undefined), null);
});

test("payArgs: v5 puts the agent first, v4 has no agent", () => {
  const a = { to: SHOP, amount: 5n, taskId: 3n };
  assert.equal(payArgs(a).length, 3);
  const v5 = payArgs(a, AGENT);
  assert.equal(v5.length, 4);
  assert.equal(Address.fromScVal(v5[0]).toString(), AGENT);
  assert.equal(Address.fromScVal(v5[2]).toString(), SHOP);
});

test("the new refusals have names and say what to do", () => {
  assert.equal(reasonFromCode(21).name, "NoActiveBudget");
  assert.match(reasonFromCode(21).detail, /no live budget/);
  assert.equal(reasonFromCode(19).name, "TooManyHolds");
  assert.match(reasonFromCode(19).detail, /waiting for the owner/);
  assert.equal(reasonFromCode(17).name, "PayeeOutsideTaskBudget"); // v4's numbers did not move
  assert.equal(reasonFromCode(10).name, "ExceedsSessionLimit");
});

// ---- check_hold ---------------------------------------------------------------------

const waitingHold = { agent: AGENT, to: SHOP, amount: USDC(5), task_id: 7n, created: BigInt(NOW - 60), expires: BigInt(NOW + 600), new_payee: false };

test("checkHold: while the treasury has the entry, it is waiting — or expired", async () => {
  const client = { get_hold: () => r(waitingHold) } as never;
  const s = await checkHold(ctx(), 12n, { client });
  assert.deepEqual(s, { status: "waiting", id: 12n, to: SHOP, amount: USDC(5), taskId: 7n, expiresAt: NOW + 600, newPayee: false, mine: true });
  assert.equal((await checkHold(ctx({ now: () => NOW + 600 }), 12n, { client })).status, "expired");
  const theirs = { get_hold: () => r({ ...waitingHold, agent: OTHER_AGENT }) } as never;
  const other = await checkHold(ctx(), 12n, { client: theirs });
  assert.equal(other.status === "waiting" && other.mine, false);

  const json = serializeHold(s, "pubnet", "USDC") as Record<string, any>;
  assert.equal(json.amount, "5");
  assert.match(json.nextStep, /do not pay again/);
  assert.doesNotThrow(() => JSON.stringify(json));
});

test("checkHold: once the entry is gone the answer comes from what the contract published", async () => {
  const gone = { get_hold: () => r(undefined) } as never;
  const c = ctx();
  c.holds?.add(TREASURY, { id: "12", to: SHOP, amount: "1", taskId: "0", txHash: "aa", ledger: 5000, at: NOW });
  let askedFrom: number | null | undefined;
  const paid = await checkHold(c, 12n, {
    client: gone,
    findAnswer: async (_id, from) => {
      askedFrom = from;
      return { kind: "approved", by: OWNER, txHash: "cd".repeat(32) };
    },
  });
  assert.deepEqual(paid, { status: "paid", id: 12n, by: OWNER, txHash: "cd".repeat(32) });
  assert.equal(askedFrom, 5000); // looked up from the ledger the hold was opened in

  const declined = await checkHold(c, 12n, { client: gone, findAnswer: async () => ({ kind: "declined", by: OWNER, txHash: "ef".repeat(32) }) });
  assert.equal(declined.status, "declined");
  assert.match((serializeHold(declined, "pubnet") as Record<string, any>).nextStep, /said no/);

  // Unknown to this machine and nothing published: neither waiting nor answered.
  const unknown = await checkHold(ctx(), 99n, { client: gone, findAnswer: async (_id, from) => (assert.equal(from, null), null) });
  assert.deepEqual(unknown, { status: "gone", id: 99n });
});

test("findHoldAnswer: asks for this hold's two events and walks the pages to the tip", async () => {
  const idTopic = nativeToScVal(12n, { type: "u64" }).toXDR("base64");
  const event = (kind: string, value: xdr.ScVal) => ({
    topic: [xdr.ScVal.scvSymbol(kind), nativeToScVal(12n, { type: "u64" })],
    value,
    txHash: "cd".repeat(32),
  });
  const calls: any[] = [];
  const server = {
    getHealth: async () => ({ oldestLedger: 1000 }),
    getEvents: async (q: any) => {
      calls.push(q);
      // first slice: empty, with a cursor a long way short of the tip
      if (calls.length === 1) return { events: [], cursor: `${(BigInt(6000) << 32n).toString()}-0`, latestLedger: 9000 };
      return {
        events: [event("approved", xdr.ScVal.scvVec([new Address(OWNER).toScVal(), xdr.ScVal.scvBool(true)]))],
        cursor: `${(BigInt(9000) << 32n).toString()}-0`,
        latestLedger: 9000,
      };
    },
  } as never;
  const answer = await findHoldAnswer(server, TREASURY, 12n, 5000);
  assert.deepEqual(answer, { kind: "approved", by: OWNER, txHash: "cd".repeat(32) });
  assert.equal(calls[0].startLedger, 5000);
  assert.deepEqual(calls[0].filters[0].contractIds, [TREASURY]);
  assert.deepEqual(calls[0].filters[0].topics.map((t: string[]) => t[1]), [idTopic, idTopic]);
  assert.ok(calls[1].cursor);

  // A start older than the RPC remembers is moved inside its window; no events means no answer.
  const empty = { getHealth: async () => ({ oldestLedger: 8000 }), getEvents: async (q: any) => (calls.push(q), { events: [], latestLedger: 9000 }) } as never;
  assert.equal(await findHoldAnswer(empty, TREASURY, 12n, 5000), null);
  assert.equal(calls[calls.length - 1].startLedger, 8020);
});
