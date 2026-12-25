# Your controls

This page lists what you can do once the treasury exists: where each control is in the app, what it is called, and which contract function it calls. Every action here is signed by you. The agent cannot do any of them, and none of them needs the agent's key.

For what each limit means and what the agent sees when it is hit, see [The rules](/rules).

## Money

| You want to | Where | What you press | Contract function |
| --- | --- | --- | --- |
| Put money in | **Overview** | *Add funds*, enter the amount, then *Deposit* | `deposit` |
| Take money out | **Settings**, *Owner exits* | *Withdraw* (fields: *To*, which defaults to your wallet, and *Amount*) | `admin_withdraw` |

`deposit` is refused with error `16` if the balance would pass the beta's deposit cap (500 XLM or 100 USDC). Withdrawing takes only free balance and works while the treasury is paused. In a USDC treasury, a `G...` account can receive a withdrawal only after it has a USDC trustline. A passkey wallet needs nothing.

## Limits

| You want to | Where | What you press | Contract function |
| --- | --- | --- | --- |
| Change the daily and per-payment limits | **Settings**, *Limits* | *New daily limit*, *New per-payment limit*, then *Update limits* | `set_limits` |
| Set or remove a monthly budget | **Settings**, *Per month* | *Set monthly limit* (`0` removes it) | `set_monthly_limit` |
| Cap one payee per month | **Settings**, *Cap one payee per month* | *Payee to cap*, the cap, then *Set cap* (`0` removes it) | `set_payee_cap` |

Limit changes take effect immediately. A treasury created before limit updates existed shows "This is an early treasury" and cannot change limits: create a new treasury from the switcher.

## Payees

| You want to | Where | What you press | Contract function |
| --- | --- | --- | --- |
| Approve a payee | **Payments** | *Approve a payee*, paste the address, then *Add payee* | `add_payee` |
| Remove a payee | **Payments**, *Approved payees* | *remove* next to the address | `remove_payee` |

In a USDC treasury, the app warns when an address has no USDC trustline, because the token refuses every payment to it (error `13`). Press *Add payee* again to approve it anyway. Approving a payee stays in force until you remove it.

## Pause and resume

On **Settings**, *Pause spending* refuses every agent payment (`set_paused`). The same button then reads *Resume spending*. Withdrawing and revoking still work while paused.

## Your agent

| You want to | Where | What you press | Contract function |
| --- | --- | --- | --- |
| Connect an agent | **Agent** | Run the printed command on the agent's machine, paste *Agent public key*, set *At most* and *Hours*, then *Connect agent* | `add_payee` (the agent's address, and the catalog's two addresses if the box is ticked), then `set_session` |
| Connect an agent while creating the treasury | The setup screen | *+ Connect an agent now* | The same, in the one signature that creates the treasury |
| Revoke the agent | **Agent** | *Revoke the agent* | `revoke_session` |
| Use the same agent in another client, or after a new release | **Agent**, *Same agent, another client or a new release* | Run the printed command again in a terminal on the agent's machine | None. `init` keeps the agent's key. |

*Connect agent* also opens the agent's account with 3 XLM from your wallet (a passkey owner sends the XLM from any wallet). That is an ordinary Stellar payment, not a treasury call. You sign one time for each step, and if you refuse one, press the button again to continue from that step.

Starting a new Leash replaces the running one and resets what it has spent. Revoking takes effect at once. See [Connect your agent](/connect-your-agent) for the full set of steps.

## When the agent asks you

**An exception request.** When the rules refuse a payment, the agent can file a request. It appears on the **Approvals** page, with the amount, the payee, the contract error and the status *pending* or *allowed now*. What you do depends on the error:

| Error | What the page offers |
| --- | --- |
| `2` or `5` (payee) | Paste the address from your own source into *The address you mean to pay*, then *Approve this payee* (`add_payee`). The button works only when the pasted address matches the agent's. |
| `9` (paused) | *Resume treasury* (`set_paused`) |
| `3`, `4` | A note: raise limits in **Settings** |
| `10` | A note: revoke, then start a bigger Leash |
| `6` | A note: fund the treasury on **Overview** |
| `14`, `15` | A note: raise the monthly limit or payee cap in **Settings** |
| `17` | A note: approve a budget that names this payee |

A request becomes *allowed now* only when the contract would accept the payment. There is no separate approval flag, and no deny button.

**A task-budget request.** The agent gives you a link. It opens the **Approvals** page with the request, showing the amount (*Up to*), the duration (*For*), the agent key and the payees (*May pay only*). If the key is new to this treasury, paste it first. Then press *Approve* (`set_budget`; `set_task_budget` on a treasury created before 25 December 2026), or *Decline*. The budget approves no payees: add each one on **Payments** first. Approving replaces the budget that agent has; other agents' budgets stay as they are. The link is valid for 24 hours.

**A payment that waits.** On a [team treasury](/team-treasury), a payment over the amount you set, or to a payee you have not approved, waits on the same page. See [Approvals](/approvals).

## Passkey owners

When you create a treasury with a passkey, the app shows *Save your recovery code* once. Use *Copy* or *Download .txt*, store it offline, then press *I saved it — finish setup*. The code cannot spend from your treasury, but anyone who holds it can re-key your account.

If you lose the passkey, use *I lost my passkey — restore access* on the sign-in screen, paste the code, and press *Restore with a new passkey*. If the backup step fails twice, the app offers a way to continue without the backup, and says you cannot add one later yet.

To open the treasury on another device, sign in with the same wallet or passkey. On **Settings**, *Backed up on Stellar* shows whether this is possible, and *Back up on Stellar* fixes it if not.

## What you cannot do

- Upgrade the treasury contract. It has no upgrade entrypoint, on purpose. The way out is *Pause spending*, *Withdraw*, and a new treasury. See [Security](/security).
- Raise the deposit cap of an existing treasury. It is fixed when the treasury is created.
