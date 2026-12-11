import { describe, expect, it, vi } from "vitest";
import type { RelayRpc } from "./relayHandler";
import {
  COOLDOWN_MS,
  FRESH_MS,
  ProviderHealth,
  failoverRpc,
  forwardRpc,
  isTransportError,
  upstreamUrls,
} from "./rpcFailover";

const A = "https://one.example/v1/key-a";
const B = "https://two.example/v1/key-b";
const body = (method: string) => JSON.stringify({ jsonrpc: "2.0", id: 1, method });
const answer = (from: string, status = 200) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { from } }), { status });
const noTimeout = () => undefined;

/** A clock the test moves by hand. */
const clock = (start = 1_000_000) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
};

/** A fetch that answers per provider URL; a function throws or returns as the test says. */
const fetchBy = (by: Record<string, () => Response | Promise<Response>>) =>
  vi.fn(async (url: string | URL | Request) => by[String(url)]()) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

const methodsSent = (fetchFn: ReturnType<typeof vi.fn>, url: string): string[] =>
  fetchFn.mock.calls.filter((c) => c[0] === url).map((c) => JSON.parse((c[1] as RequestInit).body as string).method);

describe("upstreamUrls", () => {
  it("is the first provider alone until a second one is set", () => {
    expect(upstreamUrls({ RELAY_RPC_URL: A })).toEqual([A]);
    expect(upstreamUrls({ RELAY_RPC_URL: A, RELAY_RPC_URL_2: `  ${B}\n` })).toEqual([A, B]);
    expect(upstreamUrls({})).toEqual([]);
  });

  it("does not count the same provider twice", () => {
    expect(upstreamUrls({ RELAY_RPC_URL: A, RELAY_RPC_URL_2: A })).toEqual([A]);
  });
});

describe("forwardRpc — reads", () => {
  it("asks the first provider, and only it, while it answers", async () => {
    const fetchFn = fetchBy({ [A]: () => answer("a"), [B]: () => answer("b") });
    const out = await forwardRpc([A, B], "getLatestLedger", body("getLatestLedger"), { fetchFn, health: new ProviderHealth(), timeout: noTimeout });
    expect(out.upstream).toBe(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("answers from the second when the first cannot be reached", async () => {
    const fetchFn = fetchBy({
      [A]: () => {
        throw new TypeError("fetch failed");
      },
      [B]: () => answer("b"),
    });
    const out = await forwardRpc([A, B], "getLedgerEntries", body("getLedgerEntries"), { fetchFn, health: new ProviderHealth(), timeout: noTimeout });
    expect(out.upstream).toBe(2);
    expect(await out.response.json()).toMatchObject({ result: { from: "b" } });
  });

  it("treats a 5xx and a spent plan (429) as a provider that cannot serve", async () => {
    for (const status of [500, 503, 429]) {
      const fetchFn = fetchBy({ [A]: () => answer("a", status), [B]: () => answer("b") });
      const out = await forwardRpc([A, B], "getEvents", body("getEvents"), { fetchFn, health: new ProviderHealth(), timeout: noTimeout });
      expect(out.upstream).toBe(2);
    }
  });

  it("passes a 4xx through: the provider answered, the call was wrong", async () => {
    const fetchFn = fetchBy({ [A]: () => answer("a", 400), [B]: () => answer("b") });
    const out = await forwardRpc([A, B], "getEvents", body("getEvents"), { fetchFn, health: new ProviderHealth(), timeout: noTimeout });
    expect(out.upstream).toBe(1);
    expect(out.response.status).toBe(400);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("skips a provider that just failed, and comes back to it after the cooldown", async () => {
    const time = clock();
    const health = new ProviderHealth(time.now);
    let aUp = false;
    const fetchFn = fetchBy({
      [A]: () => {
        if (!aUp) throw new TypeError("fetch failed");
        return answer("a");
      },
      [B]: () => answer("b"),
    });
    const call = () => forwardRpc([A, B], "getHealth", body("getHealth"), { fetchFn, health, timeout: noTimeout });

    expect((await call()).upstream).toBe(2); // tried A, failed, B answered
    expect((await call()).upstream).toBe(2); // A is in its cooldown: not asked
    expect(methodsSent(fetchFn, A)).toHaveLength(1);

    aUp = true;
    time.advance(COOLDOWN_MS + 1);
    expect((await call()).upstream).toBe(1);
  });

  it("still tries a provider in its cooldown when it is the only one left", async () => {
    const health = new ProviderHealth();
    health.fail(0);
    const fetchFn = fetchBy({
      [A]: () => answer("a"),
      [B]: () => {
        throw new TypeError("fetch failed");
      },
    });
    const out = await forwardRpc([A, B], "getHealth", body("getHealth"), { fetchFn, health, timeout: noTimeout });
    expect(out.upstream).toBe(1);
  });

  it("hands back the last refusal when every provider refuses, and throws when none answered at all", async () => {
    const refusing = fetchBy({ [A]: () => answer("a", 503), [B]: () => answer("b", 429) });
    const out = await forwardRpc([A, B], "getHealth", body("getHealth"), { fetchFn: refusing, health: new ProviderHealth(), timeout: noTimeout });
    expect(out.response.status).toBe(429);

    const dead = fetchBy({
      [A]: () => {
        throw new TypeError("fetch failed");
      },
      [B]: () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(
      forwardRpc([A, B], "getHealth", body("getHealth"), { fetchFn: dead, health: new ProviderHealth(), timeout: noTimeout }),
    ).rejects.toThrow("fetch failed");
  });

  it("gives a read a deadline", async () => {
    const fetchFn = fetchBy({ [A]: () => answer("a") });
    const timeout = vi.fn(() => undefined);
    await forwardRpc([A], "simulateTransaction", body("simulateTransaction"), { fetchFn, health: new ProviderHealth(), timeout });
    expect(timeout).toHaveBeenCalledWith(10_000);
  });
});

describe("forwardRpc — a send is never tried twice", () => {
  const send = body("sendTransaction");

  it("is not replayed on the second provider when the first fails mid-send", async () => {
    const health = new ProviderHealth();
    health.ok(0); // the read just before it was answered by the first provider
    const fetchFn = fetchBy({
      [A]: () => {
        throw new TypeError("connection reset");
      },
      [B]: () => answer("b"),
    });
    await expect(forwardRpc([A, B], "sendTransaction", send, { fetchFn, health, timeout: noTimeout })).rejects.toThrow("connection reset");
    expect(methodsSent(fetchFn, B)).toEqual([]);
    // …and the next call knows: the retry the user makes goes to the second provider.
    const next = await forwardRpc([A, B], "sendTransaction", send, { fetchFn, health, timeout: noTimeout });
    expect(next.upstream).toBe(2);
  });

  it("asks a provider it has not heard from lately whether it is there, and goes elsewhere if not", async () => {
    const fetchFn = fetchBy({
      [A]: () => {
        throw new TypeError("fetch failed");
      },
      [B]: () => answer("b"),
    });
    const out = await forwardRpc([A, B], "sendTransaction", send, { fetchFn, health: new ProviderHealth(), timeout: noTimeout });
    expect(out.upstream).toBe(2);
    expect(methodsSent(fetchFn, A)).toEqual(["getHealth"]); // the question, never the transaction
    expect(methodsSent(fetchFn, B)).toEqual(["sendTransaction"]);
  });

  it("sends straight away to a provider that answered a moment ago", async () => {
    const time = clock();
    const health = new ProviderHealth(time.now);
    health.ok(0);
    const fetchFn = fetchBy({ [A]: () => answer("a"), [B]: () => answer("b") });
    await forwardRpc([A, B], "sendTransaction", send, { fetchFn, health, timeout: noTimeout });
    expect(methodsSent(fetchFn, A)).toEqual(["sendTransaction"]);

    time.advance(FRESH_MS + 1);
    await forwardRpc([A, B], "sendTransaction", send, { fetchFn, health, timeout: noTimeout });
    expect(methodsSent(fetchFn, A)).toEqual(["sendTransaction", "getHealth", "sendTransaction"]);
  });

  it("with one provider there is nothing to ask and nowhere else to go", async () => {
    const fetchFn = fetchBy({ [A]: () => answer("a") });
    const out = await forwardRpc([A], "sendTransaction", send, { fetchFn, health: new ProviderHealth(), timeout: noTimeout });
    expect(out.upstream).toBe(1);
    expect(methodsSent(fetchFn, A)).toEqual(["sendTransaction"]);
  });
});

describe("isTransportError", () => {
  it("is true for a provider that could not be reached or could not serve", () => {
    expect(isTransportError(new TypeError("fetch failed"))).toBe(true);
    expect(isTransportError(Object.assign(new Error("timeout"), { name: "TimeoutError" }))).toBe(true);
    expect(isTransportError(Object.assign(new Error("bad gateway"), { response: { status: 502 } }))).toBe(true);
    expect(isTransportError(Object.assign(new Error("slow down"), { response: { status: 429 } }))).toBe(true);
  });

  it("is false for an answer, however unwelcome", () => {
    expect(isTransportError({ code: -32602, message: "invalid params" })).toBe(false); // JSON-RPC error
    expect(isTransportError(new Error("Account not found: G…"))).toBe(false);
    expect(isTransportError(Object.assign(new Error("bad request"), { response: { status: 400 } }))).toBe(false);
  });
});

describe("failoverRpc — the relay's RPC", () => {
  const server = (over: Partial<Record<keyof RelayRpc, unknown>> = {}) =>
    ({
      getAccount: vi.fn().mockResolvedValue({ sequenceNumber: () => "1" }),
      getAccountEntry: vi.fn(),
      getContractData: vi.fn(),
      simulateTransaction: vi.fn().mockResolvedValue({}),
      sendTransaction: vi.fn().mockResolvedValue({ hash: "h", status: "PENDING" }),
      getTransaction: vi.fn().mockResolvedValue({ status: "SUCCESS" }),
      ...over,
    }) as unknown as RelayRpc & Record<keyof RelayRpc, ReturnType<typeof vi.fn>>;

  it("is the one server itself when there is no second provider", () => {
    const only = server();
    expect(failoverRpc([only])).toBe(only);
  });

  it("reads from the second server when the first cannot be reached", async () => {
    const first = server({ getAccount: vi.fn().mockRejectedValue(new TypeError("fetch failed")) });
    const second = server();
    const rpc = failoverRpc([first, second], new ProviderHealth());
    expect((await rpc.getAccount("G")).sequenceNumber()).toBe("1");
    expect(second.getAccount).toHaveBeenCalledTimes(1);
  });

  it("does not go to the second server for an answer the first one gave", async () => {
    const notFound = new Error("Account not found: G");
    const first = server({ getAccountEntry: vi.fn().mockRejectedValue(notFound) });
    const second = server();
    const rpc = failoverRpc([first, second], new ProviderHealth());
    await expect(rpc.getAccountEntry("G")).rejects.toBe(notFound);
    expect(second.getAccountEntry).not.toHaveBeenCalled();
  });

  it("sends through the server the reads found alive, once", async () => {
    const first = server({
      getAccount: vi.fn().mockRejectedValue(new TypeError("fetch failed")),
      sendTransaction: vi.fn(),
    });
    const second = server();
    const rpc = failoverRpc([first, second], new ProviderHealth());
    await rpc.getAccount("G"); // what submitHostFunction does first
    await rpc.sendTransaction({} as never);
    expect(first.sendTransaction).not.toHaveBeenCalled();
    expect(second.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("does not replay a send that failed mid-flight", async () => {
    const first = server({ sendTransaction: vi.fn().mockRejectedValue(new TypeError("connection reset")) });
    const second = server();
    const rpc = failoverRpc([first, second], new ProviderHealth());
    await expect(rpc.sendTransaction({} as never)).rejects.toThrow("connection reset");
    expect(second.sendTransaction).not.toHaveBeenCalled();
  });
});
