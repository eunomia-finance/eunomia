// Hash <-> view mapping for the app shell. Views live in the URL hash so refresh and
// back/forward keep the current page; legacy hashes (pre-shell #workspace links shared
// in docs and chats) keep working via the redirect table.
export type AppPage = "overview" | "approvals" | "payments" | "agent" | "activity" | "settings";
/** `approve` is the second approver's door: `#approve/<treasury id>`. It is not one of the
 *  owner's pages — whoever opens it owns no treasury here — so it is not in the nav. */
export type View = AppPage | "landing" | "wallet" | "approve" | "usage";

export const APP_PAGES = ["overview", "approvals", "payments", "agent", "activity", "settings"] as const;
const STANDALONE = ["wallet"] as const;
// #dashboard was the guided testnet demo; links to it land on the product now.
const LEGACY: Record<string, View> = { workspace: "overview", dashboard: "overview" };

const APPROVE = "approve";
const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

export function viewFromHash(hash: string): View {
  const h = hash.replace(/^#/, "");
  if (h in LEGACY) return LEGACY[h];
  if ((APP_PAGES as readonly string[]).includes(h)) return h as AppPage;
  if ((STANDALONE as readonly string[]).includes(h)) return h as View;
  if (h === APPROVE || h.startsWith(`${APPROVE}/`)) return APPROVE;
  // The public usage page (components/usage): the landing page's, not the app's — no shell.
  if (h === "usage") return "usage";
  return "landing";
}

export function hashForView(v: View): string {
  return v === "landing" ? "" : v;
}

/** The treasury a `#approve/<id>` link names, or null when it names none (or not a contract). */
export function approveTarget(hash: string): string | null {
  const id = hash.replace(/^#/, "").slice(APPROVE.length + 1);
  return CONTRACT_ID.test(id) ? id : null;
}

/** The hash a link to another treasury's held payments carries. */
export const approveHash = (treasuryId: string): string => `${APPROVE}/${treasuryId}`;

/** What the address bar should read for whatever hash it holds now: a view's own name, and
 *  for the approver's door the treasury id it came with — the id is the page. */
export function canonicalHash(hash: string): string {
  const v = viewFromHash(hash);
  if (v !== APPROVE) return hashForView(v);
  const id = approveTarget(hash);
  return id ? approveHash(id) : APPROVE;
}

export function isAppPage(v: View): v is AppPage {
  return (APP_PAGES as readonly string[]).includes(v);
}
