// Two RPC providers behind one door.
//
// The app, the relay and the indexer all read Stellar through one paid provider. When it has
// an outage or its plan runs out, the page cannot read a treasury and a passkey owner cannot
// pause one. A second provider (RELAY_RPC_URL_2, another company's) takes over for as long as
// the first one fails, and the first is tried again after a short cooldown.
//
// The one call that is never replayed on the other provider is sendTransaction. A send whose
// answer was lost may still have reached the network; sending the same envelope a second time
// can come back txBadSeq for a transaction that is about to succeed, and the relay answers
// txBadSeq by rebuilding under a new sequence. So a send goes once, to the provider the calls
// just before it found alive, and a failure is reported as one.
//
// Host-neutral like relayHandler: nothing here reads a platform global except fetch and the
// clock, and both can be handed in.
import { clean, type RelayRpc } from "./relayHandler.js";

export interface RpcUpstreamEnv {
  RELAY_RPC_URL?: string;
  /** a second provider, used while the first one fails; optional */
  RELAY_RPC_URL_2?: string;
}

/** The providers in the order they are preferred. One entry when no second one is set. */
export function upstreamUrls(env: RpcUpstreamEnv): string[] {
  const urls = [clean(env.RELAY_RPC_URL), clean(env.RELAY_RPC_URL_2)].filter(Boolean);
  return [...new Set(urls)];
}

/** How long a provider that just failed is passed over before it is tried again. */
export const COOLDOWN_MS = 30_000;
/** A provider that answered this recently is taken as alive without asking it again. */
export const FRESH_MS = 30_000;
/** A read gets this long before the next provider is asked. Simulations are the slow ones. */
export const READ_TIMEOUT_MS = 10_000;
/** The is-it-there question asked before a send to a provider not heard from lately. */
export const PROBE_TIMEOUT_MS = 2_500;

/** Which provider failed lately, as far as this worker instance has seen. It is memory, not
 *  shared state: another instance learns the same thing from its own first failed call, which
 *  costs that call one retry. */
export class ProviderHealth {
  private readonly downUntil = new Map<number, number>();
  private readonly lastOk = new Map<number, number>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Provider indexes to try: the ones not known to be failing first, in their preferred
   *  order, then the failing ones as a last resort. */
  order(count: number): number[] {
    const t = this.now();
    const all = Array.from({ length: count }, (_, i) => i);
    const up = all.filter((i) => (this.downUntil.get(i) ?? 0) <= t);
    const down = all.filter((i) => (this.downUntil.get(i) ?? 0) > t);
    return [...up, ...down];
  }

  ok(i: number): void {
    this.downUntil.delete(i);
    this.lastOk.set(i, this.now());
  }

  fail(i: number): void {
    this.downUntil.set(i, this.now() + COOLDOWN_MS);
    this.lastOk.delete(i);
  }

  /** Whether provider `i` answered within the last FRESH_MS. */
  fresh(i: number): boolean {
    const at = this.lastOk.get(i);
    return at !== undefined && this.now() - at <= FRESH_MS;
  }
}

/** The health every handler in this worker instance shares: they talk to the same providers. */
export const sharedHealth = new ProviderHealth();

/** A status that means "this provider cannot serve right now", as opposed to an answer. */
const unavailable = (status: number): boolean => status >= 500 || status === 429;

const SEND = "sendTransaction";

export interface Forwarded {
  response: Response;
  /** 1 for the first provider, 2 for the second: which one answered */
  upstream: number;
}

export interface ForwardDeps {
  fetchFn?: typeof fetch;
  health?: ProviderHealth;
  /** an AbortSignal that fires after `ms`; replaceable so tests do not wait */
  timeout?: (ms: number) => AbortSignal | undefined;
}

const post = (fetchFn: typeof fetch, url: string, body: string, signal?: AbortSignal) =>
  fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body, ...(signal ? { signal } : {}) });

/** Whether `url` answers a health call in time. */
async function alive(fetchFn: typeof fetch, url: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await post(fetchFn, url, JSON.stringify({ jsonrpc: "2.0", id: 0, method: "getHealth" }), signal);
    return !unavailable(res.status);
  } catch {
    return false;
  }
}

/** Send one JSON-RPC call (`body`, already validated) to the first provider that can take it.
 *  Reads move on to the next provider when one fails or does not answer in time; a send goes
 *  to one provider only. Throws when no provider produced an answer. */
export async function forwardRpc(
  urls: readonly string[],
  method: string,
  body: string,
  deps: ForwardDeps = {},
): Promise<Forwarded> {
  const fetchFn = deps.fetchFn ?? fetch;
  const health = deps.health ?? sharedHealth;
  const timeout = deps.timeout ?? ((ms: number) => AbortSignal.timeout(ms));
  if (urls.length === 0) throw new Error("no RPC provider configured");

  if (method === SEND) {
    let target = health.order(urls.length)[0];
    // A provider this instance has not heard from lately might be down, and a send cannot be
    // tried twice: ask first, and go to the other one if there is no answer.
    if (urls.length > 1 && !health.fresh(target)) {
      if (await alive(fetchFn, urls[target], timeout(PROBE_TIMEOUT_MS))) {
        health.ok(target);
      } else {
        health.fail(target);
        target = health.order(urls.length)[0];
      }
    }
    try {
      const response = await post(fetchFn, urls[target], body);
      if (unavailable(response.status)) health.fail(target);
      else health.ok(target);
      return { response, upstream: target + 1 };
    } catch (e) {
      health.fail(target);
      throw e;
    }
  }

  let last: Forwarded | undefined;
  let lastError: unknown;
  for (const i of health.order(urls.length)) {
    try {
      const response = await post(fetchFn, urls[i], body, timeout(READ_TIMEOUT_MS));
      if (!unavailable(response.status)) {
        health.ok(i);
        return { response, upstream: i + 1 };
      }
      health.fail(i);
      last = { response, upstream: i + 1 };
    } catch (e) {
      health.fail(i);
      lastError = e;
    }
  }
  // Every provider refused: hand back the last refusal it gave (a 429 says more than a 502).
  if (last) return last;
  throw lastError ?? new Error("no RPC provider answered");
}

/** Whether an error from the SDK's RPC client means the provider could not be reached or could
 *  not serve — as opposed to an answer we did not like. A JSON-RPC error is thrown as a plain
 *  object, and "account not found" as a bare Error: both are answers. */
export function isTransportError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const status = (e as { response?: { status?: unknown } }).response?.status;
  if (typeof status === "number") return unavailable(status);
  return e.name === "TypeError" || e.name === "AbortError" || e.name === "TimeoutError" || e.name === "AxiosError";
}

/** The relay's RPC over several providers. Reads fail over; a send goes to the provider the
 *  reads just before it found alive, once. */
export function failoverRpc(servers: readonly RelayRpc[], health: ProviderHealth = sharedHealth): RelayRpc {
  if (servers.length === 0) throw new Error("no RPC provider configured");
  if (servers.length === 1) return servers[0];

  const read =
    <A extends unknown[], R>(call: (server: RelayRpc, ...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      let lastError: unknown;
      for (const i of health.order(servers.length)) {
        try {
          const out = await call(servers[i], ...args);
          health.ok(i);
          return out;
        } catch (e) {
          if (!isTransportError(e)) throw e;
          health.fail(i);
          lastError = e;
        }
      }
      throw lastError;
    };

  return {
    getAccount: read((s, ...a: Parameters<RelayRpc["getAccount"]>) => s.getAccount(...a)),
    getAccountEntry: read((s, ...a: Parameters<RelayRpc["getAccountEntry"]>) => s.getAccountEntry(...a)),
    getContractData: read((s, ...a: Parameters<RelayRpc["getContractData"]>) => s.getContractData(...a)),
    simulateTransaction: read((s, ...a: Parameters<RelayRpc["simulateTransaction"]>) => s.simulateTransaction(...a)),
    getTransaction: read((s, ...a: Parameters<RelayRpc["getTransaction"]>) => s.getTransaction(...a)),
    async sendTransaction(...a: Parameters<RelayRpc["sendTransaction"]>) {
      const i = health.order(servers.length)[0];
      try {
        const out = await servers[i].sendTransaction(...a);
        health.ok(i);
        return out;
      } catch (e) {
        if (isTransportError(e)) health.fail(i);
        throw e;
      }
    },
  } as RelayRpc;
}
