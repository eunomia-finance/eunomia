-- The app reads a treasury's own history from the indexer.
--
-- `chain_events` is what workers/chain-indexer reads off Stellar mainnet: one row per treasury
-- event, with its ledger time, transaction hash, counterparty and amount. Every field is
-- already public on the chain. Until now only the indexer's service key could read the table,
-- which left the app with the RPC's retention window as its only source — a few days. An owner
-- who opened their treasury on a second device saw no approved payees and no payments for a
-- treasury that had both (web/src/lib/chainHistory.ts).
--
-- Read access only. Writes stay with the indexer: there is no insert, update or delete policy,
-- so row level security refuses them for anon and authenticated alike.
do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'chain_events' and policyname = 'chain_events_public_read'
  ) then
    create policy chain_events_public_read on public.chain_events
      for select to anon, authenticated using (true);
  end if;
end $$;
