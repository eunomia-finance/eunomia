// What a budget is for, when it is for buying one thing: the item, the seller's price, the
// bridge's fee and the total. It rides on a budget request link (budgetRequestCodec.ts) as
// extra parameters, so the owner can see what they are approving before they approve it.
//
// The budget request's own signature does not cover these fields, and its codec ignores
// parameters it does not know. So the agent signs them separately — together with the budget
// request's signature, which ties this description to that one request. A description lifted
// onto another link, or edited on the way, no longer verifies.
//
// It verifies only beside a budget request that itself verifies, and it proves which key
// described the purchase — not that the description is true. The contract enforces the
// budget's limit and payees; this is what the owner reads.
//
// Browser-safe, like the codec it extends: the app reads these links with a copy of this file.
import { Keypair, StrKey } from "@stellar/stellar-sdk";

export const PURCHASE_ITEM_VERSION = "1";
export const MAX_ITEM_TEXT = 120;

export interface PurchaseItem {
  seller: string;
  productId: string;
  name: string;
  /** face value as the seller lists it, e.g. "25" */
  denomination: string;
  /** the face value's currency, e.g. "TRY" */
  currency: string;
  /** the number or account a top-up goes to; "" for a code */
  recipient: string;
  /** the seller's price, in stroops of the treasury's token */
  sellerPrice: bigint;
  /** the bridge's fee, in stroops */
  bridgeFee: bigint;
  /** what leaves the treasury's side for this item at the price quoted, in stroops */
  total: bigint;
}

const TEXT_FIELDS = ["seller", "productId", "name", "denomination", "currency", "recipient"] as const;

export function purchaseItemProblems(i: PurchaseItem): string[] {
  const p: string[] = [];
  for (const f of TEXT_FIELDS) {
    const v = i[f];
    if (v.length > MAX_ITEM_TEXT) p.push(`${f} is longer than ${MAX_ITEM_TEXT} characters`);
    if (/[\n\r]/.test(v)) p.push(`${f} has a line break`);
    if (f !== "recipient" && v.length === 0) p.push(`${f} is empty`);
  }
  if (i.sellerPrice <= 0n) p.push("the seller's price must be positive");
  if (i.bridgeFee < 0n) p.push("the bridge's fee cannot be negative");
  if (i.total !== i.sellerPrice + i.bridgeFee) p.push("the total is not the seller's price plus the bridge's fee");
  return p;
}

/** The exact bytes the agent signs: the budget request's signature, then every field in a
 *  fixed order, one per line. */
export function purchaseItemMessage(requestSig: string, i: PurchaseItem): Buffer {
  return Buffer.from(
    [
      `eunomia purchase item v${PURCHASE_ITEM_VERSION}`,
      requestSig,
      i.seller,
      i.productId,
      i.name,
      i.denomination,
      i.currency,
      i.recipient,
      i.sellerPrice.toString(),
      i.bridgeFee.toString(),
      i.total.toString(),
    ].join("\n"),
    "utf8",
  );
}

/** Add the item to a budget request's link parameters (as `encodeBudgetRequest` returned
 *  them), signed by the same agent key. */
export function encodePurchaseItem(request: URLSearchParams, i: PurchaseItem, agent: Keypair): URLSearchParams {
  const problems = purchaseItemProblems(i);
  if (problems.length > 0) throw new Error(`purchase item: ${problems.join("; ")}`);
  const requestSig = request.get("sig") ?? "";
  if (!requestSig) throw new Error("purchase item: the budget request is not signed");
  if (agent.publicKey() !== request.get("a")) throw new Error("purchase item: signed by a key that is not the request's agent");
  const limit = request.get("l") ?? "";
  if (!/^\d+$/.test(limit) || BigInt(limit) < i.total) throw new Error("purchase item: the budget asked for is less than the item costs");
  const out = new URLSearchParams(request);
  out.set("iv", PURCHASE_ITEM_VERSION);
  out.set("is", i.seller);
  out.set("ip", i.productId);
  out.set("in", i.name);
  out.set("id", i.denomination);
  out.set("ic", i.currency);
  out.set("ir", i.recipient);
  out.set("isp", i.sellerPrice.toString());
  out.set("ibf", i.bridgeFee.toString());
  out.set("it", i.total.toString());
  out.set("isig", agent.sign(purchaseItemMessage(requestSig, i)).toString("base64"));
  return out;
}

const stroops = (s: string | null): bigint => (s !== null && /^\d+$/.test(s) ? BigInt(s) : -1n);

/** Read the item back from a link. `item` is null when the link carries none. `verified` is
 *  true only when every field is well-formed, the total fits inside the budget asked for,
 *  and the signature of the request's own agent covers all of it. Show it only beside a
 *  budget request that verified as well (`decodeBudgetRequest`). */
export function decodePurchaseItem(params: URLSearchParams): { item: PurchaseItem | null; verified: boolean; problems: string[] } {
  if (!params.has("iv")) return { item: null, verified: false, problems: [] };
  if (params.get("iv") !== PURCHASE_ITEM_VERSION) {
    return { item: null, verified: false, problems: [`unsupported purchase item version "${params.get("iv")}"`] };
  }
  const item: PurchaseItem = {
    seller: params.get("is") ?? "",
    productId: params.get("ip") ?? "",
    name: params.get("in") ?? "",
    denomination: params.get("id") ?? "",
    currency: params.get("ic") ?? "",
    recipient: params.get("ir") ?? "",
    sellerPrice: stroops(params.get("isp")),
    bridgeFee: stroops(params.get("ibf")),
    total: stroops(params.get("it")),
  };
  const problems = purchaseItemProblems(item);
  if (problems.length > 0) return { item, verified: false, problems };
  if (stroops(params.get("l")) < item.total) {
    return { item, verified: false, problems: ["the item costs more than the budget asks for"] };
  }
  const agent = params.get("a") ?? "";
  let holds = false;
  try {
    holds =
      StrKey.isValidEd25519PublicKey(agent) &&
      Keypair.fromPublicKey(agent).verify(
        purchaseItemMessage(params.get("sig") ?? "", item),
        Buffer.from(params.get("isig") ?? "", "base64"),
      );
  } catch {
    holds = false;
  }
  if (!holds) return { item, verified: false, problems: ["the agent's signature does not match this item"] };
  return { item, verified: true, problems: [] };
}
