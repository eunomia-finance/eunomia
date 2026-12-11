// A refusal the simulation already delivered leaves no trace on the ledger. For evidence
// — "the contract, not the client, blocked it" — this submits the refused call anyway:
// a passing probe (same payee, 1 stroop) donates its footprint and resource fee, the
// refused arguments go in with the invoker auth entry the host expects, and the
// transaction lands as FAILED with the contract's error in its diagnostics. Costs the
// agent one fee. CLI-only (`pay --record-rejection`); never exposed as an MCP tool.
import { Address, Contract, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import type { Client } from "./bindings/treasury.js";
import type { Reason } from "./budget.js";
import { reasonsFromDiagnostics } from "./errors.js";
import { requireTreasury, type PayArgs } from "./pay.js";
import type { ServerContext } from "./server.js";
import { agentKeypair, diagnosticsOf, INCLUSION_FEE, makeSigningClient, makeSigningV5Client, pollTransaction } from "./signer.js";
import { treasuryVersion } from "./treasury.js";

/** The arguments of `pay` as the contract takes them: v4 `(task, to, amount)`; v5 names the
 *  paying agent first, `(agent, task, to, amount)`. */
export const payArgs = (a: PayArgs, v5Agent?: string): xdr.ScVal[] => [
  ...(v5Agent ? [new Address(v5Agent).toScVal()] : []),
  nativeToScVal(a.taskId, { type: "u64" }),
  new Address(a.to).toScVal(),
  nativeToScVal(a.amount, { type: "i128" }),
];

/** The auth entry a transaction source account carries for its own `require_auth`. */
export function sourceAccountAuth(contractId: string, fn: string, args: xdr.ScVal[]): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: new Address(contractId).toScAddress(), functionName: fn, args }),
      ),
      subInvocations: [],
    }),
  });
}

export interface RecordedRejection {
  txHash: string;
  ledger: number;
  status: "SUCCESS" | "FAILED";
  reasons: Reason[];
}

export async function recordRejectionOnChain(
  ctx: ServerContext,
  args: PayArgs,
  deps: { server?: rpc.Server; signingClient?: Client; poll?: typeof pollTransaction; version?: number } = {},
): Promise<RecordedRejection> {
  const treasuryId = requireTreasury(ctx);
  if (!ctx.credential) throw new Error("No agent credential — run `eunomia-mcp init` first.");
  const kp = agentKeypair(ctx.credential);
  const server = deps.server ?? new rpc.Server(ctx.net.rpcUrl);
  const client = deps.signingClient ?? makeSigningClient(ctx.net, treasuryId, ctx.credential);
  const version = deps.version ?? (await treasuryVersion(client));
  const v5Agent = version >= 5 ? kp.publicKey() : undefined;

  // 1. Probe: the smallest payment to the same payee. Its footprint covers everything the
  //    refused call reads before it bails, and its fee is an upper bound. (On v5 a probe that
  //    would be held for approval simulates fine as well: a hold is a success.)
  const probe = v5Agent
    ? await makeSigningV5Client(ctx.net, treasuryId, ctx.credential).pay({ agent: v5Agent, task_id: args.taskId, to: args.to, amount: 1n })
    : await client.pay({ task_id: args.taskId, to: args.to, amount: 1n });
  const sim = probe.simulation;
  if (!sim || rpc.Api.isSimulationError(sim)) {
    const why = sim && "error" in sim ? sim.error : "no simulation";
    // A cap or budget that is completely used refuses even one stroop, so there is no
    // passing call to borrow a footprint from.
    if (/Error\(Contract, #(14|15)\)/.test(why)) {
      throw new Error(
        "the refusal cannot be recorded: this payee's cap (or the monthly budget) is completely used, so even the 1-stroop probe is refused. " +
          "A refusal can be recorded only while a little of the cap is left — the owner can raise it slightly, or record next month. " +
          `(${why.match(/Error\(Contract, #\d+\)/)?.[0]})`,
      );
    }
    throw new Error(`probe simulation failed — the refusal cannot be recorded for this payee: ${why}`);
  }
  const txData = probe.simulationData.transactionData;
  const fee = (BigInt(sim.minResourceFee) + BigInt(INCLUSION_FEE)).toString();

  // 2. The refused call, with the invoker auth entry bound to its real arguments.
  const fnArgs = payArgs(args, v5Agent);
  const hostFn = new Contract(treasuryId).call("pay", ...fnArgs).body().invokeHostFunctionOp().hostFunction();
  const op = Operation.invokeHostFunction({ func: hostFn, auth: [sourceAccountAuth(treasuryId, "pay", fnArgs)] });
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee, networkPassphrase: ctx.net.passphrase })
    .addOperation(op)
    .setSorobanData(txData)
    .setTimeout(60)
    .build();
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") {
    const detail = sent.errorResult ? sent.errorResult.result().switch().name : sent.status;
    throw new Error(`the network refused the transaction at submission: ${detail}`);
  }
  const final = await (deps.poll ?? pollTransaction)(server, sent.hash);
  const status = final.status === rpc.Api.GetTransactionStatus.SUCCESS ? "SUCCESS" : "FAILED";
  return {
    txHash: sent.hash,
    ledger: (final as { ledger?: number }).ledger ?? 0,
    status,
    reasons: reasonsFromDiagnostics(diagnosticsOf(final)),
  };
}
