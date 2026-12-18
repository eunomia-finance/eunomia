// The Approvals page (direction B of the approved mock): the queue on the left, the selected
// item's file in the middle, the rules on the right. On a phone the queue is the page and a
// file opens as a sheet from the bottom.
//
// It draws an `ApprovalsModel` and nothing else — the owner's hook, a second approver's hook
// and the test harness hand it the same shape.
import { useState } from "react";
import {
  agentName,
  agoOf,
  answeredLine,
  dayOf,
  fmtAmount,
  fmtNumber,
  leftOf,
  tagLabel,
  tagOf,
  titleOf,
  type ApprovalsModel,
  type WaitingItem,
} from "../../lib/approvals";
import { tx, useLang } from "../../lib/i18n";
import { useIsMobile } from "../../lib/useIsMobile";
import BottomSheet from "../shell/BottomSheet";
import ApprovalFile from "./ApprovalFile";
import RulesCard from "./RulesCard";
import "./approvals.css";

/** Who asked and why it waits, in the queue's second line. */
function whoLine(item: WaitingItem, model: ApprovalsModel): string {
  const agent = agentName(item.agent, model.agents);
  return `${agent} · ${tagLabel(tagOf(item)).toLocaleLowerCase(tx("en", "tr"))}`;
}

/** The phone card's second line: who, and the one more thing worth a glance. */
function phoneLine(item: WaitingItem, model: ApprovalsModel): string {
  const agent = agentName(item.agent, model.agents);
  if (item.kind === "budget") return item.item ? `${agent} · ${item.item.seller}` : agent;
  if (item.kind === "exception") return `${agent} · ${item.request.payee.slice(0, 4)}…${item.request.payee.slice(-4)}`;
  if (item.options.expired) return `${agent} · ${tx("expired", "süresi doldu")}`;
  if (!item.hold.payeeApproved) return `${agent} · ${item.hold.to.slice(0, 4)}…${item.hold.to.slice(-4)}`;
  return `${agent} · ${tx(`${leftOf(item.hold.expires, model.nowSec)} left`, `${leftOf(item.hold.expires, model.nowSec)} kaldı`)}`;
}

function Passed({ model }: { model: ApprovalsModel }) {
  if (!model.passed) return <div className="shell__skel" style={{ height: 176, borderRadius: 14 }} />;
  const sum = `${fmtNumber(model.passed.sum)} ${model.tokenCode}`.trim();
  return (
    <div className="apv__passed is-contrast">
      <div className="apv__eyebrow">{tx("Went without a question today", "Bugün sormadan geçen")}</div>
      <strong>{model.passed.count}</strong>
      <p>
        <em>{tx(`payment${model.passed.count === 1 ? "" : "s"} · ${sum}.`, `ödeme · ${sum}.`)}</em>{" "}
        {model.rules?.askEnabled
          ? tx(
              "They stayed under the threshold and went to places you approved, so you were not asked.",
              "Eşiğin altında kaldıkları ve onayladığın yerlere gittikleri için sana sorulmadı.",
            )
          : tx("They stayed inside your rules, so you were not asked.", "Kurallarının içinde kaldıkları için sana sorulmadı.")}
      </p>
    </div>
  );
}

export default function ApprovalsView({ model, initial }: { model: ApprovalsModel; /** the item to open first, by its key */ initial?: string }) {
  useLang();
  const mobile = useIsMobile();
  const [picked, setPicked] = useState<string | null>(initial ?? null);
  const [sheetKey, setSheetKey] = useState<string | null>(null);
  const items = model.items;
  // The first item is open until another is picked; one that was answered gives way to the next.
  const selected = items.find((i) => i.key === picked) ?? items[0] ?? null;
  const inSheet = items.find((i) => i.key === sheetKey) ?? null;
  const count = items.length;

  const heading = (
    <div className="apv__qhead">
      <h2>{tx("Approvals", "Onaylar")}</h2>
      <span>{model.loading ? "" : count === 0 ? tx("nothing waiting", "bekleyen yok") : tx(`${count} waiting`, `${count} bekliyor`)}</span>
    </div>
  );

  const nothing = (
    <p className="apv__empty">
      {model.viewer === "owner"
        ? tx("Nothing is waiting for you.", "Seni bekleyen bir şey yok.")
        : tx("Nothing is waiting for an answer.", "Cevap bekleyen bir şey yok.")}
      <span>
        {model.rules
          ? tx(
              "A payment above your threshold, or to an address you have not approved, shows up here instead of going out.",
              "Eşiğin üstünde kalan ya da onaylamadığın bir adrese giden ödeme gönderilmez, burada görünür.",
            )
          : tx("A payment your agent asks for outside your rules shows up here.", "Ajanının kurallarının dışında istediği ödeme burada görünür.")}
      </span>
    </p>
  );

  const answered = model.answered.length > 0 && (
    <div className="apv__done">
      <div className="apv__eyebrow" style={{ marginBottom: 6 }}>
        {model.viewer === "owner" ? tx("What you answered", "Cevapladıkların") : tx("Answered", "Cevaplananlar")}
      </div>
      {model.answered.map((a) => (
        <div className="apv__kv" key={`${a.holdId}:${a.txHash}`}>
          <span>
            {dayOf(a.at, new Date(model.nowSec * 1000))} · {answeredLine(a, model.viewerAddress, model.rules?.approver ?? null)}
            {a.agent ? ` · ${agentName(a.agent, model.agents)}` : ""}
          </span>
          <span className="num">{a.amount !== null ? fmtNumber(a.amount) : ""}</span>
        </div>
      ))}
    </div>
  );

  if (mobile) {
    const at = inSheet ? items.indexOf(inSheet) : -1;
    return (
      <div className="apv">
        {heading}
        {model.error && <p className="apv__err">{model.error}</p>}
        {model.loading ? (
          <div className="shell__skel" style={{ height: 120, borderRadius: 14 }} />
        ) : count === 0 ? (
          <div className="apv__card" style={{ padding: "26px 20px" }}>{nothing}</div>
        ) : (
          <>
            <ul className="apv__q">
              {items.map((item) => (
                <li key={item.key}>
                  <button className="apv__qi" onClick={() => setSheetKey(item.key)} type="button">
                    <div className="apv__l1">
                      <span className="apv__tag">{item.kind === "hold" && item.options.expired ? tx("Expired", "Süresi doldu") : tagLabel(tagOf(item))}</span>
                      <span>{agoOf(item.at, model.nowSec)}</span>
                    </div>
                    <b>{titleOf(item)}</b>
                    <div className="apv__l3">
                      <span>{phoneLine(item, model)}</span>
                      <span className="num">{fmtAmount(item.amount)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <p className="apv__tip">
              {tx(
                "Tap one to open its file: why it waits, what approving does to your limits, Approve and Decline.",
                "Birine dokununca dosyası açılır: neden bekliyor, onaylarsan limitlere ne olur, Onayla ve Reddet.",
              )}
            </p>
          </>
        )}
        {answered}
        <div className="apv__aux" style={{ marginTop: 16 }}>
          <Passed model={model} />
          <RulesCard model={model} />
        </div>
        <BottomSheet
          open={inSheet !== null}
          onClose={() => setSheetKey(null)}
          title={inSheet ? titleOf(inSheet) : ""}
          roomy
          head={
            <div className="apv__step">
              <div className="apv__dots">
                {count > 1 && items.map((i, n) => <u key={i.key} className={n === at ? "is-on" : ""} />)}
                {count > 1 && <span style={{ marginLeft: 6 }}>{at + 1} / {count}</span>}
              </div>
              <button className="apv__link" onClick={() => setSheetKey(null)} type="button">
                {tx("Later", "Sonra")}
              </button>
            </div>
          }
        >
          {inSheet && (
            <div className="apv apv__sheet" style={{ paddingBottom: 0 }}>
              <ApprovalFile item={inSheet} model={model} />
            </div>
          )}
        </BottomSheet>
      </div>
    );
  }

  return (
    <div className="apv">
      <div className="apv__grid">
        <section aria-label={tx("Waiting", "Bekleyenler")}>
          {heading}
          {model.error && <p className="apv__err">{model.error}</p>}
          {model.loading ? (
            <ul className="apv__q">
              {[0, 1, 2].map((n) => (
                <li key={n} className="shell__skel" style={{ height: 86, borderRadius: 14 }} />
              ))}
            </ul>
          ) : (
            <ul className="apv__q">
              {items.map((item) => {
                const on = selected?.key === item.key;
                return (
                  <li key={item.key}>
                    <button className={`apv__qi${on ? " is-contrast" : ""}`} aria-current={on ? "true" : undefined} onClick={() => setPicked(item.key)} type="button">
                      <b>{titleOf(item)}</b>
                      <span className="apv__when">{agoOf(item.at, model.nowSec)}</span>
                      <span className="apv__who">{whoLine(item, model)}</span>
                      <span className="apv__amt">{fmtAmount(item.amount)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {answered}
        </section>

        <section className={`apv__card apv__file${!model.loading && !selected ? " is-empty" : ""}`} aria-label={selected ? titleOf(selected) : tx("Nothing waiting", "Bekleyen yok")}>
          {model.loading ? (
            <>
              <div className="shell__skel" style={{ height: 22, width: 140 }} />
              <div className="shell__skel" style={{ height: 88, width: 300, margin: "22px 0 26px" }} />
              <div className="shell__skel" style={{ height: 74 }} />
            </>
          ) : selected ? (
            <ApprovalFile item={selected} model={model} />
          ) : (
            nothing
          )}
        </section>

        <aside className="apv__aux">
          <Passed model={model} />
          <RulesCard model={model} />
        </aside>
      </div>
    </div>
  );
}
