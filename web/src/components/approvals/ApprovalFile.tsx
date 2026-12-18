// One waiting item, opened: what is asked, why it waits, what a yes would do, and the two
// buttons. The same file is the middle column on a desktop and the sheet on a phone.
//
// The safety rules are the ones the app already had (fifth review, F3) and they are not
// relaxed here: an address an agent wrote is shown whole and is acted on only after the owner
// has pasted the same address from their own source; a key this treasury has not worked with
// is approved only after the owner pastes the key their own agent printed; approving a budget
// approves no payee.
import { useState } from "react";
import { EXPLORER, shortAddr } from "../../config";
import { catalogName } from "../../lib/agentSetup";
import {
  agentGenitive,
  agentName,
  agoOf,
  currencyWord,
  fmtAmount,
  fmtNumber,
  fmtRound,
  leftOf,
  priorPayments,
  releaseBars,
  tagLabel,
  tagOf,
  type ApprovalsModel,
  type Bar,
  type BudgetItem,
  type ExceptionItem,
  type HoldItem,
  type WaitingItem,
} from "../../lib/approvals";
import { releaseBlockMsg } from "../../lib/holdDesk";
import { tx } from "../../lib/i18n";
import { pastedPayeeMatches } from "../../lib/treasuryV5";
import { contractMsg } from "../../lib/wallet-errors";

const BarRow = ({ label, bar, unit }: { label: string; bar: Bar; unit: string }) => (
  <div className={`apv__bar${bar.over ? " is-over" : ""}`}>
    <span>{label}</span>
    <div className="apv__track" aria-hidden="true">
      <u style={{ width: `${bar.usedPct}%` }} />
      <s style={{ width: `${bar.addPct}%` }} />
    </div>
    <span className="num">
      {fmtAmount(bar.before)} → {fmtAmount(bar.after)} / {fmtRound(bar.limit)}
      {unit ? ` ${unit}` : ""}
    </span>
  </div>
);

/** The paste box that stands between an address an agent wrote and anything done with it. */
function PasteGate({ value, onChange, expected, placeholder, label }: { value: string; onChange: (v: string) => void; expected: string; placeholder: string; label: string }) {
  const wrong = value.trim() !== "" && value.trim() !== expected;
  return (
    <>
      <input
        className={`apv__field${wrong ? " is-wrong" : ""}`}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className={`apv__hint${wrong ? " is-wrong" : ""}`}>
        {wrong
          ? tx("This is not the address above.", "Bu, yukarıdaki adres değil.")
          : tx("The button opens once the address you paste is the same as the one above.", "Düğme, yapıştırdığın adres yukarıdakiyle aynıysa açılır.")}
      </p>
    </>
  );
}

function HoldFile({ item, model }: { item: HoldItem; model: ApprovalsModel }) {
  const [pasted, setPasted] = useState("");
  const [choice, setChoice] = useState<"only" | "add">("only");
  const [err, setErr] = useState("");
  const h = item.hold;
  const o = item.options;
  const unit = model.tokenCode;
  const who = agentName(h.agent, model.agents);
  const known = catalogName(h.to);
  const strange = !h.payeeApproved;
  const pasteOk = !o.needsPastedPayee || pastedPayeeMatches(pasted, h.to);
  const addPayee = o.canApproveAndAddPayee && choice === "add";
  const busy = model.busy !== null;
  const bars = releaseBars(h, model, model.nowSec);
  const prior = priorPayments(model.history, h.agent, h.to);
  const mine = Number(h.amount) / 1e7;
  const times = prior && prior.largest > 0 ? Math.round(mine / prior.largest) : 0;
  const rules = model.rules;

  const answer = async (yes: boolean) => {
    setErr("");
    const res = yes ? await model.actions.approveHold(h.id, { addPayee, pasted }) : await model.actions.declineHold(h.id);
    if (!res.ok && res.validation) setErr(res.msg);
  };

  const why = h.newPayee || strange
    ? tx(
        "Your treasury has never paid this address. The agent wrote it; you have not approved it. Nothing was sent — the money is in the treasury.",
        "Bu adrese kasan hiç ödeme yapmadı. Adresi ajan yazdı; sen onaylamadın. Para gönderilmedi; kasada duruyor.",
      )
    : rules && rules.askAbove > 0n
      ? tx(
          `You asked to be asked about payments above ${fmtRound(rules.askAbove)} ${unit}. Nothing was sent — the money is in the treasury.`,
          `${fmtRound(rules.askAbove)} ${unit}${unit === "USDC" ? "'nin" : unit === "XLM" ? "'in" : ""} üstündeki ödemeleri sana sormasını istedin. Para gönderilmedi; kasada duruyor.`,
        )
      : tx(
          "You asked to be asked about every payment. Nothing was sent — the money is in the treasury.",
          "Her ödemeyi sana sormasını istedin. Para gönderilmedi; kasada duruyor.",
        );

  const footLine = o.blocked
    ? releaseBlockMsg(o.blocked)
    : tx(`If you do not answer within ${leftOf(h.expires, model.nowSec)}, the request lapses.`, `${leftOf(h.expires, model.nowSec)} içinde cevaplamazsan istek düşer.`);

  const yesLabel = model.busy === "hold"
    ? tx("Signing…", "İmzalanıyor…")
    : !strange
      ? tx("Approve · one signature", "Onayla · tek imza")
      : addPayee
        ? tx("Approve and keep the address", "Onayla ve adresi tanı")
        : tx("Approve · this payment only", "Onayla · yalnız bu ödeme");

  return (
    <>
      <div className="apv__top">
        <span className={`apv__tag ${o.expired ? "apv__tag--red" : "apv__tag--gold"}`}>
          {o.expired ? tx("Expired", "Süresi doldu") : tagLabel(tagOf(item))}
        </span>
        <span className="apv__eyebrow">
          {who} · {tx("task", "görev")} #{h.taskId.toString()} · {agoOf(h.created, model.nowSec)}
        </span>
      </div>
      <div className="apv__huge">
        {fmtAmount(h.amount)}
        <small>{unit}</small>
      </div>
      <div className="apv__flow">
        <div>
          <b>{who}</b>
          <span>{shortAddr(h.agent)}</span>
        </div>
        <i aria-hidden="true">→</i>
        <div>
          <b>{known ?? (strange ? tx("An address you have not approved", "Onaylamadığın bir adres") : shortAddr(h.to))}</b>
          <span className={strange ? "is-addr" : ""}>{strange ? h.to : `${shortAddr(h.to)} · ${tx("a payee you approved", "onayladığın bir alıcı")}`}</span>
        </div>
      </div>

      <div className="apv__sec">
        <div className="apv__eyebrow">{tx("Why it is waiting", "Neden bekliyor")}</div>
        <p>{why}</p>
      </div>

      {/* What a yes would do is only worth drawing for someone who can say yes. */}
      {o.canApprove && (
        <div className="apv__sec">
          <div className="apv__eyebrow">{tx("If you approve", "Onaylarsan")}</div>
          {bars.day && <BarRow label={tx("Spent today", "Bugünkü harcama")} bar={bars.day} unit="" />}
          {bars.budget && <BarRow label={`${agentGenitive(h.agent, model.agents)} ${tx("budget", "bütçesi")}`} bar={bars.budget} unit="" />}
          <p className="is-quiet">
            {tx(
              "Every limit is checked again at the moment of approval. A payment over a limit does not go through, approved or not.",
              "Onay anında bütün sınırlar yeniden denetlenir. Sınırı aşan bir ödeme onayla da geçmez.",
            )}
          </p>
        </div>
      )}

      {prior && (
        <div className="apv__sec">
          <div className="apv__eyebrow">{tx("To this payee before", "Bu alıcıya daha önce")}</div>
          <p>
            {tx(
              `${who} has paid this payee ${prior.count} time${prior.count === 1 ? "" : "s"}; the largest was ${fmtNumber(prior.largest)} ${unit}.`,
              `${who} bu alıcıya ${prior.count} kez ödedi; en büyüğü ${fmtNumber(prior.largest)} ${unit} idi.`,
            )}
            {times >= 2 ? tx(` This one is ${times} times that.`, ` Bu ödeme onun ${times} katı.`) : ""}
          </p>
        </div>
      )}

      {o.needsPastedPayee && (
        <div className="apv__sec">
          <div className="apv__eyebrow">{tx("The address you mean to pay", "Ödemek istediğin adres")}</div>
          <PasteGate
            value={pasted}
            onChange={setPasted}
            expected={h.to}
            label={tx("The address you mean to pay", "Ödemek istediğin adres")}
            placeholder={tx("Paste the address from your own source", "Adresi kendi kaynağından yapıştır")}
          />
          {o.canApproveAndAddPayee && (
            <div className="apv__choice" role="radiogroup" aria-label={tx("What to approve", "Neyi onaylıyorsun")}>
              <button className={choice === "only" ? "is-on" : ""} role="radio" aria-checked={choice === "only"} onClick={() => setChoice("only")} type="button">
                <b>{tx("This payment only", "Yalnız bu ödeme")}</b>
                <span>{tx("The address is not added to your list", "Adres listene eklenmez")}</span>
              </button>
              <button className={choice === "add" ? "is-on" : ""} role="radio" aria-checked={choice === "add"} onClick={() => setChoice("add")} type="button">
                <b>{tx("This payment + keep the address", "Bu ödeme + adresi tanı")}</b>
                <span>{tx("Later payments to it are not asked", "Sonrakiler sorulmaz")}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {err && <p className="apv__err">{err}</p>}
      <div className="apv__foot">
        <span>{footLine}</span>
        <div className={o.canDecline && o.canApprove ? "" : "is-one"}>
          {o.canDecline && (
            <button className="apv__btn apv__btn--ghost" onClick={() => void answer(false)} disabled={busy} type="button">
              {tx("Decline", "Reddet")}
            </button>
          )}
          {o.canApprove && (
            <button className="apv__btn apv__btn--gold" onClick={() => void answer(true)} disabled={busy || !pasteOk} type="button">
              {yesLabel}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

function ExceptionFile({ item, model }: { item: ExceptionItem; model: ApprovalsModel }) {
  const [pasted, setPasted] = useState("");
  const r = item.request;
  const unit = model.tokenCode;
  const who = agentName(item.agent, model.agents);
  const known = catalogName(r.payee);
  const busy = model.busy !== null;
  const a = item.action;
  const canPayee = a?.kind === "whitelist" && !!model.actions.approvePayee;
  const canResume = a?.kind === "pause" && !!model.actions.resume;
  return (
    <>
      <div className="apv__top">
        <span className="apv__tag apv__tag--gold">{tagLabel("exception")}</span>
        <span className="apv__eyebrow">
          {who} · {tx("task", "görev")} #{r.taskId.toString()} · {agoOf(r.requestedAt, model.nowSec)}
        </span>
      </div>
      <div className="apv__huge">
        {fmtAmount(r.amount)}
        <small>{unit}</small>
      </div>
      <div className="apv__flow">
        <div>
          <b>{who}</b>
          <span>{shortAddr(item.agent)}</span>
        </div>
        <i aria-hidden="true">→</i>
        <div>
          <b>{known ?? (item.payeeAllowed ? shortAddr(r.payee) : tx("An address you have not approved", "Onaylamadığın bir adres"))}</b>
          <span className="is-addr">{r.payee}</span>
        </div>
      </div>
      <div className="apv__sec">
        <div className="apv__eyebrow">{tx("Why it is waiting", "Neden bekliyor")}</div>
        <p>
          {tx(
            "Your agent asked for a payment outside your rules, and Stellar refused it:",
            "Ajanın kuralların dışında bir ödeme istedi, Stellar reddetti:",
          )}
        </p>
        <ul>
          {r.reasonCodes.map((c) => (
            <li key={c}>{contractMsg(c) ?? tx(`Contract error #${c}`, `Kontrat hatası #${c}`)}</li>
          ))}
        </ul>
      </div>
      <div className="apv__sec">
        <div className="apv__eyebrow">{tx("What you can do", "Ne yapabilirsin")}</div>
        {canPayee ? (
          <>
            <p>
              {tx(
                "Your agent wrote the address above, and approving it is permanent: it stays on your list. Approve only when the address you got from the payee yourself is the same.",
                "Yukarıdaki adresi ajanın yazdı ve onayı kalıcı: listende kalır. Yalnız alıcıdan kendin aldığın adresle aynıysa onayla.",
              )}
            </p>
            <PasteGate
              value={pasted}
              onChange={setPasted}
              expected={r.payee}
              label={tx("The address you mean to pay", "Ödemek istediğin adres")}
              placeholder={tx("Paste the address from your own source", "Adresi kendi kaynağından yapıştır")}
            />
          </>
        ) : canResume ? (
          <p>{tx("The treasury is paused. Resuming it lets the agent pay again.", "Kasa durdurulmuş. Devam ettirirsen ajan yeniden ödeyebilir.")}</p>
        ) : (
          <p>
            {a && a.kind !== "none"
              ? tx(`${a.label}. Nothing else changes until you do.`, `${ownerActionTr(a.kind)} Sen yapana kadar başka bir şey değişmez.`)
              : tx("Nothing on this page changes it.", "Bu sayfadan değiştirilecek bir şey yok.")}
          </p>
        )}
        <p className="is-quiet">
          {tx(
            "The request sits on the agent's own Stellar account. Once the rules allow the payment, the agent pays and clears it.",
            "İstek ajanın kendi Stellar hesabında durur. Kurallar izin verince ajan öder ve isteği kendisi kapatır.",
          )}
        </p>
      </div>
      <div className="apv__foot">
        <span>
          <a className="apv__link" href={`${EXPLORER}/account/${item.agent}`} target="_blank" rel="noreferrer">
            {tx("agent account", "ajan hesabı")} ↗
          </a>
        </span>
        <div className="is-one">
          {canPayee && (
            <button
              className="apv__btn apv__btn--gold"
              onClick={() => void model.actions.approvePayee?.(r.payee)}
              disabled={busy || !pastedPayeeMatches(pasted, r.payee)}
              type="button"
            >
              {model.busy === "whitelist" ? tx("Approving…", "Onaylanıyor…") : tx("Approve this payee", "Bu alıcıyı onayla")}
            </button>
          )}
          {canResume && (
            <button className="apv__btn apv__btn--gold" onClick={() => void model.actions.resume?.()} disabled={busy} type="button">
              {model.busy === "pause" ? tx("Resuming…", "Devam ettiriliyor…") : tx("Resume treasury", "Kasayı devam ettir")}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** Where the control for a refused payment lives, in the owner's language. */
function ownerActionTr(kind: "whitelist" | "limits" | "leash" | "pause" | "fund" | "none"): string {
  switch (kind) {
    case "limits":
      return "Sınırları Ayarlar'dan yükseltebilirsin.";
    case "leash":
      return "Ajana Ajan sayfasından daha büyük bir bütçe verebilirsin.";
    case "fund":
      return "Kasaya Genel bakış'tan para yatırabilirsin.";
    case "whitelist":
      return "Alıcıyı Ödemeler sayfasından onaylayabilirsin.";
    case "pause":
      return "Kasayı Ayarlar'dan devam ettirebilirsin.";
    default:
      return "";
  }
}

function BudgetFile({ item, model }: { item: BudgetItem; model: ApprovalsModel }) {
  const [pastedKey, setPastedKey] = useState("");
  const [err, setErr] = useState("");
  const r = item.request;
  const it = item.item;
  const unit = model.tokenCode;
  const who = agentName(r.agent, model.agents);
  const keyOk = item.knownAgent || pastedKey.trim() === r.agent;
  const busy = model.busy !== null;
  const notApproved = r.payees.some((p) => item.payeesApproved[p] === false);
  const hoursWord = r.hours === 1 ? tx("hour", "saat") : tx("hours", "saat");

  const approve = async () => {
    if (!keyOk || !model.actions.approveBudget) return;
    setErr("");
    const res = await model.actions.approveBudget(r);
    if (!res.ok && res.validation) setErr(res.msg);
  };

  return (
    <>
      <div className="apv__top">
        <span className="apv__tag apv__tag--gold">{tagLabel(tagOf(item))}</span>
        <span className="apv__eyebrow">
          {it
            ? tx(`${who} wants to buy something`, `${who} bir şey satın almak istiyor`)
            : tx(`${who} asks for a budget`, `${who} bütçe istiyor`)}
        </span>
      </div>
      {it ? (
        <>
          <h3 className="apv__h3">{it.name}</h3>
          <div className="apv__sub">
            {it.denomination} {currencyWord(it.currency)} · {tx("seller", "satıcı")} {it.seller} ·{" "}
            {it.recipient ? tx(`goes to ${it.recipient}`, `${it.recipient} numarasına gider`) : tx("the code is handed to you", "kod sana teslim edilir")}
          </div>
          <div className="apv__bill">
            <div className="apv__kv">
              <span>{tx("The seller's price", "Satıcının fiyatı")}</span>
              <span className="num">{fmtAmount(it.sellerPrice)} {unit}</span>
            </div>
            <div className="apv__kv">
              <span>{tx("Bridge (from Stellar to the seller's network)", "Köprü (Stellar'dan satıcının ağına)")}</span>
              <span className="num">{fmtAmount(it.bridgeFee)} {unit}</span>
            </div>
          </div>
          <div className="apv__total">
            <span>{tx("Leaves the treasury", "Kasadan çıkacak")}</span>
            <strong>
              {fmtAmount(it.total)}
              <small>{unit}</small>
            </strong>
          </div>
          <p className="apv__fine">
            {tx(
              `If you approve, ${who} may take up to ${fmtAmount(r.limit)} ${unit} for ${r.hours} ${hoursWord}, for this purchase only. The budget is a little above the total in case the seller's price moves; what is left returns to the treasury. If you decline, nothing happens.`,
              `Onaylarsan ${who} ${r.hours} saat içinde en fazla ${fmtAmount(r.limit)} ${unit} alır, yalnız bu alım için. Satıcının fiyatı oynarsa diye bütçe toplamdan biraz fazla; artan kasaya döner. Reddedersen hiçbir şey olmaz.`,
            )}
          </p>
        </>
      ) : (
        <>
          <h3 className="apv__h3">“{r.task}”</h3>
          <div className="apv__bill">
            <div className="apv__kv">
              <span>{tx("Up to", "En fazla")}</span>
              <span className="num">{fmtAmount(r.limit)} {unit}</span>
            </div>
            <div className="apv__kv">
              <span>{tx("For", "Süre")}</span>
              <span className="num">{r.hours} {hoursWord}</span>
            </div>
          </div>
        </>
      )}
      {item.itemProblems.length > 0 && (
        <p className="apv__err">
          {tx(
            "This link also describes an item, and that description does not verify — it is not shown.",
            "Bu link bir ürün de tarif ediyor ama tarif doğrulanmadı; gösterilmiyor.",
          )}
        </p>
      )}

      <div className="apv__sec" style={{ marginTop: 22 }}>
        <div className="apv__eyebrow">{tx("Who is asking", "İsteyen adres")}</div>
        <p className="apv__addr" style={{ maxWidth: "none" }}>{r.agent}</p>
        {item.knownAgent ? (
          <p className="is-quiet">{tx("This is an agent already working for this treasury.", "Bu, bu kasa için zaten çalışan bir ajan.")}</p>
        ) : (
          <>
            <p className="is-quiet">
              {tx(
                "Anyone can send a link like this one. Approve only when the key your own agent printed is the same.",
                "Böyle bir linki herkes gönderebilir. Yalnız kendi ajanının yazdırdığı adresle aynıysa onayla.",
              )}
            </p>
            <PasteGate
              value={pastedKey}
              onChange={setPastedKey}
              expected={r.agent}
              label={tx("Your agent's public key", "Ajanının açık adresi")}
              placeholder={tx("Paste the key your agent printed (eunomia-mcp init)", "Ajanının yazdırdığı adresi yapıştır (eunomia-mcp init)")}
            />
          </>
        )}
      </div>

      <div className="apv__sec">
        <div className="apv__eyebrow">{tx("May pay only", "Sadece şunlara ödeyebilir")}</div>
        {r.payees.map((p) => (
          <div className="apv__kv" key={p} style={{ alignItems: "center" }}>
            <span className="num" style={{ wordBreak: "break-all", fontSize: 12.5 }}>{catalogName(p) ? `${catalogName(p)} · ${p}` : p}</span>
            <span style={{ whiteSpace: "nowrap", fontSize: 13 }}>
              {item.payeesApproved[p] === undefined
                ? tx("checking…", "kontrol ediliyor…")
                : item.payeesApproved[p]
                  ? tx("approved payee", "onaylı alıcı")
                  : tx("not on your list", "listende değil")}
            </span>
          </div>
        ))}
        {notApproved && (
          <p className="is-quiet">
            {tx(
              "A budget approves no payee. The agent cannot pay one that is not on your list — approve it on Payments if you mean to.",
              "Bütçe alıcı onaylamaz. Ajan listende olmayan birine ödeyemez; istiyorsan Ödemeler sayfasında onayla.",
            )}
          </p>
        )}
      </div>

      {err && <p className="apv__err">{err}</p>}
      <div className="apv__foot">
        <span>
          {tx(
            `The link is valid until ${new Date(r.expires * 1000).toLocaleString()}. Your daily, per-payment and monthly limits still apply inside this budget.`,
            `Link ${new Date(r.expires * 1000).toLocaleString("tr-TR")} tarihine kadar geçerli. Günlük, tek ödemelik ve aylık sınırların bu bütçenin içinde de geçerli.`,
          )}
        </span>
        <div>
          <button className="apv__btn apv__btn--ghost" onClick={() => model.actions.dismissBudget?.()} disabled={busy} type="button">
            {tx("Decline", "Reddet")}
          </button>
          <button className="apv__btn apv__btn--gold" onClick={() => void approve()} disabled={busy || !keyOk} type="button">
            {model.busy === "session" || model.busy === "budget"
              ? tx("Approving…", "Onaylanıyor…")
              : tx(`Approve · ${fmtAmount(r.limit)} ${unit}`, `Onayla · ${fmtAmount(r.limit)} ${unit}`)}
          </button>
        </div>
      </div>
    </>
  );
}

export default function ApprovalFile({ item, model }: { item: WaitingItem; model: ApprovalsModel }) {
  // Keyed by the item: what was pasted for one request never carries over to the next.
  return (
    <div className="apv__land" key={item.key}>
      {item.kind === "hold" ? (
        <HoldFile item={item} model={model} />
      ) : item.kind === "exception" ? (
        <ExceptionFile item={item} model={model} />
      ) : (
        <BudgetFile item={item} model={model} />
      )}
    </div>
  );
}
