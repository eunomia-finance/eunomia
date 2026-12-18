// Approvals, for the owner of the open treasury: everything waiting for a yes or a no.
import ApprovalsView from "../components/approvals/ApprovalsView";
import { useOwnerApprovals } from "../state/useApprovals";

export default function Approvals() {
  return <ApprovalsView model={useOwnerApprovals()} />;
}
