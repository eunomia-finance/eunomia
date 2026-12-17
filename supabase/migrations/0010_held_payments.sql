-- Held payments, paired with their answers; and a team treasury counted from the treasury's
-- own payments.
--
-- A v5 treasury publishes `held` (id, agent) when a payment waits for the owner, and
-- `approved` (id) or `declined` (id) when it is answered. The indexer kept the payee, the
-- amount and who answered, and dropped the id and the asking agent — so once the RPC had
-- forgotten the events, a question could no longer be matched to its answer, and the app could
-- not show an owner what they had decided before. v5's `paid` also names the agent that paid,
-- in a third topic, which was dropped as well.
--
-- `ref`   the id of the held payment a `held`, `approved` or `declined` row is about.
-- `agent` (added by 0009 for the agents' own payments) is now also filled on a `held` row
--         and on a v5 `paid` row.
--
-- Nothing changes for rows a v4 treasury produces: they carry neither column, and the indexer
-- sends them as before (workers/chain-indexer/src/decode.ts, hasV5Fields).
alter table public.chain_events add column if not exists ref text;

create index if not exists chain_events_ref
  on public.chain_events (network, contract_id, ref)
  where ref is not null;

-- `team_treasuries` counted agents from their own accounts only (`spent`). On v5 an agent
-- pays straight from the treasury under its own budget, and that `paid` names it: a treasury
-- where two agents have each paid is a team treasury whichever way they paid.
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
     where e.network = w.network and e.kind in ('paid', 'spent') and e.agent is not null
       and e.closed_at < w.week + interval '7 days'
     group by e.contract_id having count(distinct e.agent) >= 2) m) as team_treasuries,
  (select count(*) from public.chain_events e
     where e.network = w.network and e.kind = 'held' and date_trunc('week', e.closed_at) = w.week) as held_payments
from weeks w
order by w.network, w.week;
