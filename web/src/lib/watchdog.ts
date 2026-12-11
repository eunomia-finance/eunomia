// The operator's alarm. Every few minutes the worker looks at the three things that stop the
// product without anyone touching it — the RPC providers, the relay's fee account, and the
// chain indexer — and tells the operator on Telegram when one of them goes wrong, once, and
// again when it is back.
//
// Until now the same conditions were only log lines ("the line to alert on"), which reach
// nobody who is not already looking. With two RPC providers this matters more, not less: the
// app keeps working when the first one fails, so the failure would otherwise go unseen until
// the second failed too.
//
// The messages are in Turkish: they are read by the operator, not by users.
//
// Host-neutral like relayHandler: the worker hands in its env, a place to keep the last state
// (a Durable Object), fetch and the clock.
import { Keypair } from "@stellar/stellar-sdk";
import { clean, relayNetwork, type RelayEnv, type RelayNetwork } from "./relayHandler.js";

export interface WatchEnv extends RelayEnv {
  /** the bot that sends the alerts (secret) and the chat it sends them to */
  ALERT_TELEGRAM_TOKEN?: string;
  ALERT_TELEGRAM_CHAT_ID?: string;
}

export type Level = "ok" | "warn" | "down";

export interface Finding {
  key: string;
  level: Level;
  /** what the operator is told when this needs attention */
  text: string;
  /** how the thing is named when it is back ("Düzeldi: …") */
  label: string;
  /** how many runs in a row must agree before it is reported: 1 for a number read off the
   *  ledger, 2 for a probe that one lost packet can fail */
  confirmAfter: number;
}

/** What the last runs saw for one key. */
export interface Note {
  level: Level;
  /** consecutive runs at this level */
  runs: number;
  /** the level the operator was last told about, while it has not recovered */
  alerted?: Exclude<Level, "ok">;
  alertedAt?: number;
}

export type WatchState = Record<string, Note>;

/** Where the state lives between runs. */
export interface NoteStore {
  get(key: string): Promise<string | undefined>;
  put(key: string, value: string): Promise<void>;
}

export const STATE_KEY = "watch:state";
/** The note that says the operator has had the watchdog's first message. */
export const HELLO_KEY = "hello";
/** The keys a note store accepts: they become storage keys in the Durable Object. */
export const isNoteKey = (key: unknown): key is string => typeof key === "string" && /^watch:[a-z0-9-]{1,40}$/.test(key);

/** A condition that is still there is repeated this often. */
export const REMIND_MS = 12 * 60 * 60 * 1000;
/** The indexer runs every 15 minutes; three missed runs is a stall. */
export const INDEXER_STALE_MS = 45 * 60 * 1000;
/** Two providers this many ledgers apart (~5 minutes): the one behind is not keeping up. */
export const LAG_LEDGERS = 60;
const PROBE_TIMEOUT_MS = 6_000;
const XLM = 10_000_000n;

/** Stroops as the operator reads XLM: Turkish decimal comma, two places. */
export function xlm(stroops: bigint): string {
  const cents = (stroops * 100n) / XLM;
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, "0");
  return frac === "00" ? whole.toString() : `${whole},${frac}`;
}

// ---- the three checks ----------------------------------------------------------------

export interface Probe {
  ok: boolean;
  latestLedger?: number;
}

/** Whether a provider answers a health call, and where its ledger is. */
export async function probeProvider(url: string, fetchFn: typeof fetch, signal?: AbortSignal): Promise<Probe> {
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return { ok: false };
    const body = (await res.json()) as { result?: { status?: string; latestLedger?: number } };
    if (body.result?.status !== "healthy") return { ok: false };
    return { ok: true, latestLedger: body.result.latestLedger };
  } catch {
    return { ok: false };
  }
}

const NTH = ["Birinci", "İkinci"] as const;
const NTH_LOWER = ["birinci", "ikinci"] as const;

/** What the probes say about the providers, as findings. `probes` is in provider order and
 *  has one entry per configured provider. */
export function providerFindings(probes: readonly Probe[]): Finding[] {
  const anyUp = probes.some((p) => p.ok);
  const head = Math.max(0, ...probes.filter((p) => p.ok).map((p) => p.latestLedger ?? 0));
  return probes.slice(0, 2).map((p, i): Finding => {
    const base = { key: `rpc-${i + 1}`, label: `${NTH_LOWER[i]} RPC sağlayıcısı`, confirmAfter: 2 };
    if (!p.ok) {
      if (!anyUp) {
        const text =
          probes.length > 1
            ? "RPC sağlayıcılarının hiçbiri cevap vermiyor. Uygulama zinciri okuyamıyor, relay işlem gönderemiyor."
            : "RPC sağlayıcısı cevap vermiyor ve ikinci sağlayıcı tanımlı değil. Uygulama zinciri okuyamıyor, relay işlem gönderemiyor.";
        // Said once, under the first provider's key; the second one's line would repeat it.
        return i === 0 ? { ...base, level: "down", text } : { ...base, level: "warn", text: "İkinci RPC sağlayıcısı da cevap vermiyor." };
      }
      return i === 0
        ? { ...base, level: "warn", text: "Birinci RPC sağlayıcısı cevap vermiyor. Uygulama ikinci sağlayıcıdan çalışıyor." }
        : { ...base, level: "warn", text: "İkinci RPC sağlayıcısı cevap vermiyor. Birinci düşerse yedek yok." };
    }
    const behind = head - (p.latestLedger ?? head);
    if (behind > LAG_LEDGERS) {
      return { ...base, level: "warn", text: `${NTH[i]} RPC sağlayıcısı zincirin ${behind} ledger gerisinde.` };
    }
    return { ...base, level: "ok", text: "" };
  });
}

/** The fee account against the limits the relay itself enforces (relayHandler.feeGate). */
export function relayFinding(
  net: Pick<RelayNetwork, "minBalance" | "maxTxFee" | "dailyBudget">,
  balance: bigint,
  account: string,
): Finding {
  const base = { key: "relay", label: `relay hesabı (${xlm(balance)} XLM)`, confirmAfter: 1 };
  // feeGate refuses once a full-price call would leave the account under its floor.
  if (balance - net.maxTxFee < net.minBalance) {
    return {
      ...base,
      level: "down",
      text: `Relay durdu: ücret hesabında ${xlm(balance)} XLM kaldı (taban ${xlm(net.minBalance)}). Passkey ile giren kullanıcıların işlemleri gönderilmiyor. XLM eklenecek hesap: ${account}`,
    };
  }
  // Less than half a day's budget above the floor: a busy day would reach it.
  const margin = net.dailyBudget / 2n > 2n * XLM ? net.dailyBudget / 2n : 2n * XLM;
  if (balance < net.minBalance + margin) {
    return {
      ...base,
      level: "warn",
      text: `Relay hesabı azalıyor: ${xlm(balance)} XLM (taban ${xlm(net.minBalance)}, günlük bütçe ${xlm(net.dailyBudget)}). XLM eklenecek hesap: ${account}`,
    };
  }
  return { ...base, level: "ok", text: "" };
}

export interface IndexerStatus {
  updatedAt: number;
  lastLedger: number | null;
}

/** What the indexer worker answers when asked how far it has got (workers/chain-indexer, its
 *  fetch handler — reachable only through this worker's service binding). Null for anything
 *  that is not that answer, which is a finding of its own. */
export function parseIndexerStatus(body: unknown): IndexerStatus | null {
  const b = body as { updatedAt?: unknown; lastLedger?: unknown } | null;
  const at = typeof b?.updatedAt === "string" ? Date.parse(b.updatedAt) : NaN;
  if (!Number.isFinite(at)) return null;
  return { updatedAt: at, lastLedger: typeof b?.lastLedger === "number" ? b.lastLedger : null };
}

export function indexerFinding(status: IndexerStatus | null, now: number): Finding {
  const base = { key: "indexer", label: "indexer" };
  if (!status) {
    // An hour of not being able to look is itself worth a message; a single miss is not.
    return { ...base, level: "warn", confirmAfter: 6, text: "Indexer'ın durumu okunamıyor: indexer ya da veritabanı cevap vermiyor." };
  }
  const age = now - status.updatedAt;
  if (age > INDEXER_STALE_MS) {
    const minutes = Math.floor(age / 60_000);
    const ledger = status.lastLedger ? ` (son ledger ${status.lastLedger})` : "";
    return {
      ...base,
      level: "warn",
      confirmAfter: 1,
      text: `Indexer ${minutes} dakikadır yazmıyor${ledger}. Kullanım sayfası ve ödeme geçmişi eski kalır.`,
    };
  }
  return { ...base, level: "ok", confirmAfter: 1, text: "" };
}

// ---- what to say, and when -----------------------------------------------------------

const ICON: Record<Level, string> = { ok: "🟢", warn: "🟡", down: "🔴" };

/** One key's next note, and the message to send for it, if any: when a problem has held for
 *  `confirmAfter` runs, when it got worse or better, every REMIND_MS while it lasts, and once
 *  when it is over. */
export function step(prev: Note | undefined, f: Finding, now: number): { note: Note; message?: string } {
  if (f.level === "ok") {
    const note: Note = { level: "ok", runs: prev?.level === "ok" ? prev.runs + 1 : 1 };
    return prev?.alerted ? { note, message: `${ICON.ok} Eunomia · Düzeldi: ${f.label}.` } : { note };
  }
  const runs = prev?.level === f.level ? prev.runs + 1 : 1;
  const note: Note = {
    level: f.level,
    runs,
    ...(prev?.alerted ? { alerted: prev.alerted, alertedAt: prev.alertedAt } : {}),
  };
  const due = prev?.alerted !== f.level || now - (prev.alertedAt ?? 0) >= REMIND_MS;
  if (runs >= f.confirmAfter && due) {
    return { note: { ...note, alerted: f.level, alertedAt: now }, message: `${ICON[f.level]} Eunomia · ${f.text}` };
  }
  return { note };
}

export async function sendTelegram(env: WatchEnv, text: string, fetchFn: typeof fetch): Promise<boolean> {
  const token = clean(env.ALERT_TELEGRAM_TOKEN);
  const chat = clean(env.ALERT_TELEGRAM_CHAT_ID);
  if (!token || !chat) return false;
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    });
    return res.ok;
  } catch {
    // The URL carries the bot token: nothing from the error is logged.
    return false;
  }
}

export interface WatchDeps {
  store: NoteStore;
  fetchFn?: typeof fetch;
  now?: () => number;
  /** the fee account's balance in stroops; the worker reads it through the relay's RPC */
  balance: (account: string) => Promise<bigint>;
  /** how far the indexer has got; null when it cannot say */
  indexer: () => Promise<IndexerStatus | null>;
  timeout?: (ms: number) => AbortSignal | undefined;
}

export interface WatchReport {
  findings: { key: string; level: Level }[];
  /** messages that reached the operator */
  sent: number;
  /** messages that were due but could not be delivered; they are tried again next run */
  undelivered: number;
}

/** The last run's notes; nothing seen yet when there are none or they cannot be read. */
async function loadState(store: NoteStore): Promise<WatchState> {
  try {
    const parsed: unknown = JSON.parse((await store.get(STATE_KEY)) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as WatchState) : {};
  } catch {
    return {};
  }
}

/** Look, compare with the last run, tell the operator what changed, remember. */
export async function runWatchdog(env: WatchEnv, deps: WatchDeps): Promise<WatchReport> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = (deps.now ?? Date.now)();
  const timeout = deps.timeout ?? ((ms: number) => AbortSignal.timeout(ms));

  const findings: Finding[] = [];
  let net: RelayNetwork | null = null;
  try {
    net = relayNetwork(env);
  } catch {
    findings.push({ key: "relay", level: "down", confirmAfter: 1, label: "relay ayarları", text: "Relay ayarları eksik ya da hatalı: relay kapalı." });
  }

  // What was actually read this run, in the operator's words: the first message says it all.
  const seen: string[] = [];
  if (net) {
    const probes = await Promise.all(net.rpcUrls.map((url) => probeProvider(url, fetchFn, timeout(PROBE_TIMEOUT_MS))));
    findings.push(...providerFindings(probes));
    seen.push(`RPC: ${probes.map((p, i) => `${NTH_LOWER[i] ?? `${i + 1}.`} ${p.ok ? "✓" : "✗"}`).join(", ")}`);

    let account: string | null = null;
    try {
      account = Keypair.fromSecret(clean(env.RELAY_SECRET)).publicKey();
    } catch {
      findings.push({ key: "relay", level: "down", confirmAfter: 1, label: "relay ayarları", text: "Relay'in ücret hesabı anahtarı yok ya da bozuk: relay kapalı." });
    }
    if (account && probes.some((p) => p.ok)) {
      try {
        const balance = await deps.balance(account);
        findings.push(relayFinding(net, balance, account));
        seen.push(`relay hesabı ${xlm(balance)} XLM`);
      } catch {
        // No balance this run (the providers' own finding says why): the relay's last note stands.
      }
    }
  }

  const indexer = await deps.indexer().catch(() => null);
  findings.push(indexerFinding(indexer, now));
  seen.push(indexer ? `indexer ${Math.max(0, Math.floor((now - indexer.updatedAt) / 60_000))} dk önce yazdı` : "indexer okunamadı");

  const state = await loadState(deps.store);

  let sent = 0;
  let undelivered = 0;
  // Once, the first time the alerts can be delivered: proof that the path to the operator
  // works before anything has to travel it, and a picture of what the watchdog reads.
  if (!state[HELLO_KEY] && clean(env.ALERT_TELEGRAM_TOKEN) && clean(env.ALERT_TELEGRAM_CHAT_ID)) {
    const hello = `${ICON.ok} Eunomia · Bekçi devrede. ${seen.join(" · ")}. Bir şey bozulursa buraya yazar.`;
    if (await sendTelegram(env, hello, fetchFn)) {
      sent++;
      state[HELLO_KEY] = { level: "ok", runs: 1 };
    } else {
      undelivered++;
      console.error("[watch] not delivered: the first message (is the bot started in that chat?)");
    }
  }
  for (const f of findings) {
    const prev = state[f.key];
    const { note, message } = step(prev, f, now);
    if (message && !(await sendTelegram(env, message, fetchFn))) {
      // Not delivered: keep what the operator was last told, so the same message is due again.
      // The same holds for a recovery: it stays owed while the note still says "alerted".
      undelivered++;
      console.error(`[watch] not delivered: ${message}`);
      state[f.key] = {
        level: note.level,
        runs: note.runs,
        ...(prev?.alerted ? { alerted: prev.alerted, alertedAt: prev.alertedAt } : {}),
      };
      continue;
    }
    if (message) sent++;
    state[f.key] = note;
  }
  await deps.store.put(STATE_KEY, JSON.stringify(state));
  return { findings: findings.map(({ key, level }) => ({ key, level })), sent, undelivered };
}
