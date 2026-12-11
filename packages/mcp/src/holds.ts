// A payment the treasury is holding for its owner (v5): is it still waiting, and if not,
// what was the answer?
//
// While it waits, the treasury has the entry and that is the whole truth. Once it is answered
// the entry is gone — released and declined look the same from the contract's storage — so
// the answer is read from the events the contract published: `approved` and `declined`, each
// carrying the hold's id in its topics. The RPC keeps about seven days of events, which is
// also how long a hold can wait.
import { nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Client as V5Client } from "./bindings/treasuryV5.js";
import { errText } from "./errors.js";
import { cursorLedger } from "./payees.js";
import { requireTreasury } from "./pay.js";
import type { ServerContext } from "./server.js";
import { INCLUSION_FEE, makeSigningV5Client } from "./signer.js";
import { asV5, makeClient } from "./treasury.js";

export type HoldStatus =
  | {
      status: "waiting" | "expired";
      id: bigint;
      to: string;
      amount: bigint;
      taskId: bigint;
      /** unix seconds */
      expiresAt: number;
      newPayee: boolean;
      /** false when the hold was opened by another agent's key */
      mine: boolean;
    }
  | { status: "paid" | "declined"; id: bigint; by: string; txHash: string }
  | { status: "gone"; id: bigint };

export interface HoldAnswer {
  kind: "approved" | "declined";
  by: string;
  txHash: string;
}

export interface HoldDeps {
  /** the treasury through its v5 interface; the real one otherwise */
  client?: Pick<V5Client, "get_hold">;
  /** how the answer to a hold that is gone is looked up */
  findAnswer?: (id: bigint, fromLedger: number | null) => Promise<HoldAnswer | null>;
  now?: () => number;
}

// The RPC scans a bounded range per call and hands back a cursor even for an empty slice
// (see payees.ts): done is the cursor reaching the tip, not a short page.
const MAX_PAGES = 40;
const WINDOW_MARGIN = 20;

const sym = (name: string): string => xdr.ScVal.scvSymbol(name).toXDR("base64");

/** The first `approved` or `declined` event for hold `id`, from `fromLedger` to the tip. */
export async function findHoldAnswer(
  server: Pick<rpc.Server, "getEvents" | "getHealth">,
  treasuryId: string,
  id: bigint,
  fromLedger: number | null,
): Promise<HoldAnswer | null> {
  const idTopic = nativeToScVal(id, { type: "u64" }).toXDR("base64");
  const filters = [
    {
      type: "contract" as const,
      contractIds: [treasuryId],
      topics: [
        [sym("approved"), idTopic],
        [sym("declined"), idTopic],
      ],
    },
  ];
  const oldest = (await server.getHealth()).oldestLedger + WINDOW_MARGIN;
  let query: { startLedger: number } | { cursor: string } = { startLedger: Math.max(fromLedger ?? 0, oldest) };
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await server.getEvents({ ...query, filters, limit: 100 });
    for (const e of res.events) {
      const kind = String(scValToNative(e.topic[0]));
      if (kind !== "approved" && kind !== "declined") continue;
      const value: unknown = scValToNative(e.value);
      // approved -> (by, add_payee); declined -> by
      const by = Array.isArray(value) ? String(value[0]) : String(value);
      return { kind, by, txHash: e.txHash };
    }
    if (!res.cursor || cursorLedger(res.cursor) >= res.latestLedger) return null;
    query = { cursor: res.cursor };
  }
  return null;
}

/** Where a held payment stands. `waiting`: the owner has not answered. `paid`: released, the
 *  payee has the money. `declined`: the owner (or the agent itself) said no. `expired`: seven
 *  days passed, it can no longer be released. `gone`: no entry and no answer found — the
 *  agent's budget was revoked, or the answer is older than the RPC remembers. */
export async function checkHold(ctx: ServerContext, id: bigint, deps: HoldDeps = {}): Promise<HoldStatus> {
  const treasuryId = requireTreasury(ctx);
  const now = (deps.now ?? ctx.now ?? (() => Math.floor(Date.now() / 1000)))();
  const client = deps.client ?? asV5(makeClient(ctx.net, treasuryId));
  const hold = (await client.get_hold({ id })).result;
  if (hold) {
    const expiresAt = Number(hold.expires);
    return {
      status: now >= expiresAt ? "expired" : "waiting",
      id,
      to: hold.to,
      amount: hold.amount,
      taskId: hold.task_id,
      expiresAt,
      newPayee: hold.new_payee,
      mine: hold.agent === ctx.credential?.agentPublicKey,
    };
  }
  const record = ctx.holds?.load(treasuryId).find((r) => r.id === id.toString());
  const find =
    deps.findAnswer ??
    ((holdId: bigint, from: number | null) => findHoldAnswer(new rpc.Server(ctx.net.rpcUrl), treasuryId, holdId, from));
  const answer = await find(id, record?.ledger ?? null);
  if (!answer) return { status: "gone", id };
  return { status: answer.kind === "approved" ? "paid" : "declined", id, by: answer.by, txHash: answer.txHash };
}

/** Take back a payment this agent asked for: the treasury forgets it, nothing was ever
 *  charged. Signed by the agent's own key — only the one that asked may withdraw. */
export async function withdrawHold(
  ctx: ServerContext,
  id: bigint,
  deps: { signingClient?: Pick<V5Client, "decline_hold"> } = {},
): Promise<{ txHash: string }> {
  const treasuryId = requireTreasury(ctx);
  if (!ctx.credential) throw new Error("No agent credential — run `eunomia-mcp init` first.");
  const client = deps.signingClient ?? makeSigningV5Client(ctx.net, treasuryId, ctx.credential);
  const tx = await client.decline_hold({ by: ctx.credential.agentPublicKey, id }, { fee: INCLUSION_FEE });
  try {
    const sent = await tx.signAndSend();
    return { txHash: sent.sendTransactionResponse?.hash ?? "" };
  } catch (e) {
    throw new Error(`the hold could not be withdrawn: ${errText(e).slice(0, 300)}`);
  }
}
