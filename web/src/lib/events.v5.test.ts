// Treasury v5's events in the feed: what a held payment, its answer, and the settings around
// it read as, and what a screen can pick out of them without parsing a sentence. The shapes
// are the contract's `publish` calls (contracts/treasury_v5/src/lib.rs), the same ones the
// indexer pins in workers/chain-indexer/src/decode.ts.
import { resetLangForTest } from "./i18n";
resetLangForTest("en");

import { describe, expect, it, vi } from "vitest";
import { Address, Keypair, nativeToScVal, StrKey, xdr, type rpc } from "@stellar/stellar-sdk";
import { fetchEventsPage, formatEvent, holdFields } from "./events";
import { chainRowToFeedEvent, type ChainEventRow } from "./chainHistory";
import { inToken } from "../components/shell/ledgerFormat";

const AGENT = Keypair.random().publicKey();
const OWNER = Keypair.random().publicKey();
const SHOP = Keypair.random().publicKey();
const TREASURY = StrKey.encodeContract(Buffer.alloc(32, 9));
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

describe("formatEvent — v5", () => {
  it("says a payment was held, for how much, to whom, and whether the address was new", () => {
    const held = formatEvent(["held", 7n, AGENT], [SHOP, 50_000_000n, false]);
    expect(held).toEqual({ kind: "held", label: `Payment #7 held for approval · 5 XLM to ${short(SHOP)}` });
    // whole amounts throughout: the feed formats numbers in the machine's locale
    expect(formatEvent(["held", 8n, AGENT], [SHOP, 30_000_000n, true]).label).toBe(
      `Payment #8 held for approval · 3 XLM to ${short(SHOP)} · new payee`,
    );
  });

  it("quotes a held amount in the treasury's own token where the page knows it", () => {
    const held = formatEvent(["held", 7n, AGENT], [SHOP, 50_000_000n, false]);
    expect(inToken(held, "USDC").label).toBe(`Payment #7 held for approval · 5 USDC to ${short(SHOP)}`);
  });

  it("says who answered a held payment, and when the address was approved with it", () => {
    expect(formatEvent(["approved", 7n], [OWNER, false]).label).toBe(`Held payment #7 approved by ${short(OWNER)}`);
    expect(formatEvent(["approved", 8n], [OWNER, true]).label).toBe(
      `Held payment #8 approved by ${short(OWNER)} · payee approved too`,
    );
    expect(formatEvent(["declined", 7n], AGENT).label).toBe(`Held payment #7 declined by ${short(AGENT)}`);
  });

  it("puts the approval rules in words: a threshold, every payment, or none; new payees asked about or refused", () => {
    expect(formatEvent(["approval"], [true, 20_000_000n, true]).label).toBe("Approval rules: ask above 2 XLM · ask about a new payee");
    expect(formatEvent(["approval"], [true, 0n, false]).label).toBe("Approval rules: ask for every payment · refuse a new payee");
    expect(formatEvent(["approval"], [false, 20_000_000n, false]).label).toBe("Approval rules: no amount to ask above · refuse a new payee");
  });

  it("names the second approver, or says it was removed", () => {
    expect(formatEvent(["approver"], OWNER).label).toBe(`Second approver: ${short(OWNER)}`);
    expect(formatEvent(["approver"], null).label).toBe("Second approver removed");
  });

  it("names the agent a budget is for, and the one a budget was taken from", () => {
    expect(formatEvent(["budget", AGENT], [1_800_000_000n, 150_000_000n, []]).label).toBe(`Budget for ${short(AGENT)}: 15 XLM`);
    expect(formatEvent(["revoked"], AGENT).label).toBe(`Budget revoked: ${short(AGENT)}`);
  });

  it("leaves v4's revoked, and v5's revoke-everything, as they read before", () => {
    expect(formatEvent(["revoked"], null).label).toBe("Leash revoked");
    expect(formatEvent(["revoked"], undefined).label).toBe("Leash revoked");
  });

  it("reads a v5 payment, which names its agent in a third topic, as any payment", () => {
    expect(formatEvent(["paid", 14n, AGENT], [SHOP, 50_000_000n])).toEqual(formatEvent(["paid", 14n], [SHOP, 50_000_000n]));
  });
});

describe("holdFields", () => {
  it("picks the hold, the agent, the payee and the answerer out of the event itself", () => {
    expect(holdFields("held", ["held", 7n, AGENT], [SHOP, 50_000_000n, true])).toEqual({ holdId: "7", agent: AGENT, to: SHOP, newPayee: true });
    expect(holdFields("approved", ["approved", 7n], [OWNER, true])).toEqual({ holdId: "7", by: OWNER, addPayee: true });
    expect(holdFields("declined", ["declined", 7n], AGENT)).toEqual({ holdId: "7", by: AGENT });
    expect(holdFields("budget", ["budget", AGENT], [1n, 2n, []])).toEqual({ agent: AGENT });
    expect(holdFields("revoked", ["revoked"], AGENT)).toEqual({ agent: AGENT });
  });

  it("adds nothing to the events v4 already published, but where a payment went", () => {
    expect(holdFields("paid", ["paid", 14n], [SHOP, 1n])).toEqual({ to: SHOP });
    expect(holdFields("revoked", ["revoked"], null)).toEqual({});
    expect(holdFields("payee_add", ["payee_add"], SHOP)).toEqual({});
    expect(holdFields("paused", ["paused"], true)).toEqual({});
  });

  it("carries a v5 payment's agent", () => {
    expect(holdFields("paid", ["paid", 14n, AGENT], [SHOP, 1n])).toEqual({ agent: AGENT, to: SHOP });
  });
});

describe("fetchEventsPage — a v5 treasury's events as the RPC returns them", () => {
  const sym = (s: string) => xdr.ScVal.scvSymbol(s);
  const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
  const addr = (a: string) => new Address(a).toScVal();
  const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
  const event = (id: string, topic: xdr.ScVal[], value: xdr.ScVal) => ({
    id,
    topic,
    value,
    txHash: `tx-${id}`,
    ledgerClosedAt: "2026-12-18T10:00:00Z",
    contractId: TREASURY,
  });

  it("decodes held → approved → paid into rows a screen can pair by hold id", async () => {
    const server = {
      getEvents: vi.fn().mockResolvedValue({
        events: [
          event("1", [sym("held"), u64(7n), addr(AGENT)], xdr.ScVal.scvVec([addr(SHOP), i128(50_000_000n), xdr.ScVal.scvBool(false)])),
          event("2", [sym("approved"), u64(7n)], xdr.ScVal.scvVec([addr(OWNER), xdr.ScVal.scvBool(false)])),
          event("3", [sym("paid"), u64(14n), addr(AGENT)], xdr.ScVal.scvVec([addr(SHOP), i128(50_000_000n)])),
          event("4", [sym("declined"), u64(8n)], addr(AGENT)),
        ],
        cursor: "",
        latestLedger: 10,
      }),
    } as unknown as rpc.Server;

    const { events } = await fetchEventsPage(server, { contractIds: [TREASURY], startLedger: 1 });
    expect(events.map((e) => e.kind)).toEqual(["held", "approved", "paid", "declined"]);
    expect(events[0]).toMatchObject({ holdId: "7", agent: AGENT, to: SHOP, newPayee: false, amountXlm: 5, treasuryId: TREASURY });
    expect(events[1]).toMatchObject({ holdId: "7", by: OWNER, addPayee: false });
    expect(events[1].amountXlm).toBeUndefined();
    expect(events[2]).toMatchObject({ kind: "paid", agent: AGENT, amountXlm: 5 });
    expect(events[2].holdId).toBeUndefined();
    expect(events[3]).toMatchObject({ holdId: "8", by: AGENT });
  });
});

describe("chainRowToFeedEvent — what the indexer kept of a held payment", () => {
  const row = (over: Partial<ChainEventRow>): ChainEventRow => ({
    id: "0281883891957989376-0000000001",
    kind: "held",
    closed_at: "2026-12-18 10:00:00+00",
    tx_hash: "ec30a2bec11aca3af437e1043a8cf78bdc3a4734fab0b55360d093d922011fb7",
    contract_id: TREASURY,
    counterparty: SHOP,
    amount: "50000000",
    ...over,
  });

  it("reads a held payment with its amount and payee — the row has no hold id to give", () => {
    const e = chainRowToFeedEvent(row({}));
    expect(e).toMatchObject({ kind: "held", amountXlm: 5, to: SHOP, label: `Payment held for approval · 5 XLM to ${short(SHOP)}` });
    expect(e?.holdId).toBeUndefined();
  });

  it("reads an answer with who gave it", () => {
    expect(chainRowToFeedEvent(row({ kind: "approved", counterparty: OWNER, amount: null }))).toMatchObject({
      kind: "approved",
      by: OWNER,
      label: `Held payment approved by ${short(OWNER)}`,
    });
    expect(chainRowToFeedEvent(row({ kind: "declined", counterparty: AGENT, amount: null }))).toMatchObject({
      kind: "declined",
      by: AGENT,
      label: `Held payment declined by ${short(AGENT)}`,
    });
  });

  it("leaves out a held row that carries no amount", () => {
    expect(chainRowToFeedEvent(row({ amount: null }))).toBeNull();
  });
});
