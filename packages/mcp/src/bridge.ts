// The bridge: ROZO's order API. An order says "deliver exactly this much USDC to this address
// on Base"; the bridge answers with what must arrive on Stellar, where, and under which memo.
// The payer then makes one classic Stellar payment — nothing is signed on any other chain.
//
// The Stellar address is the bridge's shared one: it tells orders apart by the memo and by
// nothing else. That is why the address can be a payee the treasury's owner approves once,
// and why a payment without the memo belongs to no order at all.
//
// The key identifies the operator's app at the bridge. It is read from the environment, sent
// in one header to one host, and never put in an error, a log line or an answer to the model.
import { toStroops } from "./format.js";

export const BRIDGE_NAME = "ROZO";
export const BRIDGE_ORIGIN = "https://intentapiv4.rozo.ai";
const API = `${BRIDGE_ORIGIN}/functions/v1/payment-api`;

/** The bridge's chain numbers for the two ends of the route. */
export const STELLAR_CHAIN = "1500";
export const BASE_CHAIN = "8453";

export interface BridgeQuote {
  /** what must leave Stellar, in stroops */
  sourceAmount: bigint;
  /** what arrives on Base, in the token's six-decimal units */
  destinationUnits: bigint;
}

/** An order as the bridge reports it. Amounts stay the text the bridge sent. */
export interface BridgeOrder {
  id: string;
  /** our own reference, given at creation */
  orderId: string | null;
  status: string;
  refundStatus: string;
  type: string;
  /** unix seconds; 0 when the bridge sent none */
  expiresAt: number;
  source: {
    chainId: string;
    tokenSymbol: string;
    /** "USDC:<issuer>" on Stellar */
    tokenAddress: string | null;
    amount: string;
    receiverAddress: string | null;
    receiverMemo: string | null;
    txHash: string | null;
  };
  destination: {
    chainId: string;
    tokenSymbol: string;
    tokenAddress: string | null;
    amount: string;
    receiverAddress: string | null;
    txHash: string | null;
  };
}

export interface Bridge {
  /** A price for delivering `units` on Base. Creates nothing and locks nothing. */
  quote(units: bigint): Promise<BridgeQuote>;
  /** One order for `units` to `receiver`, under a reference of our own. */
  create(args: { receiver: string; units: bigint; orderId: string }): Promise<BridgeOrder>;
  /** The order created under our reference, or null when the bridge has none. */
  lookup(orderId: string): Promise<BridgeOrder | null>;
  read(id: string): Promise<BridgeOrder>;
}

/** A refusal by the bridge, in its own code. */
export class BridgeError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    detail: string,
  ) {
    super(`the bridge refused (${code}, HTTP ${status})${detail ? `: ${detail}` : ""}`);
    this.name = "BridgeError";
  }
}

/** Six-decimal units as the decimal text the bridge takes: 520000n → "0.52". */
export function unitsToDecimal(units: bigint): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** Decimal text as six-decimal units, or null when it is not a plain decimal that fits. */
export function decimalToUnits(text: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,6})0*)?$/.exec(text.trim());
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

export function orderFromAnswer(body: unknown): BridgeOrder {
  const o = (body ?? {}) as Record<string, unknown>;
  const source = (o.source ?? {}) as Record<string, unknown>;
  const destination = (o.destination ?? {}) as Record<string, unknown>;
  const id = str(o.id);
  if (!id) throw new Error("the bridge's order could not be read: it has no id");
  const expires = str(o.expiresAt);
  const expiresMs = expires ? Date.parse(expires) : NaN;
  return {
    id,
    orderId: str(o.orderId),
    status: str(o.status) ?? "",
    refundStatus: str(o.refundStatus) ?? "none",
    type: str(o.type) ?? "",
    expiresAt: Number.isFinite(expiresMs) ? Math.floor(expiresMs / 1000) : 0,
    source: {
      chainId: String(source.chainId ?? ""),
      tokenSymbol: str(source.tokenSymbol) ?? "",
      tokenAddress: str(source.tokenAddress),
      amount: str(source.amount) ?? "",
      receiverAddress: str(source.receiverAddress),
      receiverMemo: str(source.receiverMemo),
      txHash: str(source.txHash),
    },
    destination: {
      chainId: String(destination.chainId ?? ""),
      tokenSymbol: str(destination.tokenSymbol) ?? "",
      tokenAddress: str(destination.tokenAddress),
      amount: str(destination.amount) ?? "",
      receiverAddress: str(destination.receiverAddress),
      txHash: str(destination.txHash),
    },
  };
}

export interface BridgeConfig {
  apiKey: string;
  appId: string;
}

export function rozoBridge(config: BridgeConfig, fetchImpl: typeof fetch): Bridge {
  async function request(path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
    const res = await fetchImpl(`${API}${path}`, {
      method: body ? "POST" : "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json", accept: "application/json", "x-api-key": config.apiKey },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  }

  const refused = (status: number, data: unknown): BridgeError => {
    const d = (data ?? {}) as { error?: { code?: unknown; message?: unknown }; data?: { errorCode?: unknown } };
    const code = str(d.data?.errorCode) ?? str(d.error?.code) ?? "request_failed";
    return new BridgeError(code, status, (str(d.error?.message) ?? "").slice(0, 200));
  };

  const order = (units: bigint, receiver?: string) => ({
    appId: config.appId,
    // The seller names the amount, so the bridge is told what must arrive, not what to take.
    type: "exactOut",
    display: { title: "Purchase", currency: "USD" },
    source: { chainId: STELLAR_CHAIN, tokenSymbol: "USDC" },
    destination: {
      chainId: BASE_CHAIN,
      tokenSymbol: "USDC",
      amount: unitsToDecimal(units),
      ...(receiver ? { receiverAddress: receiver } : {}),
    },
  });

  return {
    async quote(units) {
      const { status, data } = await request("/payments?dryrun=true", order(units));
      if (status !== 200) throw refused(status, data);
      const o = (data ?? {}) as { status?: unknown; source?: { amount?: unknown }; destination?: { amount?: unknown } };
      const destinationUnits = decimalToUnits(String(o.destination?.amount ?? ""));
      if (o.status !== "dryrun" || typeof o.source?.amount !== "string" || destinationUnits === null) {
        throw new Error("the bridge's price could not be read");
      }
      return { sourceAmount: toStroops(o.source.amount), destinationUnits };
    },
    async create({ receiver, units, orderId }) {
      const { status, data } = await request("/payments", { ...order(units, receiver), orderId });
      if (status !== 200 && status !== 201) throw refused(status, data);
      return orderFromAnswer(data);
    },
    async lookup(orderId) {
      const { status, data } = await request(`/payments/order/${encodeURIComponent(config.appId)}/${encodeURIComponent(orderId)}`);
      if (status === 404) return null;
      if (status !== 200) throw refused(status, data);
      return orderFromAnswer(data);
    },
    async read(id) {
      const { status, data } = await request(`/payments/${encodeURIComponent(id)}`);
      if (status !== 200) throw refused(status, data);
      return orderFromAnswer(data);
    },
  };
}
