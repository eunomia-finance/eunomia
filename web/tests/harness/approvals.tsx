// The Approvals screen with made-up data: the three waiting items of the approved mock, an
// empty queue, an expired hold, a second approver's view and an older treasury. Not part of
// the app — see approvals.html.
import "../../src/polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import AppShell from "../../src/components/shell/AppShell";
import ApprovalsView from "../../src/components/approvals/ApprovalsView";
import { holdItems, sortWaiting, type ApprovalsModel, type BudgetItem, type WaitingItem } from "../../src/lib/approvals";
import type { FeedEvent } from "../../src/lib/events";
import type { AgentBudget, HeldPayment } from "../../src/lib/treasuryV5";
import { ToastProvider } from "../../src/state/toast";
import { TreasuryContext, type TreasuryContextValue } from "../../src/state/treasuryContext";

const q = new URLSearchParams(window.location.search);
const state = q.get("state") ?? "three";

const NOW = Math.floor(Date.now() / 1000);
const U = 10_000_000n; // one unit of the token, in stroops
const TREASURY = "CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR";
const OWNER = "GBGHSPQEIZGJOJJDJYG5VVIPU7THJQU2Z4B6V5VF5IHUQ2SOLIRITDQS";
const AGENT_1 = `GC4P${"A".repeat(48)}2BKU`;
const AGENT_2 = `GDQX${"B".repeat(48)}7MHA`;
const APPROVER = `GA7T${"C".repeat(48)}K2LM`;
const CATALOG = "GDK3AVW3YE6UL3J4WLNKBMP65KSY32YPUKIOC6PXW65XJ3LEG3YIDXXB";
const BRIDGE = "GB4CLV3UMXDPFP5OQJQKUCWPRJXPXPJSHTUKZEJLAIZFZR7UHYAQ6EB4";
const STRANGER = "GBX7QO4ZCC5DEW2F3KHTZL5N6JSXMVRAPQW4YFHUOEJ3DGTK5ICN2SAL";
const DAY = 86_400;

const agents: AgentBudget[] = [
  { agent: AGENT_1, validUntil: NOW + 20 * DAY, limit: 15n * U, spent: 32n * (U / 10n), payees: [] },
  { agent: AGENT_2, validUntil: NOW + 20 * DAY, limit: 10n * U, spent: 53n * (U / 100n), payees: [] },
];

const overThreshold = (created: number): HeldPayment => ({
  id: 3n,
  agent: AGENT_1,
  to: CATALOG,
  amount: 5n * U,
  taskId: 14n,
  newPayee: false,
  payeeApproved: true,
  created,
  expires: created + 7 * DAY,
});
const toStranger: HeldPayment = {
  id: 4n,
  agent: AGENT_2,
  to: STRANGER,
  amount: 15n * (U / 10n),
  taskId: 9n,
  newPayee: true,
  payeeApproved: false,
  created: NOW - 40 * 60,
  expires: NOW - 40 * 60 + 7 * DAY,
};

const purchase: BudgetItem = {
  kind: "budget",
  key: "budget:demo",
  at: NOW - 12 * 60,
  amount: 53n * (U / 100n),
  agent: AGENT_2,
  request: {
    network: "pubnet",
    treasury: TREASURY,
    agent: AGENT_2,
    limit: 55n * (U / 100n),
    hours: 1,
    payees: [BRIDGE],
    task: "Amazon.com.tr hediye kartı, 25 TL",
    expires: NOW + 23 * 3600,
  },
  item: {
    seller: "Bitrefill",
    productId: "amazon-turkey",
    name: "Amazon.com.tr hediye kartı",
    denomination: "25",
    currency: "TRY",
    recipient: "",
    sellerPrice: 52n * (U / 100n),
    bridgeFee: U / 100n,
    total: 53n * (U / 100n),
  },
  knownAgent: true,
  payeesApproved: { [BRIDGE]: true },
  itemProblems: [],
};

const iso = (secondsAgo: number): string => new Date((NOW - secondsAgo) * 1000).toISOString();
/** Fourteen earlier payments from the first agent to the catalog; the largest was 1.00. */
const history: FeedEvent[] = Array.from({ length: 14 }, (_, i) => ({
  id: `paid-${i}`,
  kind: "paid",
  label: "",
  txHash: `tx${i}`,
  at: iso(3600 * (i + 1)),
  amountXlm: i === 0 ? 1 : 0.21,
  agent: AGENT_1,
  to: CATALOG,
}));

const ok = async () => ({ ok: true, msg: "" });

function model(): ApprovalsModel {
  const viewer = state === "approver" ? "approver" : "owner";
  const viewerAddress = viewer === "owner" ? OWNER : APPROVER;
  const holds: HeldPayment[] =
    state === "three" || state === "approver"
      ? [overThreshold(NOW - 2 * 3600 - 5 * 60), toStranger]
      : state === "expired"
        ? [overThreshold(NOW - 8 * DAY)]
        : [];
  const held = holdItems({ admin: OWNER, approver: APPROVER, agents, paused: false, holds }, viewerAddress, NOW);
  const items: WaitingItem[] = sortWaiting([...(state === "three" ? [purchase] : []), ...held]);
  const v4 = state === "v4";
  return {
    viewer,
    viewerAddress,
    treasuryId: TREASURY,
    tokenCode: "USDC",
    nowSec: NOW,
    loading: state === "loading",
    error: "",
    rules: v4 ? null : { askEnabled: true, askAbove: 2n * U, askNewPayee: true, approver: APPROVER },
    paused: false,
    dailyLimit: 20n * U,
    daySpent: 32n * (U / 10n),
    agents: v4 ? agents.slice(0, 1) : agents,
    items,
    answered:
      state === "three"
        ? [
            { holdId: "2", at: iso(DAY), verdict: "approved", by: OWNER, agent: AGENT_1, amount: 3, txHash: "a2" },
            { holdId: "1", at: iso(DAY + 3600), verdict: "declined", by: OWNER, agent: AGENT_2, amount: 8, txHash: "a1" },
            { holdId: "0", at: iso(3 * DAY), verdict: "approved", by: APPROVER, agent: AGENT_1, amount: 2.4, txHash: "a0" },
          ]
        : [],
    passed: { count: 14, sum: 3.73 },
    history,
    busy: null,
    actions: {
      approveHold: ok,
      declineHold: ok,
      ...(viewer === "owner"
        ? { approvePayee: ok, resume: ok, approveBudget: ok, dismissBudget: () => {}, updateRules: ok, nameApprover: ok, removeApprover: ok }
        : { pause: ok }),
    },
  };
}

/** Just enough of the treasury context for the shell's own chips: an open treasury, nothing
 *  to read. The page under test takes its data from `model()` alone. */
const shellContext = {
  address: OWNER,
  treasuryId: TREASURY,
  treasuries: [{ id: TREASURY, registered: true }],
  state: null,
  lifecycle: null,
  v5: null,
  busy: null,
  tokenCode: "USDC",
  refreshKey: 0,
  switchTreasury: () => {},
  forgetTreasury: () => {},
  startNewTreasury: () => {},
} as unknown as TreasuryContextValue;

const m = model();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <TreasuryContext.Provider value={shellContext}>
        <AppShell page={m.viewer === "owner" ? "approvals" : "approve"} onGo={() => {}} waiting={m.viewer === "owner" ? m.items.length : 0}>
          <ApprovalsView model={m} initial={q.get("open") ?? undefined} />
        </AppShell>
      </TreasuryContext.Provider>
    </ToastProvider>
  </StrictMode>,
);
