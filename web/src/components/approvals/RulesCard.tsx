// "Onay kuralların": when the owner wants to be asked, and who else may answer. Read-only for
// anyone but the owner; the owner changes the two parts separately, because they are two
// signatures (`set_approval`, and `set_approver` or `clear_approver`).
import { useState } from "react";
import { shortAddr } from "../../config";
import { fmtRound, type ApprovalsModel } from "../../lib/approvals";
import { tx } from "../../lib/i18n";
import { approveHash } from "../../lib/routes";

/** A threshold as the form shows it: plain digits with a dot, whatever the page's language. */
const plain = (stroops: bigint): string => {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
};

export default function RulesCard({ model }: { model: ApprovalsModel }) {
  const rules = model.rules;
  const canEdit = model.viewer === "owner" && !!model.actions.updateRules;
  const [editing, setEditing] = useState(false);
  const [askEnabled, setAskEnabled] = useState(false);
  const [askAbove, setAskAbove] = useState("");
  const [askNewPayee, setAskNewPayee] = useState(false);
  const [approver, setApprover] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const unit = model.tokenCode;
  const busy = model.busy !== null;
  const copyDoor = () => {
    if (!model.treasuryId) return;
    void navigator.clipboard?.writeText(`${window.location.origin}/#${approveHash(model.treasuryId)}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  if (!rules) {
    return (
      <div className="apv__card apv__rules">
        <div className="apv__eyebrow">{tx("Your approval rules", "Onay kuralların")}</div>
        <p className="apv__fine" style={{ marginTop: 12 }}>
          {tx(
            "This treasury is an earlier version: asking by amount and a second approver come with the new one. What your agent asks for outside your rules still shows here.",
            "Bu kasa eski sürüm: tutara göre sorma ve ikinci onaylayıcı yeni kasa sürümüyle geliyor. Ajanının kural dışı istekleri yine burada görünür.",
          )}
        </p>
      </div>
    );
  }

  const open = () => {
    setAskEnabled(rules.askEnabled);
    setAskAbove(rules.askEnabled ? plain(rules.askAbove) : "");
    setAskNewPayee(rules.askNewPayee);
    setApprover("");
    setErr("");
    setEditing(true);
  };
  const report = (res: { ok: boolean; msg: string; validation?: boolean }): boolean => {
    setErr(!res.ok && res.validation ? res.msg : "");
    return res.ok;
  };
  const saveRules = async () => {
    const res = await model.actions.updateRules?.({ askEnabled, askAbove, askNewPayee });
    if (res && report(res)) setEditing(false);
  };
  const setSecond = async () => {
    const res = await model.actions.nameApprover?.(approver.trim());
    if (res && report(res)) setApprover("");
  };
  const dropSecond = async () => {
    const res = await model.actions.removeApprover?.();
    if (res) report(res);
  };

  return (
    <div className="apv__card apv__rules">
      <div className="apv__eyebrow">{tx("Your approval rules", "Onay kuralların")}</div>
      <div className="apv__kv">
        <span>{tx("Ask above", "Şunun üstünü sor")}</span>
        <span className="num">
          {!rules.askEnabled
            ? tx("not asking", "sormuyor")
            : rules.askAbove === 0n
              ? tx("every payment", "her ödemeyi")
              : `${fmtRound(rules.askAbove)} ${unit}`}
        </span>
      </div>
      <div className="apv__kv">
        <span>{tx("Ask about a new payee", "Yeni alıcıyı sor")}</span>
        <span>{rules.askNewPayee ? tx("on", "açık") : tx("off", "kapalı")}</span>
      </div>
      <div className="apv__kv">
        <span>{tx("Second approver", "İkinci onaylayıcı")}</span>
        <span className="num">{rules.approver ? shortAddr(rules.approver) : tx("none", "yok")}</span>
      </div>

      {/* The second approver owns no treasury here, so nothing in their app leads to this one:
          the owner hands them the door. The link carries the treasury's id and nothing else. */}
      {model.viewer === "owner" && rules.approver && (
        <>
          <button className="apv__btn apv__btn--ghost apv__btn--wide" onClick={copyDoor} type="button" aria-live="polite">
            {copied ? tx("Link copied", "Link kopyalandı") : tx("Copy the approver's link", "Onaylayıcının linkini kopyala")}
          </button>
          <p className="apv__hint">
            {tx(
              `Send it to ${shortAddr(rules.approver)}. They open it, connect that wallet, and see what waits.`,
              `${shortAddr(rules.approver)} adresinin sahibine gönder. Açar, o cüzdanı bağlar, bekleyenleri görür.`,
            )}
          </p>
        </>
      )}

      {canEdit && !editing && (
        <button className="apv__btn apv__btn--ghost apv__btn--wide" onClick={open} type="button">
          {tx("Change the rules", "Kuralları değiştir")}
        </button>
      )}

      {canEdit && editing && (
        <div className="apv__form">
          <div className="apv__switch">
            <span>{tx("Ask me above an amount", "Bir tutarın üstünü bana sor")}</span>
            <button role="switch" aria-checked={askEnabled} aria-label={tx("Ask me above an amount", "Bir tutarın üstünü bana sor")} onClick={() => setAskEnabled((v) => !v)} type="button" />
          </div>
          {askEnabled && (
            <label>
              {tx(`The amount, in ${unit} (0 asks about every payment)`, `Tutar, ${unit} (0 yazarsan her ödeme sorulur)`)}
              <input className="apv__field" inputMode="decimal" placeholder="2" value={askAbove} onChange={(e) => setAskAbove(e.target.value)} />
            </label>
          )}
          <div className="apv__switch">
            <span>{tx("Ask me about a new payee", "Yeni alıcıyı bana sor")}</span>
            <button role="switch" aria-checked={askNewPayee} aria-label={tx("Ask me about a new payee", "Yeni alıcıyı bana sor")} onClick={() => setAskNewPayee((v) => !v)} type="button" />
          </div>
          <div className="apv__row">
            <button className="apv__btn apv__btn--ghost" onClick={() => setEditing(false)} disabled={busy} type="button">
              {tx("Cancel", "Vazgeç")}
            </button>
            <button className="apv__btn apv__btn--gold" onClick={() => void saveRules()} disabled={busy} type="button">
              {model.busy === "approval" ? tx("Saving…", "Kaydediliyor…") : tx("Save", "Kaydet")}
            </button>
          </div>

          <label>
            {tx(
              "Second approver: an address that may approve held payments to your approved payees, decline them, and pause. Not you, and not an agent.",
              "İkinci onaylayıcı: onayladığın alıcılara giden bekleyen ödemeleri onaylar, reddeder, kasayı durdurur. Sen ya da bir ajan olamaz.",
            )}
            <input className="apv__field" spellCheck={false} autoComplete="off" placeholder="G…" value={approver} onChange={(e) => setApprover(e.target.value)} />
          </label>
          <div className="apv__row">
            {rules.approver && (
              <button className="apv__btn apv__btn--ghost" onClick={() => void dropSecond()} disabled={busy} type="button">
                {tx("Remove the current one", "Şimdikini kaldır")}
              </button>
            )}
            <button className="apv__btn apv__btn--ghost" onClick={() => void setSecond()} disabled={busy || approver.trim() === ""} type="button">
              {model.busy === "approver" ? tx("Signing…", "İmzalanıyor…") : tx("Name this address", "Bu adresi ata")}
            </button>
          </div>
          {err && <p className="apv__err">{err}</p>}
        </div>
      )}

      {model.viewer === "approver" && model.actions.pause && (
        <>
          <button className="apv__btn apv__btn--stop apv__btn--wide" onClick={() => void model.actions.pause?.()} disabled={busy || model.paused} type="button">
            {model.paused ? tx("The treasury is paused", "Kasa durdurulmuş") : model.busy === "pause" ? tx("Signing…", "İmzalanıyor…") : tx("Pause the treasury", "Kasayı durdur")}
          </button>
          <p className="apv__hint">
            {tx("Pausing stops every payment. Only the owner can start it again.", "Durdurunca hiçbir ödeme çıkmaz. Yeniden yalnız sahip başlatır.")}
          </p>
        </>
      )}
    </div>
  );
}
