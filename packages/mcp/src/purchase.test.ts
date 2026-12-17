import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, Asset, Keypair, rpc, type Transaction } from "@stellar/stellar-sdk";
import { BridgeError, decimalToUnits, rozoBridge, unitsToDecimal, type Bridge, type BridgeOrder } from "./bridge.js";
import { encodeBudgetRequest, decodeBudgetRequest, type BudgetRequest } from "./budgetRequestCodec.js";
import { memoryCache } from "./cache.js";
import { FEE_LADDER, memoProblem, sendMemoPayment, settleUnknownPayment, type MemoPaymentArgs, type MemoPaymentResult } from "./memoPayment.js";
import { NETWORKS } from "./network.js";
import {
  BASE_USDC,
  BRIDGE_NOT_CONFIGURED,
  BRIDGE_PAYEE_HINT,
  bridgeOrderProblems,
  bridgeStage,
  buyItem,
  checkPurchase,
  EMAIL_NOT_CONFIGURED,
  priceAllowance,
  purchaseConfigFromEnv,
  quoteItem,
  USDC_ISSUER,
  type PurchaseDeps,
} from "./purchase.js";
import { decodePurchaseItem, encodePurchaseItem, type PurchaseItem } from "./purchaseRequestCodec.js";
import { purchaseSetupProblem, purchaseTask, serializeReport } from "./purchaseTools.js";
import {
  bitrefillSeller,
  detailsFromText,
  invoiceFromAnswer,
  memoryGuestStore,
  productsFromSearch,
  statusFromText,
  type Seller,
  type SellerDetails,
  type SellerInvoice,
  type SellerInvoiceStatus,
} from "./seller.js";
import type { ServerContext } from "./server.js";
import { fileItemOrderStore, memoryExceptionStore, memoryItemOrderStore, memoryPurchaseLog, type ItemOrder } from "./store.js";
import { parseToon, splitRow } from "./toon.js";

// ---- the seller's text format, from answers the seller really gave ---------------------

const SEARCH = `categories[1]{count,highlighted,value}:
  2,refill,refill
products[2]:
  - _id: vodafone-turkey
    categories[1]: refill
    countries[1]: TR
    currency: TRY
    in_stock: true
    keywords: []
    name: Vodafone Turkey
    slug: vodafone-turkey
    type: refills
    product_url: "https://www.bitrefill.com/vodafone-turkey/"
  - _id: vodafone-cyprus-turkey
    categories[1]: refill
    countries[1]: TR
    currency: TRY
    in_stock: false
    keywords: []
    name: Vodafone Cyprus Turkey
    slug: vodafone-cyprus-turkey
    type: refills
    product_url: "https://www.bitrefill.com/vodafone-cyprus-turkey/"
found: 2
page: 1
per_page: 25
`;

const DETAILS = `id: amazon-turkey
name: Amazon.tr Turkey
country_code: TR
currency: TRY
categories[1]: online-marketplaces
recipient_type: none
in_stock: true
ratings:
  rating_value: 4.7
  rating_count: 26
  score_distribution[5]: 0,0,2,3,21
reviews[2]{content,score,score_max,author_name,created_time,date}:
  "Fast, and they take a small cut, which is fine.",5,5,A buyer,"2026-11-13T11:44:30.915Z",2026-11-13
  Worked without any issues.,5,5,Another,"2026-10-04T16:05:10.304Z",2026-10-04
packages[3]{package_value,package_currency,payment_price,payment_currency}:
  "100",TRY,"2.02",USDC
  "50",TRY,"1.04",USDC
  "25",TRY,"0.51",USDC
url: "https://www.bitrefill.com/amazon-turkey/"
instructions: "<p>Go to www.amazon.com.tr/gc/redeem and enter your claim code.</p>"
payment_methods:
  address_based[4]: ethereum,eth_base,usdc_base,usdc_solana
  link_only[2]: fiat_card,google_pay
  balance[2]: balance,cashback
`;

const TOKEN = "tok_secret_0123456789";
const DELIVERED = `invoice_id: 509b674f-1895-4bfd-9b63-0fd339aa701d
invoice_status: complete
orders_delivery_status: all_delivered
created_time: "2026-12-17T21:42:35.701Z"
detected_payment_info:
  method: usdc_base
  address: 0x549524e0a10CE54dCDf8711b111c1dc768E6e165
  price: "0.52"
  incoming_tx_ids[1]: 0x4128ec6d48c04e72edf758c43fc1e1fc9dad87abe35add67f292b4332f7a46c6
invoice_access_token: ${TOKEN}
checkout_url: "https://www.bitrefill.com/checkout/509b674f-1895-4bfd-9b63-0fd339aa701d#${TOKEN}"
orders[1]:
  - order_id: 6b24574b514f6f67225a38d6
    invoice_id: 509b674f-1895-4bfd-9b63-0fd339aa701d
    product:
      id: amazon-turkey
      name: Amazon.tr Turkey 25 TRY
      value: "25"
      currency: TRY
    status: delivered
    delivered_time: "2026-12-17T21:49:38.863Z"
    payment_method: usdc_base
    spent_history: []
    redemption_available: true
    redemption_info:
      pin: ABCD-EFGHIJ-KLMN
      expirationTime: "2036-12-17T20:59:59.000Z"
`;

test("toon: a list of objects, a table, inline lists and nested objects", () => {
  const search = parseToon(SEARCH);
  assert.equal((search.products as unknown[]).length, 2);
  assert.equal(search.found, "2");
  const details = parseToon(DETAILS);
  assert.deepEqual((details.packages as Array<Record<string, string>>)[2], {
    package_value: "25",
    package_currency: "TRY",
    payment_price: "0.51",
    payment_currency: "USDC",
  });
  assert.deepEqual((details.ratings as Record<string, unknown>).score_distribution, ["0", "0", "2", "3", "21"]);
  assert.deepEqual((details.payment_methods as Record<string, unknown>).balance, ["balance", "cashback"]);
  // A price is text from end to end: nothing turns it into a float.
  assert.equal(typeof (details.packages as Array<Record<string, string>>)[2].payment_price, "string");
});

test("toon: a comma inside quotes stays in its cell", () => {
  assert.deepEqual(splitRow('"Fast, and fine.",5,plain'), ["Fast, and fine.", "5", "plain"]);
  assert.deepEqual(splitRow('"say \\"hi\\", twice",2'), ['say "hi", twice', "2"]);
});

test("seller: search results, product details and a delivered order are read as they are", () => {
  const found = productsFromSearch(SEARCH);
  assert.deepEqual(found.map((p) => [p.id, p.inStock]), [["vodafone-turkey", true], ["vodafone-cyprus-turkey", false]]);
  const d = detailsFromText(DETAILS);
  assert.equal(d.name, "Amazon.tr Turkey");
  assert.equal(d.recipientType, "none");
  assert.equal(d.acceptsUsdcOnBase, true);
  assert.deepEqual(d.packages.map((p) => `${p.value}=${p.priceUsdc}`), ["100=2.02", "50=1.04", "25=0.51"]);
  assert.equal(d.instructions, "Go to www.amazon.com.tr/gc/redeem and enter your claim code.", "the seller's HTML, as words");
  const s = statusFromText(DELIVERED, TOKEN);
  assert.equal(s.invoiceStatus, "complete");
  assert.equal(s.deliveryStatus, "all_delivered");
  assert.deepEqual(s.orders[0].redemption, { pin: "ABCD-EFGHIJ-KLMN", expirationTime: "2036-12-17T20:59:59.000Z" });
  assert.ok(s.checkoutUrl?.endsWith(TOKEN));
});

const BUY_ANSWER = JSON.stringify({
  invoice_id: "509b674f-1895-4bfd-9b63-0fd339aa701d",
  invoice_access_token: TOKEN,
  response: {
    invoice_id: "509b674f-1895-4bfd-9b63-0fd339aa701d",
    invoice_access_token: TOKEN,
    created_time: "2026-12-17T21:42:35.701Z",
    expiration_minutes: 60,
    cart_items: [{ id: "amazon-turkey", name: "Amazon.tr Turkey 25 TRY", face_value: "25", currency: "TRY" }],
    payment_info: {
      address: "0x549524e0a10CE54dCDf8711b111c1dc768E6e165",
      altcoinPrice: "0.52",
      altBasePrice: 520000,
      contractAddress: BASE_USDC,
    },
  },
  agent_instructions: "Poll status…",
});

test("seller: an invoice is an address, a token and an exact amount — or it is nothing", () => {
  const inv = invoiceFromAnswer(BUY_ANSWER, 1000);
  assert.equal(inv.address, "0x549524e0a10CE54dCDf8711b111c1dc768E6e165");
  assert.equal(inv.units, 520_000n);
  assert.equal(inv.token, BASE_USDC);
  assert.equal(inv.expiresAt, 1000 + 3600);
  const broken = (edit: (o: Record<string, any>) => void) => {
    const o = JSON.parse(BUY_ANSWER);
    edit(o.response);
    return JSON.stringify(o);
  };
  assert.throws(() => invoiceFromAnswer(broken((r) => (r.payment_info.address = "GABC")), 0), /no payment address/);
  assert.throws(() => invoiceFromAnswer(broken((r) => (r.payment_info.altBasePrice = 0.52)), 0), /no amount/);
  assert.throws(() => invoiceFromAnswer(broken((r) => delete r.payment_info), 0), /no payment address/);
  assert.throws(() => invoiceFromAnswer(broken((r) => delete r.invoice_access_token), 0), /no access token/);
  assert.throws(() => invoiceFromAnswer("<html>", 0), /could not be read/);
});

/** The seller's endpoints, as far as a guest uses them. */
function sellerHttp(opts: { rejectFirstToken?: boolean } = {}) {
  const seen: Array<{ url: string; auth: string | null; body: string }> = [];
  let tokens = 0;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url, auth: headers.get("authorization"), body: String(init?.body ?? "") });
    if (url.endsWith("/oauth/mcp/register")) return new Response(JSON.stringify({ client_id: "cid", client_secret: "csecret" }), { status: 201 });
    if (url.endsWith("/oauth/mcp/token")) return new Response(JSON.stringify({ access_token: `t${++tokens}`, expires_in: 21600 }), { status: 200 });
    if (opts.rejectFirstToken && headers.get("authorization") === "Bearer t1") return new Response("{}", { status: 401 });
    const call = JSON.parse(String(init?.body)).params as { name: string };
    const text = call.name === "search-products" ? SEARCH : call.name === "get-product-details" ? DETAILS : call.name === "buy-products" ? BUY_ANSWER : DELIVERED;
    // The endpoint answers as an event stream.
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }] } })}\n\n`, { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, seen };
}

test("seller: the guest client registers once, keeps its token, and calls one host", async () => {
  const http = sellerHttp();
  const store = memoryGuestStore();
  const seller = bitrefillSeller({ fetchImpl: http.fetchImpl, store, now: () => 1000 });
  assert.equal((await seller.search({ country: "TR", query: "vodafone" })).length, 2);
  assert.equal((await seller.details("amazon-turkey")).id, "amazon-turkey");
  const paths = http.seen.map((s) => new URL(s.url).pathname);
  assert.deepEqual(paths, ["/oauth/mcp/register", "/oauth/mcp/token", "/mcp", "/mcp"]);
  assert.ok(http.seen.every((s) => new URL(s.url).origin === "https://api.bitrefill.com"));
  assert.equal(store.load().clientId, "cid");
  assert.equal(store.load().token, "t1");
});

test("seller: an invoice is asked for in USDC on Base, as an address, with the operator's e-mail", async () => {
  const http = sellerHttp();
  const seller = bitrefillSeller({ fetchImpl: http.fetchImpl, store: memoryGuestStore({ clientId: "cid", token: "t9", tokenUntil: 9e15 }), now: () => 1000 });
  const inv = await seller.createInvoice({ productId: "amazon-turkey", value: "25", email: "owner@example.com" });
  assert.equal(inv.units, 520_000n);
  const sent = JSON.parse(http.seen[0].body).params.arguments;
  assert.deepEqual(sent, {
    cart_items: [{ product_id: "amazon-turkey", package_value: "25" }],
    payment_method: "usdc_base",
    email: "owner@example.com",
    return_payment_link: false,
  });
  const status = await seller.readInvoice(inv.id, inv.accessToken);
  assert.equal(status.orders[0].redemption?.pin, "ABCD-EFGHIJ-KLMN");
});

test("seller: a token the seller no longer honours is replaced once, and the call goes through", async () => {
  const http = sellerHttp({ rejectFirstToken: true });
  const seller = bitrefillSeller({ fetchImpl: http.fetchImpl, store: memoryGuestStore(), now: () => 1000 });
  assert.equal((await seller.details("amazon-turkey")).id, "amazon-turkey");
  assert.deepEqual(http.seen.filter((s) => s.url.endsWith("/mcp")).map((s) => s.auth), ["Bearer t1", "Bearer t2"]);
});

test("seller: a tool that answers with an error is an error here too", async () => {
  const fetchImpl = (async (url: string) => {
    if (url.endsWith("/register")) return new Response(JSON.stringify({ client_id: "cid" }), { status: 201 });
    if (url.endsWith("/token")) return new Response(JSON.stringify({ access_token: "t" }), { status: 200 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "purchase_limit_reached" }] } }), { status: 200 });
  }) as typeof fetch;
  const seller = bitrefillSeller({ fetchImpl, store: memoryGuestStore(), now: () => 1 });
  await assert.rejects(seller.createInvoice({ productId: "x", value: "1", email: "a@b.co" }), /purchase_limit_reached/);
});

// ---- the bridge ------------------------------------------------------------------------

test("bridge: amounts cross between six decimals and text without a float", () => {
  assert.equal(unitsToDecimal(520_000n), "0.52");
  assert.equal(unitsToDecimal(1_000_000n), "1");
  assert.equal(unitsToDecimal(12_345_678n), "12.345678");
  assert.equal(decimalToUnits("0.520000"), 520_000n);
  assert.equal(decimalToUnits("10"), 10_000_000n);
  assert.equal(decimalToUnits("0.5200001"), null, "finer than the token counts");
  assert.equal(decimalToUnits("abc"), null);
});

const ORDER_ID = "ptest0001";
const SELLER_ADDRESS = "0x549524e0a10CE54dCDf8711b111c1dc768E6e165";
const NOW = 1_800_000_000;

function bridgeOrder(over: { top?: Partial<BridgeOrder>; source?: Partial<BridgeOrder["source"]>; destination?: Partial<BridgeOrder["destination"]> } = {}): BridgeOrder {
  return {
    id: "d2e5af8d-1caf-44ac-a332-09f311d40c4c",
    orderId: ORDER_ID,
    status: "payment_unpaid",
    refundStatus: "none",
    type: "exactOut",
    expiresAt: NOW + 3600,
    ...over.top,
    source: {
      chainId: "1500",
      tokenSymbol: "USDC",
      tokenAddress: `USDC:${USDC_ISSUER}`,
      amount: "0.530000",
      receiverAddress: BRIDGE_PAYEE_HINT,
      receiverMemo: "73764049",
      txHash: null,
      ...over.source,
    },
    destination: {
      chainId: "8453",
      tokenSymbol: "USDC",
      tokenAddress: BASE_USDC,
      amount: "0.520000",
      receiverAddress: SELLER_ADDRESS,
      txHash: null,
      ...over.destination,
    },
  };
}

test("bridge: the key goes in one header to one host, and a refusal never repeats it", async () => {
  const KEY = "a-made-up-key-that-must-not-leak";
  const seen: Array<{ url: string; key: string | null; body: any }> = [];
  const answers: Array<[number, unknown]> = [
    [200, { status: "dryrun", source: { amount: "0.520000" }, destination: { amount: "0.510000" } }],
    [201, { ...bridgeOrder(), expiresAt: new Date((NOW + 3600) * 1000).toISOString() }],
    [404, { error: { code: "paymentNotFound", message: "Payment not found" } }],
    [400, { error: { code: "amountTooLow", message: "below the minimum" }, data: { errorCode: "BELOW_MIN_PAYOUT" } }],
  ];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen.push({ url, key: new Headers(init?.headers).get("x-api-key"), body: init?.body ? JSON.parse(String(init.body)) : null });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  const bridge = rozoBridge({ apiKey: KEY, appId: "wallet_abc" }, fetchImpl);

  assert.deepEqual(await bridge.quote(510_000n), { sourceAmount: 5_200_000n, destinationUnits: 510_000n });
  assert.match(seen[0].url, /^https:\/\/intentapiv4\.rozo\.ai\/functions\/v1\/payment-api\/payments\?dryrun=true$/);
  assert.equal(seen[0].body.type, "exactOut");
  assert.deepEqual(seen[0].body.destination, { chainId: "8453", tokenSymbol: "USDC", amount: "0.51" });

  const made = await bridge.create({ receiver: SELLER_ADDRESS, units: 520_000n, orderId: ORDER_ID });
  assert.equal(made.expiresAt, NOW + 3600);
  assert.equal(seen[1].body.orderId, ORDER_ID);
  assert.equal(seen[1].body.destination.receiverAddress, SELLER_ADDRESS);
  assert.equal(seen[1].body.destination.amount, "0.52");

  assert.equal(await bridge.lookup("nobody"), null);
  assert.match(seen[2].url, /\/payments\/order\/wallet_abc\/nobody$/);

  await assert.rejects(bridge.quote(1_000n), (e: unknown) => {
    assert.ok(e instanceof BridgeError);
    assert.equal(e.code, "BELOW_MIN_PAYOUT");
    assert.ok(!e.message.includes(KEY));
    return true;
  });
  assert.ok(seen.every((s) => s.key === KEY && new URL(s.url).origin === "https://intentapiv4.rozo.ai"));
});

test("bridge: an order is checked against the invoice, field by field", () => {
  const invoice = { address: SELLER_ADDRESS, units: 520_000n };
  assert.deepEqual(bridgeOrderProblems(bridgeOrder(), invoice, NOW), []);
  // The seller's address may differ in letter case only.
  assert.deepEqual(bridgeOrderProblems(bridgeOrder({ destination: { receiverAddress: SELLER_ADDRESS.toLowerCase() } }), invoice, NOW), []);
  const bad = (over: Parameters<typeof bridgeOrder>[0], re: RegExp) => assert.match(bridgeOrderProblems(bridgeOrder(over), invoice, NOW).join(" | "), re);
  bad({ destination: { receiverAddress: "0x000000000000000000000000000000000000dEaD" } }, /not the seller's/);
  bad({ destination: { amount: "0.510000" } }, /amount that is not the seller's/);
  bad({ destination: { chainId: "1" } }, /not Base/);
  bad({ destination: { tokenAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7" } }, /does not deliver USDC on Base/);
  bad({ source: { receiverMemo: null } }, /no memo/);
  bad({ source: { receiverMemo: "   " } }, /no memo/);
  bad({ source: { receiverAddress: "0xabc" } }, /no Stellar account/);
  bad({ source: { tokenAddress: `USDC:${Keypair.random().publicKey()}` } }, /not paid in Circle's USDC/);
  bad({ source: { amount: "0.500000" } }, /less on Stellar than it delivers/);
  bad({ source: { amount: "about half" } }, /could not be read/);
  bad({ top: { type: "exactIn" } }, /not an exact amount out/);
  bad({ top: { status: "payment_payin_completed" } }, /already/);
  bad({ top: { expiresAt: NOW + 60 } }, /about to run out/);
});

test("bridge: where an order stands", () => {
  assert.equal(bridgeStage(bridgeOrder()), "unpaid");
  assert.equal(bridgeStage(bridgeOrder({ top: { status: "payment_payin_completed" } })), "paid_in");
  assert.equal(bridgeStage(bridgeOrder({ top: { status: "payment_payout_completed" } })), "paid_out");
  assert.equal(bridgeStage(bridgeOrder({ top: { status: "payment_refunded" } })), "failed");
  assert.equal(bridgeStage(bridgeOrder({ top: { status: "payment_payin_completed", refundStatus: "pending" } })), "failed");
});

// ---- the one payment -------------------------------------------------------------------

const USDC = new Asset("USDC", USDC_ISSUER);
const payer = Keypair.random();
const PAYMENT: MemoPaymentArgs = { destination: BRIDGE_PAYEE_HINT, asset: USDC, amount: 5_300_000n, memo: "73764049" };

/** A network that answers each submission with the next entry of `answers`. */
function network(answers: Array<"PENDING" | "TRY_AGAIN_LATER" | "throw" | string>, final: "SUCCESS" | "FAILED" | "throw" = "SUCCESS") {
  const sent: Transaction[] = [];
  const order: string[] = [];
  const server = {
    getAccount: async (pk: string) => new Account(pk, "100"),
    sendTransaction: async (tx: Transaction) => {
      sent.push(tx);
      order.push("sent");
      const a = answers.shift() ?? "PENDING";
      if (a === "throw") throw new Error("socket hang up");
      if (a === "PENDING" || a === "TRY_AGAIN_LATER") return { status: a, hash: tx.hash().toString("hex") };
      return { status: "ERROR", hash: "", errorResult: { result: () => ({ switch: () => ({ name: a }) }) } };
    },
  } as unknown as rpc.Server;
  const poll = (async () => {
    if (final === "throw") throw new Error("not found after 45000 ms");
    return { status: final, ledger: 66050563 };
  }) as never;
  const signed: Array<[string, number]> = [];
  const deps = {
    server,
    poll,
    now: () => NOW,
    onSigned: (hash: string, until: number) => {
      signed.push([hash, until]);
      order.push("recorded");
    },
  };
  return { deps, sent, signed, order };
}

test("payment: one classic payment with the memo, recorded before it is sent", async () => {
  const n = network(["PENDING"]);
  const r = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, n.deps);
  assert.equal(r.outcome, "paid");
  assert.deepEqual(n.order, ["recorded", "sent"]);
  const tx = n.sent[0];
  assert.equal(tx.memo.type, "text");
  assert.equal(tx.memo.value?.toString(), "73764049");
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0] as { type: string; destination: string; amount: string; asset: Asset };
  assert.equal(op.type, "payment");
  assert.equal(op.destination, BRIDGE_PAYEE_HINT);
  assert.equal(op.amount, "0.5300000");
  assert.ok(op.asset.equals(USDC));
  assert.equal(tx.timeBounds?.maxTime, String(NOW + 60));
  assert.deepEqual(n.signed, [[tx.hash().toString("hex"), NOW + 60]]);
});

test("payment: a fee bid the ledger refuses is not a payment — the bid is raised", async () => {
  const n = network(["txInsufficientFee", "PENDING"]);
  const r = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, n.deps);
  assert.equal(r.outcome, "paid");
  assert.deepEqual(n.sent.map((t) => t.fee), [FEE_LADDER[0], FEE_LADDER[1]]);
  assert.equal(n.signed.length, 2, "each attempt is on record before it is sent");
  assert.equal((r as { txHash: string }).txHash, n.sent[1].hash().toString("hex"));
});

test("payment: refused at every bid, or for any other reason, it is reported as not sent", async () => {
  const full = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, network(["txInsufficientFee", "txInsufficientFee", "txInsufficientFee"]).deps);
  assert.equal(full.outcome, "not_sent");
  assert.match((full as { reason: string }).reason, /every fee bid/);
  const seq = network(["txBadSeq"]);
  const stale = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, seq.deps);
  assert.deepEqual(stale, { outcome: "not_sent", reason: "the network refused it at submission (txBadSeq)" });
  assert.equal(seq.sent.length, 1);
  const busy = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, network(["TRY_AGAIN_LATER"]).deps);
  assert.equal(busy.outcome, "not_sent");
});

test("payment: no memo, no payment — nothing is built and nothing is sent", async () => {
  for (const memo of ["", "   ", "x".repeat(29)]) {
    const n = network([]);
    const r = await sendMemoPayment(NETWORKS.pubnet, payer, { ...PAYMENT, memo }, n.deps);
    assert.equal(r.outcome, "not_sent");
    assert.equal(n.sent.length, 0);
    assert.equal(n.signed.length, 0);
  }
  assert.equal(memoProblem("73764049"), null);
  assert.match(memoProblem(null) ?? "", /no memo/);
});

test("payment: an answer that never came is unknown, not unpaid", async () => {
  const lost = network(["throw"]);
  const a = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, lost.deps);
  assert.deepEqual(a, { outcome: "unknown", txHash: lost.sent[0].hash().toString("hex"), validUntil: NOW + 60 });
  const silent = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, network(["PENDING"], "throw").deps);
  assert.equal(silent.outcome, "unknown");
  const failed = await sendMemoPayment(NETWORKS.pubnet, payer, PAYMENT, network(["PENDING"], "FAILED").deps);
  assert.equal(failed.outcome, "failed");
});

test("payment: an unknown one is settled by the ledger, or by its own deadline", async () => {
  const ledger = (status: string) => ({ getTransaction: async () => ({ status, ledger: 7 }) }) as never;
  assert.deepEqual(await settleUnknownPayment(ledger("SUCCESS"), "h", NOW, NOW), { outcome: "paid", ledger: 7 });
  assert.deepEqual(await settleUnknownPayment(ledger("FAILED"), "h", NOW, NOW), { outcome: "failed", ledger: 7 });
  assert.deepEqual(await settleUnknownPayment(ledger("NOT_FOUND"), "h", NOW, NOW + 30), { outcome: "pending" });
  assert.deepEqual(await settleUnknownPayment(ledger("NOT_FOUND"), "h", NOW, NOW + 61), { outcome: "never" });
});

// ---- the item on a budget link ---------------------------------------------------------

const agent = Keypair.random();
const TREASURY = "CAP7SNLZZT6VGC7ULSBTGPIGTC5EBAFSDMA37YFYTIROJUTIYXTMANFK";
const budgetRequest = (over: Partial<BudgetRequest> = {}): BudgetRequest => ({
  network: "pubnet",
  treasury: TREASURY,
  agent: agent.publicKey(),
  limit: 5_500_000n,
  hours: 24,
  payees: [agent.publicKey(), BRIDGE_PAYEE_HINT],
  task: "Buy Amazon.tr Turkey 25 TRY from Bitrefill — 0.52 USDC with the bridge fee",
  expires: NOW + 86_400,
  ...over,
});
const ITEM: PurchaseItem = {
  seller: "Bitrefill",
  productId: "amazon-turkey",
  name: "Amazon.tr Turkey",
  denomination: "25",
  currency: "TRY",
  recipient: "",
  sellerPrice: 5_100_000n,
  bridgeFee: 100_000n,
  total: 5_200_000n,
};

test("budget link: the item rides along, signed, and the budget request still verifies", () => {
  const params = encodePurchaseItem(encodeBudgetRequest(budgetRequest(), agent), ITEM, agent);
  const link = new URLSearchParams(params.toString());
  assert.equal(decodeBudgetRequest(link, NOW).verified, true);
  const back = decodePurchaseItem(link);
  assert.equal(back.verified, true);
  assert.deepEqual(back.item, ITEM);
  // A plain budget link carries no item, and says so without complaint.
  assert.deepEqual(decodePurchaseItem(encodeBudgetRequest(budgetRequest(), agent)), { item: null, verified: false, problems: [] });
});

test("budget link: an edited item, or one moved to another request, does not verify", () => {
  const params = encodePurchaseItem(encodeBudgetRequest(budgetRequest(), agent), ITEM, agent);
  const cheaper = new URLSearchParams(params);
  cheaper.set("in", "Something else entirely");
  assert.match(decodePurchaseItem(cheaper).problems.join(), /signature/);
  const repriced = new URLSearchParams(params);
  repriced.set("isp", "100");
  repriced.set("it", "100100");
  assert.equal(decodePurchaseItem(repriced).verified, false);

  // The same description glued onto a different (larger) budget request.
  const other = encodeBudgetRequest(budgetRequest({ limit: 900_000_000n }), agent);
  for (const k of ["iv", "is", "ip", "in", "id", "ic", "ir", "isp", "ibf", "it", "isig"]) other.set(k, params.get(k)!);
  assert.equal(decodeBudgetRequest(other, NOW).verified, true);
  assert.match(decodePurchaseItem(other).problems.join(), /signature/);
});

test("budget link: an item that costs more than the budget, or does not add up, is not encoded", () => {
  const small = encodeBudgetRequest(budgetRequest({ limit: 1_000_000n }), agent);
  assert.throws(() => encodePurchaseItem(small, ITEM, agent), /less than the item costs/);
  const req = encodeBudgetRequest(budgetRequest(), agent);
  assert.throws(() => encodePurchaseItem(req, { ...ITEM, total: 1n }, agent), /not the seller's price plus/);
  assert.throws(() => encodePurchaseItem(req, { ...ITEM, name: "two\nlines" }, agent), /line break/);
  assert.throws(() => encodePurchaseItem(req, ITEM, Keypair.random()), /not the request's agent/);
});

// ---- buying ----------------------------------------------------------------------------

const TREASURY_TOKEN = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const HUB = BRIDGE_PAYEE_HINT;

const details = (over: Partial<SellerDetails> = {}): SellerDetails => ({ ...detailsFromText(DETAILS), ...over });
const invoice = (over: Partial<SellerInvoice> = {}): SellerInvoice => ({
  id: "inv-1",
  accessToken: TOKEN,
  address: SELLER_ADDRESS,
  token: BASE_USDC,
  units: 520_000n,
  expiresAt: NOW + 3600,
  item: "Amazon.tr Turkey 25 TRY",
  ...over,
});
const UNPAID: SellerInvoiceStatus = { invoiceStatus: "unpaid", deliveryStatus: "not_delivered", orders: [], checkoutUrl: null };
const DELIVERED_STATUS = statusFromText(DELIVERED, TOKEN);
const TOPPED_UP: SellerInvoiceStatus = {
  invoiceStatus: "complete",
  deliveryStatus: "all_delivered",
  orders: [{ status: "delivered", name: "Vodafone Turkey 250 TRY", redemption: null }],
  checkoutUrl: `https://www.bitrefill.com/checkout/inv-1#${TOKEN}`,
};

/** A seller whose `readInvoice` walks through `statuses`, staying on the last. */
function fakeSeller(o: { details?: SellerDetails; invoice?: SellerInvoice; statuses?: SellerInvoiceStatus[] } = {}) {
  const calls = { details: 0, invoices: [] as Array<Record<string, unknown>>, reads: 0 };
  const statuses = [...(o.statuses ?? [DELIVERED_STATUS])];
  const seller: Seller = {
    search: async () => productsFromSearch(SEARCH),
    details: async () => (calls.details++, o.details ?? details()),
    createInvoice: async (a) => (calls.invoices.push(a), o.invoice ?? invoice()),
    readInvoice: async () => (calls.reads++, statuses.length > 1 ? statuses.shift()! : statuses[0]),
  };
  return { seller, calls };
}

/** A bridge that charges one cent, and whose `read` walks through `reads`. */
function fakeBridge(o: { made?: (a: { receiver: string; units: bigint; orderId: string }) => BridgeOrder; existing?: BridgeOrder | null; reads?: BridgeOrder[] } = {}) {
  const calls = { quotes: [] as bigint[], created: [] as Array<{ receiver: string; units: bigint; orderId: string }>, lookups: [] as string[], reads: 0 };
  const reads = [...(o.reads ?? [bridgeOrder({ top: { status: "payment_payout_completed" }, source: { txHash: "ab".repeat(32) }, destination: { txHash: "0xpayout" } })])];
  const bridge: Bridge = {
    quote: async (units) => (calls.quotes.push(units), { sourceAmount: units * 10n + 100_000n, destinationUnits: units }),
    create: async (a) => {
      calls.created.push(a);
      return o.made
        ? o.made(a)
        : bridgeOrder({
            top: { orderId: a.orderId },
            source: { amount: `${unitsToDecimal(a.units + 10_000n)}` },
            destination: { receiverAddress: a.receiver, amount: unitsToDecimal(a.units) },
          });
    },
    lookup: async (id) => (calls.lookups.push(id), o.existing ?? null),
    read: async () => (calls.reads++, reads.length > 1 ? reads.shift()! : reads[0]),
  };
  return { bridge, calls };
}

function readClient(over: Record<string, unknown> = {}) {
  const r = (v: unknown) => Promise.resolve({ result: v });
  return {
    get_config: () => r({ admin: "GADMIN", agent: "GROOT", token: TREASURY_TOKEN, daily_limit: 1_000_000_000n, per_task_limit: 100_000_000n }),
    balance: () => r(5_000_000_000n),
    day_spent: () => r(0n),
    locked: () => r(0n),
    get_reputation_policy: () => r(undefined),
    is_paused: () => r(false),
    get_session: () => r({ agent: agent.publicKey(), valid_until: BigInt(NOW + 3600), limit: 500_000_000n, spent: 0n }),
    is_payee: ({ payee }: { payee: string }) => r(payee === HUB),
    ...over,
  } as never;
}

/** A v4 treasury whose Leash is a task budget naming `payees`. */
const taskBudget = (payees: string[]) => ({
  this_month: () => Promise.resolve({ result: 202612 }),
  monthly_limit: () => Promise.resolve({ result: 0n }),
  month_spent: () => Promise.resolve({ result: 0n }),
  deposit_cap: () => Promise.resolve({ result: 0n }),
  session_payees: () => Promise.resolve({ result: payees }),
});

function ctx(over: Partial<ServerContext> = {}): ServerContext {
  return {
    net: { ...NETWORKS.pubnet, rpcUrl: "https://rpc.invalid" },
    treasuryId: TREASURY,
    credential: { version: 1, network: "pubnet", treasuryId: TREASURY, agentPublicKey: agent.publicKey(), agentSecret: agent.secret(), createdAt: "x" },
    cache: memoryCache(),
    exceptions: memoryExceptionStore(),
    purchases: memoryPurchaseLog(),
    orders: memoryItemOrderStore(),
    purchase: { bridgeKey: "a-made-up-key", bridgeAppId: "wallet_abc", receiptEmail: "owner@example.com", maxPurchase: 100_000_000n, guestFile: "unused" },
    now: () => NOW,
    ...over,
  };
}

const PAID_HASH = "cd".repeat(32);

/** The payment step. It notes what the purchase record said at the moment of sending. */
function payer_(c: ServerContext, results: MemoPaymentResult[] = [{ outcome: "paid", txHash: PAID_HASH, ledger: 66050563 }]) {
  const calls: MemoPaymentArgs[] = [];
  const onDisk: Array<Pick<ItemOrder, "state" | "payment">> = [];
  const pay: NonNullable<PurchaseDeps["pay"]> = async (a, onSigned) => {
    calls.push(a);
    onSigned(PAID_HASH, NOW + 60);
    const record = c.orders!.load(TREASURY).at(-1)!;
    onDisk.push({ state: record.state, payment: record.payment });
    return results.length > 1 ? results.shift()! : results[0];
  };
  return { pay, calls, onDisk };
}

function setup(o: { ctx?: Partial<ServerContext>; seller?: Parameters<typeof fakeSeller>[0]; bridge?: Parameters<typeof fakeBridge>[0]; pay?: MemoPaymentResult[]; client?: Record<string, unknown>; float?: bigint; asset?: Asset | null } = {}) {
  const c = ctx(o.ctx);
  const s = fakeSeller(o.seller);
  const b = fakeBridge(o.bridge);
  const p = payer_(c, o.pay);
  let n = 0;
  const deps: PurchaseDeps = {
    seller: s.seller,
    bridge: b.bridge,
    readClient: readClient(o.client),
    floatBalance: async () => o.float ?? 10_000_000n,
    tokenAsset: async () => (o.asset === undefined ? USDC : o.asset),
    pay: p.pay,
    settle: async () => ({ outcome: "pending" }),
    sleep: async () => {},
    newId: () => `ptest000${++n}`,
  };
  return { c, s, b, p, deps, orders: () => c.orders!.load(TREASURY) };
}

const BUY = { productId: "amazon-turkey", denomination: "25", maxTotal: 5_500_000n };

test("quote: the seller's price, the bridge's fee, the total and the budget — and nothing created", async () => {
  const t = setup();
  const q = await quoteItem(t.c, { productId: "amazon-turkey", denomination: "25" }, t.deps);
  assert.equal(q.sellerPrice, 5_100_000n);
  assert.equal(q.bridgeFee, 100_000n);
  assert.equal(q.total, 5_200_000n);
  // listed 0.51 + the two-cent allowance + the bridge's cent
  assert.equal(q.budget, 5_400_000n);
  assert.equal(q.bridgePayee, HUB);
  assert.deepEqual(t.b.calls.quotes, [510_000n, 530_000n]);
  assert.equal(t.s.calls.invoices.length, 0);
  assert.equal(t.b.calls.created.length, 0);
  assert.equal(priceAllowance(10_000_000n), 300_000n, "3% once that is more than two cents");
});

test("quote: an unknown denomination is answered with the ones the seller lists", async () => {
  const t = setup();
  await assert.rejects(quoteItem(t.c, { productId: "amazon-turkey", denomination: "30" }, t.deps), /the seller lists: 100 TRY, 50 TRY, 25 TRY/);
  const gone = setup({ seller: { details: details({ inStock: false }) } });
  await assert.rejects(quoteItem(gone.c, { productId: "amazon-turkey", denomination: "25" }, gone.deps), /out of stock/);
  const other = setup({ seller: { details: details({ acceptsUsdcOnBase: false }) } });
  await assert.rejects(quoteItem(other.c, { productId: "amazon-turkey", denomination: "25" }, other.deps), /USDC on Base/);
});

test("without the bridge's key the purchase tools say what is missing, and say it plainly", async () => {
  const c = ctx({ purchase: { bridgeKey: null, bridgeAppId: null, receiptEmail: null, maxPurchase: 1n, guestFile: "unused" } });
  assert.equal(purchaseSetupProblem(c, false), BRIDGE_NOT_CONFIGURED);
  await assert.rejects(quoteItem(c, { productId: "amazon-turkey", denomination: "25" }, { seller: fakeSeller().seller }), /ROZO_API_KEY and ROZO_APP_ID/);
  const noMail = ctx({ purchase: { bridgeKey: "k", bridgeAppId: "a", receiptEmail: null, maxPurchase: 1n, guestFile: "unused" } });
  assert.equal(purchaseSetupProblem(noMail, false), null);
  assert.equal(purchaseSetupProblem(noMail, true), EMAIL_NOT_CONFIGURED);
  const t = setup({ ctx: { purchase: noMail.purchase } });
  await assert.rejects(buyItem(t.c, BUY, t.deps), /EUNOMIA_RECEIPT_EMAIL/);
  assert.equal(t.s.calls.invoices.length, 0);
});

test("buy: invoice, one bridge order for exactly that invoice, one payment with the memo, the code", async () => {
  const t = setup();
  const r = await buyItem(t.c, BUY, t.deps);
  assert.equal(r.stage, "delivered");
  assert.equal(r.paid, true);
  assert.deepEqual(r.delivery?.codes, [{ pin: "ABCD-EFGHIJ-KLMN", expirationTime: "2036-12-17T20:59:59.000Z" }]);
  assert.match(r.nextStep ?? "", /sweep_float/);

  // The seller was asked with the operator's address, not one the model could supply.
  assert.deepEqual(t.s.calls.invoices, [{ productId: "amazon-turkey", value: "25", email: "owner@example.com" }]);
  // The bridge was told the invoice's address and amount, under our own reference.
  assert.deepEqual(t.b.calls.created, [{ receiver: SELLER_ADDRESS, units: 520_000n, orderId: "ptest0001" }]);
  // One payment: to the bridge's address, for the order's amount, with the order's memo.
  assert.equal(t.p.calls.length, 1);
  assert.equal(t.p.calls[0].destination, HUB);
  assert.equal(t.p.calls[0].amount, 5_300_000n);
  assert.equal(t.p.calls[0].memo, "73764049");
  assert.ok(t.p.calls[0].asset.equals(USDC));
  // The record said "paying", with the hash, before the network was asked.
  assert.deepEqual(t.p.onDisk, [{ state: "paying", payment: { txHash: PAID_HASH, validUntil: NOW + 60 } }]);

  const [order] = t.orders();
  assert.equal(order.state, "delivered");
  assert.equal(order.payment?.txHash, PAID_HASH);
  // float_status sees it beside what call_service bought.
  assert.deepEqual(t.c.purchases!.load(TREASURY).map((p) => [p.service, p.amount, p.payTo, p.txHash]), [["bitrefill:amazon-turkey", "5300000", HUB, PAID_HASH]]);
});

test("buy: what the model reads never contains the order's access token", async () => {
  const t = setup({ seller: { statuses: [UNPAID] }, bridge: { reads: [bridgeOrder({ top: { status: "payment_payin_completed" } })] } });
  const r = await buyItem(t.c, { ...BUY, waitSeconds: 0 }, t.deps);
  assert.equal(r.stage, "bridge_paid_in");
  const wire = JSON.stringify(serializeReport(r, "pubnet"));
  assert.ok(!wire.includes(TOKEN));
  assert.doesNotThrow(() => JSON.parse(wire));
  assert.match(wire, /"total":"0.53"/);
  assert.match(wire, /"bridgeFee":"0.01"/);
  // Delivered, the owner's link (which opens the order) is there, and only then.
  const done = serializeReport(await checkPurchase(t.c, {}, { ...t.deps, seller: fakeSeller().seller }), "pubnet");
  assert.equal(done.stage, "delivered");
  assert.ok(String(done.ownerLink).endsWith(TOKEN));
});

test("buy: refused before anything is created when the float may not be spent", async () => {
  for (const [client, re] of [
    [{ is_paused: () => Promise.resolve({ result: true }) }, /paused/],
    [{ get_session: () => Promise.resolve({ result: undefined }) }, /no Leash or task budget/],
  ] as const) {
    const t = setup({ client });
    const r = await buyItem(t.c, BUY, t.deps);
    assert.equal(r.stage, "refused");
    assert.match(r.problems!.join(), re);
    assert.equal(t.s.calls.invoices.length + t.b.calls.created.length + t.p.calls.length, 0);
    assert.equal(t.orders().length, 0);
  }
});

test("buy: only Circle's USDC is spent", async () => {
  for (const asset of [Asset.native(), new Asset("USDC", Keypair.random().publicKey()), null]) {
    const t = setup({ asset });
    const r = await buyItem(t.c, BUY, t.deps);
    assert.match(r.problems!.join(), /Circle's USDC/);
    assert.equal(t.s.calls.invoices.length, 0);
  }
});

test("buy: the listed price is held to every limit before an invoice exists", async () => {
  const cases: Array<[Parameters<typeof setup>[0], Partial<typeof BUY>, RegExp, RegExp]> = [
    [{}, { maxTotal: 5_000_000n }, /above maxTotal/, /raise maxTotal/],
    [{ ctx: { purchase: { ...ctx().purchase!, maxPurchase: 1_000_000n } } }, {}, /per-purchase ceiling/, /only the operator/],
    [{ client: { get_config: () => Promise.resolve({ result: { admin: "GADMIN", agent: "GROOT", token: TREASURY_TOKEN, daily_limit: 1_000_000_000n, per_task_limit: 1_000_000n } }) } }, {}, /per-payment cap/, /cannot be made/],
    [{ float: 1_000_000n }, {}, /fund_float first/, /fund_float what is missing/],
  ];
  for (const [o, args, problem, step] of cases) {
    const t = setup(o);
    const r = await buyItem(t.c, { ...BUY, ...args }, t.deps);
    assert.equal(r.stage, "refused");
    assert.match(r.problems!.join(), problem);
    assert.match(r.nextStep ?? "", step);
    assert.equal(t.s.calls.invoices.length + t.b.calls.created.length + t.p.calls.length, 0);
  }
});

test("buy: a top-up needs its recipient, and a code takes none", async () => {
  const topUp = { seller: { details: details({ id: "vodafone-turkey", name: "Vodafone Turkey", recipientType: "phone_number" }), statuses: [TOPPED_UP] } };
  const missing = setup(topUp);
  assert.match((await buyItem(missing.c, BUY, missing.deps)).problems!.join(), /needs the phone number it goes to/);
  assert.equal(missing.s.calls.invoices.length, 0);

  const t = setup(topUp);
  const r = await buyItem(t.c, { ...BUY, recipient: "+905550000000" }, t.deps);
  assert.equal(r.stage, "delivered");
  assert.deepEqual(r.delivery?.codes, []);
  assert.match(r.message, /top-up done/);
  assert.equal(t.s.calls.invoices[0].recipient, "+905550000000");

  const code = setup();
  assert.match((await buyItem(code.c, { ...BUY, recipient: "+905550000000" }, code.deps)).problems!.join(), /takes no recipient/);
});

test("buy: a bridge address the treasury does not approve is refused by name, with nothing paid", async () => {
  const stranger = Keypair.random().publicKey();
  const t = setup({ bridge: { made: (a) => bridgeOrder({ top: { orderId: a.orderId }, source: { receiverAddress: stranger } }) } });
  const r = await buyItem(t.c, BUY, t.deps);
  assert.equal(r.stage, "refused");
  assert.match(r.problems!.join(), new RegExp(`${stranger}.*not a payee the treasury approves`));
  assert.match(r.nextStep ?? "", /approves it as a payee/);
  assert.equal(t.p.calls.length, 0);
  assert.equal(t.orders()[0].state, "ordered", "still open: the owner can approve the payee");

  const outside = setup({ client: taskBudget([agent.publicKey()]) });
  const o = await buyItem(outside.c, BUY, outside.deps);
  assert.match(o.problems!.join(), /outside the task budget/);
  assert.equal(outside.p.calls.length, 0);

  const inside = setup({ client: taskBudget([agent.publicKey(), HUB]) });
  assert.equal((await buyItem(inside.c, BUY, inside.deps)).stage, "delivered");
});

test("buy: an order that is not what the invoice asked for is never paid", async () => {
  const wrong: Array<[Parameters<typeof bridgeOrder>[0], RegExp]> = [
    [{ destination: { receiverAddress: "0x000000000000000000000000000000000000dEaD" } }, /not the seller's/],
    [{ destination: { amount: "0.510000" } }, /amount that is not the seller's/],
    [{ source: { receiverMemo: null } }, /no memo/],
    [{ source: { tokenAddress: "XLM:native" } }, /Circle's USDC/],
    [{ top: { status: "payment_payin_completed" } }, /already/],
  ];
  for (const [over, re] of wrong) {
    const t = setup({ bridge: { made: () => bridgeOrder(over) } });
    const r = await buyItem(t.c, BUY, t.deps);
    assert.equal(r.stage, "refused");
    assert.match(r.problems!.join(" | "), re);
    assert.equal(t.p.calls.length, 0);
    assert.equal(t.orders()[0].state, "failed");
    assert.match(t.orders()[0].ended ?? "", /not what the seller's invoice asked for/);
  }
});

test("buy: an invoice in the wrong token is refused", async () => {
  const t = setup({ seller: { invoice: invoice({ token: "0xdAC17F958D2ee523a2206206994597C13D831ec7" }) } });
  const r = await buyItem(t.c, BUY, t.deps);
  assert.match(r.problems!.join(), /not USDC on Base/);
  assert.equal(t.b.calls.created.length + t.p.calls.length, 0);
});

test("buy: an invoice above maxTotal is refused, and the same purchase is resumed at a higher one", async () => {
  // Listed at 0.51 (fits), invoiced at 0.52, 0.53 with the bridge: one cent over.
  const t = setup();
  const first = await buyItem(t.c, { ...BUY, maxTotal: 5_200_000n }, t.deps);
  assert.equal(first.stage, "refused");
  assert.match(first.problems!.join(), /the purchase \(5300000 stroops\) is above maxTotal 5200000/);
  assert.equal(t.p.calls.length, 0);
  assert.equal(first.total, 5_300_000n);

  const second = await buyItem(t.c, BUY, t.deps);
  assert.equal(second.stage, "delivered");
  assert.equal(second.purchaseId, first.purchaseId);
  assert.equal(t.s.calls.invoices.length, 1, "no second invoice");
  assert.equal(t.b.calls.created.length, 1, "no second bridge order");
  assert.equal(t.p.calls.length, 1);
});

test("buy: a refused fee bid is 'not sent' — nothing left the float, and the retry pays once", async () => {
  const t = setup({ pay: [{ outcome: "not_sent", reason: "the network refused every fee bid up to 1000000 stroops (txInsufficientFee)" }, { outcome: "paid", txHash: PAID_HASH, ledger: 9 }] });
  const first = await buyItem(t.c, BUY, t.deps);
  assert.equal(first.stage, "not_sent");
  assert.equal(first.paid, false);
  assert.match(first.message, /Nothing was sent/);
  assert.equal(first.txHash, undefined);
  assert.equal(t.orders()[0].state, "ordered");
  assert.equal(t.orders()[0].payment, undefined);
  assert.equal(t.c.purchases!.load(TREASURY).length, 0);

  const second = await buyItem(t.c, BUY, t.deps);
  assert.equal(second.stage, "delivered");
  assert.equal(t.s.calls.invoices.length, 1);
  assert.equal(t.b.calls.created.length, 1);
  assert.equal(t.p.calls.length, 2);
  assert.equal(t.orders().length, 1);
});

test("buy: a payment the ledger refused cost a fee and nothing else", async () => {
  const t = setup({ pay: [{ outcome: "failed", txHash: PAID_HASH, ledger: 9 }] });
  const r = await buyItem(t.c, BUY, t.deps);
  assert.equal(r.stage, "payment_failed");
  assert.equal(r.paid, false);
  assert.equal(t.orders()[0].state, "ordered");
});

const seeded = (over: Partial<ItemOrder> = {}): ItemOrder => ({
  id: "pseed",
  key: "amazon-turkey|25|",
  at: NOW - 60,
  state: "ordered",
  item: { seller: "Bitrefill", productId: "amazon-turkey", name: "Amazon.tr Turkey", denomination: "25", currency: "TRY", recipient: null },
  invoice: { id: "inv-1", accessToken: TOKEN, address: SELLER_ADDRESS, units: "520000", expiresAt: NOW + 3000 },
  bridge: { id: "bridge-1", receiver: HUB, memo: "73764049", sourceAmount: "5300000", expiresAt: NOW + 3000 },
  ...over,
});

test("resume: a process that died after writing the purchase down pays for that purchase", async () => {
  const t = setup();
  t.c.orders!.put(TREASURY, seeded());
  const r = await buyItem(t.c, BUY, t.deps);
  assert.equal(r.stage, "delivered");
  assert.equal(r.purchaseId, "pseed");
  assert.equal(t.s.calls.details + t.s.calls.invoices.length + t.b.calls.created.length, 0, "nothing was created again");
  assert.equal(t.p.calls.length, 1);
  assert.equal(t.p.calls[0].memo, "73764049");
});

test("resume: an invoice without its bridge order finds the order made under our reference", async () => {
  const found = setup({ bridge: { existing: bridgeOrder({ top: { orderId: "pseed" } }) } });
  found.c.orders!.put(TREASURY, seeded({ state: "invoiced", bridge: undefined }));
  assert.equal((await buyItem(found.c, BUY, found.deps)).stage, "delivered");
  assert.deepEqual(found.b.calls.lookups, ["pseed"]);
  assert.equal(found.b.calls.created.length, 0);

  const none = setup();
  none.c.orders!.put(TREASURY, seeded({ state: "invoiced", bridge: undefined }));
  assert.equal((await buyItem(none.c, BUY, none.deps)).stage, "delivered");
  assert.deepEqual(none.b.calls.created, [{ receiver: SELLER_ADDRESS, units: 520_000n, orderId: "pseed" }]);
  assert.equal(none.s.calls.invoices.length, 0);
});

test("resume: while a payment's fate is unknown, nothing more is signed", async () => {
  const paying = seeded({ state: "paying", payment: { txHash: PAID_HASH, validUntil: NOW + 60 } });
  const waiting = setup({ bridge: { reads: [bridgeOrder()] } });
  waiting.c.orders!.put(TREASURY, paying);
  const r = await buyItem(waiting.c, BUY, waiting.deps);
  assert.equal(r.stage, "submitted");
  assert.equal(waiting.p.calls.length, 0);
  assert.equal(waiting.orders()[0].state, "paying");
  assert.equal((await checkPurchase(waiting.c, {}, waiting.deps)).stage, "submitted");
});

test("resume: an unknown payment the ledger has is paid — it is followed, never repeated", async () => {
  const t = setup();
  t.c.orders!.put(TREASURY, seeded({ state: "paying", payment: { txHash: PAID_HASH, validUntil: NOW + 60 } }));
  const r = await buyItem(t.c, BUY, { ...t.deps, bridge: fakeBridge({ reads: [bridgeOrder(), bridgeOrder({ top: { status: "payment_payout_completed" } })] }).bridge, settle: async () => ({ outcome: "paid", ledger: 5 }) });
  assert.equal(r.stage, "delivered");
  assert.equal(t.p.calls.length, 0);
  assert.equal(t.orders()[0].payment?.ledger, 5);
});

test("resume: the bridge having the money settles it, whatever the ledger lookup says", async () => {
  const t = setup({ bridge: { reads: [bridgeOrder({ top: { status: "payment_payin_completed" }, source: { txHash: "ee".repeat(32) } })] }, seller: { statuses: [UNPAID] } });
  t.c.orders!.put(TREASURY, seeded({ state: "paying", payment: { txHash: PAID_HASH, validUntil: NOW - 4000 } }));
  const r = await buyItem(t.c, { ...BUY, waitSeconds: 0 }, { ...t.deps, settle: async () => ({ outcome: "never" }) });
  assert.equal(r.stage, "bridge_paid_in");
  assert.equal(r.paid, true);
  assert.equal(t.p.calls.length, 0);
});

test("resume: a signed payment that can no longer be included is paid for again, once", async () => {
  const t = setup({ bridge: { reads: [bridgeOrder(), bridgeOrder({ top: { status: "payment_payout_completed" } })] } });
  t.c.orders!.put(TREASURY, seeded({ state: "paying", payment: { txHash: "11".repeat(32), validUntil: NOW - 600 } }));
  const r = await buyItem(t.c, BUY, { ...t.deps, settle: async () => ({ outcome: "never" }) });
  assert.equal(r.stage, "delivered");
  assert.equal(t.p.calls.length, 1);
  assert.equal(t.s.calls.invoices.length + t.b.calls.created.length, 0);
  assert.equal(t.orders()[0].payment?.txHash, PAID_HASH);
});

test("never twice: a paid purchase asked for again is only followed", async () => {
  const t = setup({ seller: { statuses: [UNPAID, UNPAID, DELIVERED_STATUS] }, bridge: { reads: [bridgeOrder({ top: { status: "payment_payin_completed" } })] } });
  const first = await buyItem(t.c, { ...BUY, waitSeconds: 0 }, t.deps);
  assert.equal(first.stage, "bridge_paid_in");
  assert.match(first.nextStep ?? "", /do not buy it again/);
  const again = await buyItem(t.c, { ...BUY, waitSeconds: 0 }, t.deps);
  assert.equal(again.purchaseId, first.purchaseId);
  assert.equal(t.p.calls.length, 1);
  assert.equal(t.s.calls.invoices.length, 1);
  const done = await buyItem(t.c, { ...BUY, waitSeconds: 0 }, t.deps);
  assert.equal(done.stage, "delivered");
  assert.equal(t.p.calls.length, 1);
  // Delivered, and asked for yet again — the answer that got lost, retried. It is answered
  // with the purchase that was made, code and all, and nothing is bought.
  const retried = await buyItem(t.c, BUY, t.deps);
  assert.equal(retried.purchaseId, first.purchaseId);
  assert.equal(retried.stage, "delivered");
  assert.match(retried.note ?? "", /already paid for at .* not a new one/);
  assert.equal(retried.delivery?.codes.length, 1);
  assert.equal(t.p.calls.length, 1);
  assert.equal(t.s.calls.invoices.length, 1);
  // The owner really wants a second one: said so, it is a new purchase.
  const next = await buyItem(t.c, { ...BUY, another: true }, t.deps);
  assert.notEqual(next.purchaseId, first.purchaseId);
  assert.equal(next.note, undefined);
  assert.equal(t.p.calls.length, 2);
  assert.equal(t.orders().length, 2);
  // A day later the same request is a new purchase without being told so.
  const LATER = NOW + 2 * 86_400;
  const tomorrow = await buyItem({ ...t.c, now: () => LATER }, BUY, {
    ...t.deps,
    readClient: readClient({ get_session: () => Promise.resolve({ result: { agent: agent.publicKey(), valid_until: BigInt(LATER + 3600), limit: 500_000_000n, spent: 0n } }) }),
    seller: fakeSeller({ invoice: invoice({ id: "inv-3", expiresAt: LATER + 3600 }) }).seller,
    bridge: fakeBridge({ made: (a) => bridgeOrder({ top: { orderId: a.orderId, expiresAt: LATER + 3600 } }) }).bridge,
  });
  assert.equal(tomorrow.note, undefined);
  assert.equal(tomorrow.stage, "delivered");
  assert.equal(t.p.calls.length, 3);
});

test("never twice: the same purchase asked for twice at once is paid for once", async () => {
  const t = setup();
  const [a, b] = await Promise.all([buyItem(t.c, BUY, t.deps), buyItem(t.c, { ...BUY, waitSeconds: 0 }, t.deps)]);
  assert.equal(a.stage, "delivered");
  // The second waited for the first, found its purchase delivered, and answered with it.
  assert.equal(b.purchaseId, a.purchaseId);
  assert.equal(b.stage, "delivered");
  assert.equal(t.p.calls.length, 1);
  assert.equal(t.s.calls.invoices.length, 1);
  assert.equal(t.b.calls.created.length, 1);
  assert.equal(t.orders().length, 1);

  // While the first is still on its way, the second pays nothing either.
  const slow = setup({ seller: { statuses: [UNPAID] }, bridge: { reads: [bridgeOrder({ top: { status: "payment_payin_completed" } })] } });
  const [c, d] = await Promise.all([buyItem(slow.c, { ...BUY, waitSeconds: 0 }, slow.deps), buyItem(slow.c, { ...BUY, waitSeconds: 0 }, slow.deps)]);
  assert.equal(c.purchaseId, d.purchaseId);
  assert.equal(slow.p.calls.length, 1);
  assert.equal(slow.s.calls.invoices.length, 1);
});

test("expiry: an unpaid purchase that ran out of time is closed, and a fresh one made", async () => {
  const t = setup();
  t.c.orders!.put(TREASURY, seeded({ invoice: { ...seeded().invoice!, expiresAt: NOW + 100 } }));
  const r = await buyItem(t.c, BUY, t.deps);
  assert.equal(r.stage, "delivered");
  assert.notEqual(r.purchaseId, "pseed");
  const [old, fresh] = t.orders();
  assert.equal(old.state, "expired");
  assert.equal(fresh.state, "delivered");
  assert.equal(t.s.calls.invoices.length, 1);
  assert.equal(t.p.calls.length, 1);

  const idle = setup();
  idle.c.orders!.put(TREASURY, seeded({ bridge: { ...seeded().bridge!, expiresAt: NOW - 5 } }));
  const c = await checkPurchase(idle.c, { purchaseId: "pseed" }, idle.deps);
  assert.equal(c.stage, "expired");
  assert.equal(c.paid, false);
  assert.match(c.message, /Nothing left the float/);
});

test("follow: on its way is reported as such, with the bridge's and the seller's own words", async () => {
  const t = setup({ seller: { statuses: [{ ...UNPAID, invoiceStatus: "payment_confirmed" }] } });
  const r = await buyItem(t.c, { ...BUY, waitSeconds: 20 }, t.deps);
  assert.equal(r.stage, "seller_confirmed");
  assert.deepEqual(r.bridge, { id: "d2e5af8d-1caf-44ac-a332-09f311d40c4c", status: "payment_payout_completed", payoutTx: "0xpayout" });
  assert.deepEqual(r.seller, { invoiceId: "inv-1", status: "payment_confirmed", delivery: "not_delivered" });
  assert.equal(t.s.calls.reads, 3, "asked at the start, then every ten seconds, for twenty");
  assert.equal(r.delivery, undefined);
});

test("follow: a refund at the bridge or a refusal at the seller is a failed purchase, handed to the owner", async () => {
  const refunded = setup({ seller: { statuses: [UNPAID] }, bridge: { reads: [bridgeOrder({ top: { status: "payment_refunded", refundStatus: "completed" } })] } });
  const a = await buyItem(refunded.c, BUY, refunded.deps);
  assert.equal(a.stage, "failed");
  assert.equal(a.paid, true);
  assert.match(a.message, /the bridge reports the order as payment_refunded \(refund: completed\)/);
  assert.equal(refunded.orders()[0].state, "failed");

  const denied = setup({ seller: { statuses: [{ invoiceStatus: "denied", deliveryStatus: "not_delivered", orders: [], checkoutUrl: `https://www.bitrefill.com/checkout/inv-1#${TOKEN}` }] } });
  const b = await buyItem(denied.c, BUY, denied.deps);
  assert.equal(b.stage, "failed");
  assert.ok(b.ownerLink?.endsWith(TOKEN));
  assert.match(b.nextStep ?? "", /tell the owner/);
  // It is not paid for again: asked for once more, a new purchase starts from nothing…
  assert.equal(denied.p.calls.length, 1);
  // …and the failed one is still readable, and counts if the seller delivers after all.
  const late = await checkPurchase(denied.c, { purchaseId: b.purchaseId! }, { ...denied.deps, seller: fakeSeller().seller });
  assert.equal(late.stage, "delivered");
});

test("follow: paid and silent past both clocks is failed, not waited on for ever", async () => {
  const t = setup({ seller: { statuses: [UNPAID] }, bridge: { reads: [bridgeOrder({ top: { status: "payment_payin_completed" } })] } });
  t.c.orders!.put(TREASURY, seeded({ state: "paid", payment: { txHash: PAID_HASH, validUntil: 0, ledger: 5 }, invoice: { ...seeded().invoice!, expiresAt: NOW - 700 }, bridge: { ...seeded().bridge!, expiresAt: NOW - 700 } }));
  const r = await checkPurchase(t.c, {}, t.deps);
  assert.equal(r.stage, "failed");
  assert.match(r.message, /neither delivered nor refused before its time ran out/);
});

test("follow: with nobody to ask, a paid purchase is still reported as paid", async () => {
  const t = setup();
  t.c.orders!.put(TREASURY, seeded({ state: "paid", payment: { txHash: PAID_HASH, validUntil: 0, ledger: 5 } }));
  const down = { ...t.deps, seller: { ...t.s.seller, readInvoice: async () => Promise.reject(new Error("down")) }, bridge: { ...t.b.bridge, read: async () => Promise.reject(new Error("down")) } };
  const r = await checkPurchase(t.c, {}, down);
  assert.equal(r.stage, "paid");
  assert.equal(r.paid, true);
  assert.match(r.message, /could be reached/);
  assert.equal(t.orders()[0].state, "paid");
});

test("check: nothing recorded is said plainly", async () => {
  const t = setup();
  await assert.rejects(checkPurchase(t.c, {}, t.deps), /no purchase is recorded/);
  await assert.rejects(checkPurchase(t.c, { purchaseId: "pnone" }, t.deps), /no purchase pnone/);
});

// ---- the tools, as a client sees them --------------------------------------------------

test("tools: the five purchase tools are served, and say what is missing instead of failing oddly", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { createServer } = await import("./server.js");
  // A server as a fresh install starts: a treasury and a key, nothing set up for buying.
  const bare = ctx({ purchase: purchaseConfigFromEnv({}, "unused") });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(bare).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);

  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["find_items", "quote_item", "request_item_budget", "buy_item", "check_purchase"]) assert.ok(names.includes(n), n);
  // …beside everything that was there before.
  for (const n of ["check_budget", "pay", "check_hold", "fund_float", "call_service", "sweep_float", "request_budget"]) assert.ok(names.includes(n), n);

  const text = (r: unknown) => ((r as { content: Array<{ text?: string }> }).content[0]?.text ?? "");
  for (const [name, args] of [
    ["quote_item", { productId: "amazon-turkey", denomination: "25" }],
    ["request_item_budget", { productId: "amazon-turkey", denomination: "25" }],
    ["buy_item", { productId: "amazon-turkey", denomination: "25", maxTotal: "0.55" }],
    ["check_purchase", {}],
  ] as const) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(r.isError, true, name);
    assert.match(text(r), /ROZO_API_KEY and ROZO_APP_ID/, name);
  }
  await client.close();
});

// ---- configuration and the record on disk ----------------------------------------------

test("config: the ceiling and the receipt address come from the environment, and typos stop the server", () => {
  const cfg = purchaseConfigFromEnv({ ROZO_API_KEY: " k ", ROZO_APP_ID: "wallet_abc", EUNOMIA_RECEIPT_EMAIL: "owner@example.com", EUNOMIA_MAX_PURCHASE: "2.5" }, "g.json");
  assert.deepEqual(cfg, { bridgeKey: "k", bridgeAppId: "wallet_abc", receiptEmail: "owner@example.com", maxPurchase: 25_000_000n, guestFile: "g.json" });
  const bare = purchaseConfigFromEnv({}, "g.json");
  assert.equal(bare.bridgeKey, null);
  assert.equal(bare.maxPurchase, 100_000_000n);
  assert.throws(() => purchaseConfigFromEnv({ EUNOMIA_MAX_PURCHASE: "ten" }, "g"), /not an amount/);
  assert.throws(() => purchaseConfigFromEnv({ EUNOMIA_MAX_PURCHASE: "0" }, "g"), /above zero/);
  assert.throws(() => purchaseConfigFromEnv({ EUNOMIA_RECEIPT_EMAIL: "not an address" }, "g"), /not an e-mail/);
});

test("the owner's sentence fits the request, however long the product's name", async () => {
  const t = setup();
  const q = await quoteItem(t.c, { productId: "amazon-turkey", denomination: "25" }, t.deps);
  assert.equal(purchaseTask(q, null), "Buy Amazon.tr Turkey 25 TRY from Bitrefill — 0.52 USDC with the bridge fee");
  const long = purchaseTask({ ...q, item: { ...q.item, name: "A very long product name ".repeat(20) } }, "+905550000000");
  assert.ok(long.length <= 200);
  assert.match(long, /for \+905550000000 — 0\.52 USDC with the bridge fee$/);
});

test("record: purchases are kept in a file of their own, and an unreadable one is not 'no purchases'", () => {
  const dir = mkdtempSync(join(tmpdir(), "eunomia-orders-"));
  const store = fileItemOrderStore(dir);
  assert.deepEqual(store.load(TREASURY), []);
  store.put(TREASURY, seeded());
  store.put(TREASURY, seeded({ state: "paying", payment: { txHash: PAID_HASH, validUntil: NOW } }));
  store.put(TREASURY, seeded({ id: "pother", at: NOW }));
  assert.deepEqual(store.load(TREASURY).map((o) => [o.id, o.state]), [["pseed", "paying"], ["pother", "ordered"]]);
  // Beside the call_service log, not in it.
  assert.ok(JSON.parse(readFileSync(join(dir, `${TREASURY}.orders.json`), "utf8")).length === 2);
  writeFileSync(join(dir, `${TREASURY}.orders.json`), "{ half a file");
  assert.throws(() => store.load(TREASURY), /cannot be read — nothing is bought/);
});
