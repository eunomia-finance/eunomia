import { describe, expect, it } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { forgetApprovedFor, listApprovedFor, rememberApprovedFor } from "./approverStore";
import type { KVStore } from "./eventLedger";

const WALLET = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const A = StrKey.encodeContract(Buffer.alloc(32, 1));
const B = StrKey.encodeContract(Buffer.alloc(32, 2));

function memory(): KVStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("approverStore", () => {
  it("remembers the treasuries a wallet opened as an approver, once each, in order", () => {
    const store = memory();
    rememberApprovedFor(WALLET, A, store);
    rememberApprovedFor(WALLET, B, store);
    rememberApprovedFor(WALLET, A, store);
    expect(listApprovedFor(WALLET, store)).toEqual([A, B]);
  });

  it("keeps each wallet's list apart, and apart from the wallet's own treasuries", () => {
    const store = memory();
    rememberApprovedFor(WALLET, A, store);
    expect(listApprovedFor(OTHER, store)).toEqual([]);
    expect([...store.data.keys()]).toEqual([`eunomia_approves:${WALLET}`]);
  });

  it("forgets one, and leaves nothing behind when the last one goes", () => {
    const store = memory();
    rememberApprovedFor(WALLET, A, store);
    rememberApprovedFor(WALLET, B, store);
    forgetApprovedFor(WALLET, A, store);
    expect(listApprovedFor(WALLET, store)).toEqual([B]);
    forgetApprovedFor(WALLET, B, store);
    expect(store.data.size).toBe(0);
  });

  it("ignores what is not a contract id, on the way in and on the way out", () => {
    const store = memory();
    rememberApprovedFor(WALLET, "not-an-id", store);
    rememberApprovedFor(WALLET, WALLET, store);
    expect(store.data.size).toBe(0);
    store.data.set(`eunomia_approves:${WALLET}`, JSON.stringify([A, "junk", 5, WALLET]));
    expect(listApprovedFor(WALLET, store)).toEqual([A]);
  });

  it("reads corrupt storage, or none at all, as an empty list", () => {
    const store = memory();
    store.data.set(`eunomia_approves:${WALLET}`, "{not json");
    expect(listApprovedFor(WALLET, store)).toEqual([]);
    expect(listApprovedFor(WALLET, null)).toEqual([]);
    expect(() => rememberApprovedFor(WALLET, A, null)).not.toThrow();
  });
});
