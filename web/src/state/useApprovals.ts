// The Approvals page's data, read for whoever is looking: the owner of the open treasury, or
// a second approver who was handed a treasury id. Both come out as one `ApprovalsModel`
// (lib/approvals.ts), which is all the page draws from.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { NETWORK_PASSPHRASE, RPC_URL } from "../config";
import {
  answeredHolds,
  holdItems,
  passedToday,
  sortWaiting,
  type ApprovalsModel,
  type BudgetItem,
  type ExceptionItem,
  type WaitingItem,
} from "../lib/approvals";
import { currentLinkedRequest, dismissLinkedRequest, subscribeLinkedRequest, type LinkedRequest } from "../lib/budgetRequestLink";
import { exceptionStatus, fetchAgentExceptions, ownerActionFor, type ExceptionRequest } from "../lib/exceptions";
import { tx } from "../lib/i18n";
import { tokenCodeOf } from "../lib/token";
import { Client } from "../lib/treasuryClient";
import type { AgentBudget } from "../lib/treasuryV5";
import { useAnalyticsScore } from "../lib/useAnalytics";
import { useNow } from "../lib/useNow";
import type { HoldDesk } from "./useHoldDesk";
import { useTreasury } from "./useTreasury";

/** The budget request this page was opened with, if any, shared with the Agent page's card. */
export function useLinkedRequest(): LinkedRequest | null {
  return useSyncExternalStore(subscribeLinkedRequest, currentLinkedRequest, () => null);
}

export interface ExceptionRow extends ExceptionRequest {
  agent: string;
  payeeAllowed: boolean;
}

/** Every request the treasury's agents filed about a refused payment, with whether the
 *  treasury accepts each payee now. Tagged with what it was read for, so a switch of treasury
 *  never shows the previous one's requests under live buttons. */
export function useExceptionRows(agents: readonly string[], treasuryId: string | null, refreshKey: number): { rows: ExceptionRow[]; err: string } {
  const key = `${treasuryId ?? ""}:${agents.join(",")}`;
  const [loaded, setLoaded] = useState<{ key: string; rows: ExceptionRow[]; err: string }>({ key: "", rows: [], err: "" });

  useEffect(() => {
    if (!treasuryId || agents.length === 0) return;
    const readKey = `${treasuryId}:${agents.join(",")}`;
    let cancelled = false;
    const client = new Client({ contractId: treasuryId, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });
    void (async () => {
      try {
        const perAgent = await Promise.all(
          agents.map(async (agent) => {
            const reqs = await fetchAgentExceptions(agent, treasuryId);
            return Promise.all(
              reqs.map(async (r): Promise<ExceptionRow> => {
                let payeeAllowed = false;
                try {
                  payeeAllowed = (await client.is_payee({ payee: r.payee })).result;
                } catch {
                  /* unreadable → treated as not yet allowed */
                }
                return { ...r, agent, payeeAllowed };
              }),
            );
          }),
        );
        if (!cancelled) setLoaded({ key: readKey, rows: perAgent.flat(), err: "" });
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : tx("Could not read the agent's requests.", "Ajanın istekleri okunamadı.");
        // A failed refresh keeps the rows already read for this same treasury.
        setLoaded((prev) => ({ key: readKey, rows: prev.key === readKey ? prev.rows : [], err: msg }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // `key` stands for the agents and the treasury; the array itself is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshKey]);

  return loaded.key === key ? { rows: loaded.rows, err: loaded.err } : { rows: [], err: "" };
}

/** Which of a budget request's payees the treasury accepts — a budget approves none. */
function usePayeesApproved(linked: LinkedRequest | null, treasuryId: string | null, refreshKey: number): Record<string, boolean | undefined> {
  const r = linked?.verified ? linked.request : null;
  const usable = !!r && r.treasury === treasuryId;
  const key = usable && r ? `${r.treasury}:${r.payees.join(",")}` : "";
  const [approved, setApproved] = useState<{ key: string; map: Record<string, boolean> }>({ key: "", map: {} });
  useEffect(() => {
    if (!usable || !r) return;
    let cancelled = false;
    const client = new Client({ contractId: r.treasury, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });
    void Promise.all(
      r.payees.map(async (p) => [p, await client.is_payee({ payee: p }).then((x) => x.result).catch(() => false)] as const),
    ).then((pairs) => {
      if (!cancelled) setApproved({ key: `${r.treasury}:${r.payees.join(",")}`, map: Object.fromEntries(pairs) });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshKey]);
  return approved.key === key ? approved.map : {};
}

/** Everything waiting for the owner of the open treasury. */
export function useOwnerApprovals(): ApprovalsModel {
  const t = useTreasury();
  const treasuryId = t.treasuryId ?? "";
  const nowSec = Math.floor(useNow(true) / 1000);
  const linked = useLinkedRequest();
  const session = t.lifecycle?.session ?? null;

  const agents: AgentBudget[] = useMemo(() => {
    if (t.v5) return t.v5.agents;
    if (!session) return [];
    return [
      {
        agent: session.agent,
        validUntil: Number(session.valid_until),
        limit: session.limit,
        spent: session.spent,
        payees: t.lifecycle?.v4?.sessionPayees ?? [],
      },
    ];
  }, [t.v5, session, t.lifecycle?.v4?.sessionPayees]);
  const agentIds = useMemo(() => agents.map((a) => a.agent), [agents]);

  const exceptions = useExceptionRows(agentIds, t.treasuryId, t.refreshKey);
  const payeesApproved = usePayeesApproved(linked, t.treasuryId, t.refreshKey);
  const analytics = useAnalyticsScore(treasuryId, t.refreshKey);

  const items = useMemo((): WaitingItem[] => {
    const out: WaitingItem[] = [];
    if (t.v5) out.push(...holdItems(t.v5, t.address, nowSec));
    if (t.state) {
      for (const r of exceptions.rows) {
        if (exceptionStatus(r, t.state, t.lifecycle, r.payeeAllowed, nowSec) === "resolved") continue;
        const action =
          r.reasonCodes
            .map(ownerActionFor)
            .find(
              (a) =>
                a.kind !== "none" &&
                !(a.kind === "pause" && !(t.lifecycle?.paused ?? t.v5?.paused)) &&
                !(a.kind === "whitelist" && r.payeeAllowed),
            ) ?? null;
        const row: ExceptionItem = {
          kind: "exception",
          key: `exception:${r.agent}:${r.id}`,
          at: r.requestedAt,
          amount: r.amount,
          agent: r.agent,
          request: r,
          payeeAllowed: r.payeeAllowed,
          action,
        };
        out.push(row);
      }
    }
    if (linked?.request && linked.verified && linked.request.treasury === t.treasuryId) {
      const r = linked.request;
      const row: BudgetItem = {
        kind: "budget",
        key: `budget:${r.agent}:${r.expires}`,
        // a link says when it stops being valid, a day after it was made
        at: r.expires - 24 * 3600,
        amount: linked.item ? linked.item.total : r.limit,
        agent: r.agent,
        request: r,
        item: linked.item,
        knownAgent: agentIds.includes(r.agent) || t.state?.agent === r.agent,
        payeesApproved,
        itemProblems: linked.itemProblems,
      };
      out.push(row);
    }
    return sortWaiting(out);
  }, [t.v5, t.state, t.lifecycle, t.address, t.treasuryId, nowSec, exceptions.rows, linked, payeesApproved, agentIds]);

  const history = analytics.events;
  // The clock is read for the day, not the second: the count only changes at midnight.
  const day = new Date(nowSec * 1000).toDateString();
  const passed = useMemo(
    () => (analytics.status === "loading" && history.length === 0 ? null : passedToday(history, new Date(day))),
    [analytics.status, history, day],
  );
  const answered = useMemo(() => answeredHolds(history), [history]);

  return {
    viewer: "owner",
    viewerAddress: t.address,
    treasuryId,
    tokenCode: t.tokenCode,
    nowSec,
    loading: t.loading && !t.state,
    error: exceptions.err,
    rules: t.v5 ? { ...t.v5.approval, approver: t.v5.approver } : null,
    paused: t.v5?.paused ?? t.lifecycle?.paused ?? false,
    dailyLimit: t.state?.dailyLimit ?? 0n,
    daySpent: t.state?.daySpent ?? 0n,
    agents,
    items,
    answered,
    passed,
    history,
    busy: t.busy,
    actions: {
      approveHold: t.approveHeld,
      declineHold: t.declineHeld,
      approvePayee: t.whitelist,
      resume: t.togglePause,
      approveBudget: async (r) => {
        const res = await t.approveBudget(r);
        if (res.ok) dismissLinkedRequest();
        return res;
      },
      dismissBudget: dismissLinkedRequest,
      updateRules: t.updateApproval,
      nameApprover: t.nameApprover,
      removeApprover: t.removeApprover,
    },
  };
}

/** How many things wait for the owner of the open treasury — the number on the tab. */
export function useWaitingCount(): number {
  const t = useTreasury();
  const linked = useLinkedRequest();
  const session = t.lifecycle?.session ?? null;
  const agentIds = useMemo(
    () => (t.v5 ? t.v5.agents.map((a) => a.agent) : session ? [session.agent] : []),
    [t.v5, session],
  );
  const exceptions = useExceptionRows(agentIds, t.treasuryId, t.refreshKey);
  // The clock as it last ticked: the tab does not re-render every second for a number.
  const nowSec = Math.floor(useNow(false) / 1000);
  if (!t.treasuryId || !t.state) return 0;
  const pending = exceptions.rows.filter((r) => exceptionStatus(r, t.state!, t.lifecycle, r.payeeAllowed, nowSec) !== "resolved").length;
  const budget = linked?.request && linked.verified && linked.request.treasury === t.treasuryId ? 1 : 0;
  return (t.v5?.holds.length ?? 0) + pending + budget;
}

/** A treasury's held payments as a second approver (or an agent looking at its own) sees
 *  them; null until the treasury has been read and this address let in. */
export function useApproverApprovals(desk: HoldDesk, treasuryId: string | null): ApprovalsModel | null {
  const nowSec = Math.floor(useNow(true) / 1000);
  const analytics = useAnalyticsScore(treasuryId ?? "", 0);
  const s = desk.state;
  const history = analytics.events;
  const day = new Date(nowSec * 1000).toDateString();
  const passed = useMemo(
    () => (analytics.status === "loading" && history.length === 0 ? null : passedToday(history, new Date(day))),
    [analytics.status, history, day],
  );
  const answered = useMemo(() => answeredHolds(history), [history]);
  const items = useMemo(() => (s ? sortWaiting(holdItems(s, desk.address, nowSec)) : []), [s, desk.address, nowSec]);
  if (!s || !desk.role || desk.role === "owner" || !treasuryId) return null;
  return {
    viewer: desk.role,
    viewerAddress: desk.address,
    treasuryId,
    tokenCode: tokenCodeOf(s.token),
    nowSec,
    loading: false,
    error: "",
    rules: { ...s.approval, approver: s.approver },
    paused: s.paused,
    dailyLimit: s.dailyLimit,
    daySpent: s.daySpent,
    agents: s.agents,
    items,
    answered,
    passed,
    history,
    busy: desk.busy,
    actions: {
      approveHold: (id, opts) => desk.approve(id, opts),
      declineHold: (id) => desk.decline(id),
      ...(desk.role === "approver" ? { pause: () => desk.pause() } : {}),
    },
  };
}
