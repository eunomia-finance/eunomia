# Weekly numbers — third Statement of Work

Read from the chain by the indexer (`workers/chain-indexer`), not counted by hand. One row per
week that has activity on Stellar mainnet; a week starts on Monday, UTC.

**The two numbers the sprint is measured by**

| Target | Now (18 December 2026) |
| --- | --- |
| At least 5 treasuries that paid on more than one day | 4 |
| 1 team treasury where 2 or more agents each paid | 0 (team treasuries arrive with treasury v5) |

## Weeks

| Week of | New treasuries | Agent sessions | Treasury payments | Agents' own payments | Refused on chain | Treasuries that paid | Paid on 2+ days (to date) | Team treasuries (to date) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 23 November 2026 | 7 | 15 | 13 | 31 | 4 | 7 | 4 | 0 |

The week of 23 November is the builder beta of the second Statement of Work and is the
baseline: seven treasuries, every one of them paid, four of them on more than one day. The
sprint's own weeks are added here as the pilot treasuries pay.

## What each column counts

| Column | Counted from |
| --- | --- |
| New treasuries | Treasuries registered that week (`chain_treasuries`) |
| Agent sessions | `session` events: an owner opened or renewed an agent's authority |
| Treasury payments | `paid` events: money left a treasury under its rules |
| Agents' own payments | `spent` rows: an agent paid a service from its own account with task money |
| Refused on chain | `refused` rows: an agent called `pay` and the contract refused; the failed transaction is on the ledger |
| Treasuries that paid | Treasuries with a `paid` or a `spent` that week |
| Paid on 2+ days | Treasuries with a `paid` or a `spent` on two or more distinct days, up to and including that week |
| Team treasuries | Treasuries where two or more agents have each paid from their own account, up to and including that week |

An agent's own payments and the refusals are counted since 18 December 2026, when the indexer
began reading each agent's account (`workers/chain-indexer/src/agents.ts`); it read back
through the agents of the last 45 days on its first run, which is why the baseline week has
them. Before that the week of 23 November read 2 treasuries with repeat use where the chain
shows 4: a float taken on one day and spent on the next is one treasury payment and two days
of use.

## Reading the numbers yourself

```sql
select week, new_treasuries, sessions, payments, agent_payments, refusals,
       paying_treasuries, repeat_treasuries, team_treasuries
from chain_weekly
where network = 'mainnet'
order by week;
```

`chain_weekly` is a view over `chain_events` and `chain_treasuries`
([`0009_agent_payments.sql`](../../supabase/migrations/0009_agent_payments.sql)). Every row in
`chain_events` carries the transaction hash it was read from.
