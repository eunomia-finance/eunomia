// The app on Cloudflare: static assets from dist/, and the two endpoints the browser cannot do
// for itself — fee sponsorship for passkey wallets, and the RPC behind a provider key — with
// Cloudflare's rate limiters and the Durable Object that holds the relay's daily fee total.
// Each endpoint refuses to work unless its guards are bound.
//
// On a cron it also runs the watchdog (src/lib/watchdog.ts): the RPC providers, the relay's
// fee account and the indexer are checked, and the operator is told when one goes wrong.
import { rpc } from "@stellar/stellar-sdk";
import { handleRelay, relayNetwork, type RateLimiter } from "../src/lib/relayHandler";
import { failoverRpc } from "../src/lib/rpcFailover";
import { handleRpc } from "../src/lib/rpcProxy";
import { parseIndexerStatus, runWatchdog, type WatchEnv } from "../src/lib/watchdog";
import { durableBudget, durableNotes, type BudgetNamespace } from "./relayBudget";

export { RelayBudget } from "./relayBudget";

interface Env extends WatchEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  RELAY_LIMITER?: RateLimiter;
  RELAY_WALLET_LIMITER?: RateLimiter;
  RELAY_BUDGET?: BudgetNamespace;
  RPC_LIMITER?: RateLimiter;
  /** the chain indexer worker (a service binding): asked how far it has got */
  INDEXER?: { fetch(url: string): Promise<Response> };
}

interface Scheduled {
  waitUntil(promise: Promise<unknown>): void;
}

async function watch(env: Env): Promise<void> {
  if (!env.RELAY_BUDGET) throw new Error("RELAY_BUDGET is not bound: the watchdog has nowhere to keep its notes");
  const report = await runWatchdog(env, {
    store: durableNotes(env.RELAY_BUDGET),
    balance: async (account) => {
      const server = failoverRpc(relayNetwork(env).rpcUrls.map((url) => new rpc.Server(url)));
      return BigInt((await server.getAccountEntry(account)).balance().toString());
    },
    indexer: async () => {
      if (!env.INDEXER) return null;
      const res = await env.INDEXER.fetch("https://indexer/status");
      return res.ok ? parseIndexerStatus(await res.json()) : null;
    },
  });
  console.log(JSON.stringify({ watch: report }));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/rpc") return handleRpc(request, env, env.RPC_LIMITER);
    if (pathname === "/api/relay") {
      return handleRelay(request, env, {
        limiter: env.RELAY_LIMITER,
        walletLimiter: env.RELAY_WALLET_LIMITER,
        budget: env.RELAY_BUDGET ? durableBudget(env.RELAY_BUDGET) : undefined,
      });
    }
    return env.ASSETS.fetch(request);
  },

  // Log, then rethrow: a failed run must show as a failed cron invocation, not a quiet one.
  async scheduled(_event: unknown, env: Env, ctx: Scheduled): Promise<void> {
    ctx.waitUntil(
      watch(env).catch((err: unknown) => {
        console.error(JSON.stringify({ watch: "failed", error: err instanceof Error ? err.message : "error" }));
        throw err;
      }),
    );
  },
};
