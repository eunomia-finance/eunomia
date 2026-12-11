-- What the agents did with their task money, and what the treasuries refused.
--
-- `chain_events` held only what a treasury publishes as events. Two things the product is for
-- publish none: an agent paying a service does it from its own account, after the treasury's
-- `paid` handed it the money; and a payment the contract refuses is a failed transaction,
-- which has no events. Repeat use was undercounted for the same reason — a float taken on
-- Monday and spent on Tuesday is one treasury payment and two days of use — so the week of
-- 23 November read 2 repeat treasuries where the chain showed 4.
--
-- The indexer now also reads each agent's account from Horizon (workers/chain-indexer,
-- agents.ts) and writes three more kinds into the same table:
--   spent    the agent paid somebody from its own account
--   swept    the agent returned unspent money to its treasury
--   refused  the agent called the treasury's `pay` and the transaction failed
-- with `contract_id` = the treasury the agent was working for.

-- In what a `spent` / `swept` row was paid (XLM or USDC). Null for treasury events (the
-- treasury's own token) and for `refused` (nothing moved).
alter table public.chain_events add column if not exists asset text;
-- Which agent a `spent` / `swept` / `refused` row is about. Null for treasury events, which
-- name their agent, where they have one, as the counterparty.
alter table public.chain_events add column if not exists agent text;

-- How far each agent's account has been read: Horizon's paging token of the last operation.
create table if not exists public.chain_agent_cursor (
  network text not null,
  agent text not null check (agent ~ '^G[A-Z2-7]{55}$'),
  cursor text,
  updated_at timestamptz not null default now(),
  primary key (network, agent)
);

-- Written by the indexer's service-role key only, like the other chain tables.
alter table public.chain_agent_cursor enable row level security;

-- Weekly product metrics, now counting what agents did themselves.
--   payments           treasury payments (`paid`), as before
--   agent_payments     payments agents made from their own accounts (`spent`)
--   refusals           payments a treasury refused on chain (`refused`)
--   paying_treasuries  treasuries with a `paid` or a `spent` that week
--   repeat_treasuries  treasuries active (a `paid` or a `spent`) on two or more distinct days
--                      up to and including that week — the value event the CDP is testing
--   team_treasuries    treasuries where two or more agents have each paid from their own
--                      account, up to and including that week
-- New columns go last: `create or replace view` cannot reorder the ones that exist.
create or replace view public.chain_weekly
with (security_invoker = true) as
with active as (
  select network, contract_id, kind, closed_at, (closed_at at time zone 'utc')::date as day
  from public.chain_events
  where kind in ('paid', 'spent')
),
weeks as (
  select distinct network, date_trunc('week', closed_at) as week from public.chain_events
)
select
  w.network,
  w.week::date as week,
  (select count(*) from public.chain_treasuries t
     where t.network = w.network and date_trunc('week', t.registered_at) = w.week) as new_treasuries,
  (select count(*) from public.chain_events e
     where e.network = w.network and e.kind = 'session' and date_trunc('week', e.closed_at) = w.week) as sessions,
  (select count(*) from active a
     where a.network = w.network and a.kind = 'paid' and date_trunc('week', a.closed_at) = w.week) as payments,
  (select count(distinct a.contract_id) from active a
     where a.network = w.network and date_trunc('week', a.closed_at) = w.week) as paying_treasuries,
  (select count(*) from (
     select a.contract_id from active a
     where a.network = w.network and a.closed_at < w.week + interval '7 days'
     group by a.contract_id having count(distinct a.day) >= 2) r) as repeat_treasuries,
  (select count(*) from active a
     where a.network = w.network and a.kind = 'spent' and date_trunc('week', a.closed_at) = w.week) as agent_payments,
  (select count(*) from public.chain_events e
     where e.network = w.network and e.kind = 'refused' and date_trunc('week', e.closed_at) = w.week) as refusals,
  (select count(*) from (
     select e.contract_id from public.chain_events e
     where e.network = w.network and e.kind = 'spent' and e.agent is not null
       and e.closed_at < w.week + interval '7 days'
     group by e.contract_id having count(distinct e.agent) >= 2) m) as team_treasuries
from weeks w
order by w.network, w.week;
