// A v5 treasury opened by someone who answers its held payments without owning it: the
// second approver, or an agent looking at its own requests.
//
// The owner's treasury lives in TreasuryProvider, which refuses any treasury the connected
// wallet does not administer — the check that keeps a stranger's contract from being adopted
// and funded. This hook is the other door, and a narrow one: it reads the treasury, asks the
// chain who the connected address is to it (lib/holdDesk.openForViewer), and offers exactly
// the three things that role may do. It never adds the treasury to "my treasuries".
//
// No screen uses it yet. The rules a screen needs before it draws a button are pure functions
// (lib/treasuryV5.holdOptions, lib/holdDesk.releaseProblem / refuseProblem / stopProblem).
import { useCallback, useEffect, useRef, useState } from "react";
import { executorFor } from "../lib/walletKit";
import { useWalletAddress } from "../lib/useWalletAddress";
import { rememberApprovedFor } from "../lib/approverStore";
import {
  openForViewer,
  pendingMsg,
  refuseHold,
  refuseProblem,
  releaseHold,
  releaseProblem,
  stopProblem,
  stopSpending,
  viewerRefusalMsg,
  type DeskOutcome,
  type ViewerRefusal,
} from "../lib/holdDesk";
import { makeTreasuryV5, type Role, type TreasuryV5, type V5State } from "../lib/treasuryV5";
import { sendErr } from "../lib/wallet-errors";
import { useToast } from "./toastContext";

export interface HoldDesk {
  address: string | null;
  /** the treasury as last read; null before the first read, and when it was refused */
  state: V5State | null;
  /** who the connected address is to it; null with `state` */
  role: Exclude<Role, "none"> | null;
  /** why it was not opened (`viewerRefusalMsg` words it); null when it was, or not yet read */
  refusal: ViewerRefusal | null;
  loading: boolean;
  /** one wallet action at a time */
  busy: null | "hold" | "pause";
  refresh: () => Promise<void>;
  /** Release a held payment. An approver can only ever release one to an approved payee;
   *  `addPayee` and `pasted` are the owner's, should the owner use this door. */
  approve: (id: bigint, opts?: { addPayee: boolean; pasted?: string }) => Promise<DeskOutcome>;
  decline: (id: bigint) => Promise<DeskOutcome>;
  /** Freeze spending. Only the owner can start it again. */
  pause: () => Promise<DeskOutcome>;
}

const invalid = (msg: string): DeskOutcome => ({ ok: false, msg, validation: true });

export function useHoldDesk(treasuryId: string | null): HoldDesk {
  const { toast } = useToast();
  const address = useWalletAddress();
  const [view, setView] = useState<{ key: string; state: V5State | null; role: Exclude<Role, "none"> | null; refusal: ViewerRefusal | null }>({
    key: "",
    state: null,
    role: null,
    refusal: null,
  });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<HoldDesk["busy"]>(null);

  // What is shown belongs to one address looking at one treasury; a switch of either must not
  // leave the previous pair's holds on screen with live buttons under them.
  const key = address && treasuryId ? `${address}:${treasuryId}` : "";
  const current = view.key === key ? view : { key, state: null, role: null, refusal: null };

  const seq = useRef(0);
  const load = useCallback(async (id: string, addr: string) => {
    const mine = ++seq.current;
    const readKey = `${addr}:${id}`;
    setLoading(true);
    try {
      const opened = await openForViewer(id, addr);
      if (mine !== seq.current) return;
      if (opened.ok) {
        setView({ key: readKey, state: opened.state, role: opened.role, refusal: null });
        if (opened.role === "approver") rememberApprovedFor(addr, id);
      } else {
        setView({ key: readKey, state: null, role: null, refusal: opened.why });
        toast("error", viewerRefusalMsg(opened.why));
      }
    } catch (e) {
      if (mine !== seq.current) return;
      // Unreadable is not the same as refused: what was read before stays, the reason is logged.
      console.error("[hold desk] could not read", id, e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!address || !treasuryId) return;
    void (async () => {
      await load(treasuryId, address);
    })();
  }, [address, treasuryId, load]);

  const refresh = useCallback(async () => {
    if (address && treasuryId) await load(treasuryId, address);
  }, [address, treasuryId, load]);

  const run = useCallback(
    async (lock: "hold" | "pause", pending: string, act: (t: TreasuryV5, viewer: string, s: V5State) => Promise<DeskOutcome>): Promise<DeskOutcome> => {
      const s = current.state;
      if (!address || !treasuryId || !s) return { ok: false, msg: "" };
      setBusy(lock);
      toast("info", pending);
      try {
        const out = await act(makeTreasuryV5(treasuryId, await executorFor(address)), address, s);
        toast(out.ok ? "success" : "error", out.msg, out.ok && out.hash ? { hash: out.hash } : undefined);
        if (out.ok) await load(treasuryId, address);
        return out;
      } catch (e) {
        const msg = sendErr(e);
        toast("error", msg);
        return { ok: false, msg };
      } finally {
        setBusy(null);
      }
    },
    [address, treasuryId, current.state, load, toast],
  );

  const approve = useCallback(
    async (id: bigint, opts: { addPayee: boolean; pasted?: string } = { addPayee: false }): Promise<DeskOutcome> => {
      if (!current.state) return { ok: false, msg: "" };
      const problem = releaseProblem(address, current.state, id, opts);
      if (problem) return invalid(problem);
      return run("hold", pendingMsg("release"), (t, viewer, s) => releaseHold(t, viewer, s, id, opts));
    },
    [address, current.state, run],
  );

  const decline = useCallback(
    async (id: bigint): Promise<DeskOutcome> => {
      if (!current.state) return { ok: false, msg: "" };
      const problem = refuseProblem(address, current.state, id);
      if (problem) return invalid(problem);
      return run("hold", pendingMsg("decline"), (t, viewer, s) => refuseHold(t, viewer, s, id));
    },
    [address, current.state, run],
  );

  const pause = useCallback(async (): Promise<DeskOutcome> => {
    if (!current.state) return { ok: false, msg: "" };
    const problem = stopProblem(address, current.state);
    if (problem) return invalid(problem);
    return run("pause", pendingMsg("pause"), (t, viewer, s) => stopSpending(t, viewer, s));
  }, [address, current.state, run]);

  return {
    address,
    state: current.state,
    role: current.role,
    refusal: current.refusal,
    loading,
    busy,
    refresh,
    approve,
    decline,
    pause,
  };
}
