import { describe, expect, it, vi } from "vitest";
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-base";
import {
  USDC_ISSUER,
  agentScopes,
  dueAgents,
  fetchAgentOps,
  ledgerOf,
  toAgentRows,
  toRaw,
  treasuryAt,
  type AgentScope,
  type HorizonOp,
} from "../src/agents";

const AGENT = "GC3AQAEESM4FLTF7MZTB3OBXCFP5FQOH5JV2FDG6UHVRDWBIUWSLIDJZ";
const TREASURY = "CBGM4BKNJ3PM7M32XACGFMMXI3PRZ5FEHZ6ECNOHYYCIXEKNEW2OICWT";
const OTHER_TREASURY = "CADUYW6CJ7QYEL5QMFT43YBOT2QJ2LBEA34UYHJYMHWQQUNUADGNP7QO";
// where a service is paid: any valid account will do
const SERVICE = Keypair.random().publicKey();
const OWNER = "GCB32DDRIOE24JJ66IYB2V44UAYYPRA4UIPGQKM2OINHDK2NPW365XTA";

const scope: AgentScope = { agent: AGENT, treasuries: [{ id: TREASURY, since: "2026-11-28T18:34:00Z" }] };
const usdc = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER };

// The shapes below are Horizon's own, taken from a builder's first session on mainnet
// (28 November 2026) and cut down to the fields that are read.
const op = (over: Partial<HorizonOp>): HorizonOp => ({
  id: "282269386748014593",
  paging_token: "282269386748014593",
  type: "invoke_host_function",
  transaction_successful: true,
  created_at: "2026-11-28T18:35:00Z",
  transaction_hash: "ac4f0602",
  asset_balance_changes: [],
  ...over,
});
const transfer = (from: string, to: string, amount: string, asset: object = usdc) => ({ ...asset, type: "transfer", from, to, amount });

const param = (type: string, v: xdr.ScVal) => ({ type, value: v.toXDR("base64") });
const payCall = (treasury: string, args: xdr.ScVal[]) => [
  param("Address", new Address(treasury).toScVal()),
  param("Sym", xdr.ScVal.scvSymbol("pay")),
  ...args.map((a) => param("x", a)),
];
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

describe("ledgerOf / toRaw", () => {
  it("reads the ledger out of an operation's paging token", () => {
    expect(ledgerOf("282269386748014593")).toBe(65720963);
    expect(ledgerOf("")).toBe(0);
  });

  it("turns Horizon's decimal into raw token units", () => {
    expect(toRaw("0.0070000")).toBe("70000");
    expect(toRaw("12")).toBe("120000000");
    expect(toRaw("0.0000000")).toBeNull();
    expect(toRaw(undefined)).toBeNull();
  });
});

describe("toAgentRows", () => {
  it("records what the agent paid a service from its own account", () => {
    const rows = toAgentRows(op({ asset_balance_changes: [transfer(AGENT, SERVICE, "0.0070000")] }), scope, "mainnet");
    expect(rows).toEqual([
      {
        id: "ap-282269386748014593-0",
        network: "mainnet",
        ledger: 65720963,
        closed_at: "2026-11-28T18:35:00Z",
        tx_hash: "ac4f0602",
        agent: AGENT,
        contract_id: TREASURY,
        kind: "spent",
        counterparty: SERVICE,
        amount: "70000",
        asset: "USDC",
      },
    ]);
  });

  it("records unspent money going back to the treasury as swept, not spent", () => {
    const [row] = toAgentRows(op({ asset_balance_changes: [transfer(AGENT, TREASURY, "0.0910000")] }), scope, "mainnet");
    expect(row).toMatchObject({ kind: "swept", contract_id: TREASURY, counterparty: TREASURY, amount: "910000" });
  });

  it("leaves out what the agent received: the treasury's own event is the record of that", () => {
    expect(toAgentRows(op({ asset_balance_changes: [transfer(TREASURY, AGENT, "0.1000000")] }), scope, "mainnet")).toEqual([]);
    expect(toAgentRows(op({ type: "payment", from: OWNER, to: AGENT, amount: "3.0000000", asset_type: "native" }), scope, "mainnet")).toEqual([]);
  });

  it("reads a classic payment too, and tells XLM from USDC", () => {
    const [row] = toAgentRows(op({ type: "payment", from: AGENT, to: SERVICE, amount: "1.5000000", asset_type: "native" }), scope, "mainnet");
    expect(row).toMatchObject({ kind: "spent", amount: "15000000", asset: "XLM" });
  });

  it("ignores an asset that only calls itself USDC", () => {
    const fake = { ...usdc, asset_issuer: OWNER };
    expect(toAgentRows(op({ asset_balance_changes: [transfer(AGENT, SERVICE, "5.0000000", fake)] }), scope, "mainnet")).toEqual([]);
  });

  it("ignores everything else an account does", () => {
    expect(toAgentRows(op({ type: "change_trust" }), scope, "mainnet")).toEqual([]);
    expect(toAgentRows(op({ type: "manage_data" }), scope, "mainnet")).toEqual([]);
    // a failed transfer moved nothing
    expect(
      toAgentRows(op({ transaction_successful: false, asset_balance_changes: [transfer(AGENT, SERVICE, "1.0000000")] }), scope, "mainnet"),
    ).toEqual([]);
  });

  describe("a payment the treasury refused", () => {
    const failed = (parameters: HorizonOp["parameters"]) =>
      op({ id: "282270464783929345", paging_token: "282270464783929345", transaction_successful: false, asset_balance_changes: null, parameters });

    it("is recorded with its payee and amount (v4: pay(task, to, amount))", () => {
      const rows = toAgentRows(failed(payCall(TREASURY, [u64(5n), new Address(SERVICE).toScVal(), i128(60_000_000n)])), scope, "mainnet");
      expect(rows).toEqual([
        expect.objectContaining({ id: "rf-282270464783929345", kind: "refused", contract_id: TREASURY, counterparty: SERVICE, amount: "60000000", asset: null }),
      ]);
    });

    it("reads the same off a v5 call (pay(agent, task, to, amount))", () => {
      const args = [new Address(AGENT).toScVal(), u64(5n), new Address(SERVICE).toScVal(), i128(60_000_000n)];
      const [row] = toAgentRows(failed(payCall(TREASURY, args)), scope, "mainnet");
      expect(row).toMatchObject({ kind: "refused", counterparty: SERVICE, amount: "60000000" });
    });

    it("is not claimed for a call on a treasury that never authorised this agent, or for another function", () => {
      const args = [u64(5n), new Address(SERVICE).toScVal(), i128(1n)];
      expect(toAgentRows(failed(payCall(OTHER_TREASURY, args)), scope, "mainnet")).toEqual([]);
      const other = payCall(TREASURY, args);
      other[1] = param("Sym", xdr.ScVal.scvSymbol("deposit"));
      expect(toAgentRows(failed(other), scope, "mainnet")).toEqual([]);
    });

    it("survives parameters it cannot read", () => {
      expect(toAgentRows(failed([{ type: "Address", value: "not-xdr" }, { type: "Sym", value: "" }, { type: "x", value: "" }]), scope, "mainnet")).toEqual([]);
    });

    it("a pay that went through is the treasury's event, not a row here", () => {
      const ok = op({ parameters: payCall(TREASURY, [u64(1n), new Address(AGENT).toScVal(), i128(1_000_000n)]), asset_balance_changes: [transfer(TREASURY, AGENT, "0.1000000")] });
      expect(toAgentRows(ok, scope, "mainnet")).toEqual([]);
    });
  });
});

describe("which treasury an agent's payment belongs to", () => {
  const two: AgentScope = {
    agent: AGENT,
    treasuries: [
      { id: TREASURY, since: "2026-11-01T00:00:00Z" },
      { id: OTHER_TREASURY, since: "2026-11-20T00:00:00Z" },
    ],
  };

  it("is the one that had authorised it most recently at that moment", () => {
    expect(treasuryAt(two, "2026-11-10T00:00:00Z")).toBe(TREASURY);
    expect(treasuryAt(two, "2026-11-25T00:00:00Z")).toBe(OTHER_TREASURY);
    expect(treasuryAt(two, "2026-10-01T00:00:00Z")).toBe(TREASURY);
    expect(treasuryAt({ agent: AGENT, treasuries: [] }, "2026-11-25T00:00:00Z")).toBeNull();
  });

  it("a sweep goes to the treasury it was sent to, whichever is current", () => {
    const [row] = toAgentRows(op({ created_at: "2026-11-25T00:00:00Z", asset_balance_changes: [transfer(AGENT, TREASURY, "1.0000000")] }), two, "mainnet");
    expect(row).toMatchObject({ kind: "swept", contract_id: TREASURY });
  });
});

describe("agentScopes / dueAgents", () => {
  it("groups session rows by agent, oldest treasury first, once each", () => {
    const scopes = agentScopes([
      { contract_id: OTHER_TREASURY, counterparty: AGENT, closed_at: "2026-11-20T00:00:00Z" },
      { contract_id: TREASURY, counterparty: AGENT, closed_at: "2026-11-01T00:00:00Z" },
      { contract_id: TREASURY, counterparty: AGENT, closed_at: "2026-11-05T00:00:00Z" },
      { contract_id: TREASURY, counterparty: null, closed_at: "2026-11-05T00:00:00Z" },
      { contract_id: TREASURY, counterparty: OWNER, closed_at: "2026-11-06T00:00:00Z" },
    ]);
    expect(scopes).toEqual([
      { agent: AGENT, treasuries: [{ id: TREASURY, since: "2026-11-01T00:00:00Z" }, { id: OTHER_TREASURY, since: "2026-11-20T00:00:00Z" }] },
      { agent: OWNER, treasuries: [{ id: TREASURY, since: "2026-11-06T00:00:00Z" }] },
    ]);
  });

  it("reads the agents it read longest ago first, never-read before all", () => {
    const s = (agent: string): AgentScope => ({ agent, treasuries: [] });
    const cursors = new Map([
      ["a", { updated_at: "2026-12-10T00:00:00Z" }],
      ["b", { updated_at: "2026-12-01T00:00:00Z" }],
    ]);
    expect(dueAgents([s("a"), s("b"), s("new")], cursors, 2).map((x) => x.agent)).toEqual(["new", "b"]);
  });
});

describe("fetchAgentOps", () => {
  it("asks for the operations after the cursor, failed ones included", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ _embedded: { records: [op({})] } }))) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const ops = await fetchAgentOps("https://horizon.example", AGENT, "123", fetchFn);
    expect(ops).toHaveLength(1);
    expect(fetchFn.mock.calls[0][0]).toBe(`https://horizon.example/accounts/${AGENT}/operations?order=asc&limit=200&include_failed=true&cursor=123`);
  });

  it("an account that was never funded has none; any other answer is an error", async () => {
    const missing = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    expect(await fetchAgentOps("https://horizon.example", AGENT, null, missing)).toEqual([]);
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    await expect(fetchAgentOps("https://horizon.example", AGENT, null, down)).rejects.toThrow("horizon 503");
  });
});
