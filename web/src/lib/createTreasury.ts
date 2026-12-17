// One signature from zero to a Leashed treasury: the factory contract deploys the
// treasury, approves the payees, starts the Leash, moves the funding and registers it,
// all under the owner's single authorisation (see contracts/treasury_factory). This is what
// replaced the five-transaction setup (deploy → register → fund → payee → Leash).
import { Address, Contract, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { Client as FactoryClient, type Setup } from "./factoryClient";
import type { TxExecutor } from "./executor";
import { XLM_SAC, toStroops } from "./userTreasury";
import { FACTORY_ID, NETWORK_PASSPHRASE, RPC_URL } from "../config";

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
  /** An agent key the owner already holds the public half of (eunomia-mcp init). */
  leash?: { agent: string; capXlm: number; hours: number };
  /** XLM moved from the owner into the treasury in the same transaction. */
  fundXlm: number;
  /** Record it in the registry (cross-device recovery). Off for test runs. */
  register: boolean;
  /** Fix the salt — and with it the treasury's address — ahead of time. Setup does this when
   *  an agent is connected in the same signature: the agent's key is made for a treasury
   *  id, so that id has to exist on paper before the treasury exists on chain. */
  salt?: Buffer;
}

/** 32 random bytes: what makes a wallet's second treasury a different contract. */
export const freshSalt = (): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(32)));

/** The address the factory will deploy a treasury to for `salt`.
 *
 *  The factory deploys with `deployer().with_current_contract(salt)`, so the address is the
 *  hash of (network, factory, salt) and nothing else — not the owner, not the limits. That is
 *  the protocol's contract-id preimage, computed here without a network call. */
export function predictTreasuryId(salt: Buffer, factoryId = FACTORY_ID, passphrase = NETWORK_PASSPHRASE): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(factoryId).toScAddress(), salt }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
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

/** The factory's `Setup` argument, in contract units. Pure, so the mapping is testable. */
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

const readOnlyFactory = () =>
  new FactoryClient({ contractId: FACTORY_ID, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });

/** Create and set up a treasury with ONE owner signature. Returns the treasury id.
 *
 *  A wallet sources the transaction itself (source-account auth covers the whole tree);
 *  a smart wallet invokes the factory as itself and the relay submits — same call, same
 *  single authorisation, different plumbing. */
export async function createTreasury(executor: TxExecutor, s: TreasurySetup): Promise<string> {
  const setup = factorySetupArgs(executor.address, s, Math.floor(Date.now() / 1000), s.salt ?? freshSalt());
  if (executor.invoke) {
    const args = readOnlyFactory().spec.funcArgsToScVals("create", { s: setup });
    const retval = await executor.invoke(new Contract(FACTORY_ID).call("create", ...args));
    return Address.fromScVal(retval).toString();
  }
  const tx = await new FactoryClient({
    contractId: FACTORY_ID,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    publicKey: executor.address,
    signTransaction: executor.signer.signTransaction,
  }).create({ s: setup });
  // The treasury's address is known from simulation, so it survives either submit path.
  const treasuryId = tx.result;
  await executor.submit(tx);
  return treasuryId;
}
