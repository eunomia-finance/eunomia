// One signature from zero to a working treasury: the factory contract deploys the treasury,
// approves the payees, gives the agent its budget, moves the funding and registers it, all
// under the owner's single authorisation (see contracts/treasury_factory and
// contracts/treasury_factory_v5). This is what replaced the five-transaction setup
// (deploy → register → fund → payee → Leash).
//
// Two factories, one door. `createTreasury` creates a v5 treasury once the v5 factory is
// deployed (config.ts, OPENS_V5) and a v4 one until then; the screens call it the same way.
import { Address, Contract, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { Client as FactoryClient, type Setup } from "./factoryClient";
import { Client as FactoryV5Client, type Setup as SetupV5 } from "./factoryV5Client";
import type { TxExecutor } from "./executor";
import { getTokenBalanceRaw } from "./funding";
import { XLM_SAC, toStroops } from "./userTreasury";
import { FACTORY_ID, FACTORY_V5_ID, NETWORK_PASSPHRASE, OPENS_V5, RPC_URL } from "../config";

export interface TreasurySetup {
  /** The token the treasury holds and spends: XLM when left out, or USDC. Every amount below
   *  is in this token (both are 7-decimal). */
  token?: string;
  dailyXlm: number;
  perTaskXlm: number;
  /** Most the agent may move per UTC calendar month. Left out or 0 = no monthly limit. */
  monthlyXlm?: number;
  /** Payees approved from the start. */
  payees: string[];
  /** Monthly caps on individual payees — e.g. the agent's own float address. A cap does not
   *  approve its payee; list it in `payees` as well. */
  payeeCaps?: Array<{ payee: string; capXlm: number }>;
  /** An agent key the owner already holds the public half of (eunomia-mcp init). On a v5
   *  treasury it becomes that agent's budget. */
  leash?: { agent: string; capXlm: number; hours: number };
  /** v5 only: when a payment waits for the owner's yes. Left out = never asked, as in v4. */
  ask?: {
    /** hold a payment above `aboveXlm` (0 holds every payment) */
    enabled: boolean;
    aboveXlm: number;
    /** hold a payment to an address not approved yet, instead of refusing it */
    newPayee: boolean;
  };
  /** v5 only: a second address that may release held payments to approved payees, decline
   *  them and pause. Not the owner and not an agent. */
  approver?: string;
  /** XLM moved from the owner into the treasury in the same transaction. */
  fundXlm: number;
  /** Record it in the registry (cross-device recovery). Off for test runs. */
  register: boolean;
  /** Fix the salt — and with it the treasury's address — ahead of time. Setup does this when
   *  an agent is connected in the same signature: the agent's key is made for a treasury
   *  id, so that id has to exist on paper before the treasury exists on chain. */
  salt?: Buffer;
}

/** What `createTreasury` did. */
export interface CreatedTreasury {
  treasuryId: string;
  /** What was moved in with the creation, in the token's own units: what the owner asked
   *  for, or less when the address already held some of its cap (`firstDepositWithinCap`). */
  funded: bigint;
}

/** 32 random bytes: what makes a wallet's second treasury a different contract. */
export const freshSalt = (): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(32)));

/** The protocol's contract-id preimage for a contract deployed by `deployer` with `salt`. */
function contractIdFor(deployer: string, salt: Buffer, passphrase: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/** The address the v4 factory will deploy a treasury to for `salt`.
 *
 *  The factory deploys with `deployer().with_current_contract(salt)`, so the address is the
 *  hash of (network, factory, salt) and nothing else — not the owner, not the limits. That is
 *  the protocol's contract-id preimage, computed here without a network call. */
export function predictTreasuryId(salt: Buffer, factoryId = FACTORY_ID, passphrase = NETWORK_PASSPHRASE): string {
  return contractIdFor(factoryId, salt, passphrase);
}

/** The address the v5 factory will deploy `owner`'s treasury to for `salt`.
 *
 *  v5 binds the address to the owner (the fourth low finding of the first review): the
 *  factory deploys with `sha256(owner ‖ salt)`, the owner in its XDR form, so somebody who
 *  sees a salt and uses it first lands somewhere else. The factory's own test pins the same
 *  vector this function's test does (`the_address_is_the_arithmetic_the_app_does`). */
export function predictTreasuryIdV5(owner: string, salt: Buffer, factoryId = FACTORY_V5_ID, passphrase = NETWORK_PASSPHRASE): string {
  const bound = hash(Buffer.concat([new Address(owner).toScVal().toXDR(), salt]));
  return contractIdFor(factoryId, bound, passphrase);
}

/** Where the treasury `owner` is about to create will be, whichever factory creates it. */
export function predictNewTreasuryId(owner: string, salt: Buffer): string {
  return OPENS_V5 ? predictTreasuryIdV5(owner, salt) : predictTreasuryId(salt);
}

/** What the first deposit can be when the treasury's address may already hold some of its
 *  token (sixth review, S9).
 *
 *  A treasury's address is public before the treasury exists, and nobody can stop a transfer
 *  to it. Whatever sits there counts toward the deposit cap, so a `create` that funds up to
 *  the cap fails whole when someone has sent the address a stroop — and succeeds with that
 *  much less. The setup flow reads the balance at the address it is about to create and funds
 *  `cap − balance`, never more than the owner asked for.
 *
 *  Raw token units throughout. `depositCap` 0 = the token is uncapped. An address already at
 *  or over its cap takes nothing; the treasury still opens, and what is there is the owner's. */
export function firstDepositWithinCap(wanted: bigint, depositCap: bigint, alreadyThere: bigint): bigint {
  if (wanted <= 0n) return 0n;
  if (depositCap <= 0n) return wanted;
  const held = alreadyThere > 0n ? alreadyThere : 0n;
  const room = depositCap > held ? depositCap - held : 0n;
  return wanted < room ? wanted : room;
}

/** The v4 factory's `Setup` argument, in contract units. Pure, so the mapping is testable. */
export function factorySetupArgs(owner: string, s: TreasurySetup, nowSec: number, salt: Buffer): Setup {
  return {
    owner,
    token: s.token ?? XLM_SAC,
    daily_limit: toStroops(s.dailyXlm),
    per_task_limit: toStroops(s.perTaskXlm),
    monthly_limit: toStroops(s.monthlyXlm ?? 0),
    payees: s.payees,
    payee_caps: (s.payeeCaps ?? []).map((c) => ({ payee: c.payee, cap: toStroops(c.capXlm) })),
    leash: s.leash
      ? [
          {
            agent: s.leash.agent,
            valid_until: BigInt(nowSec + Math.round(s.leash.hours * 3600)),
            limit: toStroops(s.leash.capXlm),
          },
        ]
      : [],
    fund: toStroops(s.fundXlm),
    register: s.register,
    salt,
  };
}

/** The v5 factory's `Setup`. The agent connected during setup gets a budget of its own, open
 *  to any payee the treasury accepts; the approval rules are written only as the owner set
 *  them, and a threshold is never carried with its question switched off. */
export function factorySetupArgsV5(owner: string, s: TreasurySetup, nowSec: number, salt: Buffer): SetupV5 {
  const askAbove = s.ask?.enabled ? toStroops(s.ask.aboveXlm) : 0n;
  return {
    owner,
    token: s.token ?? XLM_SAC,
    daily_limit: toStroops(s.dailyXlm),
    per_task_limit: toStroops(s.perTaskXlm),
    monthly_limit: toStroops(s.monthlyXlm ?? 0),
    payees: s.payees,
    payee_caps: (s.payeeCaps ?? []).map((c) => ({ payee: c.payee, cap: toStroops(c.capXlm) })),
    budgets: s.leash
      ? [
          {
            agent: s.leash.agent,
            valid_until: BigInt(nowSec + Math.round(s.leash.hours * 3600)),
            limit: toStroops(s.leash.capXlm),
            payees: [],
          },
        ]
      : [],
    ask_enabled: s.ask?.enabled ?? false,
    ask_above: askAbove,
    ask_new_payee: s.ask?.newPayee ?? false,
    approver: s.approver ? [s.approver] : [],
    fund: toStroops(s.fundXlm),
    register: s.register,
    salt,
  };
}

/** Why a v5 setup cannot be signed as it stands, or null when it can — the factory's and the
 *  treasury's own refusals (`create`, `set_budget`, `set_approver`), said before the wallet
 *  opens instead of after a failed transaction. */
export type SetupV5Problem = "approver-is-owner" | "approver-is-agent" | "agent-is-owner";

export function setupV5Problem(owner: string, s: Pick<TreasurySetup, "leash" | "approver">): SetupV5Problem | null {
  if (s.leash && s.leash.agent === owner) return "agent-is-owner";
  if (s.approver && s.approver === owner) return "approver-is-owner";
  if (s.approver && s.leash && s.approver === s.leash.agent) return "approver-is-agent";
  return null;
}

const readOnlyFactory = () =>
  new FactoryClient({ contractId: FACTORY_ID, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });
const readOnlyFactoryV5 = () =>
  new FactoryV5Client({ contractId: FACTORY_V5_ID, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });

/** `wanted`, or the part of it the address can still take under the token's deposit cap.
 *  Either read failing leaves `wanted` as it is: the chain refuses a deposit over the cap
 *  whole, so nothing is lost by asking — the reads only spare the owner that failure. */
async function depositThatFits(wanted: bigint, token: string, treasuryId: string, v5: boolean): Promise<bigint> {
  if (wanted <= 0n) return 0n;
  try {
    const factory = v5 ? readOnlyFactoryV5() : readOnlyFactory();
    const [cap, held] = await Promise.all([factory.deposit_cap({ token }), getTokenBalanceRaw(token, treasuryId)]);
    if (cap.result === undefined || cap.result === null || held === null) return wanted;
    return firstDepositWithinCap(wanted, BigInt(cap.result), held);
  } catch {
    return wanted;
  }
}

/** Create and set up a treasury with ONE owner signature.
 *
 *  A wallet sources the transaction itself (source-account auth covers the whole tree);
 *  a smart wallet invokes the factory as itself and the relay submits — same call, same
 *  single authorisation, different plumbing. `v5` is the build's own answer unless a caller
 *  says otherwise. */
export async function createTreasury(executor: TxExecutor, s: TreasurySetup, v5: boolean = OPENS_V5): Promise<CreatedTreasury> {
  const salt = s.salt ?? freshSalt();
  const nowSec = Math.floor(Date.now() / 1000);
  const owner = executor.address;
  const factoryId = v5 ? FACTORY_V5_ID : FACTORY_ID;
  const setup = v5 ? factorySetupArgsV5(owner, s, nowSec, salt) : factorySetupArgs(owner, s, nowSec, salt);
  // The address is known before anything is signed, so what already sits there can be read.
  const predicted = v5 ? predictTreasuryIdV5(owner, salt) : predictTreasuryId(salt);
  setup.fund = await depositThatFits(setup.fund, setup.token, predicted, v5);

  if (executor.invoke) {
    const spec = v5 ? readOnlyFactoryV5().spec : readOnlyFactory().spec;
    const args = spec.funcArgsToScVals("create", { s: setup });
    const retval = await executor.invoke(new Contract(factoryId).call("create", ...args));
    return { treasuryId: Address.fromScVal(retval).toString(), funded: setup.fund };
  }
  const options = {
    contractId: factoryId,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    publicKey: owner,
    signTransaction: executor.signer.signTransaction,
  };
  const tx = v5
    ? await new FactoryV5Client(options).create({ s: setup as SetupV5 })
    : await new FactoryClient(options).create({ s: setup as Setup });
  // The treasury's address is known from simulation, so it survives either submit path.
  const treasuryId = tx.result;
  await executor.submit(tx);
  return { treasuryId, funded: setup.fund };
}
