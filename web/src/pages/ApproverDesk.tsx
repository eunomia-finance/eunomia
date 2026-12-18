// The second approver's door: `#approve/<treasury id>`. Whoever opens it owns no treasury
// here; the owner handed them the link. It reads that one treasury, asks the chain who the
// connected wallet is to it (state/useHoldDesk), and shows the Approvals page with what that
// role may do — held payments only, the rules read-only, and "pause the treasury".
//
// Nothing on chain lists the treasuries an address approves for, so the ones opened before
// are remembered on this device (lib/approverStore) and offered when the link names none.
import ApprovalsView from "../components/approvals/ApprovalsView";
import { shortAddr } from "../config";
import { listApprovedFor } from "../lib/approverStore";
import { viewerRefusalMsg } from "../lib/holdDesk";
import { tx, useLang } from "../lib/i18n";
import { approveHash } from "../lib/routes";
import { useApproverApprovals } from "../state/useApprovals";
import { useHoldDesk } from "../state/useHoldDesk";
import { useTreasury } from "../state/useTreasury";
import "../components/approvals/approvals.css";

export default function ApproverDesk({ treasuryId, onOwner }: { treasuryId: string | null; onOwner: () => void }) {
  useLang();
  const t = useTreasury();
  const desk = useHoldDesk(treasuryId);
  const model = useApproverApprovals(desk, treasuryId);

  const say = (title: string, body: React.ReactNode) => (
    <div className="apv">
      <div className="apv__card" style={{ maxWidth: 640, margin: "40px auto", padding: "34px 34px 30px" }}>
        <p className="apv__empty" style={{ margin: 0 }}>
          {title}
          <span>{body}</span>
        </p>
      </div>
    </div>
  );

  if (!desk.address) {
    return say(
      tx("Connect the wallet the owner named.", "Sahibin atadığı cüzdanı bağla."),
      <>
        {tx(
          "This page shows a treasury's payments that wait for an answer. It opens for the address the owner made its second approver.",
          "Bu sayfa bir kasanın cevap bekleyen ödemelerini gösterir. Sahibin ikinci onaylayıcı yaptığı adrese açılır.",
        )}
        <button className="apv__btn apv__btn--gold" style={{ marginTop: 20 }} onClick={() => void t.connect()} disabled={t.busy === "connect"} type="button">
          {t.busy === "connect" ? tx("Connecting…", "Bağlanıyor…") : tx("Connect wallet", "Cüzdanı bağla")}
        </button>
      </>,
    );
  }

  if (!treasuryId) {
    const known = listApprovedFor(desk.address);
    return say(
      known.length > 0 ? tx("Which treasury?", "Hangi kasa?") : tx("This link names no treasury.", "Bu linkte kasa yok."),
      known.length > 0 ? (
        <>
          {tx("The treasuries this wallet has answered for on this device:", "Bu cüzdanın bu cihazda cevap verdiği kasalar:")}
          {known.map((id) => (
            <a key={id} className="apv__kv num" style={{ textDecoration: "none" }} href={`#${approveHash(id)}`}>
              <span>{shortAddr(id)}</span>
              <span>→</span>
            </a>
          ))}
        </>
      ) : (
        tx("Ask the treasury's owner for the link with its id in it.", "Kasanın sahibinden, içinde kasa numarası olan linki iste.")
      ),
    );
  }

  if (desk.role === "owner") {
    return say(
      tx("This is your own treasury.", "Bu senin kendi kasan."),
      <>
        {tx("Its Approvals page has everything this one has, and the rules.", "Onaylar sayfasında bunun hepsi ve kuralların var.")}
        <button className="apv__btn apv__btn--gold" style={{ marginTop: 20 }} onClick={onOwner} type="button">
          {tx("Open Approvals", "Onaylar'ı aç")}
        </button>
      </>,
    );
  }

  if (desk.refusal) return say(tx("Not opened.", "Açılmadı."), viewerRefusalMsg(desk.refusal));

  if (!model) {
    return (
      <div className="apv">
        <div className="apv__grid">
          <div className="shell__skel" style={{ height: 260, borderRadius: 14 }} />
          <div className="shell__skel" style={{ height: 620, borderRadius: 18 }} />
          <div className="shell__skel" style={{ height: 260, borderRadius: 14 }} />
        </div>
      </div>
    );
  }

  return <ApprovalsView model={model} />;
}
