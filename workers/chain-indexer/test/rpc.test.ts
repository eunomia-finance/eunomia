import { describe, expect, it, vi } from "vitest";
import { rpc } from "../src/index";

const A = "https://one.example/v1/key-a";
const B = "https://two.example/v1/key-b";
const ok = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));

const fetchBy = (by: Record<string, () => Response>) =>
  vi.fn(async (url: string | URL | Request) => by[String(url)]()) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("rpc — two providers", () => {
  it("asks only the first while it answers", async () => {
    const fetchFn = fetchBy({ [A]: () => ok({ latestLedger: 9 }), [B]: () => ok({ latestLedger: 1 }) });
    expect(await rpc({ RPC_URL: A, RPC_URL_2: B }, "getHealth", {}, fetchFn)).toEqual({ latestLedger: 9 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("reads from the second when the first cannot be reached or cannot serve", async () => {
    const unreachable = fetchBy({
      [A]: () => {
        throw new TypeError("fetch failed");
      },
      [B]: () => ok({ latestLedger: 7 }),
    });
    expect(await rpc({ RPC_URL: A, RPC_URL_2: B }, "getHealth", {}, unreachable)).toEqual({ latestLedger: 7 });

    const spent = fetchBy({ [A]: () => new Response("quota", { status: 429 }), [B]: () => ok({ latestLedger: 7 }) });
    expect(await rpc({ RPC_URL: A, RPC_URL_2: B }, "getHealth", {}, spent)).toEqual({ latestLedger: 7 });
  });

  it("believes a provider that answers with an error", async () => {
    const fetchFn = fetchBy({
      [A]: () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "startLedger out of range" } })),
      [B]: () => ok({ events: [] }),
    });
    await expect(rpc({ RPC_URL: A, RPC_URL_2: B }, "getEvents", {}, fetchFn)).rejects.toThrow("startLedger out of range");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("fails the run when no provider is there, without quoting a provider's URL", async () => {
    const dead = vi.fn(async (url: string | URL | Request) => {
      throw new TypeError(`fetch to ${String(url)} failed`);
    }) as unknown as typeof fetch;
    const err = await rpc({ RPC_URL: A, RPC_URL_2: B }, "getEvents", {}, dead).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/unreachable/);
    expect((err as Error).message).not.toMatch(/key-a|key-b/);
  });

  it("works as before with one provider", async () => {
    const fetchFn = fetchBy({ [A]: () => ok({ oldestLedger: 3 }) });
    expect(await rpc({ RPC_URL: A }, "getHealth", {}, fetchFn)).toEqual({ oldestLedger: 3 });
  });
});
