// Answering held payments: the checks that stand between a button and the chain.
//
// treasuryV5.ts says what the contract allows; this file is what a screen calls. Each action
// looks at the treasury as it was last read, refuses here what the chain would refuse there
// (and what the app refuses on its own account: an address an agent wrote is not paid until
// the owner has pasted the same one), and only then asks for a signature. The owner's pages
// and a second approver's reach the chain through the same three functions.
//
// It also opens a treasury for someone who does not own it. The owner's path (state/
// treasury.tsx) refuses any treasury whose admin is not the connected wallet, and must keep
// doing so; an approver is let in here instead, to this and nothing else.
import { tx } from "./i18n";
import { isValidContractId, runsTreasuryCode, type PayResult } from "./userTreasury";
import {
  approveHold,
  declineHold,
  holdOptions,
  pastedPayeeMatches,
  pauseBy,
  readOnlyV5,
  readV5State,
  roleOf,
  treasuryVersion,
  type ReleaseBlock,
  type Role,
  type TreasuryV5,
  type V5Reads,
  type V5State,
} from "./treasuryV5";

/** What an action came to — the shape every treasury action in the app answers with
 *  (state/treasuryContext.ActionOutcome). validation:true = no signature was asked for. */
export interface DeskOutcome {
  ok: boolean;
  msg: string;
  hash?: string;
  validation?: boolean;
}

const invalid = (msg: string): DeskOutcome => ({ ok: false, msg, validation: true });

/** A submitted call's result as an outcome: `done` when the chain took it, the contract's own
 *  refusal when it did not. */
export const outcomeOf = (res: PayResult, done: string): DeskOutcome =>
  res.ok
    ? { ok: true, msg: done, hash: res.hash }
    : { ok: false, msg: tx(`Blocked: ${res.errorMessage}`, `Reddedildi: ${res.errorMessage}`) };

/** Why a held payment cannot be released, as the person looking at it should read it. */
export function releaseBlockMsg(block: ReleaseBlock): string {
  switch (block) {
    case "not-yours":
      return tx(
        "Only the owner or the second approver can release a held payment.",
        "Bekleyen ödemeyi yalnız kasanın sahibi ya da ikinci onaylayıcı serbest bırakabilir.",
      );
    case "paused":
      return tx(
        "The treasury is paused — nothing is released until the owner resumes it.",
        "Kasa durdurulmuş — sahibi devam ettirene kadar hiçbir ödeme serbest bırakılmaz.",
      );
    case "expired":
      return tx(
        "This payment waited too long — it can only be declined now.",
        "Bu ödeme çok uzun bekledi — artık yalnız reddedilebilir.",
      );
    case "owner-only":
      return tx(
        "This payment goes to an address the owner had not approved — only the owner can release it.",
        "Bu ödeme sahibin onaylamadığı bir adrese gidiyor — yalnız sahip serbest bırakabilir.",
      );
    case "payee-removed":
      return tx(
        "The owner has removed this payee since — only the owner can release it.",
        "Sahip bu alıcıyı sonradan kaldırdı — yalnız sahip serbest bırakabilir.",
      );
    case "budget-ended":
      return tx(
        "The agent that asked no longer has a live budget — give it one first, or decline.",
        "İsteyen ajanın artık geçerli bir bütçesi yok — önce bütçe ver ya da reddet.",
      );
  }
}

/** What is said while the wallet is being asked to sign. */
export function pendingMsg(what: "release" | "decline" | "pause"): string {
  switch (what) {
    case "release":
      return tx("Releasing the payment — confirm in your wallet…", "Ödeme serbest bırakılıyor — cüzdanında onayla…");
    case "decline":
      return tx("Declining the payment — confirm in your wallet…", "Ödeme reddediliyor — cüzdanında onayla…");
    case "pause":
      return tx("Pausing — confirm in your wallet…", "Durduruluyor — cüzdanında onayla…");
  }
}

const goneMsg = () => tx("That payment is no longer waiting.", "Bu ödeme artık beklemiyor.");
const now = () => Math.floor(Date.now() / 1000);

/** Why `viewer` cannot release hold `id` like this, or null when the signature may be asked
 *  for. Pure, so a screen can show the reason beside a button it has switched off.
 *
 *  `addPayee` also approves the address for good (the owner's choice alone). Either way, when
 *  the address is not one the owner has approved, the payment is released only once `pasted`
 *  is that same address from the owner's own source: the one on the hold was written by the
 *  agent, and a single payment to a look-alike is still money gone. */
export function releaseProblem(
  viewer: string | null,
  s: V5State,
  id: bigint,
  opts: { addPayee: boolean; pasted?: string },
  nowSec: number = now(),
): string | null {
  const hold = s.holds.find((h) => h.id === id);
  if (!hold) return goneMsg();
  const can = holdOptions(viewer, hold, s, nowSec);
  if (!can.canApprove) return releaseBlockMsg(can.blocked ?? "not-yours");
  if (opts.addPayee && !can.canApproveAndAddPayee) {
    return hold.payeeApproved
      ? tx("That address is already approved.", "Bu adres zaten onaylı.")
      : tx(
          "Only the owner can approve an address along with the payment.",
          "Ödemeyle birlikte adresi onaylamak yalnız sahibin işi.",
        );
  }
  if (can.needsPastedPayee && !pastedPayeeMatches(opts.pasted ?? "", hold.to)) {
    return (opts.pasted ?? "").trim()
      ? tx(
          "The address you pasted is not the one your agent wrote — nothing was sent.",
          "Yapıştırdığın adres ajanın yazdığıyla aynı değil — hiçbir şey gönderilmedi.",
        )
      : tx(
          "Paste the address you mean to pay, from your own source — it has to match the one your agent wrote.",
          "Ödemek istediğin adresi kendi kaynağından yapıştır — ajanın yazdığıyla aynı olmalı.",
        );
  }
  return null;
}

/** What a release says once the chain has taken it. */
export const releasedMsg = (addPayee: boolean): string =>
  tx("Released ✓ — the payment was sent.", "Serbest bırakıldı ✓ — ödeme gönderildi.") +
  (addPayee ? tx(" The address is approved from now on.", " Adres artık onaylı.") : "");

/** Release a held payment as `viewer`: checked against the treasury as last read
 *  (`releaseProblem`), then signed. */
export async function releaseHold(
  t: TreasuryV5,
  viewer: string,
  s: V5State,
  id: bigint,
  opts: { addPayee: boolean; pasted?: string },
  nowSec: number = now(),
): Promise<DeskOutcome> {
  const problem = releaseProblem(viewer, s, id, opts, nowSec);
  if (problem) return invalid(problem);
  return outcomeOf(await approveHold(t, viewer, id, opts.addPayee), releasedMsg(opts.addPayee));
}

/** Why `viewer` cannot decline hold `id`, or null. The owner, the approver, or the agent that
 *  asked may; it works while the treasury is paused, and on a hold whose time has passed. */
export function refuseProblem(viewer: string | null, s: V5State, id: bigint, nowSec: number = now()): string | null {
  const hold = s.holds.find((h) => h.id === id);
  if (!hold) return goneMsg();
  if (holdOptions(viewer, hold, s, nowSec).canDecline) return null;
  return tx(
    "Only the owner, the second approver or the agent that asked can decline this payment.",
    "Bu ödemeyi yalnız sahip, ikinci onaylayıcı ya da isteyen ajan reddedebilir.",
  );
}

export const declinedMsg = (): string => tx("Declined ✓ — nothing was paid.", "Reddedildi ✓ — para gönderilmedi.");

/** Say no to a held payment as `viewer`. */
export async function refuseHold(
  t: TreasuryV5,
  viewer: string,
  s: V5State,
  id: bigint,
  nowSec: number = now(),
): Promise<DeskOutcome> {
  const problem = refuseProblem(viewer, s, id, nowSec);
  if (problem) return invalid(problem);
  return outcomeOf(await declineHold(t, viewer, id), declinedMsg());
}

/** Why `viewer` cannot pause through `pause_by`, or null. */
export function stopProblem(viewer: string | null, s: V5State): string | null {
  const role = roleOf(viewer, s);
  if (role !== "owner" && role !== "approver") {
    return tx(
      "Only the owner or the second approver can pause this treasury.",
      "Bu kasayı yalnız sahibi ya da ikinci onaylayıcı durdurabilir.",
    );
  }
  if (s.paused) return tx("The treasury is already paused.", "Kasa zaten durdurulmuş.");
  return null;
}

/** Freeze spending as `viewer` — the owner or the approver. Stopping is the safe direction,
 *  so the second person may do it; starting again is the owner's. */
export async function stopSpending(t: TreasuryV5, viewer: string, s: V5State): Promise<DeskOutcome> {
  const problem = stopProblem(viewer, s);
  if (problem) return invalid(problem);
  return outcomeOf(
    await pauseBy(t, viewer),
    roleOf(viewer, s) === "owner"
      ? tx("Treasury paused — spending is frozen.", "Kasa durduruldu — harcama donduruldu.")
      : tx(
          "Treasury paused — spending is frozen. Only the owner can resume it.",
          "Kasa durduruldu — harcama donduruldu. Yalnız sahibi devam ettirebilir.",
        ),
  );
}

// ---- a treasury opened by someone who does not own it ---------------------------------

/** Why a treasury was not opened for this viewer. */
export type ViewerRefusal =
  /** not a contract id, not on chain, or not running treasury code this app ships */
  | "not-a-treasury"
  /** an older treasury: it has no held payments and no second approver */
  | "not-v5"
  /** the connected address is neither its owner, its approver, nor one of its agents */
  | "no-role";

export type ViewerOpen = { ok: true; state: V5State; role: Exclude<Role, "none"> } | { ok: false; why: ViewerRefusal };

/** What `openForViewer` reads with — the chain, or stand-ins in a test. */
export interface ViewerDeps {
  runsOurCode: (contractId: string) => Promise<boolean>;
  reads: (contractId: string) => V5Reads;
}

const chainDeps: ViewerDeps = { runsOurCode: runsTreasuryCode, reads: readOnlyV5 };

/** Read a v5 treasury for an address that may not be its owner, and say who that address is
 *  to it. Fails closed, in the order of what is cheapest to fake: the id has to be a
 *  contract's, the contract has to run our code (a contract written to lie can name anyone
 *  its approver; the code hash is the one thing it cannot choose), it has to be v5, and the
 *  viewer has to be somebody to it. An unreachable RPC is a refusal, not an open door. */
export async function openForViewer(
  treasuryId: string,
  viewer: string | null,
  deps: ViewerDeps = chainDeps,
): Promise<ViewerOpen> {
  const id = treasuryId.trim();
  if (!viewer || !isValidContractId(id)) return { ok: false, why: "not-a-treasury" };
  const ours = await deps.runsOurCode(id).catch(() => false);
  if (!ours) return { ok: false, why: "not-a-treasury" };
  const client = deps.reads(id);
  if ((await treasuryVersion(client)) < 5) return { ok: false, why: "not-v5" };
  const state = await readV5State(client);
  const role = roleOf(viewer, state);
  if (role === "none") return { ok: false, why: "no-role" };
  return { ok: true, state, role };
}

/** The refusal, for the person who pasted the id. */
export function viewerRefusalMsg(why: ViewerRefusal): string {
  switch (why) {
    case "not-a-treasury":
      return tx("That isn't a Eunomia treasury, so it wasn't opened.", "Bu bir Eunomia kasası değil, o yüzden açılmadı.");
    case "not-v5":
      return tx(
        "That treasury is an earlier version — it has no payments waiting for approval.",
        "Bu kasa eski bir sürüm — onay bekleyen ödemesi olmaz.",
      );
    case "no-role":
      return tx(
        "This wallet is not that treasury's owner, approver or agent, so it wasn't opened.",
        "Bu cüzdan o kasanın sahibi, onaylayıcısı ya da ajanı değil, o yüzden açılmadı.",
      );
  }
}
