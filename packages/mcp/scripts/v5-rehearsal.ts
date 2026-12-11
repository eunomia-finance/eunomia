// A rehearsal of treasury v5 on Stellar's TEST network, end to end, through this package's
// own code: the contract as built, the generated v5 binding, and the same functions the MCP
// tools call. Nothing here touches mainnet and nothing here is a secret — every key is
// made up for the run, funded by the test network's faucet, and forgotten when it ends.
//
//   stellar contract build --package treasury_v5      (from the repository root)
//   npm run rehearse:v5                               (from packages/mcp)
//
// It deploys a v5 treasury holding test XLM, gives one agent a budget, asks to be asked above
// 2 XLM and about new payees, and then walks the cases the owner will meet: a small payment
// that goes, a larger one that is held and released, one that is held and withdrawn, a new
// payee approved with the payment, a payment over the cap refused outright, and that refusal
// put on the ledger. It prints one line per step and exits non-zero if any step did not come
// out as the contract promises.
import { readFileSync } from "node:fs";
import {
  Address,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as V5Client } from "../src/bindings/treasuryV5.js";
import { computeBudget } from "../src/budget.js";
import { memoryCache } from "../src/cache.js";
import { checkHold, withdrawHold } from "../src/holds.js";
import { recordRejectionOnChain } from "../src/onchain.js";
import { payFromTreasury } from "../src/pay.js";
import type { ServerContext } from "../src/server.js";
import { memoryExceptionStore, memoryHoldStore } from "../src/store.js";
import { makeClient, readTreasury } from "../src/treasury.js";

const RPC = process.env.REHEARSAL_RPC_URL?.trim() || "https://soroban-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const WASM = new URL("../../../target/wasm32v1-none/release/treasury_v5.wasm", import.meta.url);
const XLM = (n: number) => BigInt(Math.round(n * 1e7));

const server = new rpc.Server(RPC);
const owner = Keypair.random();
const agent = Keypair.random();
const shop = Keypair.random();
const newShop = Keypair.random();

let failed = 0;
function step(name: string, ok: boolean, detail = ""): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}

async function fund(kp: Keypair): Promise<void> {
  const res = await fetch(`${FRIENDBOT}?addr=${kp.publicKey()}`);
  if (!res.ok) throw new Error(`the faucet refused ${kp.publicKey().slice(0, 6)}…: ${res.status}`);
}

/** Build, prepare (simulate), sign and send one operation from `kp`; wait for the ledger. */
async function submit(kp: Keypair, op: xdr.Operation): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const account = await server.getAccount(kp.publicKey());
  const tx = await server.prepareTransaction(
    new TransactionBuilder(account, { fee: "1000000", networkPassphrase: PASSPHRASE }).addOperation(op).setTimeout(120).build(),
  );
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`not accepted: ${sent.status}`);
  for (let i = 0; i < 60; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return got;
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`failed on chain: ${sent.hash}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`no answer for ${sent.hash}`);
}

const ownerClient = (treasury: string) =>
  new V5Client({
    contractId: treasury,
    networkPassphrase: PASSPHRASE,
    rpcUrl: RPC,
    publicKey: owner.publicKey(),
    ...basicNodeSigner(owner, PASSPHRASE),
  });

async function main(): Promise<void> {
  console.log(`test network · ${RPC}`);
  await Promise.all([owner, agent, shop, newShop].map(fund));

  // ---- deploy: the wasm as built, then one treasury holding test XLM ----
  const wasm = readFileSync(WASM);
  await submit(owner, Operation.uploadContractWasm({ wasm }));
  const token = Asset.native().contractId(PASSPHRASE);
  const created = await submit(
    owner,
    Operation.createCustomContract({
      address: new Address(owner.publicKey()),
      wasmHash: hash(wasm),
      constructorArgs: [
        new Address(owner.publicKey()).toScVal(),
        new Address(token).toScVal(),
        nativeToScVal(XLM(100), { type: "i128" }), // daily
        nativeToScVal(XLM(10), { type: "i128" }), // per payment
        nativeToScVal(0n, { type: "i128" }), // no deposit cap on the test network
      ],
    }),
  );
  const treasury = Address.fromScVal(created.returnValue!).toString();
  console.log(`treasury ${treasury} · wasm ${hash(wasm).toString("hex").slice(0, 12)}…`);

  const own = ownerClient(treasury);
  const send = async (tx: { signAndSend(): Promise<unknown> }) => void (await tx.signAndSend());
  await send(await own.add_payee({ payee: shop.publicKey() }));
  const until = BigInt(Math.floor(Date.now() / 1000) + 3600);
  await send(await own.set_budget({ agent: agent.publicKey(), valid_until: until, limit: XLM(50), payees: [] }));
  await send(await own.set_approval({ ask_enabled: true, ask_above: XLM(2), ask_new_payee: true }));
  await send(await own.deposit({ from: owner.publicKey(), amount: XLM(40) }));

  // ---- the agent's side, through the package ----
  const ctx: ServerContext = {
    net: { name: "pubnet", passphrase: PASSPHRASE, rpcUrl: RPC }, // the label is the package's only one; the passphrase is the test network's
    treasuryId: treasury,
    credential: { version: 1, network: "pubnet", treasuryId: treasury, agentPublicKey: agent.publicKey(), agentSecret: agent.secret(), createdAt: "rehearsal" },
    cache: memoryCache(),
    exceptions: memoryExceptionStore(),
    holds: memoryHoldStore(),
  };
  const deps = { lacksTrustline: async () => false }; // test XLM needs no trustline
  const pay = (to: string, amount: bigint) => payFromTreasury(ctx, { to, amount, taskId: 1n }, deps);
  const balance = async (who: string) => BigInt((await server.getAccountEntry(who)).balance().toString());

  const snap = await readTreasury(makeClient(ctx.net, treasury), treasury, agent.publicKey());
  const budget = computeBudget(snap, agent.publicKey(), Math.floor(Date.now() / 1000), XLM(5));
  step("the package reads a v5 treasury", snap.version === 5 && snap.session?.limit === XLM(50) && budget.approval?.askAbove === XLM(2));
  step("…and knows 5 XLM would wait for the owner", budget.decision?.heldForApproval === true);

  const before = await balance(shop.publicKey());
  const small = await pay(shop.publicKey(), XLM(1));
  step("1 XLM, under the threshold: paid without a prompt", small.paid && (await balance(shop.publicKey())) === before + XLM(1));

  const big = await pay(shop.publicKey(), XLM(5));
  const held = !big.paid && big.stage === "held" && big.holdId !== undefined;
  step("5 XLM, above it: held, nothing moved", held && (await balance(shop.publicKey())) === before + XLM(1), held ? `hold ${big.holdId}` : JSON.stringify(big, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  if (!held || big.paid || big.holdId === undefined) throw new Error("no hold to go on with");

  const waiting = await checkHold(ctx, big.holdId);
  step("check_hold: waiting", waiting.status === "waiting" && waiting.mine);

  await send(await own.approve_hold({ by: owner.publicKey(), id: big.holdId, add_payee: false }));
  step("the owner releases it: the shop has the money", (await balance(shop.publicKey())) === before + XLM(6));
  const released = await checkHold(ctx, big.holdId);
  step("check_hold: paid, by the owner", released.status === "paid" && released.by === owner.publicKey(), released.status);

  const second = await pay(shop.publicKey(), XLM(4));
  if (second.paid || second.holdId === undefined) throw new Error("expected a second hold");
  await withdrawHold(ctx, second.holdId);
  const withdrawn = await checkHold(ctx, second.holdId);
  step("the agent withdraws its own request: declined, by the agent", withdrawn.status === "declined" && withdrawn.by === agent.publicKey(), withdrawn.status);

  const fresh = await pay(newShop.publicKey(), XLM(1));
  step("a payee the owner has not approved: held as a new payee", !fresh.paid && fresh.stage === "held", fresh.paid ? "" : fresh.message.slice(0, 60));
  if (fresh.paid || fresh.holdId === undefined) throw new Error("expected a new-payee hold");
  await send(await own.approve_hold({ by: owner.publicKey(), id: fresh.holdId, add_payee: true }));
  const known = (await own.is_payee({ payee: newShop.publicKey() })).result;
  const again = await pay(newShop.publicKey(), XLM(1));
  step("approved with the payment: paid, and the next payment to it goes", known && again.paid);

  const over = await pay(shop.publicKey(), XLM(11));
  step("11 XLM, over the per-payment cap: refused, not held (#3)", !over.paid && over.stage === "simulation" && over.reasons[0]?.code === 3);

  const recorded = await recordRejectionOnChain(ctx, { to: shop.publicKey(), amount: XLM(11), taskId: 1n });
  step("…and the refusal is put on the ledger", recorded.status === "FAILED" && recorded.reasons[0]?.code === 3, recorded.txHash.slice(0, 12));

  const end = await readTreasury(makeClient(ctx.net, treasury), treasury, agent.publicKey());
  step("the agent's budget was charged for what was sent, and only that", end.session?.spent === XLM(1 + 5 + 1 + 1), `spent ${end.session?.spent}`);

  console.log(failed === 0 ? "\nevery step as promised" : `\n${failed} step(s) did not hold`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((e: unknown) => {
  console.error(`rehearsal stopped: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
