import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  approvalRulesValid,
  approveHold,
  approverBlock,
  approverBlockMsg,
  budgetBlock,
  budgetBlockMsg,
  budgetIsLive,
  budgetLeft,
  bump,
  bumpBatches,
  clearApprover,
  declineHold,
  holdOptions,
  MAX_AGENTS,
  MAX_BUMP,
  MAX_TASK_PAYEES,
  pastedPayeeMatches,
  pauseBy,
  payAsOwner,
  readV5State,
  revokeAll,
  revokeBudget,
  roleOf,
  setApproval,
  setApprover,
  setBudget,
  treasuryVersion,
  type AgentBudget,
  type HeldPayment,
  type TreasuryV5,
  type V5Reads,
  type V5State,
} from "./treasuryV5";

const key = () => Keypair.random().publicKey();
const OWNER = key();
const APPROVER = key();
const AGENT = key();
const OTHER_AGENT = key();
const SHOP = key();
const STRANGER = key();
const TOKEN = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const NOW = 1_800_000_000;

const answer = <T,>(result: T) => vi.fn().mockResolvedValue({ result });

/** A v5 treasury's reads, with two agents (one run out) and two held payments. */
function reads(over: Partial<Record<keyof V5Reads, unknown>> = {}): V5Reads {
  const holds: Record<string, unknown> = {
    "7": { agent: AGENT, amount: 50_000_000n, created: BigInt(NOW - 100), expires: BigInt(NOW + 600_000), new_payee: false, task_id: 14n, to: SHOP },
    "8": { agent: AGENT, amount: 15_000_000n, created: BigInt(NOW - 50), expires: BigInt(NOW + 600_000), new_payee: true, task_id: 15n, to: STRANGER },
  };
  const budgets: Record<string, unknown> = {
    [AGENT]: { limit: 150_000_000n, payees: [], spent: 32_000_000n, valid_until: BigInt(NOW + 3600) },
    [OTHER_AGENT]: { limit: 100_000_000n, payees: [SHOP], spent: 0n, valid_until: BigInt(NOW - 1) },
  };
  return {
    version: answer(5),
    get_config: answer({ admin: OWNER, agent: OWNER, daily_limit: 200_000_000n, per_task_limit: 100_000_000n, token: TOKEN }),
    balance: answer(428_000_000n),
    day_spent: answer(32_000_000n),
    locked: answer(0n),
    is_paused: answer(false),
    approval: answer({ ask_above: 20_000_000n, ask_enabled: true, ask_new_payee: true }),
    approver: answer(APPROVER),
    agents: answer([AGENT, OTHER_AGENT]),
    budget: vi.fn(async ({ agent }: { agent: string }) => ({ result: budgets[agent] })),
    holds: answer([
      { agent: AGENT, expires: BigInt(NOW + 600_000), id: 7n },
      { agent: AGENT, expires: BigInt(NOW + 600_000), id: 8n },
    ]),
    get_hold: vi.fn(async ({ id }: { id: bigint }) => ({ result: holds[id.toString()] })),
    is_payee: vi.fn(async ({ payee }: { payee: string }) => ({ result: payee === SHOP })),
    this_month: answer(24_323),
    monthly_limit: answer(0n),
    month_spent: answer(32_000_000n),
    deposit_cap: answer(1_000_000_000n),
    ...over,
  } as unknown as V5Reads;
}

describe("treasuryVersion", () => {
  it("is what the treasury says, and 0 for one too old to say", async () => {
    await expect(treasuryVersion({ version: answer(5) } as unknown as V5Reads)).resolves.toBe(5);
    await expect(treasuryVersion({ version: answer(4) } as unknown as V5Reads)).resolves.toBe(4);
    await expect(treasuryVersion({ version: vi.fn().mockRejectedValue(new Error("no such function")) } as unknown as V5Reads)).resolves.toBe(0);
  });
});

describe("readV5State", () => {
  it("reads the whole treasury into one picture", async () => {
    const s = await readV5State(reads());
    expect(s).toMatchObject({
      version: 5,
      admin: OWNER,
      token: TOKEN,
      dailyLimit: 200_000_000n,
      perTaskLimit: 100_000_000n,
      balance: 428_000_000n,
      daySpent: 32_000_000n,
      paused: false,
      approval: { askEnabled: true, askAbove: 20_000_000n, askNewPayee: true },
      approver: APPROVER,
      limits: { month: 24_323, monthlyLimit: 0n, monthSpent: 32_000_000n, depositCap: 1_000_000_000n, sessionPayees: [] },
    });
    expect(s.agents).toEqual<AgentBudget[]>([
      { agent: AGENT, validUntil: NOW + 3600, limit: 150_000_000n, spent: 32_000_000n, payees: [] },
      { agent: OTHER_AGENT, validUntil: NOW - 1, limit: 100_000_000n, spent: 0n, payees: [SHOP] },
    ]);
    expect(s.holds).toEqual<HeldPayment[]>([
      { id: 7n, agent: AGENT, to: SHOP, amount: 50_000_000n, taskId: 14n, newPayee: false, payeeApproved: true, created: NOW - 100, expires: NOW + 600_000 },
      { id: 8n, agent: AGENT, to: STRANGER, amount: 15_000_000n, taskId: 15n, newPayee: true, payeeApproved: false, created: NOW - 50, expires: NOW + 600_000 },
    ]);
  });

  it("has no approver when none is named, and leaves out a hold whose entry is gone", async () => {
    const s = await readV5State(
      reads({
        approver: answer(undefined),
        get_hold: vi.fn(async ({ id }: { id: bigint }) => ({ result: id === 7n ? undefined : { agent: AGENT, amount: 1n, created: 0n, expires: 9n, new_payee: false, task_id: 1n, to: SHOP } })),
      }),
    );
    expect(s.approver).toBeNull();
    expect(s.holds.map((h) => h.id)).toEqual([8n]);
  });

  it("drops an agent the list names but that has no budget entry", async () => {
    const s = await readV5State(reads({ budget: vi.fn(async ({ agent }: { agent: string }) => ({ result: agent === AGENT ? undefined : { limit: 1n, payees: [], spent: 0n, valid_until: 5n } })) }));
    expect(s.agents.map((a) => a.agent)).toEqual([OTHER_AGENT]);
  });
});

/** The state the rules below are asked about. */
const state = async (over: Partial<V5State> = {}): Promise<V5State> => ({ ...(await readV5State(reads())), ...over });

describe("budgets", () => {
  it("are live until their time, exactly as the contract compares it", () => {
    expect(budgetIsLive({ validUntil: NOW + 1 }, NOW)).toBe(true);
    expect(budgetIsLive({ validUntil: NOW }, NOW)).toBe(false);
  });

  it("have nothing left once their time has passed, and never less than nothing", () => {
    const b: AgentBudget = { agent: AGENT, validUntil: NOW + 10, limit: 100n, spent: 40n, payees: [] };
    expect(budgetLeft(b, NOW)).toBe(60n);
    expect(budgetLeft({ ...b, spent: 140n }, NOW)).toBe(0n);
    expect(budgetLeft(b, NOW + 10)).toBe(0n);
  });

  it("cannot be given to the owner or the approver, nor past the contract's counts", async () => {
    const s = await state();
    expect(budgetBlock(key(), [], s, NOW)).toBeNull();
    expect(budgetBlock(OWNER, [], s, NOW)).toBe("is-owner");
    expect(budgetBlock(APPROVER, [], s, NOW)).toBe("is-approver");
    expect(budgetBlock(key(), Array.from({ length: MAX_TASK_PAYEES + 1 }, key), s, NOW)).toBe("too-many-payees");
  });

  it("make room for a new agent when an old budget has run out, and not otherwise", async () => {
    const live = Array.from({ length: MAX_AGENTS }, (): AgentBudget => ({ agent: key(), validUntil: NOW + 10, limit: 1n, spent: 0n, payees: [] }));
    const full = await state({ agents: live });
    expect(budgetBlock(key(), [], full, NOW)).toBe("too-many-agents");
    // replacing the budget of an agent already on the list is always possible
    expect(budgetBlock(live[0].agent, [], full, NOW)).toBeNull();
    const oneRunOut = await state({ agents: [...live.slice(1), { ...live[0], validUntil: NOW - 1 }] });
    expect(budgetBlock(key(), [], oneRunOut, NOW)).toBeNull();
  });
});

describe("roleOf", () => {
  it("tells the owner, the approver, an agent and a stranger apart", async () => {
    const s = await state();
    expect(roleOf(OWNER, s)).toBe("owner");
    expect(roleOf(APPROVER, s)).toBe("approver");
    expect(roleOf(AGENT, s)).toBe("agent");
    // a budget that ran out is still an agent's: it may withdraw its own held request
    expect(roleOf(OTHER_AGENT, s)).toBe("agent");
    expect(roleOf(STRANGER, s)).toBe("none");
    expect(roleOf(null, s)).toBe("none");
  });

  it("knows no approver when none is named", async () => {
    expect(roleOf(APPROVER, await state({ approver: null }))).toBe("none");
  });
});

describe("the approver's address", () => {
  it("has to be somebody else: not the owner, not an agent — a run-out one included", async () => {
    const s = await state();
    expect(approverBlock(key(), s)).toBeNull();
    expect(approverBlock(OWNER, s)).toBe("is-owner");
    expect(approverBlock(AGENT, s)).toBe("is-agent");
    expect(approverBlock(OTHER_AGENT, s)).toBe("is-agent");
  });
});

describe("the reasons, in words", () => {
  it("has a different sentence for each reason a budget or an approver is refused", () => {
    const budget = (["is-owner", "is-approver", "too-many-agents", "too-many-payees"] as const).map(budgetBlockMsg);
    expect(new Set(budget).size).toBe(4);
    expect(budget[2]).toContain(String(MAX_AGENTS));
    expect(budget[3]).toContain(String(MAX_TASK_PAYEES));
    expect(approverBlockMsg("is-owner")).not.toBe(approverBlockMsg("is-agent"));
  });
});

describe("holdOptions — what the contract lets each address do with a held payment", () => {
  const known = async () => (await state()).holds[0]; // to an approved payee
  const fresh = async () => (await state()).holds[1]; // to an address nobody approved

  it("lets the owner release a payment to an approved payee, with nothing to paste", async () => {
    expect(holdOptions(OWNER, await known(), await state(), NOW)).toEqual({
      expired: false,
      canApprove: true,
      canApproveAndAddPayee: false,
      canDecline: true,
      blocked: null,
      needsPastedPayee: false,
    });
  });

  it("lets the owner release a new payee's payment either way, once the address is pasted", async () => {
    expect(holdOptions(OWNER, await fresh(), await state(), NOW)).toMatchObject({
      canApprove: true,
      canApproveAndAddPayee: true,
      needsPastedPayee: true,
      blocked: null,
    });
  });

  it("lets the approver release only what goes to a payee the owner approved", async () => {
    expect(holdOptions(APPROVER, await known(), await state(), NOW)).toMatchObject({ canApprove: true, canApproveAndAddPayee: false, canDecline: true });
    expect(holdOptions(APPROVER, await fresh(), await state(), NOW)).toMatchObject({ canApprove: false, blocked: "owner-only", canDecline: true });
  });

  it("stops the approver when the owner has removed the payee since — the owner still can", async () => {
    const removed = { ...(await known()), payeeApproved: false };
    expect(holdOptions(APPROVER, removed, await state(), NOW)).toMatchObject({ canApprove: false, blocked: "payee-removed" });
    expect(holdOptions(OWNER, removed, await state(), NOW)).toMatchObject({ canApprove: true, canApproveAndAddPayee: true, needsPastedPayee: true });
  });

  it("releases nothing while the treasury is paused, and still lets it be declined", async () => {
    const paused = await state({ paused: true });
    for (const who of [OWNER, APPROVER]) {
      expect(holdOptions(who, await known(), paused, NOW)).toMatchObject({ canApprove: false, blocked: "paused", canDecline: true });
    }
  });

  it("only declines a hold whose time has passed", async () => {
    const hold = await known();
    // the asking agent's budget outlasts the hold here, so the hold's own clock is what decides
    const s = await state({ agents: [{ agent: AGENT, validUntil: hold.expires + 10, limit: 1n, spent: 0n, payees: [] }] });
    expect(holdOptions(OWNER, hold, s, hold.expires)).toMatchObject({ expired: true, canApprove: false, blocked: "expired", canDecline: true });
    expect(holdOptions(OWNER, hold, s, hold.expires - 1)).toMatchObject({ expired: false, canApprove: true });
  });

  it("cannot charge an agent whose budget has run out or was taken away", async () => {
    const hold = await known();
    const runOut = await state({ agents: [{ agent: AGENT, validUntil: NOW - 1, limit: 1n, spent: 0n, payees: [] }] });
    expect(holdOptions(OWNER, hold, runOut, NOW)).toMatchObject({ canApprove: false, blocked: "budget-ended", canDecline: true });
    expect(holdOptions(OWNER, hold, await state({ agents: [] }), NOW)).toMatchObject({ canApprove: false, blocked: "budget-ended" });
  });

  it("lets the agent that asked withdraw its own request and nothing else", async () => {
    expect(holdOptions(AGENT, await known(), await state(), NOW)).toMatchObject({ canApprove: false, blocked: "not-yours", canDecline: true });
    expect(holdOptions(OTHER_AGENT, await known(), await state(), NOW)).toMatchObject({ canApprove: false, canDecline: false });
  });

  it("gives a stranger, or nobody, nothing", async () => {
    for (const who of [STRANGER, null]) {
      expect(holdOptions(who, await known(), await state(), NOW)).toMatchObject({ canApprove: false, canApproveAndAddPayee: false, canDecline: false, blocked: "not-yours" });
    }
  });
});

describe("pastedPayeeMatches", () => {
  it("takes the whole address and nothing shorter", () => {
    expect(pastedPayeeMatches(` ${SHOP}\n`, SHOP)).toBe(true);
    expect(pastedPayeeMatches("", SHOP)).toBe(false);
    expect(pastedPayeeMatches(`${SHOP.slice(0, 4)}…${SHOP.slice(-4)}`, SHOP)).toBe(false);
    // same first four and last four, a different address in between
    const lookalike = SHOP.slice(0, 4) + STRANGER.slice(4, -4) + SHOP.slice(-4);
    expect(pastedPayeeMatches(lookalike, SHOP)).toBe(false);
  });
});

describe("approvalRulesValid", () => {
  it("allows a zero threshold (ask for everything) and refuses a negative one", () => {
    expect(approvalRulesValid({ askEnabled: true, askAbove: 0n, askNewPayee: false })).toBe(true);
    expect(approvalRulesValid({ askEnabled: true, askAbove: -1n, askNewPayee: false })).toBe(false);
  });
});

describe("bumpBatches", () => {
  it("is one empty call when there is nothing to list: the treasury's own entry still extends", () => {
    expect(bumpBatches([], [])).toEqual([{ payees: [], escrows: [] }]);
  });

  it("cuts the two lists into calls of sixteen entries, payees first", () => {
    const payees = Array.from({ length: MAX_BUMP + 3 }, key);
    const batches = bumpBatches(payees, [1n, 2n]);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toEqual({ payees: payees.slice(0, MAX_BUMP), escrows: [] });
    expect(batches[1]).toEqual({ payees: payees.slice(MAX_BUMP), escrows: [1n, 2n] });
    for (const b of batches) expect(b.payees.length + b.escrows.length).toBeLessThanOrEqual(MAX_BUMP);
  });
});

describe("the calls", () => {
  /** A treasury whose client records what it was asked to build, and whose submit succeeds. */
  function treasury(over: { submit?: TreasuryV5["submit"] } = {}) {
    const built = { signAndSend: vi.fn() };
    const method = () => vi.fn().mockResolvedValue(built);
    const client = {
      set_budget: method(),
      revoke_budget: method(),
      revoke_all: method(),
      set_approval: method(),
      set_approver: method(),
      clear_approver: method(),
      approve_hold: method(),
      decline_hold: method(),
      pause_by: method(),
      bump: method(),
      pay: method(),
    };
    const submit = over.submit ?? vi.fn().mockResolvedValue({ hash: "HASH" });
    return { t: { client, submit } as unknown as TreasuryV5, client, submit, built };
  }

  it("build each contract call with the contract's own argument names, and submit what was built", async () => {
    const { t, client, submit, built } = treasury();

    await expect(setBudget(t, AGENT, 99n, 150n, [SHOP])).resolves.toEqual({ ok: true, hash: "HASH" });
    expect(client.set_budget).toHaveBeenCalledWith({ agent: AGENT, valid_until: 99n, limit: 150n, payees: [SHOP] });
    expect(submit).toHaveBeenLastCalledWith(built);

    await revokeBudget(t, AGENT);
    expect(client.revoke_budget).toHaveBeenCalledWith({ agent: AGENT });
    await revokeAll(t);
    expect(client.revoke_all).toHaveBeenCalledWith();
    await setApproval(t, { askEnabled: true, askAbove: 20n, askNewPayee: false });
    expect(client.set_approval).toHaveBeenCalledWith({ ask_enabled: true, ask_above: 20n, ask_new_payee: false });
    await setApprover(t, APPROVER);
    expect(client.set_approver).toHaveBeenCalledWith({ approver: APPROVER });
    await clearApprover(t);
    expect(client.clear_approver).toHaveBeenCalledWith();
    await approveHold(t, OWNER, 7n, true);
    expect(client.approve_hold).toHaveBeenCalledWith({ by: OWNER, id: 7n, add_payee: true });
    await declineHold(t, APPROVER, 7n);
    expect(client.decline_hold).toHaveBeenCalledWith({ by: APPROVER, id: 7n });
    await pauseBy(t, APPROVER);
    expect(client.pause_by).toHaveBeenCalledWith({ by: APPROVER });
    await bump(t, [SHOP], [3n]);
    expect(client.bump).toHaveBeenCalledWith({ payees: [SHOP], escrows: [3n] });
    await payAsOwner(t, OWNER, 1n, SHOP, 5n);
    expect(client.pay).toHaveBeenCalledWith({ agent: OWNER, task_id: 1n, to: SHOP, amount: 5n });
    expect(submit).toHaveBeenCalledTimes(11);
  });

  it("answer a contract's refusal with its code and its words, not a thrown error", async () => {
    const { t } = treasury({ submit: vi.fn().mockRejectedValue(new Error("HostError: Error(Contract, #23)")) });
    const res = await approveHold(t, OWNER, 7n, false);
    expect(res).toMatchObject({ ok: false, errorCode: 23 });
    expect(res.errorMessage).toMatch(/waited too long/);
  });
});
