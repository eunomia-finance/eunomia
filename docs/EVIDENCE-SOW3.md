# Instawards evidence — Eunomia, third Statement of Work

> In progress. Approved 9 December 2026; this file is filled in as the work lands and becomes
> the evidence pack at the end of the sprint. Last updated 25 December 2026.

Evidence for the third Instawards Statement of Work, in the order of its section 6.1. Every
transaction will be on **Stellar mainnet** and open on stellar.expert. The second SOW's
evidence is in [`EVIDENCE-SOW2.md`](EVIDENCE-SOW2.md), the first in [`EVIDENCE.md`](EVIDENCE.md).

**Status:** ✅ done, and the link shows it · 🟡 built or under way, not yet shown live · ⬜ not started

---

## Deliverable 1 — Real-world purchases

> *Planned evidence: mainnet tx hashes + proof of delivery (screenshots) + npm release — an
> agent asks for a budget for a named item, the owner approves once, the payment leaves the
> treasury and the item arrives (a top-up on the phone, or a code shown with its digits hidden),
> each step with its screenshot; the leftover is swept back. Tx hashes for the budget, the
> payment and the bridge leg. The written result of the seller and bridge tests.*

| | Commitment | Evidence |
| --- | --- | --- |
| ✅ | Seller and bridge chosen from live tests with small real purchases; the result written down either way | **Chosen: Bitrefill as the seller, ROZO as the bridge.** The live test, 18 December 2026: a 25 TRY Amazon.com.tr gift card bought from Bitrefill as a guest, paid as 0.53 USDC on Stellar ([`0b479e09…05aa`](https://stellar.expert/explorer/public/tx/0b479e09abfe79855b253fa8faef2dd86716700199bf88868ae60a74165705aa)) and delivered by ROZO as 0.52 USDC on Base ([`0x4128ec6d…46c6`](https://basescan.org/tx/0x4128ec6d48c04e72edf758c43fc1e1fc9dad87abe35add67f292b4332f7a46c6)); the code arrived 31 seconds after the Stellar payment and was redeemed for 25.00 TL of balance ([screenshot](screenshots/sow3/purchase-1-balance-added.png)). Written up in [`PURCHASE-TESTS.md`](PURCHASE-TESTS.md). The same file says why a seller that takes a Stellar payment directly was not taken further |
| 🟡 | Purchase path in `eunomia-mcp`: the item's price, a budget request for the exact amount, the payment, the bridge leg, delivery to the owner, the leftover swept back | In the code: [`packages/mcp/src/purchase.ts`](../packages/mcp/src/purchase.ts) and five tools — `find_items`, `quote_item` (the seller's price, the bridge's fee, the total; nothing created), `request_item_budget` (a budget request that carries the item, the price and the total for the owner to see), `buy_item` (the invoice, one bridge order checked against it field by field, one Stellar payment with the order's memo) and `check_purchase` (followed to delivery; the code handed back). Where the money goes and how much come from the invoice and the bridge, never from the model; a purchase is written down before each step that could cost money, so a retry resumes it and nothing is paid twice. The request's link opens on the app's Approvals page. 54 tests; pricing checked live through the package's own code. Not released: the npm version and the mainnet purchase by an agent go here |
| ⬜ | The owner sees the item, the seller's price and the total before approving the budget | |
| ⬜ | A real-world purchase by an agent on mainnet: tx hashes for the budget, the payment and the bridge leg; the item arriving, in screenshots | |
| ✅ | npm release carrying the purchase path | [`eunomia-mcp` 0.4.0](https://www.npmjs.com/package/eunomia-mcp/v/0.4.0), published 25 December 2026 from the tag [`mcp-v0.4.0`](https://github.com/eunomia-finance/eunomia/releases/tag/mcp-v0.4.0): the five purchase tools and the approval flow of a team treasury |

## Deliverable 2 — Team treasuries and approval by amount

> *Planned evidence: mainnet contract IDs + stellar.expert links + repo release + screenshots of
> the approval screens + review package — the v5 factory and a v5 treasury on mainnet, tests in
> CI. A small payment passing without a prompt; a payment above the threshold held, then
> approved by the owner; a held payment declined; a first payment to a new payee held; a held
> payment approved by the second approver; two agents paying from one treasury under separate
> budgets. The review's findings and their status in SECURITY.md. The second RPC provider and
> the operator alerts shown working; the review package in the repository.*

| | Commitment | Evidence |
| --- | --- | --- |
| ✅ | Treasury v5 and its factory on mainnet, beside the current factory, with the same deposit caps; tests in CI | **On mainnet since 25 December 2026.** Factory v5 [`CD2LCU2X…3Z3L`](https://stellar.expert/explorer/public/contract/CD2LCU2XZSYIJD2LFJFN4DDZOGBOL2RZVKCR35L5USEJRF32PXMB3Z3L), created in [`e41e9e75…`](https://stellar.expert/explorer/public/tx/e41e9e7555c2639f81f2b697658d8a7105d2edb9d4cf61d928fca3d9c0cf29b1); treasury v5 code `3833fe3a…af67`, uploaded in [`281e220e…`](https://stellar.expert/explorer/public/tx/281e220efa9cce4c4e82f25df4908c1af331ca8e5ebd0fee65bc7bc8fef1b2ef); factory code in [`468ce865…`](https://stellar.expert/explorer/public/tx/468ce8652316883e12c1cf2d94735ad7bea35b6d61ac91e95b5053eb71eff5b7). Read back from the chain after the deployment: the treasury code it pins is the reviewed one, the registry is the current one, and the caps are 500 XLM and 100 USDC, the same as the current factory's. Source: [`contracts/treasury_v5`](../contracts/treasury_v5/src/lib.rs) (124 tests), [`contracts/treasury_factory_v5`](../contracts/treasury_factory_v5/src/lib.rs) (26 tests), run by [CI](https://github.com/eunomia-finance/eunomia/actions/workflows/ci.yml). What v5 does: [`DEPLOYMENT.md`](../DEPLOYMENT.md#treasury-v5--team-treasuries). Setup creates through it with one signature |
| ⬜ | A payment under the threshold passes without a prompt | |
| ⬜ | A payment above the threshold is held, then approved once by the owner | |
| ⬜ | A held payment is declined | |
| ⬜ | The first payment to a new payee is held | |
| ⬜ | A held payment is approved by the second approver, who can approve and pause but not withdraw or change limits | |
| ⬜ | Two agents pay from one treasury, each under its own budget | |
| ✅ | The three low findings marked for the next version are closed in it: storage lifetime on write (L1), the escrow lifetime clamp (L2), the factory salt bound to the owner (L4) | Closed in the v5 code, each with its test on mainnet's lifetimes; their rows in [`SECURITY.md`](../SECURITY.md) say so. On mainnet with v5 since 25 December 2026 |
| ✅ | Internal review of v5 before mainnet; findings and their status in [`SECURITY.md`](../SECURITY.md) | [`SECURITY.md`, sixth round](../SECURITY.md) (12 December 2026): two independent passes over the treasury and the factory, no path to drain a treasury, twelve findings — eight fixed in the same change, four documented |
| 🟡 | Approval screens in the app and the approval flow in `eunomia-mcp` | The agent's side is in the code: `pay` answers `held` on a v5 treasury and the new `check_hold` follows it to released, declined or expired ([`packages/mcp/src/holds.ts`](../packages/mcp/src/holds.ts), [`pay.ts`](../packages/mcp/src/pay.ts)). Rehearsed end to end on the test network against the built contract ([`scripts/v5-rehearsal.ts`](../packages/mcp/scripts/v5-rehearsal.ts), thirteen steps). The app's approval screens and the mainnet transactions go here. The owner's side is built too: an Approvals page ([`web/src/pages/Approvals.tsx`](../web/src/pages/Approvals.tsx)) with one queue for everything that waits (a payment over the threshold, a payment to a new payee, a purchase request with its item, price and total, an agent's exception request), the file to decide each one from (why it waits, what approving does to today's limit and to the agent's budget, what that agent paid this payee before), the rules beside it, and a desk for the second approver that offers only what the contract lets an approver do; the owner copies the approver's link from the rules. The Agent page lists a team treasury's agents ([`web/src/components/agents/AgentRoster.tsx`](../web/src/components/agents/AgentRoster.tsx)): what is left of each budget and until when, whom it may pay, how many of its payments wait, a new budget or the budget taken away per agent. Screenshots of the screens against a v5 treasury on mainnet go here |
| ✅ | A second RPC provider with automatic failover | In the code: [`web/src/lib/rpcFailover.ts`](../web/src/lib/rpcFailover.ts) (the app's `/api/rpc` and the relay), [`workers/chain-indexer/src/index.ts`](../workers/chain-indexer/src/index.ts) (the indexer). Reads move to the second provider when the first cannot serve; a `sendTransaction` is never sent through both. Tested with the first provider unreachable against mainnet: reads answered by the second (`x-rpc-upstream: 2`). **Live since 18 December 2026** on both workers, with a second provider from a different company: `curl -si -X POST https://eunomia.finance/api/rpc -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}'` answers 200 with `x-rpc-upstream: 1`, the header that names which provider served the read |
| 🟡 | Operator alerts pushed for the relay's fee-account floor and a stalled indexer | In the code: [`web/src/lib/watchdog.ts`](../web/src/lib/watchdog.ts), run every ten minutes by the app worker; it also reports an RPC provider that stops answering. What each message means: [`RUNBOOK.md`](RUNBOOK.md#operator-alerts). **Live since 18 December 2026**: the watchdog's first run delivered its first message to the operator's Telegram. The drill in the runbook (the second provider made unreachable, the alert, the recovery message) goes here |
| ✅ | Review package for an auditor at the running code version: threat model, invariants, known limitations | [`REVIEW-PACKAGE-V5.md`](REVIEW-PACKAGE-V5.md) (18 December 2026): scope and how to reproduce the build, who may call what, every money path with its checks in order, forty invariants each tied to the function that enforces it and the test that exercises it, the threat model with the worst case per actor, storage and lifetimes, errors and events, known limitations, and where a review should look first. Written against the code, which found three more issues; they were fixed the same day, before deployment ([`SECURITY.md`](../SECURITY.md), S13 to S15) |

## Deliverable 3 — Pilot users and public communication

> *Planned evidence: live usage page + scenario table with tx links + one user session
> recording + demo video + interview summary — the public usage page; a table of the pilot's
> treasuries and the usage scenario each completed, with stellar.expert links (one team, ten
> outside); weekly numbers from the indexer; one pilot user's first session, screen-recorded;
> the pause drill and its times; the team's demo video; the rewarded task and who completed it;
> interview summaries in the sprint report.*

| | Commitment | Evidence |
| --- | --- | --- |
| ✅ | Public usage page fed by the on-chain indexer: treasuries, payments, refusals recorded on chain, repeat use | **Live: [eunomia.finance/#usage](https://eunomia.finance/#usage)** (18 December 2026). [`web/src/components/usage/UsagePage.tsx`](../web/src/components/usage/UsagePage.tsx) over [`web/src/lib/usage.ts`](../web/src/lib/usage.ts). One row per treasury, one mark per payment or refusal, each linking to its transaction; the treasuries that paid on more than one day are marked, and the headline is how many did. It reads the indexer's table and shows no number when the read fails. On 18 December it drew what the chain holds: 7 treasuries, 44 payments, 4 refusals, 4 of 7 on more than one day. |
| ✅ | The indexer counts the agents' own payments, so repeat use is read from the chain and not by hand | In the code: [`workers/chain-indexer/src/agents.ts`](../workers/chain-indexer/src/agents.ts) reads each agent's account from Horizon and stores what it paid a service (`spent`), what it returned (`swept`) and what its treasury refused (`refused`); [`0009_agent_payments.sql`](../supabase/migrations/0009_agent_payments.sql) counts repeat use from a treasury payment or an agent's own payment. Checked against one builder's first session on mainnet. **Live since 18 December 2026**, first run: 9 agent accounts read, 31 payments agents made from their own accounts, 13 returns to a treasury, 4 payments refused on chain. For the week of 23 November the count of treasuries with repeat use went from 2 to 4, which is what the chain shows |
| ⬜ | Pilot: one team treasury and ten new outside treasuries on mainnet, each with one completed usage scenario and its tx links | |
| 🟡 | Weekly numbers from the indexer (targets: at least five treasuries paying on more than one day; one team treasury with two or more agents paying) | [`metrics/WEEKLY-SOW3.md`](metrics/WEEKLY-SOW3.md): the table, what each column counts and the query that reproduces it. As read on 18 December 2026: 4 treasuries have paid on more than one day; team treasuries arrive with treasury v5. A row is added for each week of the pilot |
| ⬜ | One pilot user's first session, screen-recorded with their consent | |
| ⬜ | A timed pause drill with pilot users | |
| ⬜ | A short demo video of a real-world purchase | |
| ⬜ | The rewarded task ("have your agent buy something you use") and who completed it | |
| ⬜ | Six short interviews; their summaries in the sprint report | |
| ⬜ | The period's numbers sent to the chapter for the Stellar Ambassador Program update | |
