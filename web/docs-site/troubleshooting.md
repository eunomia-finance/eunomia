# When something does not work

This page lists problems that builders hit while connecting an agent and using a treasury, with the cause and what to do about each. Where the app or the agent shows an exact message, it is quoted. The setup problems come from the sessions recorded in `docs/EVIDENCE-SOW2.md`.

For the rules themselves and their error codes, see [The rules](/rules).

## Setting up

### Claude Desktop shows no Eunomia tools

`init --client claude-desktop` finished without an error, but the server is not in Claude Desktop.

- Cause: Claude Desktop keeps its config in a folder that an older `init` did not write to, and it rewrites the file when it closes.
- Do: quit Claude Desktop completely before you run `init` (the Agent page says so too), run `init` again with the current release, then start Claude Desktop again. From 0.3.5, `init` also writes the packaged Windows install's own folder. `init` does not yet check whether Claude Desktop is running. If the tools are still missing, `scripts/fix-claude-desktop.js` in the repository found and repaired the file for two builders.

### I pasted the command into the chat, or `npx` is not found

- Cause: the command belongs in a terminal on the agent's machine, not in the Claude chat window. It also needs Node.js, version 20 or newer.
- Do: open a terminal (on Windows: Start, then PowerShell), check that Node.js is installed (nodejs.org), and paste the command there.

### Gemini CLI lists the server but does not connect

- Cause: Gemini CLI connects to the server only in a folder you have trusted.
- Do: run `gemini trust` in that folder, then start a new session.

### Claude Code will not run `fund_float`

- Cause: in auto mode, Claude Code blocks `fund_float` as a risky action until you say you allow it. This is Claude Code's own check, not Eunomia's.
- Do: tell Claude Code that you allow it. The agent says what to type.

### "No treasury wallet belongs to that passkey…"

You have a wallet, pressed the small link *I already made a treasury with a passkey — sign in* on the entry screen, and saw this message.

- Cause: that link is for treasuries created with a passkey. A treasury opened with a wallet app cannot be opened by a passkey.
- Do: use *Connect wallet*, under *I have a wallet*. If you did create the treasury with a passkey, pick the passkey you made on this site, or use *I lost my passkey — restore access* with your recovery code.

### Limits are refused when I set them

- "Per-payment limit can't exceed the daily limit." Lower the per-payment limit or raise the daily one.
- "A daily limit above 16x the per-payment limit can't be proved compliant…" Raise the per-payment limit or lower the daily limit. The message names the numbers to use.

### A deposit is refused

"That would take the treasury over its deposit cap — this beta holds a limited amount per treasury." The beta caps a treasury at 500 XLM or 100 USDC. The cap counts the whole balance, and it cannot be raised for an existing treasury. Deposit less, or withdraw some first.

## When the agent cannot pay

### The agent says it cannot pay

Ask the agent to run `check_budget` and read `blockers` (or run `npx -y eunomia-mcp@0.3.6 status --treasury <C…>`). Each blocker names one cause:

| `check_budget` says | What it means | What to do |
| --- | --- | --- |
| "The treasury has no free balance — the owner must fund it." | The treasury is empty. The Agent page also warns "Your treasury is empty." | **Overview**, *Add funds*. |
| "No active Leash for this treasury…" | No Leash is running for this agent's key. | **Agent**, *Connect agent*. |
| "The Leash expired at …" | The Leash passed its deadline. | Start a new one on **Agent**. |
| "The Leash's spending cap is used up…" | The Leash's cap is spent. | Revoke, then start a bigger one. |
| "The active Leash belongs to another agent…" | The key the Leash was given to is not this agent's. | Revoke it, then connect this agent's key. |
| "Treasury is paused by its owner…" | You paused spending. | **Settings**, *Resume spending*. |
| "The treasury's rolling 24h limit is reached…" | The daily limit is used. | Wait for spending to age out, or raise the limit. |
| "This month's budget is used up…" | The monthly budget is used. | Wait for the month to turn, or raise it. |

`check_budget` does not look at the payee. If `blockers` is empty and the payment is still refused, ask `check_payee` about the address (error `2`), or look at the payee's monthly cap (error `14`) and the task budget's payee list (error `17`). A payment over a limit is refused with the code in [The rules](/rules), and the agent can ask you with `request_exception`.

### The payment is refused with `#13`

- Cause: the payee has no trustline for the treasury's token, so the token contract refuses. This is the token's error, not the treasury's. Approving the payee or raising limits does not help.
- Do: the payee's owner adds the trustline, or you pay another address. The agent's own address is one case: its account holds no USDC trustline until `fund_float` adds one.

### A sweep was refused with `txInsufficientFee`

- Cause: before 0.3.5, the agent bid the minimum fee, and the network was busy.
- Do: run `init` again with the current release. It keeps the agent's key, so nothing needs to be signed again. Then run `sweep_float` again.

### `pay --record-rejection` says the refusal cannot be recorded

`--record-rejection` records a refusal on the ledger. To do that it first needs a payment of one stroop to the same payee to pass. If that probe is refused too, it stops with "probe simulation failed — the refusal cannot be recorded for this payee".

- So it works only for a refusal to an approved payee, such as an amount over a limit. A payment to a payee that is not on your list cannot be recorded.
- If the payee's monthly cap, or the monthly budget, is completely used, even the probe is refused, and the message says so.
- Do: use an approved payee and an amount over a limit.

## Buying services

### A service in the catalog takes no payment or fails

Listed is not verified. A route that is in the catalog may not work: on 28 November 2026 a builder's agent tried `stablephone_call`, the service did not complete the call, no payment settled, and the float went back to the treasury. If `call_service` returns `paymentHandedOver`, do not retry until `collectableUntil`, and check `float_status` to see whether the money left. Then run `sweep_float`.

### `call_service` is refused

The refusal lists each payment option and why it failed. The common causes are a `payTo` that is not an approved payee, a price above `maxPrice` or above `EUNOMIA_MAX_PRICE`, a float that is too small (`fund_float` first), or a Leash that is no longer running. A task budget approved without its payees does not make them payees: add them on **Payments**.

## A warning, not an error

Seconds after a new account is funded, look-alike addresses may send it 0.0001 XLM. They have the same first and last characters as the sender's address and as your agent's. This is address poisoning: it hopes you will copy an address from your transaction history. Never copy an address from your history. Take it from the app, and compare the whole address, not the ends.
