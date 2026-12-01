// Which token a treasury holds, for a page that lists more than one treasury.
//
// The activity log writes every amount as "N XLM" — it predates the token choice and has no
// column for it. A page with one treasury open corrects the unit from that treasury's state
// (ledgerFormat.inToken). The platform feed lists everyone's treasuries, and there the deposit
// into a USDC treasury was shown as "3 XLM". The treasury itself knows: its token is a
// constructor argument and never changes, so it is read once per treasury — a simulation, no
// signature — and remembered on the device.
import { useEffect, useMemo, useState } from "react";
import { Account, BASE_FEE, Contract, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE, RPC_URL, SIMULATION_SOURCE } from "../config";
import { tokenCodeOf, type TokenCode } from "./token";

const KEY_PREFIX = "eunomia_treasury_token:";
const TREASURY_ID = /^C[A-Z2-7]{55}$/;
const known = new Map<string, TokenCode>();
const inFlight = new Map<string, Promise<TokenCode | undefined>>();

const isCode = (v: unknown): v is TokenCode => v === "XLM" || v === "USDC";

/** What this device already knows about a treasury's token, without asking the chain. */
export function knownToken(id: string): TokenCode | undefined {
  const hit = known.get(id);
  if (hit) return hit;
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY_PREFIX + id) : null;
    if (isCode(saved)) {
      known.set(id, saved);
      return saved;
    }
  } catch {
    // storage blocked — the chain is asked instead
  }
  return undefined;
}

function remember(id: string, code: TokenCode): void {
  known.set(id, code);
  try {
    localStorage.setItem(KEY_PREFIX + id, code);
  } catch {
    // not remembered across reloads; still known for this session
  }
}

/** The token address in a treasury's `get_config`, read by simulation. */
async function readTokenId(id: string): Promise<string | undefined> {
  const server = new rpc.Server(RPC_URL);
  const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE, "0"), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(id).call("get_config"))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) return undefined;
  const cfg = scValToNative(sim.result.retval) as { token?: unknown };
  return typeof cfg?.token === "string" ? cfg.token : undefined;
}

/** A treasury's token, from the device if it is known there, otherwise from the chain.
 *  undefined when it cannot be read — the caller then shows the amount without a unit rather
 *  than guess one. */
export function resolveToken(id: string, read: (id: string) => Promise<string | undefined> = readTokenId): Promise<TokenCode | undefined> {
  const hit = knownToken(id);
  if (hit) return Promise.resolve(hit);
  if (!TREASURY_ID.test(id)) return Promise.resolve(undefined);
  const running = inFlight.get(id);
  if (running) return running;
  const p = read(id)
    .then((tokenId) => {
      if (!tokenId) return undefined;
      const code = tokenCodeOf(tokenId);
      remember(id, code);
      return code;
    })
    .catch(() => undefined)
    .finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

/** The tokens of the treasuries named, filled in as they are learned. */
export function useTreasuryTokens(ids: string[]): Record<string, TokenCode> {
  // Only what had to be asked for lives in state; what the device already knows is read as
  // the list is rendered, so a known treasury never shows a bare amount first.
  const [learned, setLearned] = useState<Record<string, TokenCode>>({});
  const wanted = ids.join(",");

  useEffect(() => {
    let alive = true;
    for (const id of wanted ? wanted.split(",") : []) {
      if (knownToken(id)) continue;
      resolveToken(id).then((code) => {
        if (alive && code) setLearned((prev) => (prev[id] === code ? prev : { ...prev, [id]: code }));
      });
    }
    return () => {
      alive = false;
    };
  }, [wanted]);

  return useMemo(() => {
    const out: Record<string, TokenCode> = { ...learned };
    for (const id of wanted ? wanted.split(",") : []) {
      const hit = knownToken(id);
      if (hit) out[id] = hit;
    }
    return out;
  }, [wanted, learned]);
}
