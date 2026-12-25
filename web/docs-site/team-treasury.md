# A treasury for a team

One treasury can serve several agents and two people. Each agent gets a budget of its own, you decide which payments you want to be asked about, and a teammate can answer some of them for you.

This page is about treasuries created from 25 December 2026 on (treasury v5). An older treasury keeps the code it was created with: one agent at a time, and no held payments. To get what is described here, create a new treasury.

## Create it

On the setup screen, set the daily and per-payment limits, then open the parts you need:

| Part | What it sets |
| --- | --- |
| *+ Approve a payee now* | The first address the treasury may pay |
| *+ Connect an agent now* | The first agent, with its budget: *At most* and *Duration (hours)* |
| *+ Ask me before some payments* | The amount above which you are asked, whether you are asked about a payee you have not approved, and the *Second approver* |

*Create treasury* does all of it with one signature. If any part is refused, nothing is created. All three can wait: you can set them later on **Agent** and **Approvals**.

## Several agents, a budget each

Connect the next agent from **Agent**, *Connect another agent*. Every agent has its own key, made on its own machine. If two agents run on the same machine, give each its own folder with `EUNOMIA_HOME`, so that they do not share a key.

The **Agent** page lists the agents. For each one you see what is left of its budget, how long it may still pay, whom it may pay, and whether a payment of its is waiting for you.

| You want to | What you press |
| --- | --- |
| Give an agent a new budget | *New budget* |
| Stop one agent | *Take the budget away* |
| Stop all of them | *Take every budget away* |

- A treasury holds up to 8 agents.
- One agent's budget does not touch another's. Renewing or taking away one leaves the rest as they are.
- The daily limit, the monthly budget and the payee caps belong to the treasury. All agents share them.
- An agent without a running budget cannot pay. Only your own key pays without one, inside the treasury's limits.

## The second approver

The second approver is a teammate's wallet. It cannot be your own address or an agent's. Name it during setup or later on **Approvals**, *Change the rules*, then send your teammate the link from *Copy the approver's link*.

| The second approver can | The second approver cannot |
| --- | --- |
| Approve a waiting payment to a payee you approved | Approve a payment to a new payee |
| Decline a waiting payment | Add a payee |
| Pause the treasury | Resume it |
| | Withdraw, change a limit, or change an agent's budget |

The contract enforces this table, not the app.

What happens to a payment that waits is in [Approvals](/approvals).
