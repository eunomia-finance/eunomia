// Decides what renders inside the shell for a given view. Treasury-scoped pages fall
// back to Setup (connect gate / creation wizard) until a treasury is open; Activity and
// Wallet work without one, and so does the second approver's door, which opens somebody
// else's treasury by the id in its link. Pages stay lazy so the stellar-sdk chunk only
// downloads when a view needs it.
import { Suspense, lazy, useSyncExternalStore } from "react";
import { useTreasury } from "../../state/useTreasury";
import { approveTarget, type View } from "../../lib/routes";

const Wallet = lazy(() => import("../Wallet"));
const ActivityPage = lazy(() => import("../../pages/ActivityPage"));
const Overview = lazy(() => import("../../pages/Overview"));
const Approvals = lazy(() => import("../../pages/Approvals"));
const ApproverDesk = lazy(() => import("../../pages/ApproverDesk"));
const Payments = lazy(() => import("../../pages/Payments"));
const Agent = lazy(() => import("../../pages/Agent"));
const Settings = lazy(() => import("../../pages/Settings"));
const Setup = lazy(() => import("../../pages/Setup"));

// The approver's link names its treasury after the view (`#approve/<id>`). Going from one
// such link to another changes the hash and not the view, so the id is read from the hash
// itself.
const onHash = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};
const readHash = () => window.location.hash;

export default function ShellRouter({ view, onGo }: { view: View; onGo: (v: View) => void }) {
  const t = useTreasury();
  const hash = useSyncExternalStore(onHash, readHash, () => "");

  const content = (() => {
    if (view === "wallet") return <Wallet />;
    if (view === "activity") return <ActivityPage />;
    if (view === "approve") return <ApproverDesk treasuryId={approveTarget(hash)} onOwner={() => onGo("approvals")} />;
    // Treasury-scoped pages: overview / approvals / payments / agent / settings.
    if (!t.address || !t.treasuryId || t.creatingNew) return <Setup />;
    if (view === "approvals") return <Approvals />;
    if (view === "payments") return <Payments />;
    if (view === "agent") return <Agent />;
    if (view === "settings") return <Settings />;
    return <Overview onGo={onGo} />;
  })();

  return <Suspense fallback={null}>{content}</Suspense>;
}
