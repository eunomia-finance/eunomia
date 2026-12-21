// Context + types live apart from the provider component (react-refresh rule: a file
// exporting a component must export nothing else).
import { createContext } from "react";
import type { Lifecycle, EunomiaState } from "../lib/userTreasury";
import type { V5State } from "../lib/treasuryV5";
import type { TreasuryRef } from "../lib/treasuryList";
import type { TokenCode } from "../lib/token";
import type { BudgetRequest } from "../lib/budgetRequestCodec";
import type { SetupStep } from "../lib/agentSetup";

// One in-flight wallet action at a time (a wallet signs one tx at a time) — the key
// names WHICH action runs, so its button can show progress while the rest stay locked.
export type Busy =
  | null
  | "connect"
  | "deploy"
  | "fund"
  | "whitelist"
  | "removePayee"
  | "spend"
  | "session"
  | "revoke"
  | "pause"
  | "withdraw"
  | "limits"
  | "monthly"
  | "register"
  // v5
  | "budget"
  | "approval"
  | "approver"
  | "hold"
  | "keep";

/** validation:true = the wallet popup never opened; show `msg` inline at the form. */
export interface ActionOutcome {
  ok: boolean;
  msg: string;
  hash?: string;
  validation?: boolean;
}

/** The optional parts of a one-signature setup; every field is raw form text. */
export interface DeployExtras {
  payee?: string;
  agentKey?: string;
  capXlm?: string;
  hours?: string;
  fundXlm?: string;
  /** What the treasury holds. USDC opens empty and is deposited from the wallet afterwards;
   *  the setup call moves XLM only. XLM when left out. */
  token?: TokenCode;
  /** The salt the form drew when it opened; it fixes the treasury's address, which an agent
   *  connected during setup was already given. A fresh one is drawn when left out. */
  salt?: Buffer;
  /** v5 only, and ignored on a build that still creates v4 treasuries: when a payment waits
   *  for the owner's yes. `askAbove` is form text; "" or "0" with `askEnabled` asks about
   *  every payment. */
  askEnabled?: boolean;
  askAbove?: string;
  askNewPayee?: boolean;
  /** v5 only: the second approver's address, "" for none. */
  approver?: string;
}

export interface TreasuryContextValue {
  address: string | null;
  treasuryId: string | null;
  state: EunomiaState | null;
  /** The label for every amount on the open treasury: the token it holds. */
  tokenCode: TokenCode;
  lifecycle: Lifecycle | null;
  legacy: boolean;
  sessionActive: boolean;
  /** Every agent key this treasury knows: the one on the Leash for v4, each agent with a
   *  budget (live or run out) for v5. What the pages read an agent's own account by. */
  agentKeys: readonly string[];
  walletXlm: number | null | undefined;
  loading: boolean;
  busy: Busy;
  refreshKey: number;
  treasuries: TreasuryRef[];
  refresh: (opts?: { markLoading?: boolean }) => Promise<void>;
  connect: () => Promise<void>;
  /** One signature: deploy + policy + first payee + Leash + funding + registry. */
  deploy: (daily: string, perTask: string, extra?: DeployExtras) => Promise<ActionOutcome>;
  openExisting: (id: string) => ActionOutcome;
  fund: (amount: string) => Promise<ActionOutcome>;
  whitelist: (payeeAddr: string) => Promise<ActionOutcome>;
  removePayeeAddr: (payeeAddr: string) => Promise<ActionOutcome>;
  spend: (to: string, amount: string) => Promise<ActionOutcome>;
  /** Authorise the agent's own key (printed by `eunomia-mcp init`) — the eunomia-mcp
   *  handshake. Refused without one: nothing is generated in the browser. */
  startLeash: (cap: string, hours: string, agentPublicKey?: string) => Promise<ActionOutcome>;
  /** Connect an agent from one button: open its account, approve it (and, when asked, the
   *  service catalog) as payees, start its Leash — each a signature, only the missing ones. */
  connectAgent: (
    cap: string,
    hours: string,
    agentPublicKey: string,
    opts: { catalog: boolean },
    onSteps: (steps: SetupStep[]) => void,
  ) => Promise<ActionOutcome>;
  revokeLeash: () => Promise<ActionOutcome>;
  /** Start a task budget an agent asked for (a verified budget request link). */
  approveBudget: (r: BudgetRequest) => Promise<ActionOutcome>;
  /** v4: the monthly budget ("" or "0" removes it). */
  updateMonthly: (limit: string) => Promise<ActionOutcome>;
  /** v4: a payee's monthly cap ("" or "0" removes it). */
  capPayee: (payee: string, cap: string) => Promise<ActionOutcome>;
  togglePause: () => Promise<ActionOutcome>;
  withdraw: (to: string, amount: string) => Promise<ActionOutcome>;
  updateLimits: (daily: string, perTask: string) => Promise<ActionOutcome>;
  registerActive: () => Promise<ActionOutcome>;

  // ---- treasury v5: a budget per agent, payments held for approval ----------------------
  // `v5` is the open treasury's v5 picture, null on a v4 (or older) treasury; every action
  // below answers with a validation failure there. The rules a screen needs before it draws a
  // button are pure functions in lib/treasuryV5.ts (`holdOptions`, `budgetBlock`,
  // `approverBlock`) and lib/holdDesk.ts (`releaseProblem`, `refuseProblem`).
  v5: V5State | null;
  /** Give an agent a budget, or replace the one it has (its spend starts again from zero).
   *  `payees` empty = any payee the treasury accepts. */
  setAgentBudget: (agent: string, cap: string, hours: string, payees: string[]) => Promise<ActionOutcome>;
  /** Take one agent's budget away, with every payment of its that is waiting. */
  revokeAgentBudget: (agent: string) => Promise<ActionOutcome>;
  /** Take every agent's budget away and drop every held payment. */
  revokeAllBudgets: () => Promise<ActionOutcome>;
  /** When a payment waits for a yes. `askAbove` is form text; "" or "0" with `askEnabled`
   *  asks for every payment. */
  updateApproval: (r: { askEnabled: boolean; askAbove: string; askNewPayee: boolean }) => Promise<ActionOutcome>;
  /** Name the second address that may release held payments to approved payees, decline
   *  them, and pause. */
  nameApprover: (approver: string) => Promise<ActionOutcome>;
  removeApprover: () => Promise<ActionOutcome>;
  /** Release a held payment. `addPayee` approves the address as well; `pasted` is the address
   *  the owner pasted from their own source, required when the payee is not approved yet. */
  approveHeld: (id: bigint, opts: { addPayee: boolean; pasted?: string }) => Promise<ActionOutcome>;
  /** Say no to a held payment: nothing is paid and nothing was charged. */
  declineHeld: (id: bigint) => Promise<ActionOutcome>;
  /** Extend the lifetime of the treasury, the listed approved payees and open escrows to the
   *  longest the network grants — one signature per sixteen entries. */
  keepAlive: (payees: string[], escrows?: bigint[]) => Promise<ActionOutcome>;

  switchTreasury: (id: string) => void;
  forgetTreasury: (id: string) => void;
  /** True while the user deliberately walks the create-new wizard despite having a
   *  treasury open — suppresses the registry auto-adopt so Setup can render. */
  creatingNew: boolean;
  startNewTreasury: () => void;
  cancelNewTreasury: () => void;
}

export const TreasuryContext = createContext<TreasuryContextValue | null>(null);
