// The treasury WASM the app instantiates for every new user treasury.
//
// Deliberately dependency-free: both the browser bundle and the serverless relay import it,
// and the relay runs outside Vite, where anything reaching `import.meta.env` breaks.
//
// v4 (2026-10-19): a calendar-month budget, monthly caps per payee, task budgets (a Leash
// limited to named payees) and a deposit cap fixed at deploy. Error codes 14-17. Carries
// v3.5's MAX_BATCH ceiling and the surfaces a compliance proof binds to forward unchanged.
//
// Contracts are immutable: a treasury keeps running the code it was born with. When this hash
// moves, the old one has to stay admitted by the relay (see relayGuard.allowedWasmHashes), or
// every owner of an older treasury loses the passkey path into their own funds.
export const TREASURY_WASM_HASH =
  "c11a5c63e610be259cdcf23d276fdf6f3069fdc6069c4d713b52d556f24238ec";

/** Treasury code this app deployed in the past and must keep able to spend. Mainnet starts at
 *  v4, so there is none yet. Append here when the shipped hash moves; never replace. */
export const LEGACY_TREASURY_WASM_HASHES: string[] = [];

/** Treasury v5: a budget per agent, payments held for the owner's approval, a second
 *  approver. On mainnet since 2026-12-25. Append here when a new v5 wasm is installed, here
 *  and nowhere else; never replace: this one list is what makes the app open a v5 treasury
 *  (userTreasury.runsTreasuryCode) and the relay sponsor its calls
 *  (relayGuard.allowedWasmHashes), so the two cannot be a release apart. */
export const TREASURY_V5_WASM_HASHES: string[] = [
  "3833fe3a4a6d781d688bffe2f0433ce862922af53dabbd5470b62348b174af67",
];

/** Every treasury code this app accepts as its own: what it deploys today, what it deployed
 *  before, and v5. */
export const treasuryWasmHashes = (): string[] => [
  TREASURY_WASM_HASH,
  ...LEGACY_TREASURY_WASM_HASHES,
  ...TREASURY_V5_WASM_HASHES,
];

/** Which treasury a code hash is: 5, 4 (today's and the ones before it), or null for code
 *  that is not ours. The code decides, not what the contract says about itself — the same
 *  reason ownership is never taken on a contract's word. `v5` is the list above; a test
 *  passes its own. */
export function codeVersionOf(hash: string | null, v5: string[] = TREASURY_V5_WASM_HASHES): 5 | 4 | null {
  if (!hash) return null;
  const seen = hash.toLowerCase();
  if (v5.some((h) => h.toLowerCase() === seen)) return 5;
  if ([TREASURY_WASM_HASH, ...LEGACY_TREASURY_WASM_HASHES].some((h) => h.toLowerCase() === seen)) return 4;
  return null;
}
