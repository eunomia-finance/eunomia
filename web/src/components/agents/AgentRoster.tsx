// The agents of a v5 treasury: one row per budget. It is the page's contrasting panel, as the
// single Leash is on a v4 treasury — whoever may spend is the thing to see first. A row says
// what is left, until when, whom the agent may pay, and whether anything of its waits for the
// owner; its two actions are the two things an owner does to a budget: give a new one, or take
// it away.
import { EXPLORER, fmtXlm, shortAddr } from "../../config";
import type { RosterRow } from "../../lib/agentRoster";
import { countdown } from "../../lib/countdown";
import { tx } from "../../lib/i18n";
import { MAX_AGENTS } from "../../lib/treasuryV5";
import "./agents.css";

interface Props {
  rows: RosterRow[];
  tokenCode: string;
  /** the page's clock, in milliseconds */
  now: number;
  /** a signature is in flight somewhere on the page */
  busy: boolean;
  /** the form to connect one more is not open already */
  canAdd: boolean;
  onAdd: () => void;
  onRenew: (agent: string) => void;
  onRevoke: (agent: string) => void;
  onRevokeAll: () => void;
}

export default function AgentRoster({ rows, tokenCode, now, busy, canAdd, onAdd, onRenew, onRevoke, onRevokeAll }: Props) {
  const open = rows.filter((r) => r.state === "open").length;
  const full = rows.filter((r) => r.state !== "ended").length >= MAX_AGENTS;

  return (
    <section className="roster is-contrast" aria-label={tx("Agents", "Ajanlar")}>
      <header className="roster__head">
        <div className="eyebrow">
          {tx("Agents", "Ajanlar")} · {tx(`${open} of ${rows.length} may pay`, `${rows.length} ajandan ${open} tanesi ödeyebilir`)}
        </div>
        {rows.length > 1 && (
          <button className="danger-link" onClick={onRevokeAll} disabled={busy} type="button">
            {tx("Take every budget away", "Hepsinin bütçesini geri al")}
          </button>
        )}
      </header>

      {rows.map((r) => (
        <article key={r.agent} className={`roster__row is-${r.state}`}>
          <div className="roster__who">
            <a className="num roster__key" href={`${EXPLORER}/account/${r.agent}`} target="_blank" rel="noreferrer" title={r.agent}>
              {shortAddr(r.agent)} ↗
            </a>
            <span className="roster__state">{stateLine(r, now)}</span>
          </div>

          <div className="roster__left">
            <span className="num">{fmtXlm(r.left)}</span>
            <small>{tx(`${tokenCode} left`, `${tokenCode} kaldı`)}</small>
          </div>

          <div className="bar bar--thin roster__bar" role="img" aria-label={tx(`${r.usedPct}% of the budget used`, `Bütçenin %${r.usedPct} kadarı kullanıldı`)}>
            <div className="bar__fill" style={{ width: `${r.usedPct}%` }} />
          </div>

          <div className="roster__meta">
            <span>
              {tx(
                `${fmtXlm(r.spent)} of ${fmtXlm(r.limit)} ${tokenCode} spent`,
                `${fmtXlm(r.limit)} ${tokenCode} içinden ${fmtXlm(r.spent)} harcandı`,
              )}
              {" · "}
              {r.payees.length > 0
                ? tx(`pays only ${r.payees.map((p) => shortAddr(p)).join(", ")}`, `yalnız şunlara öder: ${r.payees.map((p) => shortAddr(p)).join(", ")}`)
                : tx("pays any payee you approved", "onayladığın her alıcıya öder")}
            </span>
            {r.waiting > 0 && (
              <a className="roster__wait" href="#approvals">
                {tx(
                  r.waiting === 1 ? "1 payment waits for you →" : `${r.waiting} payments wait for you →`,
                  `${r.waiting} ödemesi seni bekliyor →`,
                )}
              </a>
            )}
          </div>

          <div className="roster__acts">
            <button className="btn btn--ghost" onClick={() => onRenew(r.agent)} disabled={busy} type="button">
              {tx("New budget", "Yeni bütçe ver")}
            </button>
            <button className="btn btn--ghost" onClick={() => onRevoke(r.agent)} disabled={busy} type="button">
              {r.state === "ended" ? tx("Remove", "Listeden çıkar") : tx("Take the budget away", "Bütçeyi geri al")}
            </button>
          </div>
        </article>
      ))}

      <footer className="roster__foot">
        {full ? (
          <span>
            {tx(
              `${MAX_AGENTS} agents is the most a treasury keeps. Take one away to connect another.`,
              `Bir kasada en çok ${MAX_AGENTS} ajan olur. Yenisini bağlamak için birini çıkar.`,
            )}
          </span>
        ) : (
          canAdd && (
            <button className="btn btn--inv" onClick={onAdd} disabled={busy} type="button">
              + {tx("Connect another agent", "Bir ajan daha bağla")}
            </button>
          )
        )}
      </footer>
    </section>
  );
}

function stateLine(r: RosterRow, now: number): string {
  if (r.state === "ended") return tx("its time ran out — it cannot pay", "süresi doldu — ödeyemez");
  const left = countdown(r.validUntil * 1000 - now);
  if (r.state === "spent") return tx(`budget used up · ${left} left on the clock`, `bütçesi bitti · süresi ${left} daha açık`);
  return tx(`may pay for ${left} more`, `${left} daha ödeyebilir`);
}
