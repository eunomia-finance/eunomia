# Seller and bridge tests — small real purchases

What was tried with real money before the purchase path is written into `eunomia-mcp`, and
what each try showed. Third Statement of Work, deliverable 1. Every Stellar transaction here
is on mainnet.

The question each test answers: can a payment that leaves a Stellar account as USDC end as a
real product in the buyer's hands, with nobody signing on any other chain?

## Test 1 — a gift card from Bitrefill, paid from Stellar through ROZO (18 December 2026)

**Result: delivered.** Thirty-one seconds from the Stellar payment to the gift code.

| | |
| --- | --- |
| Product | Amazon.com.tr gift card, 25 TRY (the smallest denomination) |
| Seller | Bitrefill, bought as a guest: no account, an e-mail address for the receipt |
| Seller's price | 0.52 USDC on Base, to an address and for an amount fixed by the invoice |
| Bridge | ROZO order API, `exactOut`: deliver 0.52 USDC on Base to the seller's address |
| Bridge's price | 0.53 USDC on Stellar (fee 0.01, the route's minimum) |
| Paid on Stellar | 0.53 USDC, one classic payment with the order's memo. [`0b479e09…05aa`](https://stellar.expert/explorer/public/tx/0b479e09abfe79855b253fa8faef2dd86716700199bf88868ae60a74165705aa), network fee 100 stroops |
| Delivered on Base | 0.52 USDC to the seller's address. [`0x4128ec6d…46c6`](https://basescan.org/tx/0x4128ec6d48c04e72edf758c43fc1e1fc9dad87abe35add67f292b4332f7a46c6) |
| Gift code | Delivered in the order itself, valid until December 2036: `TAP6-••••••-••••` |
| Redeemed | Eleven minutes later, by the buyer in their own Amazon.com.tr account: 25.00 TL of balance |

![Amazon.com.tr after the code was entered: 25,00 TL added, new gift card balance 25,00 TL](screenshots/sow3/purchase-1-balance-added.png)

**The clock (UTC, 17 December):**

| Time | What happened |
| --- | --- |
| 21:42:35 | Bitrefill invoice created: 60 minutes to pay |
| 21:42:44 | ROZO order created for the invoice's exact amount and address: 60 minutes to pay, 1 to 5 minutes quoted for the route |
| 21:49:07 | The Stellar payment closes in ledger 66050563 |
| 21:49:27 | ROZO's payout lands on Base; Bitrefill reports the payment detected |
| 21:49:38 | Bitrefill confirms the payment and delivers the code |

**What the test settled**

- **The route exists and is exact.** ROZO takes USDC on Stellar and delivers the requested
  amount on Base to an address the caller names. The seller received exactly what its invoice
  asked for and accepted a payment that came from the bridge, not from the buyer's own wallet.
- **Nobody signs outside Stellar.** One classic payment with a memo. That is a payment an
  agent's account can make, and one a treasury's allowlist and caps can govern: the payee is
  the bridge's Stellar address.
- **No seller account.** A guest client registers itself, creates the invoice and reads the
  code back from the order. The receipt goes to the e-mail address; the code does not depend
  on it.
- **The price can be known before anything is created.** The seller's product details give
  the price in USDC; the bridge's dry run gives what must leave Stellar for that amount to
  arrive. An owner can be shown the item, the seller's price and the total before approving.
- **Both clocks are generous.** Sixty minutes on each side against a route that took twenty
  seconds.

**What it costs.** 0.53 USDC left Stellar for a 25 TRY card: 0.52 to the seller, 0.01 to the
bridge. The bridge's fee is 0.1% with a one-cent floor, so on a purchase this small the floor
is the fee.

**What went wrong on the way.** The first attempt to send the Stellar payment was refused by
the network with `tx_insufficient_fee`: the wallet's suggested fee was under what a busy
ledger was charging. Nothing moved. The retry with a higher fee bid went through and was
charged 100 stroops. A purchase path has to bid for inclusion the way the relay does, and
treat this refusal as "not sent", never as "sent, unknown".

**What the purchase path has to respect**

- The bridge's shared Stellar address identifies an order by its memo. A payment without the
  memo is not matched to anything. The path must refuse to send without it.
- The seller says underpayment or a wrong address can lose the funds. The amount and address
  come from the invoice and go to the bridge unchanged; the model does not get to restate
  them.
- The bridge needs an API key from a registered app. That key belongs to whoever runs the
  agent, like any other credential the package reads from its environment.
- A guest order is owned by whoever holds its access token. It is a secret of the same kind
  as the code it unlocks.
- What a gift card buys is balance at a shop. Redeeming it is a step a person takes in the
  shop's own account.

## The choice

**Bitrefill as the seller, ROZO as the bridge.** The purchase path in `eunomia-mcp` is written
against this pair.

## Considered and not run: a seller that takes a Stellar payment directly

CoinGate's gift card shop lists Stellar (XLM) among its payment options and sells cards for
shops in Turkey to guests, which would make a purchase with no bridge leg. It was not taken
further because of how the purchase ends, not how it is paid: checkout is a web page a person
completes, and the code is sent to an e-mail address. An agent cannot create the order and
read the code back from it, which is the part Bitrefill's guest order gives. It stays a
fallback for a person buying by hand, not a route for an agent.
