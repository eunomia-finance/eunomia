// A budget request arrives as this page's own address: the agent's link carries it in the
// query string (budgetRequestCodec.ts), and — when the budget is for buying one thing — the
// item beside it (purchaseRequestCodec.ts). Read here once, so the card on the Agent page, the
// Approvals page and the count on the tab all see the same request.
import { decodeBudgetRequest, type BudgetRequest } from "./budgetRequestCodec";
import { decodePurchaseItem, type PurchaseItem } from "./purchaseRequestCodec";

export interface LinkedRequest {
  request: BudgetRequest | null;
  verified: boolean;
  problems: string[];
  /** The item the budget is for. Shown only when the request verified and the item did too:
   *  an item that does not verify is not described at all, and `itemProblems` says why. */
  item: PurchaseItem | null;
  itemProblems: string[];
}

/** The request in a query string, or null when it carries none. */
export function linkedRequest(search: string, nowSec: number): LinkedRequest | null {
  const params = new URLSearchParams(search);
  if (!params.has("sig")) return null;
  const decoded = decodeBudgetRequest(params, nowSec);
  const purchase = decodePurchaseItem(params);
  const shown = decoded.verified && purchase.verified ? purchase.item : null;
  return {
    request: decoded.request,
    verified: decoded.verified,
    problems: decoded.problems,
    item: shown,
    itemProblems: purchase.item !== null && !shown ? purchase.problems : [],
  };
}

/** The request carried in this page's URL, if any. */
export function budgetRequestFromUrl(search: string = window.location.search): LinkedRequest | null {
  return linkedRequest(search, Math.floor(Date.now() / 1000));
}

/** Drop the request from the address bar, keeping the page the owner is on. */
export function clearRequestFromUrl(): void {
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
}

// ---- the one request this page was opened with ------------------------------------
// Read once and shared: the card, the Approvals page and the count on the tab must agree on
// whether a request is waiting, and dismissing it in one place has to clear it in all three.

let current: LinkedRequest | null | undefined;
const listeners = new Set<() => void>();

export function currentLinkedRequest(): LinkedRequest | null {
  if (current === undefined) current = typeof window === "undefined" ? null : budgetRequestFromUrl();
  return current;
}

export function subscribeLinkedRequest(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The owner answered it or set it aside: gone from the address bar and from every page. */
export function dismissLinkedRequest(): void {
  if (typeof window !== "undefined") clearRequestFromUrl();
  current = null;
  for (const fn of listeners) fn();
}

/** For tests: start from a given request (or from the URL again when undefined). */
export function resetLinkedRequestForTest(value?: LinkedRequest | null): void {
  current = value;
}
