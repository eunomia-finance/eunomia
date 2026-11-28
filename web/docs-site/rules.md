# The rules

This page lists every rule the treasury contract enforces when your agent pays. For each one it says what the rule limits, where you set it in the app, and what the agent gets back when the rule stops a payment. The contract applies these rules itself. The agent cannot skip one, and neither can the `eunomia-mcp` server.

The app and the agent show a refusal as a contract error code. The numbers below are the contract's own. Code 13 does not exist in the treasury: it is the USDC token's "missing trustline" error (see [When something does not work](/troubleshooting)).

## The rules

| Rule | What it limits | Where you set it | Error when hit |
| --- | --- | --- | --- |
| Per-payment limit | The most one payment may be. | The setup screen: *Per-payment limit (USDC)*. Later: **Settings**, *New per-payment limit*, then *Update limits*. | `3` ExceedsTaskLimit |
| Rolling 24-hour limit | The most the agent may move in any 24 hours. | The setup screen: *Daily limit (USDC)*. Later: **Settings**, *New daily limit*, then *Update limits*. | `4` ExceedsDailyLimit |
| Approved payees | Who may be paid. Anyone not on the list is refused. | **Payments**: *Approve a payee*, then *Add payee*. | `2` PayeeNotWhitelisted |
| Monthly cap on one payee | The most one payee may receive in a UTC calendar month. Optional. | **Settings**: *Cap one payee per month*, then *Set cap*. | `14` ExceedsPayeeCap |
| Monthly budget | The most the agent may move in a UTC calendar month, across all payees. Optional. | **Settings**: *Set monthly limit*. | `15` ExceedsMonthlyLimit |
| The agent's Leash | A spending cap and an expiry on the agent's key. | **Agent**: *At most (USDC)*, *Hours (720 = 30 days)*, then *Connect agent*. Revoke with *Revoke the agent*. | `10` ExceedsSessionLimit |
| Task budget | A Leash that may pay only the payees it names. | The agent asks with `request_budget`; you approve on **Agent**. | `17` PayeeOutsideTaskBudget (payee), `10` (amount) |
| Deposit cap | The most a treasury may hold after a deposit. Fixed when the treasury is created. | Not settable. **Settings** shows it as *Deposit cap (beta, fixed)*. | `16` ExceedsDepositCap |
| Pause | Freezes every payment. | **Settings**: *Pause spending*, *Resume spending*. | `9` Paused |

The two limits must fit together: the per-payment limit must be above zero and not above the daily limit, and the daily limit may not be more than 16 times the per-payment limit. The contract refuses a pair that breaks this with `11` InvalidLimits, and the app says so before you sign.

### Per-payment and rolling 24-hour limits

You set both when you create the treasury, and you can change them at any time. A change takes effect immediately. The 24-hour limit is rolling, not a calendar day: the contract sums spending over the last 24 hourly buckets plus the current one, so spending ages out after 24 to 25 hours, never sooner. If you lower the daily limit below what the window already holds, payments resume once the window drains.

### Approved payees

A payee is an address you approved. Approving is permanent until you remove it: **Payments** lists each payee with a *remove* button. The agent's own address is also a payee, because the float is paid to it (see [What your agent can buy](/services)). A monthly cap does not approve anyone. It only narrows what an approved payee may receive.

### Monthly cap and monthly budget

Both are optional and are off until you set them. Entering `0` removes either one. They count UTC calendar months. The month's total is counted from the first payment of the month, even if you set the limit in the middle of it.

### The Leash

While a Leash is running, it is the only spender: the agent's key signs, and only that key. It has a cap (*At most*, which starts at 25) and an expiry (*Hours*, which starts at 720, or 30 days). When it expires or you revoke it, the agent's key can no longer pay. Starting a new Leash resets what it has spent to zero and replaces the old one.

### Task budget

A task budget is a Leash with a list of at most 16 payees. The agent asks for one with `request_budget`: an amount, a duration of up to 720 hours, the payees and a sentence about the task. You get a link that expires in 24 hours. The **Agent** page shows a *Budget request* card, and *Approve budget* signs it. A budget approves none of its payees: each one must already be on your approved list. Approving a budget replaces any Leash that is running.

### Deposit cap

Each treasury is created with a cap on what it may hold. In the beta it is 500 XLM for an XLM treasury and 100 USDC for a USDC treasury. Nothing can raise it for an existing treasury. `deposit` is refused when the balance plus the amount would pass the cap. The cap bounds the balance, not who funds it: a plain token transfer straight to the treasury's address cannot be refused by any contract, and it counts toward the cap.

### Pause

*Pause spending* refuses every agent payment with `9`. Withdrawing and revoking still work while the treasury is paused.

## What else `pay` checks

| Check | Error |
| --- | --- |
| The amount must be above zero. | `1` InvalidAmount |
| The caller must be the running Leash's agent. When no Leash is running, only the treasury's own agent address, which is your owner address when the app created the treasury, may pay. | No error code: the call is not authorised. |
| The treasury must hold enough free balance. Funds locked in escrows do not count. | `6` InsufficientFreeBalance |
| Reputation gate (optional): a payee not on your list may be paid if its score in a registry you named is high enough. The contract supports it. The app has no control for it, and it is off by default. | `5` BelowReputationThreshold |

## The order of the checks

The contract stops at the first check that fails and returns only that code. It runs them in this order: pause, amount above zero, payee, per-payment limit, Leash cap, task-budget payee list, rolling 24-hour limit, payee monthly cap, monthly budget, free balance. After these, the token moves, and the token can refuse too (for example `13`).

`check_budget` with an `amount` and `pay` list every rule a payment would break at once, so the agent can see more than one reason. The contract itself returns one.

## Optional and always on

Always on: per-payment limit, 24-hour limit, approved payees, pause, and a Leash for the agent. Optional: the monthly budget, the payee cap, a task budget, and the reputation gate. The deposit cap is part of every beta treasury.

## What the rules do not cover

- The float is outside the contract. Services settle from a regular account, so the agent pays them from a float on its own account. The contract bounds how much can reach that account and until when. After that, the money is the agent's until it is spent or returned.
- Which service is bought is decided off chain. A task budget names addresses, and almost every catalog service settles to one address. The allowed hosts and the per-call price ceiling are kept by `eunomia-mcp` on the agent's machine, not by the chain.

See [Security](/security) for the full list of known limitations.
