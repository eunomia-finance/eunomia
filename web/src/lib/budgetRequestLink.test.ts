import { afterEach, describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { encodeBudgetRequest, type BudgetRequest } from "./budgetRequestCodec";
import { currentLinkedRequest, dismissLinkedRequest, linkedRequest, resetLinkedRequestForTest, subscribeLinkedRequest } from "./budgetRequestLink";
import { encodePurchaseItem, type PurchaseItem } from "./purchaseRequestCodec";

const NOW = 1_800_000_000;
const agent = Keypair.random();
const TREASURY = "CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR";
const BRIDGE = "GB4CLV3UMXDPFP5OQJQKUCWPRJXPXPJSHTUKZEJLAIZFZR7UHYAQ6EB4";

const request: BudgetRequest = {
  network: "pubnet",
  treasury: TREASURY,
  agent: agent.publicKey(),
  limit: 5_500_000n,
  hours: 1,
  payees: [BRIDGE],
  task: "A 25 TRY gift card",
  expires: NOW + 3600,
};
const item: PurchaseItem = {
  seller: "Bitrefill",
  productId: "amazon-turkey",
  name: "Amazon.tr Turkey",
  denomination: "25",
  currency: "TRY",
  recipient: "",
  sellerPrice: 5_200_000n,
  bridgeFee: 100_000n,
  total: 5_300_000n,
};

afterEach(() => resetLinkedRequestForTest(undefined));

describe("the request a link carries", () => {
  it("is nothing when the address has no signature in it", () => {
    expect(linkedRequest("", NOW)).toBeNull();
    expect(linkedRequest("?utm=x", NOW)).toBeNull();
  });

  it("reads a budget request, with no item when the link names none", () => {
    const got = linkedRequest(`?${encodeBudgetRequest(request, agent).toString()}`, NOW);
    expect(got).toMatchObject({ verified: true, item: null, itemProblems: [] });
    expect(got?.request).toMatchObject({ treasury: TREASURY, limit: 5_500_000n });
  });

  it("shows the item when both the request and the item verify", () => {
    const params = encodePurchaseItem(encodeBudgetRequest(request, agent), item, agent);
    const got = linkedRequest(`?${params.toString()}`, NOW);
    expect(got?.verified).toBe(true);
    expect(got?.item).toEqual(item);
  });

  it("does not show an item that was edited on the way, and says why", () => {
    const params = encodePurchaseItem(encodeBudgetRequest(request, agent), item, agent);
    params.set("in", "Something else entirely");
    const got = linkedRequest(`?${params.toString()}`, NOW);
    expect(got?.verified).toBe(true); // the budget request itself still holds
    expect(got?.item).toBeNull();
    expect(got?.itemProblems.join(" ")).toMatch(/signature/);
  });

  it("does not show an item beside a request that no longer verifies", () => {
    const params = encodePurchaseItem(encodeBudgetRequest(request, agent), item, agent);
    const got = linkedRequest(`?${params.toString()}`, NOW + 7200); // the link has expired
    expect(got?.verified).toBe(false);
    expect(got?.item).toBeNull();
  });
});

describe("the one request this page was opened with", () => {
  it("is shared, and dismissing it tells everyone who is listening", () => {
    const shared = linkedRequest(`?${encodeBudgetRequest(request, agent).toString()}`, NOW);
    resetLinkedRequestForTest(shared);
    expect(currentLinkedRequest()).toBe(shared);
    let told = 0;
    const stop = subscribeLinkedRequest(() => {
      told += 1;
    });
    dismissLinkedRequest();
    expect(currentLinkedRequest()).toBeNull();
    expect(told).toBe(1);
    stop();
    dismissLinkedRequest();
    expect(told).toBe(1);
  });

  it("is nothing outside a browser", () => {
    expect(currentLinkedRequest()).toBeNull();
  });
});
