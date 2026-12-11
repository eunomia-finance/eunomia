import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  HELLO_KEY,
  INDEXER_STALE_MS,
  REMIND_MS,
  STATE_KEY,
  indexerFinding,
  isNoteKey,
  parseIndexerStatus,
  probeProvider,
  providerFindings,
  relayFinding,
  runWatchdog,
  step,
  xlm,
  type Finding,
  type IndexerStatus,
  type WatchState,
} from "./watchdog";

const XLM = 10_000_000n;
const NOW = Date.parse("2026-12-12T10:00:00Z");
const A = "https://one.example/v1/key-a";
const B = "https://two.example/v1/key-b";
const FEE_KEY = Keypair.random();
const ACCOUNT = FEE_KEY.publicKey();
const NET = { minBalance: 5n * XLM, maxTxFee: 1n * XLM, dailyBudget: 20n * XLM };

const healthy = (latestLedger: number) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "healthy", latestLedger } }));

describe("xlm", () => {
  it("reads stroops the way the operator reads XLM", () => {
    expect(xlm(30n * XLM)).toBe("30");
    expect(xlm(123_400_000n)).toBe("12,34");
    expect(xlm(54_000_000n)).toBe("5,40");
  });
});

describe("probeProvider", () => {
  it("is ok only for a provider that says it is healthy", async () => {
    expect(await probeProvider(A, (async () => healthy(100)) as typeof fetch)).toEqual({ ok: true, latestLedger: 100 });
    const sick = async () => new Response(JSON.stringify({ result: { status: "unhealthy" } }));
    expect(await probeProvider(A, sick as typeof fetch)).toEqual({ ok: false });
    expect(await probeProvider(A, (async () => new Response("", { status: 503 })) as typeof fetch)).toEqual({ ok: false });
    const dead = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await probeProvider(A, dead as typeof fetch)).toEqual({ ok: false });
  });
});

describe("providerFindings", () => {
  const levels = (fs: Finding[]) => fs.map((f) => `${f.key}:${f.level}`);

  it("is quiet while every provider answers from the same ledger", () => {
    expect(levels(providerFindings([{ ok: true, latestLedger: 500 }, { ok: true, latestLedger: 498 }]))).toEqual(["rpc-1:ok", "rpc-2:ok"]);
  });

  it("warns when the first is down and the second carries the app", () => {
    const [first, second] = providerFindings([{ ok: false }, { ok: true, latestLedger: 500 }]);
    expect(first.level).toBe("warn");
    expect(first.text).toMatch(/ikinci sağlayıcıdan çalışıyor/);
    expect(second.level).toBe("ok");
  });

  it("warns when the spare is gone", () => {
    const [first, second] = providerFindings([{ ok: true, latestLedger: 500 }, { ok: false }]);
    expect(first.level).toBe("ok");
    expect(second.text).toMatch(/yedek yok/);
  });

  it("is down when nobody answers, said once", () => {
    const both = providerFindings([{ ok: false }, { ok: false }]);
    expect(levels(both)).toEqual(["rpc-1:down", "rpc-2:warn"]);
    expect(both[0].text).toMatch(/hiçbiri cevap vermiyor/);
    const only = providerFindings([{ ok: false }]);
    expect(levels(only)).toEqual(["rpc-1:down"]);
    expect(only[0].text).toMatch(/ikinci sağlayıcı tanımlı değil/);
  });

  it("names the provider that has fallen behind the chain", () => {
    const [first, second] = providerFindings([{ ok: true, latestLedger: 400 }, { ok: true, latestLedger: 500 }]);
    expect(first.level).toBe("warn");
    expect(first.text).toBe("Birinci RPC sağlayıcısı zincirin 100 ledger gerisinde.");
    expect(second.level).toBe("ok");
  });
});

describe("relayFinding", () => {
  it("is quiet with a day's budget above the floor", () => {
    expect(relayFinding(NET, 30n * XLM, ACCOUNT).level).toBe("ok");
    expect(relayFinding(NET, 15n * XLM, ACCOUNT).level).toBe("ok");
  });

  it("warns under half a day's budget above the floor, with the account to top up", () => {
    const f = relayFinding(NET, 149_000_000n, ACCOUNT);
    expect(f.level).toBe("warn");
    expect(f.text).toContain("14,90 XLM");
    expect(f.text).toContain(ACCOUNT);
  });

  it("is down exactly where the relay itself stops paying", () => {
    // feeGate: held - stroops < floor, for a call at the per-call cap
    expect(relayFinding(NET, 6n * XLM, ACCOUNT).level).toBe("warn");
    const f = relayFinding(NET, 6n * XLM - 1n, ACCOUNT);
    expect(f.level).toBe("down");
    expect(f.text).toMatch(/^Relay durdu/);
    expect(f.confirmAfter).toBe(1);
  });
});

describe("the indexer", () => {
  it("reads the indexer's own answer and nothing else", () => {
    expect(parseIndexerStatus({ updatedAt: "2026-12-12T09:50:00Z", lastLedger: 61_000_000 })).toEqual({
      updatedAt: Date.parse("2026-12-12T09:50:00Z"),
      lastLedger: 61_000_000,
    });
    expect(parseIndexerStatus({ updatedAt: null, lastLedger: null })).toBeNull();
    expect(parseIndexerStatus({ error: "unavailable" })).toBeNull();
    expect(parseIndexerStatus(null)).toBeNull();
  });

  it("is quiet while the cron writes, and says how long it has been when it stops", () => {
    const fresh: IndexerStatus = { updatedAt: NOW - 14 * 60_000, lastLedger: 61_000_000 };
    expect(indexerFinding(fresh, NOW).level).toBe("ok");
    const stale = indexerFinding({ updatedAt: NOW - INDEXER_STALE_MS - 7 * 60_000, lastLedger: 61_000_000 }, NOW);
    expect(stale.level).toBe("warn");
    expect(stale.text).toBe("Indexer 52 dakikadır yazmıyor (son ledger 61000000). Kullanım sayfası ve ödeme geçmişi eski kalır.");
  });

  it("waits an hour before saying it cannot look at all", () => {
    const f = indexerFinding(null, NOW);
    expect(f.level).toBe("warn");
    expect(f.confirmAfter).toBe(6);
  });
});

describe("step — what the operator hears", () => {
  const warn = (over: Partial<Finding> = {}): Finding => ({ key: "k", level: "warn", text: "bozuk", label: "şey", confirmAfter: 2, ...over });
  const ok = (): Finding => ({ key: "k", level: "ok", text: "", label: "şey", confirmAfter: 2 });

  it("says nothing on the first sighting of a probe failure, and speaks on the second", () => {
    const one = step(undefined, warn(), NOW);
    expect(one.message).toBeUndefined();
    const two = step(one.note, warn(), NOW + 600_000);
    expect(two.message).toBe("🟡 Eunomia · bozuk");
    expect(two.note.alerted).toBe("warn");
  });

  it("speaks at once for a number read off the ledger", () => {
    expect(step(undefined, warn({ level: "down", confirmAfter: 1 }), NOW).message).toBe("🔴 Eunomia · bozuk");
  });

  it("does not repeat itself every run, and reminds after half a day", () => {
    const told = step(step(undefined, warn(), NOW).note, warn(), NOW).note;
    expect(step(told, warn(), NOW + 600_000).message).toBeUndefined();
    expect(step({ ...told, runs: 70 }, warn(), NOW + REMIND_MS).message).toBe("🟡 Eunomia · bozuk");
  });

  it("speaks again when it gets worse", () => {
    const told = step(step(undefined, warn(), NOW).note, warn(), NOW).note;
    const worse = step(told, warn({ level: "down", confirmAfter: 1, text: "durdu" }), NOW + 600_000);
    expect(worse.message).toBe("🔴 Eunomia · durdu");
  });

  it("says once that it is over, and only if it had said there was a problem", () => {
    const told = step(step(undefined, warn(), NOW).note, warn(), NOW).note;
    const over = step(told, ok(), NOW + 600_000);
    expect(over.message).toBe("🟢 Eunomia · Düzeldi: şey.");
    expect(over.note.alerted).toBeUndefined();
    expect(step(over.note, ok(), NOW + 1_200_000).message).toBeUndefined();
    // one failed probe that never became an alert ends without a word
    expect(step(step(undefined, warn(), NOW).note, ok(), NOW).message).toBeUndefined();
  });
});

describe("isNoteKey", () => {
  it("admits the watchdog's keys and nothing that could name a day's counter", () => {
    expect(isNoteKey(STATE_KEY)).toBe(true);
    expect(isNoteKey("2026-12-12")).toBe(false);
    expect(isNoteKey("2026-12-12:safety")).toBe(false);
    expect(isNoteKey("watch:")).toBe(false);
    expect(isNoteKey(undefined)).toBe(false);
  });
});

describe("runWatchdog", () => {
  const ENV = {
    RELAY_RPC_URL: A,
    RELAY_RPC_URL_2: B,
    RELAY_DAILY_BUDGET_XLM: "20",
    RELAY_SECRET: FEE_KEY.secret(),
    ALERT_TELEGRAM_TOKEN: "123:bot-token",
    ALERT_TELEGRAM_CHAT_ID: "-100200",
  };
  /** The notes between runs. `greeted`: the operator already had the first message. */
  const memory = (initial: WatchState = {}, greeted = true) => {
    const start = greeted ? { [HELLO_KEY]: { level: "ok" as const, runs: 1 }, ...initial } : initial;
    const data = new Map<string, string>([[STATE_KEY, JSON.stringify(start)]]);
    return {
      store: { get: async (k: string) => data.get(k), put: async (k: string, v: string) => void data.set(k, v) },
      state: () => JSON.parse(data.get(STATE_KEY) ?? "{}") as WatchState,
    };
  };
  /** A world: which providers answer, and whether Telegram takes the message. */
  const world = (opts: { a?: boolean; b?: boolean; telegram?: boolean } = {}) => {
    const sent: string[] = [];
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("https://api.telegram.org/")) {
        if (opts.telegram === false) return new Response("", { status: 500 });
        sent.push((JSON.parse(init!.body as string) as { text: string }).text);
        return new Response("{}");
      }
      const up = u === A ? opts.a !== false : opts.b !== false;
      if (!up) throw new TypeError("fetch failed");
      return healthy(1000);
    }) as unknown as typeof fetch;
    return { fetchFn, sent };
  };
  const deps = (w: ReturnType<typeof world>, m: ReturnType<typeof memory>, at: number, balance = 30n * XLM) => ({
    store: m.store,
    fetchFn: w.fetchFn,
    now: () => at,
    balance: async () => balance,
    indexer: async () => ({ updatedAt: at - 60_000, lastLedger: 1000 }),
    timeout: () => undefined,
  });

  it("is silent when everything is in order", async () => {
    const w = world();
    const m = memory();
    const report = await runWatchdog(ENV, deps(w, m, NOW));
    expect(report).toEqual({
      findings: [
        { key: "rpc-1", level: "ok" },
        { key: "rpc-2", level: "ok" },
        { key: "relay", level: "ok" },
        { key: "indexer", level: "ok" },
      ],
      sent: 0,
      undelivered: 0,
    });
    expect(w.sent).toEqual([]);
  });

  it("introduces itself once, with what it reads, as soon as it can be heard", async () => {
    const m = memory({}, false);
    vi.spyOn(console, "error").mockImplementation(() => {});
    // no bot yet: nothing to say it to, and nothing remembered as said
    const quiet = world();
    expect((await runWatchdog({ ...ENV, ALERT_TELEGRAM_TOKEN: undefined }, deps(quiet, m, NOW))).sent).toBe(0);
    expect(m.state()[HELLO_KEY]).toBeUndefined();

    const w = world();
    expect((await runWatchdog(ENV, deps(w, m, NOW))).sent).toBe(1);
    expect(w.sent).toEqual([
      "🟢 Eunomia · Bekçi devrede. RPC: birinci ✓, ikinci ✓ · relay hesabı 30 XLM · indexer 1 dk önce yazdı. Bir şey bozulursa buraya yazar.",
    ]);
    await runWatchdog(ENV, deps(w, m, NOW + 600_000));
    expect(w.sent).toHaveLength(1);
  });

  it("tells the operator once when the first provider goes, and once when it is back", async () => {
    const m = memory();
    const down = world({ a: false });
    await runWatchdog(ENV, deps(down, m, NOW));
    expect(down.sent).toEqual([]); // one failed probe is not an outage
    await runWatchdog(ENV, deps(down, m, NOW + 600_000));
    expect(down.sent).toEqual(["🟡 Eunomia · Birinci RPC sağlayıcısı cevap vermiyor. Uygulama ikinci sağlayıcıdan çalışıyor."]);
    await runWatchdog(ENV, deps(down, m, NOW + 1_200_000));
    expect(down.sent).toHaveLength(1);

    const back = world();
    await runWatchdog(ENV, deps(back, m, NOW + 1_800_000));
    expect(back.sent).toEqual(["🟢 Eunomia · Düzeldi: birinci RPC sağlayıcısı."]);
  });

  it("raises the fee account the moment it reaches the floor", async () => {
    const w = world();
    const report = await runWatchdog(ENV, deps(w, memory(), NOW, 55_000_000n));
    expect(report.sent).toBe(1);
    expect(w.sent[0]).toMatch(/^🔴 Eunomia · Relay durdu: ücret hesabında 5,50 XLM kaldı/);
    expect(w.sent[0]).toContain(ACCOUNT);
  });

  it("keeps a message owed until it is delivered", async () => {
    const m = memory();
    const mute = world({ telegram: false });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const first = await runWatchdog(ENV, deps(mute, m, NOW, 55_000_000n));
    expect(first).toMatchObject({ sent: 0, undelivered: 1 });
    expect(m.state().relay.alerted).toBeUndefined();

    const heard = world();
    const second = await runWatchdog(ENV, deps(heard, m, NOW + 600_000, 55_000_000n));
    expect(second.sent).toBe(1);
    expect(m.state().relay.alerted).toBe("down");
  });

  it("never puts the bot token or a provider's key in what it logs", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.join(" ")));
    await runWatchdog(ENV, deps(world({ a: false, b: false, telegram: false }), memory({ "rpc-1": { level: "down", runs: 1 } }), NOW));
    expect(lines.join("\n")).not.toMatch(/bot-token|key-a|key-b/);
  });

  it("reports a relay that cannot run at all", async () => {
    const w = world();
    await runWatchdog({ ...ENV, RELAY_DAILY_BUDGET_XLM: undefined }, deps(w, memory(), NOW));
    expect(w.sent).toEqual(["🔴 Eunomia · Relay ayarları eksik ya da hatalı: relay kapalı."]);
  });
});
