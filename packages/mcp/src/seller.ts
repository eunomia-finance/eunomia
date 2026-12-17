// The seller: Bitrefill, bought from as a guest. Gift cards, phone top-ups and eSIMs, paid
// in USDC on Base to an address and for an amount the invoice fixes.
//
// A guest has no account. The package registers an OAuth client of its own once, asks for a
// client-credentials token when it needs one, and speaks to the seller's MCP endpoint with
// plain JSON-RPC over HTTPS. What proves a purchase is ours is the invoice's access token —
// whoever holds it can read the order and the code in it, so it is kept like the agent's key
// and never shown to the model.
//
// Only one host is ever called from here, and it is not configurable: the model chooses what
// to buy, never where the order goes.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { listAt, parseToon, textAt, type Toon } from "./toon.js";

export const SELLER_NAME = "Bitrefill";
export const SELLER_ORIGIN = "https://api.bitrefill.com";
/** The one way an invoice may ask to be paid: USDC on Base, to an address. */
export const SELLER_PAYMENT_METHOD = "usdc_base";

export interface SellerProduct {
  id: string;
  name: string;
  /** giftcards, refills, esims… as the seller names it */
  type: string;
  currency: string;
  inStock: boolean;
  url: string | null;
}

export interface SellerPackage {
  /** the denomination to ask for, e.g. "25" */
  value: string;
  currency: string;
  /** what the seller's product page says it costs in USDC — the invoice is the price */
  priceUsdc: string;
}

export interface SellerDetails {
  id: string;
  name: string;
  currency: string;
  /** "none", or what a top-up needs: phone_number, email, account_id… */
  recipientType: string;
  inStock: boolean;
  packages: SellerPackage[];
  acceptsUsdcOnBase: boolean;
  /** how the owner redeems it, as the seller words it */
  instructions: string | null;
  url: string | null;
}

export interface SellerInvoice {
  id: string;
  /** the secret that reads this order back */
  accessToken: string;
  /** where on Base the payment must arrive */
  address: string;
  /** the token contract on Base the seller expects */
  token: string;
  /** the amount in the token's smallest unit (USDC on Base has six decimals) */
  units: bigint;
  /** unix seconds */
  expiresAt: number;
  item: string;
}

export interface SellerOrder {
  status: string;
  name: string;
  /** the code, PIN or link — present only once delivered, and a secret */
  redemption: Record<string, string> | null;
}

export interface SellerInvoiceStatus {
  /** unpaid · payment_detected · payment_confirmed · pending · complete · blocked · denied · payment_error */
  invoiceStatus: string;
  /** not_delivered · all_delivered · partial_delivery · all_error */
  deliveryStatus: string;
  orders: SellerOrder[];
  /** the order's page at the seller. It carries the access token: for the owner only */
  checkoutUrl: string | null;
}

export interface Seller {
  search(args: { query?: string; country: string }): Promise<SellerProduct[]>;
  details(productId: string): Promise<SellerDetails>;
  createInvoice(args: { productId: string; value: string; email: string; recipient?: string }): Promise<SellerInvoice>;
  readInvoice(id: string, accessToken: string): Promise<SellerInvoiceStatus>;
}

// ---- reading the seller's answers ------------------------------------------------------

const record = (t: Toon | undefined): { [key: string]: Toon } =>
  t && typeof t !== "string" && !Array.isArray(t) ? t : {};

/** The seller writes its redemption steps as HTML. What the model passes on is the words. */
export const plainText = (html: string | null): string | null => {
  if (html === null) return null;
  const text = html
    .replace(/<\/(p|li|div|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;| /g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return text === "" ? null : text.slice(0, 1000);
};

export function productsFromSearch(text: string): SellerProduct[] {
  return listAt(parseToon(text), "products").map((p) => ({
    id: textAt(p, "slug") ?? textAt(p, "_id") ?? "",
    name: textAt(p, "name") ?? "",
    type: textAt(p, "type") ?? "",
    currency: textAt(p, "currency") ?? "",
    inStock: textAt(p, "in_stock") === "true",
    url: textAt(p, "product_url"),
  })).filter((p) => p.id !== "");
}

export function detailsFromText(text: string): SellerDetails {
  const d = parseToon(text);
  const id = textAt(d, "id");
  if (!id) throw new Error("the seller's product answer could not be read");
  return {
    id,
    name: textAt(d, "name") ?? id,
    currency: textAt(d, "currency") ?? "",
    recipientType: textAt(d, "recipient_type") ?? "none",
    inStock: textAt(d, "in_stock") === "true",
    packages: listAt(d, "packages")
      .filter((p) => textAt(p, "payment_currency") === "USDC" && /^\d+(\.\d+)?$/.test(textAt(p, "payment_price") ?? ""))
      .map((p) => ({
        value: textAt(p, "package_value") ?? "",
        currency: textAt(p, "package_currency") ?? "",
        priceUsdc: textAt(p, "payment_price") ?? "",
      })),
    acceptsUsdcOnBase: listAt(record(d.payment_methods), "address_based").includes(SELLER_PAYMENT_METHOD),
    instructions: plainText(textAt(d, "instructions")),
    url: textAt(d, "url"),
  };
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A `buy-products` answer as an invoice, or an error saying which part of it is not what a
 *  USDC-on-Base invoice looks like. Nothing is paid on a guess. */
export function invoiceFromAnswer(text: string, nowSec: number): SellerInvoice {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error("the seller's invoice could not be read");
  }
  const inv = (body.response ?? body) as Record<string, unknown>;
  const pay = (inv.payment_info ?? {}) as Record<string, unknown>;
  const id = inv.invoice_id;
  const accessToken = inv.invoice_access_token;
  const address = pay.address;
  const token = pay.contractAddress;
  const units = pay.altBasePrice;
  const minutes = inv.expiration_minutes;
  if (typeof id !== "string" || id === "") throw new Error("the seller's invoice has no id");
  if (typeof accessToken !== "string" || accessToken === "") throw new Error("the seller's invoice has no access token");
  if (typeof address !== "string" || !EVM_ADDRESS.test(address)) throw new Error("the seller's invoice names no payment address on Base");
  if (typeof token !== "string" || !EVM_ADDRESS.test(token)) throw new Error("the seller's invoice names no token contract");
  if (typeof units !== "number" || !Number.isSafeInteger(units) || units <= 0) throw new Error("the seller's invoice names no amount");
  if (typeof minutes !== "number" || !(minutes > 0)) throw new Error("the seller's invoice has no expiry");
  const items = Array.isArray(inv.cart_items) ? (inv.cart_items as Array<Record<string, unknown>>) : [];
  return {
    id,
    accessToken,
    address,
    token,
    units: BigInt(units),
    expiresAt: nowSec + Math.floor(minutes * 60),
    item: items.map((i) => String(i.name ?? "")).filter(Boolean).join(", "),
  };
}

export function statusFromText(text: string, accessToken: string): SellerInvoiceStatus {
  const s = parseToon(text);
  const invoiceStatus = textAt(s, "invoice_status");
  if (!invoiceStatus) throw new Error("the seller's invoice status could not be read");
  const checkout = textAt(s, "checkout_url");
  return {
    invoiceStatus,
    deliveryStatus: textAt(s, "orders_delivery_status") ?? "not_delivered",
    orders: listAt(s, "orders").map((o) => {
      const info = record(record(o).redemption_info);
      const redemption = Object.fromEntries(
        Object.entries(info).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""),
      );
      return {
        status: textAt(o, "status") ?? "",
        name: textAt(record(o).product, "name") ?? "",
        redemption: textAt(o, "redemption_available") === "true" && Object.keys(redemption).length > 0 ? redemption : null,
      };
    }),
    // A link without the token opens nothing; one with it is the owner's.
    checkoutUrl: checkout && checkout.includes(accessToken) ? checkout : null,
  };
}

// ---- the guest client ------------------------------------------------------------------

/** What the package keeps about its own guest client at the seller. */
export interface GuestState {
  clientId?: string;
  clientSecret?: string | null;
  token?: string;
  /** unix milliseconds */
  tokenUntil?: number;
}

export interface GuestStore {
  load(): GuestState;
  save(state: GuestState): void;
}

export function memoryGuestStore(initial: GuestState = {}): GuestStore {
  let state = { ...initial };
  return { load: () => ({ ...state }), save: (s) => void (state = { ...s }) };
}

/** One file, owner-only: the client secret and the token in it are credentials. */
export function fileGuestStore(path: string): GuestStore {
  return {
    load() {
      try {
        return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as GuestState) : {};
      } catch {
        return {};
      }
    },
    save(state) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, JSON.stringify(state, null, 2), { mode: 0o600 });
      chmodSync(path, 0o600);
    },
  };
}

export interface SellerDeps {
  fetchImpl: typeof fetch;
  store: GuestStore;
  /** unix seconds */
  now: () => number;
}

const MCP_URL = `${SELLER_ORIGIN}/mcp`;
const AUTH = `${SELLER_ORIGIN}/oauth/mcp`;
const REQUEST_TIMEOUT_MS = 30_000;

/** The seller's own words when it refuses, without anything that could be a secret. */
const refusal = (what: string, status: number, body: unknown): Error => {
  const o = (body ?? {}) as { error?: unknown; error_description?: unknown; message?: unknown };
  const said = [o.error, o.error_description, o.message].filter((x): x is string => typeof x === "string").join(": ");
  return new Error(`the seller refused ${what} (HTTP ${status}${said ? `: ${said.slice(0, 200)}` : ""})`);
};

export function bitrefillSeller(deps: SellerDeps): Seller {
  // A redirect is never followed, and a seller that does not answer is not waited on for ever.
  const post = async (url: string, init: RequestInit): Promise<Response> =>
    deps.fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

  async function register(state: GuestState): Promise<GuestState> {
    if (state.clientId) return state;
    const res = await post(`${AUTH}/register`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        client_name: "eunomia-mcp",
        grant_types: ["client_credentials"],
        // The registration form insists on one; a guest client never uses it.
        redirect_uris: ["http://127.0.0.1:8976/callback"],
        token_endpoint_auth_method: "client_secret_post",
        scope: "mcp",
      }),
    });
    const body = (await res.json().catch(() => null)) as { client_id?: string; client_secret?: string } | null;
    if (!res.ok || !body?.client_id) throw refusal("to register a guest client", res.status, body);
    const next = { ...state, clientId: body.client_id, clientSecret: body.client_secret ?? null };
    deps.store.save(next);
    return next;
  }

  async function token(fresh = false): Promise<string> {
    let state = deps.store.load();
    if (!fresh && state.token && (state.tokenUntil ?? 0) > deps.now() * 1000 + 60_000) return state.token;
    state = await register(state);
    const form = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: state.clientId!,
      scope: "mcp",
      resource: MCP_URL,
    });
    if (state.clientSecret) form.set("client_secret", state.clientSecret);
    const res = await post(`${AUTH}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: form.toString(),
    });
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !body?.access_token) throw refusal("a guest token", res.status, body);
    deps.store.save({ ...state, token: body.access_token, tokenUntil: deps.now() * 1000 + (body.expires_in ?? 3600) * 1000 });
    return body.access_token;
  }

  /** One tool call. Returns the tool's text; a tool that answers with an error throws it. */
  async function call(name: string, args: Record<string, unknown>): Promise<string> {
    const once = async (bearer: string) =>
      post(MCP_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${bearer}`,
          "content-type": "application/json",
          // Both, or the endpoint answers 400.
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
    let res = await once(await token());
    // A token the seller no longer honours is replaced once; the call itself is not repeated
    // beyond that, so a purchase is never created twice by a retry here.
    if (res.status === 401) res = await once(await token(true));
    const raw = await res.text();
    // A streamed answer arrives as "data: {...}" lines; a plain one as JSON.
    const line = raw.split("\n").find((l) => l.startsWith("data:"));
    let body: { result?: { content?: Array<{ text?: string }>; isError?: boolean }; error?: { message?: string } } | null;
    try {
      body = JSON.parse(line ? line.slice(5) : raw);
    } catch {
      body = null;
    }
    if (!res.ok || !body) throw refusal(name, res.status, body);
    if (body.error) throw new Error(`the seller refused ${name}: ${String(body.error.message ?? "no reason given").slice(0, 300)}`);
    const text = (body.result?.content ?? []).map((c) => c.text ?? "").join("\n");
    if (body.result?.isError) throw new Error(`the seller refused ${name}: ${text.slice(0, 300)}`);
    return text;
  }

  return {
    async search({ query, country }) {
      return productsFromSearch(
        await call("search-products", {
          query: query?.trim() || "*",
          // The seller asks why; it does not change what matches.
          intent: "an agent buying one item for its owner",
          country,
        }),
      );
    },
    async details(productId) {
      return detailsFromText(await call("get-product-details", { product_id: productId, currency: "USDC" }));
    },
    async createInvoice({ productId, value, email, recipient }) {
      const text = await call("buy-products", {
        cart_items: [{ product_id: productId, package_value: value, ...(recipient ? { refill_input: recipient } : {}) }],
        payment_method: SELLER_PAYMENT_METHOD,
        email,
        // The address and the amount themselves, not a web page for a person to pay on.
        return_payment_link: false,
      });
      return invoiceFromAnswer(text, deps.now());
    },
    async readInvoice(id, accessToken) {
      return statusFromText(await call("get-invoice-by-id", { invoice_id: id, invoice_access_token: accessToken }), accessToken);
    },
  };
}
