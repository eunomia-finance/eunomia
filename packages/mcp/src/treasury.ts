// Live reads against a deployed treasury. Everything here is a simulation — nothing is
// signed or submitted — so no key is needed to ask the chain what the policy is.
//
// Two treasury versions are live side by side. v4 has one Leash at a time (`get_session`);
// v5 gives every agent a budget of its own (`budget(agent)`) and can hold a payment for the
// owner's approval. A treasury says which it is (`version()`), and the snapshot comes out in
// one shape either way: on v5, `session` is this agent's own budget.
import type { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { Client } from "./bindings/treasury.js";
import { Client as V5Client } from "./bindings/treasuryV5.js";
import type { TreasurySnapshot } from "./budget.js";
import type { NetworkConfig } from "./network.js";

export function makeClient(net: NetworkConfig, contractId: string): Client {
  // No publicKey: reads simulate against the SDK's null account (the same choice the
  // dashboard makes on its passkey path). Authorisation is not involved in a read.
  return new Client({ contractId, networkPassphrase: net.passphrase, rpcUrl: net.rpcUrl });
}

/** The same treasury through the v5 interface (same contract, same options). A client that
 *  already speaks v5 — a test's stand-in does — is used as it is. */
export const asV5 = (client: Client): V5Client =>
  typeof (client as unknown as { approval?: unknown }).approval === "function"
    ? (client as unknown as V5Client)
    : new V5Client(client.options);

/** Treasuries are immutable and older ones lack newer read surfaces: v1 has no `locked`
 *  or reputation policy, pre-M2 has no pause/session. A missing function surfaces as a
 *  failed simulation when `.result` is read, so the read itself is the thing to guard. */
async function optional<T>(p: Promise<AssembledTransaction<T>>): Promise<T | undefined> {
  try {
    return (await p).result;
  } catch {
    return undefined;
  }
}

/** What the treasury says it is: 5, 4, or 0 for one older than `version()` itself. */
export async function treasuryVersion(client: Client): Promise<number> {
  try {
    return (await client.version()).result;
  } catch {
    return 0;
  }
}

/** `agentPk` is whose budget to read on a v5 treasury (each agent has its own); it is not
 *  used on older ones, where the one Leash is whoever's it is. */
export async function readTreasury(
  client: Client,
  contractId: string,
  agentPk: string | null = null,
): Promise<TreasurySnapshot> {
  const [cfg, bal, day, version] = await Promise.all([
    client.get_config(),
    client.balance(),
    client.day_spent(),
    treasuryVersion(client),
  ]);
  const [locked, rep, paused] = await Promise.all([
    optional(client.locked()),
    optional(client.get_reputation_policy()),
    optional(client.is_paused()),
  ]);
  const base = {
    contractId,
    version,
    config: cfg.result,
    balance: bal.result,
    daySpent: day.result,
    locked: locked ?? 0n,
    reputationPolicy: rep ? { registry: rep[0], minReputation: rep[1] } : null,
    paused: paused ?? false,
    // The dashboard's rule: no session surface → pre-M2 treasury, hide agent features.
    legacy: paused === undefined,
  };
  if (version >= 5) return { ...base, ...(await readV5(asV5(client), agentPk)) };
  return { ...base, session: (await optional(client.get_session())) ?? null, v4: await readV4(client) };
}

/** The v4 limits, or undefined on an older treasury (`this_month` does not exist there). */
async function readV4(client: Client): Promise<TreasurySnapshot["v4"]> {
  let month: number;
  try {
    month = (await client.this_month()).result;
  } catch {
    return undefined;
  }
  const [monthlyLimit, monthSpent, depositCap, sessionPayees] = await Promise.all([
    client.monthly_limit(),
    client.month_spent({ month }),
    client.deposit_cap(),
    client.session_payees(),
  ]);
  return {
    month,
    monthlyLimit: monthlyLimit.result,
    monthSpent: monthSpent.result,
    depositCap: depositCap.result,
    sessionPayees: sessionPayees.result,
  };
}

/** A v5 treasury as this agent sees it: its own budget in the place a v4 Leash had, the
 *  monthly figures v4 introduced, and what v5 adds — when the owner wants to be asked, and
 *  which of this agent's payments are waiting. */
async function readV5(
  client: V5Client,
  agentPk: string | null,
): Promise<Pick<TreasurySnapshot, "session" | "v4" | "v5">> {
  const month = (await client.this_month()).result;
  const [monthlyLimit, monthSpent, depositCap, approval, holds, budget] = await Promise.all([
    client.monthly_limit(),
    client.month_spent({ month }),
    client.deposit_cap(),
    client.approval(),
    client.holds(),
    agentPk ? client.budget({ agent: agentPk }) : Promise.resolve(null),
  ]);
  const mine = budget?.result ?? undefined;
  return {
    session:
      agentPk && mine
        ? { agent: agentPk, valid_until: mine.valid_until, limit: mine.limit, spent: mine.spent }
        : null,
    v4: {
      month,
      monthlyLimit: monthlyLimit.result,
      monthSpent: monthSpent.result,
      depositCap: depositCap.result,
      sessionPayees: mine?.payees ?? [],
    },
    v5: {
      approval: {
        askEnabled: approval.result.ask_enabled,
        askAbove: approval.result.ask_above,
        askNewPayee: approval.result.ask_new_payee,
      },
      holds: holds.result
        .filter((h) => h.agent === agentPk)
        .map((h) => ({ id: h.id, expires: Number(h.expires) })),
    },
  };
}

/** What `payee` may still receive this month under its v4 cap; null when it has no cap or the
 *  treasury predates v4. */
export async function payeeCapRemaining(client: Client, payee: string, month: number): Promise<bigint | null> {
  const cap = await optional(client.payee_cap({ payee }));
  if (!cap) return null;
  const spent = (await client.payee_spent({ payee, month })).result;
  return cap > spent ? cap - spent : 0n;
}

/** The chain's exact answer to "is this address whitelisted?". */
export async function isPayee(client: Client, payee: string): Promise<boolean> {
  return (await client.is_payee({ payee })).result;
}
