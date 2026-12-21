// A refusal an external agent met is invisible to this dashboard by default, and the reason
// is structural: the contract reverts, so it emits no event, and the refused call never
// reaches a ledger at all (the RPC answers from simulation). The only durable record is the
// request the agent files about it — `request_exception` writes payee, amount, task and the
// contract's own error codes onto the agent's own Stellar account, with a transaction hash.
//
// So the ledger reads those. An agent running on someone else's machine through eunomia-mcp
// now shows up in the owner's ledger the same way the one on this device does.
import { useEffect, useState } from "react";
import type { FeedEvent } from "./events";
import { fetchAgentExceptions, type ExceptionRequest } from "./exceptions";
import { contractMsg } from "./wallet-errors";
import { tx } from "./i18n";

const short = (a: string) => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

const why = (codes: number[]): string => {
  const first = codes[0];
  if (first === undefined) return tx("Refused by your rules", "Kuralların reddetti");
  const text = contractMsg(first);
  if (!text) return tx(`Refused — contract error #${first}`, `Reddedildi — sözleşme hatası #${first}`);
  // The table writes full sentences; a ledger row is not one.
  return text.replace(/\.$/, "");
};

/** The agent's filed refusals as ledger rows, newest first is the caller's business. */
export function rejectionsToFeed(reqs: ExceptionRequest[], treasuryId: string): FeedEvent[] {
  return reqs.map((r) => ({
    id: `x-${r.id}`,
    kind: "blocked",
    // Dot-separated, not dashed: the contract's own wording already carries an em dash.
    label: tx(
      `Agent payment refused · ${why(r.reasonCodes)} · ${short(r.payee)}`,
      `Ajanın ödemesi reddedildi · ${why(r.reasonCodes)} · ${short(r.payee)}`,
    ),
    // The request's own transaction is the proof, but Horizon's account-data view doesn't
    // carry it; the entry is the evidence and the Agent page links the account.
    txHash: "",
    at: new Date(r.requestedAt * 1000).toISOString(),
    amountXlm: Number(r.amount) / 1e7,
    treasuryId,
  }));
}

/** The refusals the treasury's current agent has filed, as ledger rows. Empty while no agent
 *  is on a Leash — the entries live on the agent's account, so there is nowhere to read. */
const NONE: FeedEvent[] = [];

export function useAgentRejections(agent: string | readonly string[] | null, treasuryId: string, refreshKey = 0): FeedEvent[] {
  // One agent on a v4 treasury, several on a v5 one. Keyed by who it was read for, so a
  // revoked agent can't leave its refusals on screen — and so nothing has to be cleared from
  // inside the effect. The key is a string, so a fresh array of the same agents reads nothing.
  const key = agentsKey(agent);
  const [read, setRead] = useState<{ key: string; rows: FeedEvent[] }>({ key: "", rows: NONE });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void Promise.all(
      key.split(",").map((a) =>
        fetchAgentExceptions(a, treasuryId)
          .then((reqs) => rejectionsToFeed(reqs, treasuryId))
          // Horizon down, or the agent account not created yet — the ledger simply has no
          // refusals to show for that agent, which is also what it showed before this existed.
          .catch(() => NONE),
      ),
    ).then((lists) => alive && setRead({ key, rows: lists.flat() }));
    return () => {
      alive = false;
    };
  }, [key, treasuryId, refreshKey]);
  return key && read.key === key ? read.rows : NONE;
}

/** One agent or several as one stable string: what an effect can depend on. */
export function agentsKey(agent: string | readonly string[] | null): string {
  if (!agent) return "";
  return typeof agent === "string" ? agent : [...agent].sort().join(",");
}

/** One minute: the app logs its telemetry row the same second the contract answers, and the
 *  agent files its request right after. Wider than that and two genuine refusals of the same
 *  amount would collapse into one. */
const SAME_REFUSAL_MS = 60_000;

/** A refusal made from this device reaches the ledger twice — once as the app's own activity
 *  row, once as the request the agent filed about it. Same event: keep the filed one, which
 *  names the payee and the rule. Matched on amount and a one-minute window, because that is
 *  all the two records share. Pure. */
export function dedupeRefusals(rows: FeedEvent[]): FeedEvent[] {
  const filed = rows.filter((e) => e.kind === "blocked" && e.id.startsWith("x-"));
  if (filed.length === 0) return rows;
  return rows.filter((e) => {
    if (e.kind !== "blocked" || e.id.startsWith("x-")) return true;
    const at = Date.parse(e.at);
    return !filed.some(
      (f) =>
        (e.amountXlm === undefined || f.amountXlm === undefined || Math.abs(f.amountXlm - e.amountXlm) < 1e-7) &&
        Math.abs(Date.parse(f.at) - at) <= SAME_REFUSAL_MS,
    );
  });
}
