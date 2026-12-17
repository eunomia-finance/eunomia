// One classic payment with a memo, from the agent's own account — the payment a bridge order
// is waiting for. What matters here is never being unsure whether money left:
//
//   - the transaction's hash and the second it stops being valid are handed to the caller
//     BEFORE it is sent, so they are on disk if this process dies mid-flight;
//   - a refusal at submission (the fee bid too low, a stale sequence number) means the
//     network never took it. That is "not sent", said as such, and safe to try again;
//   - an answer that never came is "unknown" until the ledger says otherwise or the
//     transaction's own deadline has passed, after which it can no longer happen.
//
// The fee is a bid, as everywhere in this package (signer.ts). On the night of the first real
// purchase a wallet's suggested fee was refused by a busy ledger; the same payment bid higher
// went through and was charged the 100-stroop minimum. So a refused bid is raised, twice.
import { Asset, Keypair, Memo, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import type { NetworkConfig } from "./network.js";
import { INCLUSION_FEE, pollTransaction } from "./signer.js";

/** Bids in stroops, tried in order when the network says the one before was too low: the
 *  package's usual 0.001 XLM, then 0.01, then 0.1. The network charges what the ledger
 *  cleared at, not the bid. */
export const FEE_LADDER: readonly string[] = [INCLUSION_FEE, "100000", "1000000"];

/** How long a signed payment stays valid, in seconds. Short on purpose: it bounds how long
 *  "unknown" can last. */
export const PAYMENT_VALID_SEC = 60;

/** Added to a payment's deadline before it is called dead: the deadline is compared with the
 *  ledger's clock, not this machine's. */
export const DEADLINE_SLACK_SEC = 60;

export interface MemoPaymentArgs {
  destination: string;
  asset: Asset;
  /** stroops */
  amount: bigint;
  /** text memo, as the bridge issued it */
  memo: string;
}

export type MemoPaymentResult =
  | { outcome: "paid"; txHash: string; ledger: number }
  /** the ledger took the transaction and the payment failed: nothing moved but the fee */
  | { outcome: "failed"; txHash: string; ledger: number }
  /** the network never accepted it: nothing was sent */
  | { outcome: "not_sent"; reason: string }
  /** accepted, or possibly accepted, and no answer yet */
  | { outcome: "unknown"; txHash: string; validUntil: number };

export interface MemoPaymentDeps {
  server?: rpc.Server;
  poll?: typeof pollTransaction;
  /** unix seconds */
  now?: () => number;
  /** called with every transaction before it is sent */
  onSigned: (txHash: string, validUntil: number) => void | Promise<void>;
}

/** Stroops as the seven-decimal text a classic operation takes. */
const classicAmount = (stroops: bigint): string =>
  `${stroops / 10_000_000n}.${(stroops % 10_000_000n).toString().padStart(7, "0")}`;

/** A memo the classic payment can carry as text: not empty, at most 28 bytes. */
export function memoProblem(memo: string | null | undefined): string | null {
  if (typeof memo !== "string" || memo.trim() === "") return "the bridge's order has no memo";
  if (Buffer.byteLength(memo, "utf8") > 28) return "the bridge's memo is longer than a Stellar text memo";
  return null;
}

export async function sendMemoPayment(
  net: NetworkConfig,
  kp: Keypair,
  args: MemoPaymentArgs,
  deps: MemoPaymentDeps,
): Promise<MemoPaymentResult> {
  const bad = memoProblem(args.memo);
  if (bad) return { outcome: "not_sent", reason: bad };
  if (args.amount <= 0n) return { outcome: "not_sent", reason: "the amount is not positive" };
  const server = deps.server ?? new rpc.Server(net.rpcUrl);
  const poll = deps.poll ?? pollTransaction;
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  let lastRefusal = "";

  for (const fee of FEE_LADDER) {
    // Read again for every bid: a transaction refused at submission used no sequence number.
    const account = await server.getAccount(kp.publicKey());
    const validUntil = now() + PAYMENT_VALID_SEC;
    const tx = new TransactionBuilder(account, {
      fee,
      networkPassphrase: net.passphrase,
      timebounds: { minTime: 0, maxTime: validUntil },
      memo: Memo.text(args.memo),
    })
      .addOperation(Operation.payment({ destination: args.destination, asset: args.asset, amount: classicAmount(args.amount) }))
      .build();
    tx.sign(kp);
    const txHash = tx.hash().toString("hex");
    await deps.onSigned(txHash, validUntil);

    let sent: rpc.Api.SendTransactionResponse;
    try {
      sent = await server.sendTransaction(tx);
    } catch {
      // The request may have reached the network before the connection broke.
      return { outcome: "unknown", txHash, validUntil };
    }
    if (sent.status === "ERROR") {
      const name = sent.errorResult ? sent.errorResult.result().switch().name : "ERROR";
      lastRefusal = name;
      if (name === "txInsufficientFee") continue;
      return { outcome: "not_sent", reason: `the network refused it at submission (${name})` };
    }
    if (sent.status === "TRY_AGAIN_LATER") {
      return { outcome: "not_sent", reason: "the network was too busy to take it (TRY_AGAIN_LATER)" };
    }
    // PENDING, or DUPLICATE when this very transaction is already on its way.
    try {
      const final = await poll(server, txHash);
      const ledger = (final as { ledger?: number }).ledger ?? 0;
      return final.status === rpc.Api.GetTransactionStatus.SUCCESS
        ? { outcome: "paid", txHash, ledger }
        : { outcome: "failed", txHash, ledger };
    } catch {
      return { outcome: "unknown", txHash, validUntil };
    }
  }
  return {
    outcome: "not_sent",
    reason: `the network refused every fee bid up to ${FEE_LADDER[FEE_LADDER.length - 1]} stroops (${lastRefusal}) — the ledgers are unusually full`,
  };
}

/** What became of a payment whose answer never came. `never` is said only once the
 *  transaction's deadline is behind the ledger, when it can no longer be included. */
export async function settleUnknownPayment(
  server: Pick<rpc.Server, "getTransaction">,
  txHash: string,
  validUntil: number,
  nowSec: number,
): Promise<{ outcome: "paid" | "failed"; ledger: number } | { outcome: "pending" | "never" }> {
  const resp = await server.getTransaction(txHash);
  if (resp.status === rpc.Api.GetTransactionStatus.SUCCESS) return { outcome: "paid", ledger: (resp as { ledger?: number }).ledger ?? 0 };
  if (resp.status === rpc.Api.GetTransactionStatus.FAILED) return { outcome: "failed", ledger: (resp as { ledger?: number }).ledger ?? 0 };
  return { outcome: nowSec > validUntil + DEADLINE_SLACK_SEC ? "never" : "pending" };
}
