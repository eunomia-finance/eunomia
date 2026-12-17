import { describe, expect, it } from "vitest";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-base";
import { hasV5Fields, toEventRow, toRegistration, type RpcEvent } from "../src/decode";

const OWNER = "GCB32DDRIOE24JJ66IYB2V44UAYYPRA4UIPGQKM2OINHDK2NPW365XTA";
const TREASURY = "CADUYW6CJ7QYEL5QMFT43YBOT2QJ2LBEA34UYHJYMHWQQUNUADGNP7QO";
const b64 = (v: xdr.ScVal) => v.toXDR("base64");
const sym = (s: string) => b64(xdr.ScVal.scvSymbol(s));
const addr = (a: string) => new Address(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

const event = (topic: string[], value: xdr.ScVal): RpcEvent => ({
  id: "0021794416406605824-0000000000",
  ledger: 5074408,
  ledgerClosedAt: "2026-10-09T10:00:00Z",
  txHash: "9d8e",
  contractId: TREASURY,
  topic,
  value: b64(value),
});

describe("toRegistration", () => {
  it("reads (regd, owner) -> treasury", () => {
    const r = toRegistration(event([sym("regd"), b64(addr(OWNER))], addr(TREASURY)), "mainnet");
    expect(r).toEqual({
      network: "mainnet",
      treasury_id: TREASURY,
      owner: OWNER,
      registered_at: "2026-10-09T10:00:00Z",
    });
  });

  it("ignores other registry topics", () => {
    expect(toRegistration(event([sym("other")], addr(TREASURY)), "mainnet")).toBeNull();
  });
});

describe("toEventRow", () => {
  it("paid: (paid, task_id) -> (to, amount)", () => {
    const value = xdr.ScVal.scvVec([addr(OWNER), i128(50_000_000n)]);
    const row = toEventRow(event([sym("paid"), b64(nativeToScVal(7n, { type: "u64" }))], value), "mainnet");
    expect(row).toMatchObject({ kind: "paid", counterparty: OWNER, amount: "50000000", contract_id: TREASURY });
  });

  it("session: (agent, valid_until, limit) keeps the agent and the limit", () => {
    const value = xdr.ScVal.scvVec([addr(OWNER), nativeToScVal(123n, { type: "u64" }), i128(10_000_000n)]);
    expect(toEventRow(event([sym("session")], value), "mainnet")).toMatchObject({
      kind: "session",
      counterparty: OWNER,
      amount: "10000000",
    });
  });

  it("payee_add: a bare address payload", () => {
    expect(toEventRow(event([sym("payee_add")], addr(OWNER)), "mainnet")).toMatchObject({
      kind: "payee_add",
      counterparty: OWNER,
      amount: null,
    });
  });

  it("v4 deposit: (deposit, from) -> amount", () => {
    expect(toEventRow(event([sym("deposit"), b64(addr(OWNER))], i128(250_000_000n)), "mainnet")).toMatchObject({
      kind: "deposit",
      counterparty: OWNER,
      amount: "250000000",
    });
  });

  it("v4 payee_cap and monthly carry their limit as the amount", () => {
    expect(toEventRow(event([sym("payee_cap"), b64(addr(OWNER))], i128(9n)), "mainnet")).toMatchObject({
      kind: "payee_cap",
      counterparty: OWNER,
      amount: "9",
    });
    expect(toEventRow(event([sym("monthly")], i128(7n)), "mainnet")).toMatchObject({
      kind: "monthly",
      counterparty: null,
      amount: "7",
    });
  });

  it("v4 budget: (budget, agent) -> (valid_until, limit, payees) keeps the agent and the cap", () => {
    const value = xdr.ScVal.scvVec([
      nativeToScVal(1_800_000_000n, { type: "u64" }),
      i128(30_000_000n),
      xdr.ScVal.scvVec([addr(TREASURY)]),
    ]);
    expect(toEventRow(event([sym("budget"), b64(addr(OWNER))], value), "mainnet")).toMatchObject({
      kind: "budget",
      counterparty: OWNER,
      amount: "30000000",
    });
  });

  describe("v5", () => {
    const AGENT = "GCB32DDRIOE24JJ66IYB2V44UAYYPRA4UIPGQKM2OINHDK2NPW365XTA";
    const u64 = (n: bigint) => b64(nativeToScVal(n, { type: "u64" }));

    it("paid: the agent is a third topic, the value is what it was", () => {
      const value = xdr.ScVal.scvVec([addr(OWNER), i128(50_000_000n)]);
      const row = toEventRow(event([sym("paid"), u64(7n), b64(addr(AGENT))], value), "mainnet");
      expect(row).toMatchObject({ kind: "paid", counterparty: OWNER, amount: "50000000", agent: AGENT, ref: null });
      expect(hasV5Fields(row)).toBe(true);
    });

    it("a v4 paid row carries neither of the v5 columns, so it is stored as it always was", () => {
      const value = xdr.ScVal.scvVec([addr(OWNER), i128(50_000_000n)]);
      const row = toEventRow(event([sym("paid"), u64(7n)], value), "mainnet");
      expect(row).toMatchObject({ kind: "paid", counterparty: OWNER, amount: "50000000" });
      expect("agent" in row).toBe(false);
      expect("ref" in row).toBe(false);
      expect(hasV5Fields(row)).toBe(false);
    });

    it("held: (held, id, agent) -> (payee, amount, new_payee), keeping the id and who asked", () => {
      const value = xdr.ScVal.scvVec([addr(OWNER), i128(21_000_000n), xdr.ScVal.scvBool(true)]);
      const row = toEventRow(event([sym("held"), u64(3n), b64(addr(AGENT))], value), "mainnet");
      expect(row).toMatchObject({ kind: "held", counterparty: OWNER, amount: "21000000", agent: AGENT, ref: "3" });
    });

    it("an answer keeps the id of the held payment it answers", () => {
      const approved = xdr.ScVal.scvVec([addr(OWNER), xdr.ScVal.scvBool(false)]);
      expect(toEventRow(event([sym("approved"), u64(3n)], approved), "mainnet")).toMatchObject({ ref: "3", agent: null });
      expect(toEventRow(event([sym("declined"), u64(4n)], addr(OWNER)), "mainnet")).toMatchObject({ ref: "4", agent: null });
    });

    it("approved and declined keep who answered", () => {
      const approved = xdr.ScVal.scvVec([addr(OWNER), xdr.ScVal.scvBool(false)]);
      expect(toEventRow(event([sym("approved"), u64(0n)], approved), "mainnet")).toMatchObject({
        kind: "approved",
        counterparty: OWNER,
        amount: null,
      });
      expect(toEventRow(event([sym("declined"), u64(0n)], addr(OWNER)), "mainnet")).toMatchObject({
        kind: "declined",
        counterparty: OWNER,
        amount: null,
      });
    });

    it("revoked: names the agent when one budget was taken, nothing otherwise", () => {
      expect(toEventRow(event([sym("revoked")], addr(AGENT)), "mainnet")).toMatchObject({ kind: "revoked", counterparty: AGENT });
      expect(toEventRow(event([sym("revoked")], xdr.ScVal.scvVoid()), "mainnet")).toMatchObject({ kind: "revoked", counterparty: null });
    });
  });

  it("paused: no counterparty, no amount", () => {
    expect(toEventRow(event([sym("paused")], xdr.ScVal.scvBool(true)), "mainnet")).toMatchObject({
      kind: "paused",
      counterparty: null,
      amount: null,
    });
  });
});
