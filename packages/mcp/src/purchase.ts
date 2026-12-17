// Buy one real thing — a gift card, a phone top-up — for the treasury's owner.
//
// The seller is paid in USDC on Base; the treasury lives on Stellar. A bridge order carries
// the payment across: the agent makes ONE classic Stellar payment, with the order's memo, to
// the bridge's Stellar address, and the bridge delivers the seller's exact amount on Base.
// Nothing is signed on any other chain. The route was first walked end to end on mainnet on
// 18 December 2026 (docs/PURCHASE-TESTS.md); the request shapes here are the ones that worked.
//
// The payment leaves the agent's float (float.ts), so the same care as call.ts applies — the
// float is plain money, and nothing on-chain stands between it and a payee any more:
//   - it is spent only while the owner's permission stands (a live Leash, treasury not paused);
//   - the bridge's Stellar address must be a payee the treasury approves, and inside the task
//     budget's payee list when there is one;
//   - the total is held to the caller's `maxTotal`, the operator's per-purchase ceiling, the
//     treasury's per-payment cap and the float.
// And three things that are particular to buying across a bridge:
//   - where the money goes and how much is never the model's to say. The address and amount
//     come from the seller's invoice, go to the bridge unchanged, and the bridge's order is
//     checked against the invoice before a stroop moves;
//   - the bridge's address is shared: the memo is what makes a payment ours. No memo, no
//     payment;
//   - a purchase is written down before each step that could cost money, so a retry — the
//     model's, or a restarted process's — resumes it instead of paying again.
import { randomBytes } from "node:crypto";
import { StrKey, rpc, type Asset } from "@stellar/stellar-sdk";
import { BASE_CHAIN, decimalToUnits, rozoBridge, STELLAR_CHAIN, type Bridge, type BridgeOrder } from "./bridge.js";
import { computeBudget } from "./budget.js";
import { floatStop, pinnedFetch } from "./call.js";
import { tokenBalance } from "./float.js";
import { toStroops } from "./format.js";
import { memoProblem, sendMemoPayment, settleUnknownPayment, type MemoPaymentArgs, type MemoPaymentResult } from "./memoPayment.js";
import { requireTreasury } from "./pay.js";
import { readTokenAsset } from "./receiver.js";
import { bitrefillSeller, fileGuestStore, SELLER_NAME, type Seller, type SellerInvoiceStatus, type SellerProduct } from "./seller.js";
import type { ServerContext } from "./server.js";
import { agentKeypair } from "./signer.js";
import { ITEM_ORDER_OPEN, type ItemOrder, type ItemOrderStore } from "./store.js";
import { isPayee, makeClient, readTreasury } from "./treasury.js";

/** Circle's USDC on Base — the only token an invoice may ask for. */
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** Circle's USDC issuer on Stellar mainnet — the only asset a purchase is paid in. */
export const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

/** The bridge's shared Stellar address as it stood on 18 December 2026. A price quote creates
 *  no order, so it cannot ask the bridge where an order would be paid; this is what a budget
 *  request names so the owner can approve the payee beforehand. It is a hint and nothing
 *  rests on it: the address an order really names is checked against the treasury's own
 *  payee list before anything is paid, and a different one is refused by name. */
export const BRIDGE_PAYEE_HINT = "GB4CLV3UMXDPFP5OQJQKUCWPRJXPXPJSHTUKZEJLAIZFZR7UHYAQ6EB4";

/** The most one purchase may come to when the operator names no ceiling: ten units of the
 *  treasury's token. */
export const DEFAULT_MAX_PURCHASE = 100_000_000n;

/** An invoice or order this close to running out is not paid: the payment has to cross a
 *  bridge and be confirmed before the seller's clock stops. */
export const EXPIRY_MARGIN_SEC = 180;

/** How often the bridge and the seller are asked while a purchase is followed (the seller
 *  asks for no faster than every ten seconds), and for how long at most in one call. */
export const FOLLOW_INTERVAL_MS = 10_000;
export const MAX_FOLLOW_SEC = 120;

/** After a paid purchase's clocks have run out by this much with no delivery, it is reported
 *  as failed and handed to the owner. */
const STUCK_GRACE_SEC = 600;

const ONE_STROOP_PER_UNIT = 10n; // Stellar counts seven decimals, USDC on Base six

/** What a purchase needs from the operator's environment (server.ts reads it). */
export interface PurchaseConfig {
  /** ROZO_API_KEY — the Orders key of the operator's app at the bridge */
  bridgeKey: string | null;
  /** ROZO_APP_ID */
  bridgeAppId: string | null;
  /** EUNOMIA_RECEIPT_EMAIL — where the seller sends its receipt */
  receiptEmail: string | null;
  /** EUNOMIA_MAX_PURCHASE in stroops; DEFAULT_MAX_PURCHASE when unset */
  maxPurchase: bigint;
  /** the file the package keeps its guest client at the seller in */
  guestFile: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function purchaseConfigFromEnv(env: NodeJS.ProcessEnv, guestFile: string): PurchaseConfig {
  const email = env.EUNOMIA_RECEIPT_EMAIL?.trim() || null;
  if (email && !EMAIL.test(email)) throw new Error("EUNOMIA_RECEIPT_EMAIL is not an e-mail address");
  let maxPurchase = DEFAULT_MAX_PURCHASE;
  const raw = env.EUNOMIA_MAX_PURCHASE?.trim();
  if (raw) {
    // A typo in a limit must stop the server, not read as "no limit".
    try {
      maxPurchase = toStroops(raw);
    } catch {
      throw new Error(`EUNOMIA_MAX_PURCHASE is not an amount: "${raw}" — use a decimal in the treasury's token, e.g. 15`);
    }
    if (maxPurchase <= 0n) throw new Error("EUNOMIA_MAX_PURCHASE must be above zero");
  }
  return {
    bridgeKey: env.ROZO_API_KEY?.trim() || null,
    bridgeAppId: env.ROZO_APP_ID?.trim() || null,
    receiptEmail: email,
    maxPurchase,
    guestFile,
  };
}

export const BRIDGE_NOT_CONFIGURED =
  "Buying is not set up on this server: the bridge's key is missing. The operator registers a Wallet app at partners.rozo.ai, creates an Orders key, and sets ROZO_API_KEY and ROZO_APP_ID in the environment this server starts with. Everything else this server does works without them.";
export const EMAIL_NOT_CONFIGURED =
  "Buying is not set up on this server: the seller needs an address for its receipt. The operator sets EUNOMIA_RECEIPT_EMAIL in the environment this server starts with.";

export interface PurchaseDeps {
  seller?: Seller;
  bridge?: Bridge;
  readClient?: ReturnType<typeof makeClient>;
  /** unix seconds */
  now?: () => number;
  /** the float's balance of the treasury token */
  floatBalance?: () => Promise<bigint>;
  /** the classic asset behind the treasury's token */
  tokenAsset?: () => Promise<Asset | null>;
  /** makes the one payment; `onSigned` must be called before anything is sent */
  pay?: (args: MemoPaymentArgs, onSigned: (txHash: string, validUntil: number) => void) => Promise<MemoPaymentResult>;
  /** what became of a payment whose answer never came */
  settle?: (txHash: string, validUntil: number) => ReturnType<typeof settleUnknownPayment>;
  sleep?: (ms: number) => Promise<void>;
  newId?: () => string;
}

const nowOf = (ctx: ServerContext, deps: PurchaseDeps) => deps.now ?? ctx.now ?? (() => Math.floor(Date.now() / 1000));

function sellerFor(ctx: ServerContext, deps: PurchaseDeps): Seller {
  if (deps.seller) return deps.seller;
  if (!ctx.purchase) throw new Error("this server was started without a purchase configuration");
  return bitrefillSeller({ fetchImpl: pinnedFetch, store: fileGuestStore(ctx.purchase.guestFile), now: nowOf(ctx, deps) });
}

function bridgeFor(ctx: ServerContext, deps: PurchaseDeps): Bridge {
  if (deps.bridge) return deps.bridge;
  if (!ctx.purchase?.bridgeKey || !ctx.purchase.bridgeAppId) throw new Error(BRIDGE_NOT_CONFIGURED);
  return rozoBridge({ apiKey: ctx.purchase.bridgeKey, appId: ctx.purchase.bridgeAppId }, pinnedFetch);
}

function ordersOf(ctx: ServerContext): ItemOrderStore {
  if (!ctx.orders) throw new Error("this server keeps no purchase records, so it cannot buy safely");
  return ctx.orders;
}

// ---- find and price: nothing is created ------------------------------------------------

export async function findItems(
  ctx: ServerContext,
  args: { query?: string; country: string },
  deps: PurchaseDeps = {},
): Promise<SellerProduct[]> {
  return sellerFor(ctx, deps).search(args);
}

export interface ItemQuote {
  item: {
    seller: string;
    productId: string;
    name: string;
    denomination: string;
    currency: string;
    /** "none", or what the seller needs to know to deliver a top-up */
    recipientType: string;
    instructions: string | null;
  };
  /** what the seller lists the item at, in stroops */
  sellerPrice: bigint;
  /** what the bridge adds, in stroops */
  bridgeFee: bigint;
  /** what would leave Stellar at the listed price, in stroops */
  total: bigint;
  /** the total if the seller's invoice comes in at the top of the allowance below — what a
   *  budget should cover, in stroops */
  budget: bigint;
  /** the bridge's Stellar address the owner approves as a payee (see BRIDGE_PAYEE_HINT) */
  bridgePayee: string;
}

/** A seller's listed price and its invoice differ by the exchange rate of the minute: the
 *  first real purchase was listed at 0.51 and invoiced at 0.52. A budget asked for the listed
 *  price to the stroop would be a budget the purchase cannot fit in, so it allows for 3%,
 *  and never less than two cents. What is not spent is swept back. */
export function priceAllowance(units: bigint): bigint {
  const share = (units * 3n + 99n) / 100n;
  return share > 20_000n ? share : 20_000n;
}

export async function quoteItem(
  ctx: ServerContext,
  args: { productId: string; denomination: string },
  deps: PurchaseDeps = {},
): Promise<ItemQuote> {
  const bridge = bridgeFor(ctx, deps);
  const details = await sellerFor(ctx, deps).details(args.productId);
  const listed = listedPackage(details, args.denomination);
  const [atListed, atMost] = await Promise.all([bridge.quote(listed.units), bridge.quote(listed.units + priceAllowance(listed.units))]);
  const sellerPrice = listed.units * ONE_STROOP_PER_UNIT;
  if (atListed.destinationUnits !== listed.units || atListed.sourceAmount < sellerPrice) {
    throw new Error("the bridge's price does not add up to the seller's — nothing was created");
  }
  return {
    item: {
      seller: SELLER_NAME,
      productId: details.id,
      name: details.name,
      denomination: listed.value,
      currency: listed.currency,
      recipientType: details.recipientType,
      instructions: details.instructions,
    },
    sellerPrice,
    bridgeFee: atListed.sourceAmount - sellerPrice,
    total: atListed.sourceAmount,
    budget: atMost.sourceAmount,
    bridgePayee: BRIDGE_PAYEE_HINT,
  };
}

/** The listed package for a denomination, or an error naming what the seller does list. */
function listedPackage(
  details: Awaited<ReturnType<Seller["details"]>>,
  denomination: string,
): { value: string; currency: string; units: bigint } {
  if (!details.inStock) throw new Error(`${details.name} is out of stock at the seller`);
  if (!details.acceptsUsdcOnBase) throw new Error(`${details.name} cannot be paid in USDC on Base, the one way this package pays the seller`);
  const pkg = details.packages.find((p) => p.value === denomination.trim());
  if (!pkg) {
    const listed = details.packages.map((p) => `${p.value} ${p.currency}`).join(", ");
    throw new Error(`${details.name} is not sold at "${denomination}" — the seller lists: ${listed || "nothing with a USDC price"}`);
  }
  const units = decimalToUnits(pkg.priceUsdc);
  if (units === null || units <= 0n) throw new Error("the seller's listed price could not be read");
  return { value: pkg.value, currency: pkg.currency, units };
}

// ---- checks before anything is paid ----------------------------------------------------

const sameAddress = (a: string | null, b: string): boolean => a !== null && a.toLowerCase() === b.toLowerCase();

/** Why an invoice may not be paid, or nothing. */
export function invoiceProblems(invoice: { token: string; expiresAt: number }, nowSec: number): string[] {
  const p: string[] = [];
  if (!sameAddress(invoice.token, BASE_USDC)) p.push("the seller's invoice asks for a token that is not USDC on Base");
  if (invoice.expiresAt - nowSec < EXPIRY_MARGIN_SEC) p.push("the seller's invoice is about to run out");
  return p;
}

/** Everything about a bridge order that is not exactly what the invoice asked for. The order
 *  is the only thing that says where the Stellar payment goes, so all of it is checked. */
export function bridgeOrderProblems(o: BridgeOrder, invoice: { address: string; units: bigint }, nowSec: number): string[] {
  const p: string[] = [];
  if (o.type !== "exactOut") p.push(`the order is "${o.type}", not an exact amount out`);
  if (!/unpaid/.test(o.status)) p.push(`the order is already "${o.status}"`);
  if (o.destination.chainId !== BASE_CHAIN) p.push(`the order delivers on chain ${o.destination.chainId}, not Base`);
  if (o.destination.tokenSymbol !== "USDC" || !sameAddress(o.destination.tokenAddress, BASE_USDC)) {
    p.push("the order does not deliver USDC on Base");
  }
  if (!sameAddress(o.destination.receiverAddress, invoice.address)) p.push("the order delivers to an address that is not the seller's");
  if (decimalToUnits(o.destination.amount) !== invoice.units) p.push("the order delivers an amount that is not the seller's");
  if (o.source.chainId !== STELLAR_CHAIN) p.push(`the order is paid on chain ${o.source.chainId}, not Stellar`);
  if (o.source.tokenSymbol !== "USDC" || o.source.tokenAddress !== `USDC:${USDC_ISSUER}`) {
    p.push("the order is not paid in Circle's USDC on Stellar");
  }
  if (!o.source.receiverAddress || !StrKey.isValidEd25519PublicKey(o.source.receiverAddress)) {
    p.push("the order names no Stellar account to pay");
  }
  const memo = memoProblem(o.source.receiverMemo);
  if (memo) p.push(`${memo} — the bridge's address is shared, and a payment without its memo belongs to no order`);
  const source = sourceStroops(o);
  if (source === null) p.push("the order's Stellar amount could not be read");
  else if (source < invoice.units * ONE_STROOP_PER_UNIT) p.push("the order takes less on Stellar than it delivers");
  if (o.expiresAt - nowSec < EXPIRY_MARGIN_SEC) p.push("the order is about to run out");
  return p;
}

const sourceStroops = (o: BridgeOrder): bigint | null => {
  if (!/^\d+(\.\d{1,7})?$/.test(o.source.amount)) return null;
  const v = toStroops(o.source.amount);
  return v > 0n ? v : null;
};

export type BridgeStage = "unpaid" | "paid_in" | "paid_out" | "failed";

/** Where the bridge says an order is. Its documented states are unpaid, pay-in completed and
 *  payout completed; anything that speaks of a refund or a failure is one. */
export function bridgeStage(o: BridgeOrder): BridgeStage {
  if (o.refundStatus !== "none") return "failed";
  if (/refund|bounce|fail|cancel/.test(o.status)) return "failed";
  if (/payout_completed/.test(o.status)) return "paid_out";
  if (/payin|payout/.test(o.status) || o.source.txHash) return "paid_in";
  if (/expire/.test(o.status)) return "failed";
  return "unpaid";
}

// ---- reports ---------------------------------------------------------------------------

export type PurchaseStage =
  /** refused before anything was signed; `problems` says why */
  | "refused"
  /** a payment was attempted and the network did not take it: nothing left the float */
  | "not_sent"
  /** the ledger took the transaction and the payment in it failed: a fee, no payment */
  | "payment_failed"
  /** signed and handed to the network; the ledger has not answered yet */
  | "submitted"
  | "unpaid"
  /** on the ledger; the bridge has not acknowledged it yet */
  | "paid"
  | "bridge_paid_in"
  | "bridge_paid_out"
  | "seller_confirmed"
  | "delivered"
  | "failed"
  | "expired";

export interface PurchaseReport {
  purchaseId: string | null;
  stage: PurchaseStage;
  /** whether money left the float for this purchase */
  paid: boolean;
  message: string;
  /** set when the answer is about an earlier purchase rather than a new one */
  note?: string;
  problems?: string[];
  nextStep?: string;
  item?: ItemOrder["item"];
  /** what leaves Stellar for it, in stroops */
  total?: bigint;
  /** what the seller invoiced, in stroops */
  sellerPrice?: bigint;
  /** the bridge's Stellar address the payment goes to */
  payee?: string;
  txHash?: string;
  bridge?: { id: string; status: string; payoutTx: string | null };
  seller?: { invoiceId: string; status: string; delivery: string };
  /** present once delivered. The codes in it are the owner's, and secrets. */
  delivery?: { codes: Array<Record<string, string>>; note: string };
  /** the order's page at the seller, for the owner only: it opens the order without a login */
  ownerLink?: string;
}

const SWEEP = "sweep_float to return what is left of the float to the treasury";
const AGAIN = "call buy_item again with the same arguments — it resumes this purchase and creates nothing twice";

function base(order: ItemOrder): Pick<PurchaseReport, "purchaseId" | "item" | "total" | "sellerPrice" | "payee" | "txHash"> {
  return {
    purchaseId: order.id,
    item: order.item,
    ...(order.bridge ? { total: BigInt(order.bridge.sourceAmount), payee: order.bridge.receiver } : {}),
    ...(order.invoice ? { sellerPrice: BigInt(order.invoice.units) * ONE_STROOP_PER_UNIT } : {}),
    ...(order.payment && order.state !== "ordered" ? { txHash: order.payment.txHash } : {}),
  };
}

const wasPaid = (order: ItemOrder): boolean => order.payment?.ledger !== undefined;

// ---- buy -------------------------------------------------------------------------------

export interface BuyArgs {
  productId: string;
  denomination: string;
  /** the most the caller will let the whole purchase come to, in stroops */
  maxTotal: bigint;
  /** the number or account a top-up goes to */
  recipient?: string;
  /** how long to follow the purchase after paying, in seconds */
  waitSeconds?: number;
  /** buy the same item again although one was paid for within REPEAT_GUARD_SEC */
  another?: boolean;
}

/** For this long after an item was paid for, asking for the same item again answers with
 *  that purchase instead of making a new one — unless the caller says it wants another. An
 *  answer lost on the way back to the model looks, from the model's side, exactly like a
 *  purchase that never happened; its retry must not buy the thing a second time. */
export const REPEAT_GUARD_SEC = 24 * 3600;

export const orderKey = (a: { productId: string; denomination: string; recipient?: string | null }): string =>
  `${a.productId.trim()}|${a.denomination.trim()}|${(a.recipient ?? "").trim()}`;

const defaultId = (): string => `p${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;

const expiredUnpaid = (order: ItemOrder, nowSec: number): boolean =>
  (order.invoice !== undefined && order.invoice.expiresAt - nowSec < EXPIRY_MARGIN_SEC) ||
  (order.bridge !== undefined && order.bridge.expiresAt - nowSec < EXPIRY_MARGIN_SEC);

/** Purchases being worked on in this process, by treasury and item. A client may send the
 *  same buy_item twice at once; the record on disk only helps the second call if the first
 *  has finished writing it. So the second waits for the first, then finds what it left. */
const inFlight = new Map<string, Promise<unknown>>();

export async function buyItem(ctx: ServerContext, args: BuyArgs, deps: PurchaseDeps = {}): Promise<PurchaseReport> {
  const slot = `${requireTreasury(ctx)}|${orderKey(args)}`;
  const before = inFlight.get(slot) ?? Promise.resolve();
  const mine = before.catch(() => undefined).then(() => buyOnce(ctx, args, deps));
  inFlight.set(slot, mine);
  try {
    return await mine;
  } finally {
    if (inFlight.get(slot) === mine) inFlight.delete(slot);
  }
}

async function buyOnce(ctx: ServerContext, args: BuyArgs, deps: PurchaseDeps): Promise<PurchaseReport> {
  const treasuryId = requireTreasury(ctx);
  if (!ctx.credential) throw new Error("No agent credential — run `eunomia-mcp init` first.");
  const store = ordersOf(ctx);
  const bridge = bridgeFor(ctx, deps);
  const seller = sellerFor(ctx, deps);
  const email = ctx.purchase?.receiptEmail ?? null;
  if (!email) throw new Error(EMAIL_NOT_CONFIGURED);
  if (args.maxTotal <= 0n) throw new Error("maxTotal must be above zero");
  const recipient = args.recipient?.trim() || null;
  if (recipient !== null && (recipient.length > 120 || /[\n\r]/.test(recipient))) throw new Error("recipient is not a number or account name");
  const now = nowOf(ctx, deps);
  const agentPk = ctx.credential.agentPublicKey;
  const key = orderKey({ ...args, recipient });
  const save = (o: ItemOrder): ItemOrder => (store.put(treasuryId, o), o);

  // A purchase of this very thing that is still in flight is picked up, never started again.
  let order: ItemOrder | null = store.load(treasuryId).filter((o) => o.key === key && ITEM_ORDER_OPEN.includes(o.state)).at(-1) ?? null;

  if (order?.state === "paying") {
    order = save(await settlePaying(ctx, order, bridge, deps));
    if (order.state === "paying") {
      return {
        ...base(order),
        stage: "submitted",
        paid: false,
        message: "A payment for this purchase was handed to the network and the ledger has not answered yet. Nothing more was signed.",
        nextStep: "check_purchase in a minute — do not start this purchase again",
      };
    }
  }
  if (order?.state === "paid") return followPurchase(ctx, order, deps, args.waitSeconds);
  if (order && expiredUnpaid(order, now())) {
    save({ ...order, state: "expired", ended: "ran out of time before it was paid" });
    order = null;
  }
  if (!order && !args.another) {
    const recent = store.load(treasuryId).filter((o) => o.key === key && wasPaid(o) && now() - o.at < REPEAT_GUARD_SEC).at(-1);
    if (recent) {
      const report = await followPurchase(ctx, recent, deps, 0);
      return {
        ...report,
        note: `This is the purchase already paid for at ${new Date(recent.at * 1000).toISOString()}, not a new one — nothing was bought just now. To buy the same item once more, call buy_item with another: true.`,
      };
    }
  }

  // The owner's rules, read from the chain once for this call.
  const client = deps.readClient ?? makeClient(ctx.net, treasuryId);
  const snap = await readTreasury(client, treasuryId, agentPk);
  const budget = computeBudget(snap, agentPk, now());
  const refuse = (problems: string[], nextStep?: string): PurchaseReport => ({
    ...(order ? base(order) : { purchaseId: null }),
    stage: "refused",
    paid: false,
    message: "Not bought — nothing was signed and nothing left the float.",
    problems,
    ...(nextStep ? { nextStep } : {}),
  });

  const stopped = floatStop(snap, budget, agentPk);
  if (stopped) return refuse([`the float can no longer be spent: ${stopped}`], `${SWEEP}; request_item_budget if the purchase is still wanted`);
  const asset = await (deps.tokenAsset ?? (() => readTokenAsset(ctx.net, snap.config.token)))();
  if (!asset || asset.isNative() || asset.getCode() !== "USDC" || asset.getIssuer() !== USDC_ISSUER) {
    return refuse(["this treasury does not hold Circle's USDC, the one asset a purchase is paid in"]);
  }
  const float = await (deps.floatBalance ?? (() => tokenBalance(ctx.net, snap.config.token, agentPk)))();
  const ceiling = ctx.purchase?.maxPurchase ?? DEFAULT_MAX_PURCHASE;
  const amountProblems = (amount: bigint, what: string): string[] => {
    const p: string[] = [];
    if (amount > args.maxTotal) p.push(`${what} (${amount} stroops) is above maxTotal ${args.maxTotal}`);
    if (amount > ceiling) p.push(`${what} (${amount} stroops) is above this agent's per-purchase ceiling ${ceiling} (EUNOMIA_MAX_PURCHASE, set by the operator)`);
    if (amount > snap.config.per_task_limit) p.push(`${what} (${amount} stroops) is above the treasury's per-payment cap`);
    if (amount > float) p.push(`${what} (${amount} stroops) is more than the float holds (${float}) — fund_float first`);
    return p;
  };
  const stepFor = (problems: string[]): string => {
    const all = problems.join(" ");
    if (/fund_float/.test(all)) return `fund_float what is missing, then ${AGAIN}`;
    if (/per-purchase ceiling/.test(all)) return "this costs more than the operator lets one purchase come to — only the operator can raise EUNOMIA_MAX_PURCHASE";
    if (/not a payee the treasury approves|outside the task budget/.test(all)) return "request_item_budget names the bridge's address; the owner approves it as a payee once";
    if (/maxTotal/.test(all)) return `raise maxTotal if the price is acceptable, then ${AGAIN}`;
    return "this purchase cannot be made from this treasury as it stands";
  };

  if (!order) {
    // Nothing exists yet. The listed price is checked first, so an invoice is only created
    // for a purchase that has a chance of being paid.
    const details = await seller.details(args.productId);
    const listed = listedPackage(details, args.denomination);
    if (details.recipientType !== "none" && recipient === null) {
      return refuse([`${details.name} is a top-up: it needs the ${details.recipientType.replace(/_/g, " ")} it goes to (recipient)`]);
    }
    if (details.recipientType === "none" && recipient !== null) return refuse([`${details.name} takes no recipient`]);
    const early = amountProblems(listed.units * ONE_STROOP_PER_UNIT, "the listed price");
    if (early.length > 0) return refuse(early, stepFor(early));

    const invoice = await seller.createInvoice({ productId: details.id, value: listed.value, email, ...(recipient ? { recipient } : {}) });
    const bad = invoiceProblems(invoice, now());
    if (bad.length > 0) return refuse(bad);
    order = save({
      id: (deps.newId ?? defaultId)(),
      key,
      at: now(),
      state: "invoiced",
      item: { seller: SELLER_NAME, productId: details.id, name: details.name, denomination: listed.value, currency: listed.currency, recipient },
      invoice: { id: invoice.id, accessToken: invoice.accessToken, address: invoice.address, units: invoice.units.toString(), expiresAt: invoice.expiresAt },
    });
  }

  if (order.state === "invoiced") {
    const invoice = { address: order.invoice!.address, units: BigInt(order.invoice!.units) };
    // Our reference was on disk before the bridge was asked: if an earlier attempt got as far
    // as creating the order and no further, that order is found and used, not made again.
    const made = (await bridge.lookup(order.id)) ?? (await bridge.create({ receiver: invoice.address, units: invoice.units, orderId: order.id }));
    const bad = bridgeOrderProblems(made, invoice, now());
    if (bad.length > 0) {
      order = save({ ...order, state: "failed", ended: `the bridge's order was not what the seller's invoice asked for: ${bad.join("; ")}` });
      return refuse(bad);
    }
    order = save({
      ...order,
      state: "ordered",
      bridge: {
        id: made.id,
        receiver: made.source.receiverAddress!,
        memo: made.source.receiverMemo!,
        sourceAmount: sourceStroops(made)!.toString(),
        expiresAt: made.expiresAt,
      },
    });
  }

  // Both sides exist and agree. The exact total is held to every limit before it is signed.
  const placed = order.bridge!;
  const total = BigInt(placed.sourceAmount);
  const problems = amountProblems(total, "the purchase");
  if (!(await isPayee(client, placed.receiver).catch(() => false))) {
    problems.push(`${placed.receiver} (the bridge's Stellar address) is not a payee the treasury approves`);
  }
  if (budget.taskPayees.length > 0 && !budget.taskPayees.includes(placed.receiver)) {
    problems.push(`${placed.receiver} (the bridge's Stellar address) is outside the task budget the owner approved`);
  }
  if (problems.length > 0) return refuse(problems, stepFor(problems));

  const pay =
    deps.pay ??
    ((a: MemoPaymentArgs, onSigned: (txHash: string, validUntil: number) => void) =>
      sendMemoPayment(ctx.net, agentKeypair(ctx.credential!), a, { server: new rpc.Server(ctx.net.rpcUrl), now, onSigned }));
  const ordered = order;
  const result = await pay({ destination: placed.receiver, asset, amount: total, memo: placed.memo }, (txHash, validUntil) => {
    // On disk before it is on the wire.
    save({ ...ordered, state: "paying", payment: { txHash, validUntil }, ended: undefined });
  });

  if (result.outcome === "not_sent") {
    order = save({ ...ordered, state: "ordered", payment: undefined, ended: result.reason });
    return {
      ...base(order),
      stage: "not_sent",
      paid: false,
      message: `Nothing was sent: ${result.reason}. The float is untouched and the purchase is still open.`,
      nextStep: AGAIN,
    };
  }
  if (result.outcome === "failed") {
    order = save({ ...ordered, state: "ordered", payment: undefined, ended: `the ledger refused the payment in ${result.txHash}` });
    return {
      ...base(order),
      stage: "payment_failed",
      paid: false,
      txHash: result.txHash,
      message: "The ledger took the transaction and refused the payment inside it: a network fee was charged, the payment was not made, and the purchase is still open.",
      nextStep: `float_status to see what the float holds, then ${AGAIN}`,
    };
  }
  if (result.outcome === "unknown") {
    order = save({ ...ordered, state: "paying", payment: { txHash: result.txHash, validUntil: result.validUntil } });
    return {
      ...base(order),
      stage: "submitted",
      paid: false,
      message: "The payment was handed to the network and the ledger has not answered yet. It may still go through.",
      nextStep: "check_purchase in a minute — do not start this purchase again",
    };
  }

  order = save({ ...ordered, state: "paid", payment: { txHash: result.txHash, validUntil: 0, ledger: result.ledger }, ended: undefined });
  ctx.purchases?.append(treasuryId, {
    at: now(),
    service: `${SELLER_NAME.toLowerCase()}:${order.item.productId}`,
    url: `https://www.bitrefill.com/${order.item.productId}/`,
    amount: total.toString(),
    payTo: placed.receiver,
    txHash: result.txHash,
    status: 200,
  });
  return followPurchase(ctx, order, deps, args.waitSeconds);
}

/** A purchase whose payment has no answer yet: ask the bridge, then the ledger. The record
 *  that comes back is `paid`, back to `ordered` (the payment certainly did not happen), or
 *  still `paying` (nobody can say yet — and then nothing may be signed). */
async function settlePaying(ctx: ServerContext, order: ItemOrder, bridge: Bridge, deps: PurchaseDeps): Promise<ItemOrder> {
  const payment = order.payment!;
  // The bridge seeing the money is as good as the ledger saying so, and outlives it: an RPC
  // forgets a transaction after its retention window, the order does not.
  const seen = await bridge.read(order.bridge!.id).catch(() => null);
  const crossed = seen ? bridgeStage(seen) : "unpaid";
  if (seen && (crossed === "paid_in" || crossed === "paid_out")) {
    return { ...order, state: "paid", payment: { ...payment, txHash: seen.source.txHash ?? payment.txHash, ledger: payment.ledger ?? 0 } };
  }
  const now = nowOf(ctx, deps);
  const settle = deps.settle ?? ((hash: string, until: number) => settleUnknownPayment(new rpc.Server(ctx.net.rpcUrl), hash, until, now()));
  const r = await settle(payment.txHash, payment.validUntil);
  if (r.outcome === "paid") return { ...order, state: "paid", payment: { ...payment, ledger: r.ledger } };
  if (r.outcome === "failed") return { ...order, state: "ordered", payment: undefined, ended: `the ledger refused the payment in ${payment.txHash}` };
  if (r.outcome === "never") return { ...order, state: "ordered", payment: undefined, ended: "a signed payment was never included and can no longer be" };
  return order;
}

// ---- follow and deliver ----------------------------------------------------------------

const SELLER_REFUSED = /^(denied|blocked|payment_error)$/;

function sellerStage(inv: SellerInvoiceStatus): "delivered" | "confirmed" | "failed" | "waiting" {
  if (SELLER_REFUSED.test(inv.invoiceStatus)) return "failed";
  if (inv.deliveryStatus === "all_error" || inv.deliveryStatus === "partial_delivery") return "failed";
  if (inv.invoiceStatus === "complete" && inv.deliveryStatus === "all_delivered") return "delivered";
  if (/^(payment_confirmed|pending|complete)$/.test(inv.invoiceStatus)) return "confirmed";
  return "waiting";
}

/** A paid purchase, followed until it is delivered, fails, or `waitSeconds` are up. Nothing
 *  here can pay: it only reads. */
export async function followPurchase(
  ctx: ServerContext,
  paidOrder: ItemOrder,
  deps: PurchaseDeps = {},
  waitSeconds = 60,
): Promise<PurchaseReport> {
  const treasuryId = requireTreasury(ctx);
  const store = ordersOf(ctx);
  const bridge = bridgeFor(ctx, deps);
  const seller = sellerFor(ctx, deps);
  const now = nowOf(ctx, deps);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const wait = Math.max(0, Math.min(waitSeconds, MAX_FOLLOW_SEC));
  let order = paidOrder;
  let waited = 0;
  const record = (next: ItemOrder): ItemOrder => (store.put(treasuryId, next), next);

  for (;;) {
    // Paid is a fact already on disk; a read that fails does not unsay it.
    const [seen, inv] = await Promise.all([
      bridge.read(order.bridge!.id).catch(() => null),
      seller.readInvoice(order.invoice!.id, order.invoice!.accessToken).catch(() => null),
    ]);
    const bridgePart = seen ? { bridge: { id: seen.id, status: seen.status, payoutTx: seen.destination.txHash } } : {};
    const sellerPart = inv ? { seller: { invoiceId: order.invoice!.id, status: inv.invoiceStatus, delivery: inv.deliveryStatus } } : {};
    const at = inv ? sellerStage(inv) : "waiting";
    const crossed = seen ? bridgeStage(seen) : "unpaid";

    if (inv && at === "delivered") {
      if (order.state !== "delivered") order = record({ ...order, state: "delivered", deliveredAt: now(), ended: undefined });
      const codes = inv.orders.map((o) => o.redemption).filter((r): r is Record<string, string> => r !== null);
      return {
        ...base(order),
        ...bridgePart,
        ...sellerPart,
        stage: "delivered",
        paid: true,
        message: codes.length > 0 ? "Delivered. The code below is the owner's — give it to them and to nobody else." : "Delivered: the seller reports the top-up done.",
        delivery: {
          codes,
          note: codes.length > 0 ? "Hand these to the owner. Redeeming is a step they take in the shop's own account." : "Nothing to hand over: a top-up arrives at the number or account itself.",
        },
        ...(inv.checkoutUrl ? { ownerLink: inv.checkoutUrl } : {}),
        nextStep: SWEEP,
      };
    }

    const lateBy = now() - Math.max(order.invoice!.expiresAt, order.bridge!.expiresAt);
    const why =
      at === "failed"
        ? `the seller reports the order as ${inv!.invoiceStatus} / ${inv!.deliveryStatus}`
        : crossed === "failed"
          ? `the bridge reports the order as ${seen!.status}${seen!.refundStatus !== "none" ? ` (refund: ${seen!.refundStatus})` : ""}`
          : lateBy > STUCK_GRACE_SEC && seen && inv
            ? "it was paid and neither delivered nor refused before its time ran out"
            : null;
    if (why) {
      if (order.state !== "failed" || order.ended !== why) order = record({ ...order, state: "failed", ended: why });
      return {
        ...base(order),
        ...bridgePart,
        ...sellerPart,
        stage: "failed",
        paid: true,
        message: `Paid, and not delivered: ${why}. The owner has to take it from here — with the seller's order page (ownerLink) for a refund or a retry there, or with the bridge's support, quoting the bridge order id and the payment's transaction hash.`,
        ...(inv?.checkoutUrl ? { ownerLink: inv.checkoutUrl } : {}),
        nextStep: `tell the owner; ${SWEEP}. check_purchase shows it if the seller delivers after all`,
      };
    }

    const stage: PurchaseStage = at === "confirmed" ? "seller_confirmed" : crossed === "paid_out" ? "bridge_paid_out" : crossed === "paid_in" ? "bridge_paid_in" : "paid";
    if (waited >= wait) {
      const unread = !seen && !inv;
      return {
        ...base(order),
        ...bridgePart,
        ...sellerPart,
        // With nobody to ask, what is on record is all that can be said.
        stage: unread && order.state === "delivered" ? "delivered" : unread && order.state === "failed" ? "failed" : stage,
        paid: true,
        message: unread
          ? `Paid. Neither the bridge nor the seller could be reached just now, so this is what is on record: ${order.state}${order.ended ? ` (${order.ended})` : ""}.`
          : "Paid and on its way: the bridge delivers to the seller, and the seller delivers the item.",
        nextStep: "check_purchase — do not buy it again",
      };
    }
    await sleep(FOLLOW_INTERVAL_MS);
    waited += FOLLOW_INTERVAL_MS / 1000;
  }
}

export async function checkPurchase(
  ctx: ServerContext,
  args: { purchaseId?: string; waitSeconds?: number },
  deps: PurchaseDeps = {},
): Promise<PurchaseReport> {
  const treasuryId = requireTreasury(ctx);
  const store = ordersOf(ctx);
  const now = nowOf(ctx, deps);
  const all = store.load(treasuryId);
  let order = args.purchaseId ? all.find((o) => o.id === args.purchaseId) : all.at(-1);
  if (!order) throw new Error(args.purchaseId ? `no purchase ${args.purchaseId} is recorded for this treasury` : "no purchase is recorded for this treasury");

  if (order.state === "paying") {
    order = await settlePaying(ctx, order, bridgeFor(ctx, deps), deps);
    store.put(treasuryId, order);
    if (order.state === "paying") {
      return {
        ...base(order),
        stage: "submitted",
        paid: false,
        message: "The payment was handed to the network and the ledger has not answered yet.",
        nextStep: "check_purchase again in a minute — do not start this purchase again",
      };
    }
  }
  if (order.state === "invoiced" || order.state === "ordered") {
    if (expiredUnpaid(order, now())) {
      order = { ...order, state: "expired", ended: "ran out of time before it was paid" };
      store.put(treasuryId, order);
    } else {
      return {
        ...base(order),
        stage: "unpaid",
        paid: false,
        message: `Not paid yet${order.ended ? ` — the last attempt: ${order.ended}` : ""}. The seller's invoice and the bridge's order are still open.`,
        nextStep: AGAIN,
      };
    }
  }
  if (order.state === "expired" || (order.state === "failed" && !wasPaid(order))) {
    return {
      ...base(order),
      stage: order.state,
      paid: false,
      message: `Ended without a payment: ${order.ended ?? "no reason recorded"}. Nothing left the float for it.`,
      nextStep: "buy_item starts a new purchase if it is still wanted",
    };
  }
  // Paid at some point — delivered, on its way, or failed after the money left. The seller is
  // asked again either way: a code is never kept on this machine, and a late delivery counts.
  return followPurchase(ctx, order, deps, args.waitSeconds ?? 0);
}
