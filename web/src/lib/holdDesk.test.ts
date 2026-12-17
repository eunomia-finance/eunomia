import { describe, expect, it, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  openForViewer,
  outcomeOf,
  refuseHold,
  refuseProblem,
  releaseBlockMsg,
  releaseHold,
  releaseProblem,
  stopProblem,
  stopSpending,
  viewerRefusalMsg,
  type ViewerDeps,
} from "./holdDesk";
import type { HeldPayment, TreasuryV5, V5Reads, V5State } from "./treasuryV5";

const key = () => Keypair.random().publicKey();
const OWNER = key();
const APPROVER = key();
const AGENT = key();
const SHOP = key();
const STRANGER = key();
const TREASURY = StrKey.encodeContract(Buffer.alloc(32, 7));
const NOW = 1_800_000_000;

const hold = (over: Partial<HeldPayment> = {}): HeldPayment => ({
  id: 7n,
  agent: AGENT,
  to: SHOP,
  amount: 50_000_000n,
  taskId: 14n,
  newPayee: false,
  payeeApproved: true,
  created: NOW - 100,
  expires: NOW + 1000,
  ...over,
});

const state = (over: Partial<V5State> = {}): V5State => ({
  version: 5,
  admin: OWNER,
  token: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  dailyLimit: 200_000_000n,
  perTaskLimit: 100_000_000n,
  balance: 428_000_000n,
  daySpent: 0n,
  locked: 0n,
  paused: false,
  approval: { askEnabled: true, askAbove: 20_000_000n, askNewPayee: true },
  approver: APPROVER,
  agents: [{ agent: AGENT, validUntil: NOW + 5000, limit: 150_000_000n, spent: 0n, payees: [] }],
  holds: [hold(), hold({ id: 8n, to: STRANGER, newPayee: true, payeeApproved: false })],
  limits: { month: 1, monthlyLimit: 0n, monthSpent: 0n, depositCap: 0n, sessionPayees: [] },
  ...over,
});

/** A treasury that records what it was asked to sign. */
function treasury(submit: TreasuryV5["submit"] = vi.fn().mockResolvedValue({ hash: "HASH" })) {
  const client = {
    approve_hold: vi.fn().mockResolvedValue({}),
    decline_hold: vi.fn().mockResolvedValue({}),
    pause_by: vi.fn().mockResolvedValue({}),
  };
  return { t: { client, submit } as unknown as TreasuryV5, client, submit };
}

describe("releasing a held payment", () => {
  it("signs the owner's release of a payment to an approved payee", async () => {
    const { t, client } = treasury();
    const out = await releaseHold(t, OWNER, state(), 7n, { addPayee: false }, NOW);
    expect(out).toMatchObject({ ok: true, hash: "HASH" });
    expect(out.msg).toMatch(/Released/);
    expect(client.approve_hold).toHaveBeenCalledWith({ by: OWNER, id: 7n, add_payee: false });
  });

  it("signs the approver's release of the same payment", async () => {
    const { t, client } = treasury();
    await expect(releaseHold(t, APPROVER, state(), 7n, { addPayee: false }, NOW)).resolves.toMatchObject({ ok: true });
    expect(client.approve_hold).toHaveBeenCalledWith({ by: APPROVER, id: 7n, add_payee: false });
  });

  it("asks for no signature until the owner has pasted a new payee's address — for one payment or for good", async () => {
    const { t, client, submit } = treasury();
    for (const addPayee of [false, true]) {
      const none = await releaseHold(t, OWNER, state(), 8n, { addPayee }, NOW);
      expect(none).toMatchObject({ ok: false, validation: true });
      expect(none.msg).toMatch(/Paste the address/);
      const wrong = await releaseHold(t, OWNER, state(), 8n, { addPayee, pasted: SHOP }, NOW);
      expect(wrong).toMatchObject({ ok: false, validation: true });
      expect(wrong.msg).toMatch(/not the one your agent wrote/);
    }
    expect(client.approve_hold).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();

    const out = await releaseHold(t, OWNER, state(), 8n, { addPayee: true, pasted: ` ${STRANGER} ` }, NOW);
    expect(out.ok).toBe(true);
    expect(out.msg).toMatch(/approved from now on/);
    expect(client.approve_hold).toHaveBeenCalledWith({ by: OWNER, id: 8n, add_payee: true });
  });

  it("never lets the approver release a new payee's payment, or approve an address", async () => {
    const { t, client } = treasury();
    expect(await releaseHold(t, APPROVER, state(), 8n, { addPayee: false, pasted: STRANGER }, NOW)).toMatchObject({
      ok: false,
      validation: true,
      msg: releaseBlockMsg("owner-only"),
    });
    const withPayee = await releaseHold(t, APPROVER, state(), 7n, { addPayee: true }, NOW);
    expect(withPayee).toMatchObject({ ok: false, validation: true });
    expect(client.approve_hold).not.toHaveBeenCalled();
  });

  it("refuses here what the chain would refuse: paused, expired, gone, an agent with no budget, a stranger", async () => {
    const { t, client } = treasury();
    const cases: Array<[string, V5State, string, number]> = [
      [OWNER, state({ paused: true }), releaseBlockMsg("paused"), NOW],
      [OWNER, state(), releaseBlockMsg("expired"), NOW + 1000],
      [OWNER, state({ holds: [] }), "That payment is no longer waiting.", NOW],
      [OWNER, state({ agents: [] }), releaseBlockMsg("budget-ended"), NOW],
      [STRANGER, state(), releaseBlockMsg("not-yours"), NOW],
      [AGENT, state(), releaseBlockMsg("not-yours"), NOW],
    ];
    for (const [who, s, msg, at] of cases) {
      expect(await releaseHold(t, who, s, 7n, { addPayee: false }, at)).toEqual({ ok: false, msg, validation: true });
    }
    expect(client.approve_hold).not.toHaveBeenCalled();
  });

  it("says the address is approved already rather than signing a second approval", async () => {
    expect(releaseProblem(OWNER, state(), 7n, { addPayee: true }, NOW)).toBe("That address is already approved.");
  });

  it("hands back the contract's own refusal when a limit stops the release on chain", async () => {
    const { t } = treasury(vi.fn().mockRejectedValue(new Error("Error(Contract, #4)")));
    const out = await releaseHold(t, OWNER, state(), 7n, { addPayee: false }, NOW);
    expect(out.ok).toBe(false);
    expect(out.validation).toBeUndefined();
    expect(out.msg).toMatch(/^Blocked: Over today's daily limit/);
  });
});

describe("declining a held payment", () => {
  it("is the owner's, the approver's, and the asking agent's — while paused and once expired too", async () => {
    for (const who of [OWNER, APPROVER, AGENT]) {
      const { t, client } = treasury();
      const out = await refuseHold(t, who, state({ paused: true }), 7n, NOW + 5000);
      expect(out).toMatchObject({ ok: true, hash: "HASH" });
      expect(client.decline_hold).toHaveBeenCalledWith({ by: who, id: 7n });
    }
  });

  it("is nobody else's, and there is nothing to decline once it is gone", async () => {
    const { t, client } = treasury();
    expect(await refuseHold(t, STRANGER, state(), 7n, NOW)).toMatchObject({ ok: false, validation: true });
    expect(refuseProblem(null, state(), 7n, NOW)).toMatch(/Only the owner/);
    expect(refuseProblem(OWNER, state({ holds: [] }), 7n, NOW)).toBe("That payment is no longer waiting.");
    expect(client.decline_hold).not.toHaveBeenCalled();
  });
});

describe("pausing", () => {
  it("is the owner's and the approver's, and tells the approver who can undo it", async () => {
    const asOwner = treasury();
    expect((await stopSpending(asOwner.t, OWNER, state())).msg).toBe("Treasury paused — spending is frozen.");
    expect(asOwner.client.pause_by).toHaveBeenCalledWith({ by: OWNER });

    const asApprover = treasury();
    expect((await stopSpending(asApprover.t, APPROVER, state())).msg).toMatch(/Only the owner can resume it/);
    expect(asApprover.client.pause_by).toHaveBeenCalledWith({ by: APPROVER });
  });

  it("asks for no signature from anyone else, or when it is already paused", async () => {
    const { t, client } = treasury();
    expect(await stopSpending(t, AGENT, state())).toMatchObject({ ok: false, validation: true });
    expect(stopProblem(STRANGER, state())).toMatch(/Only the owner or the second approver/);
    expect(stopProblem(OWNER, state({ paused: true }))).toBe("The treasury is already paused.");
    expect(client.pause_by).not.toHaveBeenCalled();
  });
});

describe("outcomeOf", () => {
  it("is the done-sentence with the hash, or the contract's words after Blocked:", () => {
    expect(outcomeOf({ ok: true, hash: "H" }, "Done ✓")).toEqual({ ok: true, msg: "Done ✓", hash: "H" });
    expect(outcomeOf({ ok: false, errorMessage: "No." }, "Done ✓")).toEqual({ ok: false, msg: "Blocked: No." });
  });
});

describe("openForViewer — a treasury opened by someone who does not own it", () => {
  const answer = <T,>(result: T) => vi.fn().mockResolvedValue({ result });
  /** Reads that describe `state()`, minimally: no agents' budgets or holds to fetch. */
  const reads = (over: Partial<Record<keyof V5Reads, unknown>> = {}) =>
    ({
      version: answer(5),
      get_config: answer({ admin: OWNER, agent: OWNER, daily_limit: 1n, per_task_limit: 1n, token: "T" }),
      balance: answer(0n),
      day_spent: answer(0n),
      locked: answer(0n),
      is_paused: answer(false),
      approval: answer({ ask_above: 0n, ask_enabled: false, ask_new_payee: false }),
      approver: answer(APPROVER),
      agents: answer([AGENT]),
      budget: answer({ limit: 1n, payees: [], spent: 0n, valid_until: BigInt(NOW) }),
      holds: answer([]),
      get_hold: answer(undefined),
      is_payee: answer(false),
      this_month: answer(1),
      monthly_limit: answer(0n),
      month_spent: answer(0n),
      deposit_cap: answer(0n),
      ...over,
    }) as unknown as V5Reads;
  const deps = (over: Partial<ViewerDeps> = {}): ViewerDeps => ({
    runsOurCode: vi.fn().mockResolvedValue(true),
    reads: vi.fn(() => reads()),
    ...over,
  });

  it("opens it for the approver, the owner and an agent, and says which each one is", async () => {
    for (const [who, role] of [[APPROVER, "approver"], [OWNER, "owner"], [AGENT, "agent"]] as const) {
      const opened = await openForViewer(TREASURY, who, deps());
      expect(opened).toMatchObject({ ok: true, role });
      if (opened.ok) expect(opened.state.approver).toBe(APPROVER);
    }
  });

  it("refuses an address that is nobody to the treasury", async () => {
    expect(await openForViewer(TREASURY, STRANGER, deps())).toEqual({ ok: false, why: "no-role" });
  });

  it("refuses a contract that does not run our code before reading a word it says", async () => {
    const d = deps({ runsOurCode: vi.fn().mockResolvedValue(false) });
    expect(await openForViewer(TREASURY, APPROVER, d)).toEqual({ ok: false, why: "not-a-treasury" });
    expect(d.reads).not.toHaveBeenCalled();
  });

  it("fails closed when the code cannot be read, on a malformed id, and with no wallet", async () => {
    const down = deps({ runsOurCode: vi.fn().mockRejectedValue(new Error("rpc down")) });
    expect(await openForViewer(TREASURY, APPROVER, down)).toEqual({ ok: false, why: "not-a-treasury" });
    const d = deps();
    expect(await openForViewer("not-an-id", APPROVER, d)).toEqual({ ok: false, why: "not-a-treasury" });
    expect(await openForViewer(OWNER, APPROVER, d)).toEqual({ ok: false, why: "not-a-treasury" }); // an account, not a contract
    expect(await openForViewer(TREASURY, null, d)).toEqual({ ok: false, why: "not-a-treasury" });
    expect(d.runsOurCode).not.toHaveBeenCalled();
  });

  it("refuses an earlier treasury: it has nothing waiting and nobody to name approver", async () => {
    const v4 = deps({ reads: vi.fn(() => reads({ version: answer(4) })) });
    expect(await openForViewer(TREASURY, APPROVER, v4)).toEqual({ ok: false, why: "not-v5" });
  });

  it("has a sentence for every refusal", () => {
    for (const why of ["not-a-treasury", "not-v5", "no-role"] as const) expect(viewerRefusalMsg(why).length).toBeGreaterThan(20);
  });
});
