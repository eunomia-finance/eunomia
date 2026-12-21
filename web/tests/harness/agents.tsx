// The Agent, Overview and Setup pages against a v5 treasury, with made-up data: two agents
// under budgets of their own, a roster with a spent and an ended budget, a treasury with no
// agent yet, and the form that opens one. Not part of the app — see agents.html.
import "../../src/polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import AppShell from "../../src/components/shell/AppShell";
import Agent from "../../src/pages/Agent";
import Overview from "../../src/pages/Overview";
import Setup from "../../src/pages/Setup";
import type { AgentBudget, HeldPayment, V5State } from "../../src/lib/treasuryV5";
import type { EunomiaState, Lifecycle, V4Limits } from "../../src/lib/userTreasury";
import { ToastProvider } from "../../src/state/toast";
import { TreasuryContext, type TreasuryContextValue } from "../../src/state/treasuryContext";

const q = new URLSearchParams(window.location.search);
const state = q.get("state") ?? "two";
const pageName = q.get("page") ?? "agent";

const NOW = Math.floor(Date.now() / 1000);
const U = 10_000_000n; // one unit of the token, in stroops
const DAY = 86_400;
const TREASURY = "CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR";
const OWNER = "GBGHSPQEIZGJOJJDJYG5VVIPU7THJQU2Z4B6V5VF5IHUQ2SOLIRITDQS";
const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const AGENT_1 = `GC4P${"A".repeat(48)}2BKU`;
const AGENT_2 = `GDQX${"B".repeat(48)}7MHA`;
const AGENT_3 = `GBWK${"D".repeat(48)}Q3RT`;
const AGENT_4 = `GAZM${"E".repeat(48)}5LPN`;
const APPROVER = `GA7T${"C".repeat(48)}K2LM`;
const CATALOG = "GDK3AVW3YE6UL3J4WLNKBMP65KSY32YPUKIOC6PXW65XJ3LEG3YIDXXB";
const BRIDGE = "GB4CLV3UMXDPFP5OQJQKUCWPRJXPXPJSHTUKZEJLAIZFZR7UHYAQ6EB4";

const two: AgentBudget[] = [
  { agent: AGENT_1, validUntil: NOW + 29 * DAY + 4 * 3600, limit: 20n * U, spent: 32n * (U / 10n), payees: [] },
  { agent: AGENT_2, validUntil: NOW + 6 * DAY + 2 * 3600, limit: 10n * U, spent: 53n * (U / 100n), payees: [BRIDGE] },
];
const mixed: AgentBudget[] = [
  ...two,
  { agent: AGENT_3, validUntil: NOW + 3 * DAY, limit: 5n * U, spent: 5n * U, payees: [] },
  { agent: AGENT_4, validUntil: NOW - 2 * DAY, limit: 8n * U, spent: 21n * (U / 10n), payees: [] },
];
const held: HeldPayment = {
  id: 3n,
  agent: AGENT_1,
  to: CATALOG,
  amount: 5n * U,
  taskId: 14n,
  newPayee: false,
  payeeApproved: true,
  created: NOW - 2 * 3600,
  expires: NOW - 2 * 3600 + 7 * DAY,
};

const limits: V4Limits = { month: 24323, monthlyLimit: 200n * U, monthSpent: 373n * (U / 100n), depositCap: 100n * U, sessionPayees: [] };
const agents = state === "mixed" ? mixed : state === "none" ? [] : two;
const five: V5State = {
  version: 5,
  admin: OWNER,
  token: USDC,
  dailyLimit: 50n * U,
  perTaskLimit: 10n * U,
  balance: 4227n * (U / 100n),
  daySpent: 373n * (U / 100n),
  locked: 0n,
  paused: false,
  approval: { askEnabled: true, askAbove: 2n * U, askNewPayee: true },
  approver: APPROVER,
  agents,
  holds: state === "none" ? [] : [held],
  limits,
};
const treasury: EunomiaState = { balance: five.balance, daySpent: five.daySpent, dailyLimit: five.dailyLimit, perTaskLimit: five.perTaskLimit, admin: OWNER, agent: OWNER, token: USDC };
const lifecycle: Lifecycle = { paused: false, session: null, v4: limits };

const ok = async () => ({ ok: true, msg: "" });
const setup = pageName === "setup";
const ctx = {
  address: OWNER,
  treasuryId: setup ? null : TREASURY,
  state: setup ? null : treasury,
  tokenCode: "USDC",
  lifecycle: setup ? null : lifecycle,
  legacy: false,
  sessionActive: false,
  agentKeys: agents.map((a) => a.agent),
  walletXlm: 41.2,
  loading: false,
  busy: null,
  refreshKey: 0,
  treasuries: setup ? [] : [{ id: TREASURY, registered: true }],
  refresh: async () => {},
  connect: async () => {},
  deploy: ok,
  connectAgent: ok,
  revokeAgentBudget: ok,
  revokeAllBudgets: ok,
  fund: ok,
  v5: setup ? null : five,
  switchTreasury: () => {},
  forgetTreasury: () => {},
  creatingNew: false,
  startNewTreasury: () => {},
  cancelNewTreasury: () => {},
} as unknown as TreasuryContextValue;

const page = setup ? <Setup /> : pageName === "overview" ? <Overview onGo={() => {}} /> : <Agent />;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <TreasuryContext.Provider value={ctx}>
        <AppShell page={pageName === "overview" || setup ? "overview" : "agent"} onGo={() => {}} waiting={five.holds.length}>
          {page}
        </AppShell>
      </TreasuryContext.Provider>
    </ToastProvider>
  </StrictMode>,
);
