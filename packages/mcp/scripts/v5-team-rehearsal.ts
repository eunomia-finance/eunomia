// A rehearsal of a TEAM treasury on Stellar's TEST network, through the v5 factory: the wasm
// of both contracts as built, one owner signature that creates a treasury with two agents, an
// approval threshold and a second approver, and then the cases a team will meet — two agents
// paying under budgets of their own, a payment over the threshold that the second approver
// releases, a new payee that only the owner can answer, and a pause signed by the approver.
// It is the run the mainnet evidence will repeat, step for step.
//
// Nothing here touches mainnet and nothing here is a secret: every key is made up for the
// run, funded by the test network's faucet, and forgotten when it ends.
//
//   stellar contract build --package treasury_v5            (from the repository root)
//   stellar contract build --package treasury_factory_v5
//   npm run rehearse:v5:team                                (from packages/mcp)
//
// It prints one line per step and exits non-zero if any step did not come out as the
// contracts promise.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Address, Asset, Keypair, Networks, Operation, TransactionBuilder, hash, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { Client as DynamicClient, basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as V5Client } from "../src/bindings/treasuryV5.js";
import { memoryCache } from "../src/cache.js";
import { payFromTreasury } from "../src/pay.js";
import type { ServerContext } from "../src/server.js";
import { memoryExceptionStore, memoryHoldStore } from "../src/store.js";

const RPC = process.env.REHEARSAL_RPC_URL?.trim() || "https://soroban-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const built = (name: string) => new URL(`../../../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);
const REGISTRY_WASM = new URL("../../../contracts/treasury_factory_v5/fixtures/treasury_registry.wasm", import.meta.url);
const XLM = (n: number) => BigInt(Math.round(n * 1e7));

const server = new rpc.Server(RPC);
const owner = Keypair.random();
const first = Keypair.random(); // an agent
const second = Keypair.random(); // another agent
const approver = Keypair.random();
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

/** Upload a wasm and return its hash. */
async function upload(path: URL): Promise<Buffer> {
  const wasm = readFileSync(path);
  await submit(owner, Operation.uploadContractWasm({ wasm }));
  return hash(wasm);
}

const deployed = (r: rpc.Api.GetSuccessfulTransactionResponse): string => Address.fromScVal(r.returnValue!).toString();
const options = (kp: Keypair, contractId: string) => ({
  contractId,
  networkPassphrase: PASSPHRASE,
  rpcUrl: RPC,
  publicKey: kp.publicKey(),
  ...basicNodeSigner(kp, PASSPHRASE),
});
const treasuryAs = (kp: Keypair, treasury: string) => new V5Client(options(kp, treasury));
const send = async (tx: { signAndSend(): Promise<unknown> }) => void (await tx.signAndSend());
/** The contract's refusal number when a call is refused in simulation, or null when it went. */
async function refusal(call: () => Promise<{ signAndSend(): Promise<unknown> }>): Promise<number | null> {
  try {
    await (await call()).signAndSend();
    return null;
  } catch (e) {
    const m = /Error\(Contract, #(\d+)\)/.exec(e instanceof Error ? e.message : String(e));
    return m ? Number(m[1]) : -1;
  }
}

async function main(): Promise<void> {
  console.log(`test network · ${RPC}`);
  await Promise.all([owner, first, second, approver, shop, newShop].map(fund));
  const token = Asset.native().contractId(PASSPHRASE);

  // ---- the contracts, as built -----------------------------------------------------------
  const registryHash = await upload(REGISTRY_WASM);
  const registry = deployed(
    await submit(owner, Operation.createCustomContract({ address: new Address(owner.publicKey()), wasmHash: registryHash })),
  );
  const treasuryHash = await upload(built("treasury_v5"));
  const factoryHash = await upload(built("treasury_factory_v5"));
  const cap = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("cap"), val: nativeToScVal(XLM(100), { type: "i128" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("token"), val: new Address(token).toScVal() }),
  ]);
  const factoryId = deployed(
    await submit(
      owner,
      Operation.createCustomContract({
        address: new Address(owner.publicKey()),
        wasmHash: factoryHash,
        constructorArgs: [xdr.ScVal.scvBytes(treasuryHash), new Address(registry).toScVal(), xdr.ScVal.scvVec([cap])],
      }),
    ),
  );
  console.log(`factory ${factoryId} · treasury wasm ${treasuryHash.toString("hex").slice(0, 12)}…`);

  // The factory through its own published interface: the client is built from the spec the
  // deployed contract carries, so what is called here is what any wallet would call.
  const factory = (await DynamicClient.from(options(owner, factoryId))) as unknown as Record<
    string,
    (args?: Record<string, unknown>) => Promise<{ result: unknown; signAndSend(): Promise<{ result: unknown }> }>
  >;
  const pinned = (await factory.treasury_wasm()).result as Buffer;
  const capRead = (await factory.deposit_cap({ token })).result as bigint | undefined;
  step("the factory pins the treasury code it was given, and the cap", Buffer.from(pinned).equals(treasuryHash) && capRead === XLM(100));

  // ---- one signature: a team treasury ----------------------------------------------------
  const salt = randomBytes(32);
  const predicted = (await factory.treasury_address({ owner: owner.publicKey(), salt })).result as string;
  const until = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const budget = (kp: Keypair) => ({ agent: kp.publicKey(), valid_until: until, limit: XLM(20), payees: [] });
  const team = {
    owner: owner.publicKey(),
    token,
    daily_limit: XLM(100),
    per_task_limit: XLM(10),
    monthly_limit: 0n,
    payees: [shop.publicKey()],
    payee_caps: [],
    budgets: [budget(first), budget(second)],
    ask_enabled: true,
    ask_above: XLM(2),
    ask_new_payee: true,
    approver: [approver.publicKey()],
    fund: XLM(30),
    register: true,
    salt,
  };
  // What the network charges for a creation, read from its simulation. The app's relay pays
  // this for a passkey owner and refuses a transaction dearer than its ceiling
  // (web/src/lib/relayHandler.ts, maxTxFee), so the number is printed: first for the fullest
  // creation there is, on treasury code that was uploaded a moment ago, then for the plainest
  // one, once the code's lifetime has been paid for by the first.
  const feeOf = (tx: unknown): string => {
    const fee = (tx as { simulation?: { minResourceFee?: string } }).simulation?.minResourceFee;
    return fee ? `${(Number(fee) / 1e7).toFixed(4)} XLM` : "unknown";
  };
  const creating = await factory.create({ s: team });
  console.log(`resource fee · a team treasury, first from this code: ${feeOf(creating)}`);
  const created = await creating.signAndSend();
  const treasury = created.result as string;
  step("one owner signature creates the treasury where the factory said it would be", treasury === predicted, treasury);
  const plain = { ...team, payees: [], budgets: [], ask_enabled: false, ask_above: 0n, ask_new_payee: false, approver: [], fund: 0n };
  console.log(`resource fee · a second team treasury: ${feeOf(await factory.create({ s: { ...team, fund: 0n, salt: randomBytes(32) } }))}`);
  console.log(`resource fee · a plain treasury, nothing optional: ${feeOf(await factory.create({ s: { ...plain, salt: randomBytes(32) } }))}`);

  const own = treasuryAs(owner, treasury);
  const [version, agents, approval, who, bal] = await Promise.all([own.version(), own.agents(), own.approval(), own.approver(), own.balance()]);
  step(
    "…with both agents, the threshold, the second approver and the first deposit",
    version.result === 5 &&
      agents.result.length === 2 &&
      approval.result.ask_enabled &&
      approval.result.ask_above === XLM(2) &&
      approval.result.ask_new_payee &&
      who.result === approver.publicKey() &&
      bal.result === XLM(30),
  );

  // ---- the agents, through the package ---------------------------------------------------
  const ctxOf = (kp: Keypair): ServerContext => ({
    net: { name: "pubnet", passphrase: PASSPHRASE, rpcUrl: RPC }, // the label is the package's only one; the passphrase is the test network's
    treasuryId: treasury,
    credential: { version: 1, network: "pubnet", treasuryId: treasury, agentPublicKey: kp.publicKey(), agentSecret: kp.secret(), createdAt: "rehearsal" },
    cache: memoryCache(),
    exceptions: memoryExceptionStore(),
    holds: memoryHoldStore(),
  });
  const deps = { lacksTrustline: async () => false }; // test XLM needs no trustline
  const pay = (kp: Keypair, to: string, amount: bigint) => payFromTreasury(ctxOf(kp), { to, amount, taskId: 1n }, deps);
  const balance = async (who: string) => BigInt((await server.getAccountEntry(who)).balance().toString());
  const spent = async (kp: Keypair) => (await own.budget({ agent: kp.publicKey() })).result?.spent ?? -1n;
  const before = await balance(shop.publicKey());

  const a = await pay(first, shop.publicKey(), XLM(1));
  const b = await pay(second, shop.publicKey(), XLM(1.5));
  step(
    "two agents pay from one treasury, each charged to its own budget",
    a.paid && b.paid && (await spent(first)) === XLM(1) && (await spent(second)) === XLM(1.5) && (await balance(shop.publicKey())) === before + XLM(2.5),
  );

  const big = await pay(first, shop.publicKey(), XLM(5));
  const held = !big.paid && big.stage === "held" && big.holdId !== undefined;
  step("5 XLM, above the threshold: held, nothing moved", held && (await balance(shop.publicKey())) === before + XLM(2.5));
  if (big.paid || big.holdId === undefined) throw new Error("no hold to go on with");

  await send(await treasuryAs(approver, treasury).approve_hold({ by: approver.publicKey(), id: big.holdId, add_payee: false }));
  step(
    "the second approver releases it: paid, and charged to the agent that asked",
    (await balance(shop.publicKey())) === before + XLM(7.5) && (await spent(first)) === XLM(6),
  );

  const fresh = await pay(second, newShop.publicKey(), XLM(1));
  step("an address the owner never approved: held as a new payee", !fresh.paid && fresh.stage === "held");
  if (fresh.paid || fresh.holdId === undefined) throw new Error("expected a new-payee hold");
  const freshId = fresh.holdId;
  const no = await refusal(() => treasuryAs(approver, treasury).approve_hold({ by: approver.publicKey(), id: freshId, add_payee: false }));
  step("the second approver cannot release that one (#20)", no === 20, `refused with #${no}`);
  await send(await own.approve_hold({ by: owner.publicKey(), id: freshId, add_payee: true }));
  step("the owner releases it and approves the address with it", (await own.is_payee({ payee: newShop.publicKey() })).result);

  const third = await pay(second, shop.publicKey(), XLM(4));
  if (third.paid || third.holdId === undefined) throw new Error("expected a third hold");
  await send(await own.decline_hold({ by: owner.publicKey(), id: third.holdId }));
  step("a held payment the owner declines is gone, and nothing was charged", (await own.holds()).result.length === 0 && (await spent(second)) === XLM(2.5));

  await send(await treasuryAs(approver, treasury).pause_by({ by: approver.publicKey() }));
  const stopped = await pay(first, shop.publicKey(), XLM(1));
  step("the second approver pauses the treasury: the next payment is refused (#9)", !stopped.paid && stopped.reasons?.[0]?.code === 9);
  const resume = await refusal(() => treasuryAs(approver, treasury).set_paused({ paused: false }));
  step("…and cannot resume it; only the owner can", resume !== null);
  await send(await own.set_paused({ paused: false }));
  const again = await pay(first, shop.publicKey(), XLM(1));
  step("the owner resumes: payments go again", again.paid);

  await send(await own.revoke_budget({ agent: first.publicKey() }));
  const gone = await pay(first, shop.publicKey(), XLM(1));
  const other = await pay(second, shop.publicKey(), XLM(1));
  step("one agent's budget is taken away; the other keeps paying", !gone.paid && other.paid);

  console.log(failed === 0 ? "\nevery step as promised" : `\n${failed} step(s) did not hold`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((e: unknown) => {
  console.error(`rehearsal stopped: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
