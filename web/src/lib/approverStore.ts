// The treasuries a wallet answers held payments for without owning them, remembered on this
// device.
//
// Nothing on chain lists them: the registry maps an owner to their treasuries, and a treasury
// names its approver, but there is no index from an approver back to the treasuries that
// named it. So the way in is the id the owner hands over, and what is kept here is only that
// the id was opened once — every opening still reads the chain and asks it who this wallet is
// (holdDesk.openForViewer). An id that stops answering "approver" is simply refused there.
//
// Kept apart from treasuryStore.ts on purpose: that list is "my treasuries", and the app
// adopts and funds what is on it.
import { defaultStore, type KVStore } from "./eventLedger";

const PREFIX = "eunomia_approves:";
const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

function load(address: string, store: KVStore | null): string[] {
  if (!store) return [];
  try {
    const raw = store.getItem(PREFIX + address);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((id): id is string => typeof id === "string" && CONTRACT_ID.test(id)) : [];
  } catch {
    return [];
  }
}

/** Every treasury this wallet has opened as someone other than its owner, oldest first. */
export function listApprovedFor(address: string, store: KVStore | null = defaultStore()): string[] {
  return load(address, store);
}

/** Remember that `address` opened `treasuryId` (a malformed id is ignored). */
export function rememberApprovedFor(address: string, treasuryId: string, store: KVStore | null = defaultStore()): void {
  if (!store || !CONTRACT_ID.test(treasuryId)) return;
  const ids = load(address, store);
  if (ids.includes(treasuryId)) return;
  try {
    store.setItem(PREFIX + address, JSON.stringify([...ids, treasuryId]));
  } catch {
    // storage full or blocked: not remembered, still opened
  }
}

/** Forget one. Local only — whether the wallet is still the approver is the treasury's to say. */
export function forgetApprovedFor(address: string, treasuryId: string, store: KVStore | null = defaultStore()): void {
  if (!store) return;
  const ids = load(address, store).filter((id) => id !== treasuryId);
  try {
    if (ids.length === 0) store.removeItem(PREFIX + address);
    else store.setItem(PREFIX + address, JSON.stringify(ids));
  } catch {
    // nothing to do: the list is as it was
  }
}
