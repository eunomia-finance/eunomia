# Buy a real thing

Your agent can buy gift cards, phone top-ups and eSIMs, paid in USDC from your treasury. You see the item and the full price before any money moves, and you approve once.

The seller is Bitrefill, which takes USDC on Base. ROZO carries the payment there from Stellar. Neither you nor the agent signs anything outside Stellar, and nobody opens an account at the seller.

We walked this route by hand on 18 December 2026: a 25 TRY Amazon.com.tr gift card for 0.53 USDC. The code arrived 31 seconds after the payment on Stellar. [The full record](https://github.com/eunomia-finance/eunomia/blob/main/docs/PURCHASE-TESTS.md).

## Before the first purchase

1. A USDC treasury with an agent connected, and `eunomia-mcp` 0.4.0 or later ([Connect your agent](/connect-your-agent)).
2. A ROZO key. Register at partners.rozo.ai, create a **Wallet** app and an **Orders** key.
3. In your agent's configuration, on the machine it runs on:

| Setting | What it is |
| --- | --- |
| `ROZO_API_KEY`, `ROZO_APP_ID` | The key and the app from step 2. Add the key by hand; no command writes it for you. |
| `EUNOMIA_RECEIPT_EMAIL` | Where the seller sends the receipt |
| `EUNOMIA_MAX_PURCHASE` | The most one purchase may cost, in USDC. 10 unless you change it. The agent cannot raise it. |

4. The bridge's Stellar address has to be an approved payee, once. The purchase request shows it; if it says *not on your list*, approve it on **Payments** first.
5. The per-payment limit has to be larger than the total. A 25 TRY card came to 0.53 USDC, so a limit of 0.5 refuses it.

## How it goes

Ask in your own words: *"Buy a 25 TRY Amazon gift card."*

| Step | Who | What happens |
| --- | --- | --- |
| 1 | Agent | Finds the item and reads its price. Nothing is created yet. |
| 2 | Agent | Gives you a link that asks for a budget for this one item |
| 3 | You | Open the link. **Approvals** shows the item, the seller's price, the bridge's fee and what leaves the treasury. Approve with one signature. |
| 4 | Agent | Moves the money to its own account and pays |
| 5 | Agent | Follows the order and hands you the code. A top-up goes straight to the phone number. |
| 6 | Agent | Sends what was not spent back to the treasury |

The budget is about 3% above the quoted total, because the seller's price moves with the exchange rate.

## What keeps it to what you meant

- The agent does not choose where the money goes or how much. Both come from the seller's invoice, and the bridge's order is checked against that invoice before anything is signed. If they differ, nothing is paid.
- The same item is not paid for twice. If the agent asks again or restarts, it picks up the same purchase.
- Every limit in [The rules](/rules) still applies when the money leaves the treasury.

## If delivery fails

Once the payment is on Stellar, the bridge and the seller do the rest. If one of them fails, `check_purchase` says which, and gives you the order's page and the numbers to quote. The refund is then between you and them; the contract cannot force it. Start with a small item.
