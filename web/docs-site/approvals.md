# Approvals

Small payments should not need you. Large ones, and ones to an address you have never seen, perhaps should. On a [team treasury](/team-treasury) you set that line yourself, and a payment past it waits for your answer on the **Approvals** page.

## What you can be asked about

| Setting | What waits |
| --- | --- |
| *Ask me above an amount* | A payment larger than the amount you enter. `0` asks about every payment. |
| *Ask me about a new payee* | A payment to an address you have not approved. With this off, such a payment is refused. |

Set both during setup, or later on **Approvals**, *Your approval rules*, *Change the rules*.

Your limits come first. A payment over the per-payment limit, the daily limit or the agent's budget is refused, not held, so nobody can approve it by mistake.

The amount is per payment. Several payments just under it are not asked about; what bounds their total is the agent's budget and the daily limit.

## What happens to a waiting payment

1. The agent asks to pay. The contract records the request and sends nothing. The agent is told the payment is held.
2. You open **Approvals** and see the amount, the address, the agent, why it is waiting, and what your limits will look like if you approve.
3. You answer with one signature.

| You press | What happens |
| --- | --- |
| *Approve · one signature* | The payment goes out, and is charged to the budget of the agent that asked |
| *Decline* | The request is dropped. Nothing is charged. |

While it waits, a payment uses up none of your limits. All of them are checked again at the moment you approve, so if the day's limit has been spent in the meantime the payment does not go out.

A request lapses after seven days. At most 16 can wait at once, 4 from one agent.

## A new payee

For an address you have not approved, the page asks you to paste the address you mean to pay, from your own source. The button opens only when the two are the same. Do not copy the address from your transaction history: look-alike addresses are planted there.

Then choose:

- *This payment only*: the address is not added to your list. The next payment to it waits too.
- *This payment + keep the address*: the address becomes an approved payee.

Only you can answer these. The second approver cannot.

## What else arrives here

Budget requests and purchase requests open on this page as well. A purchase shows the item, the seller's price, the bridge's fee and the total before you sign: see [Buy a real thing](/buy-a-real-thing).

## On the agent's side

The agent's `pay` answers `held` with the request's number, and `check_hold` follows it to `paid`, `declined` or `expired`. An agent should not send the payment again while it waits. `check_hold` with `withdraw` takes the request back.
