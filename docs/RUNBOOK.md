# Eunomia — Runbook

What to do when something goes wrong, and the routine that keeps it from going wrong. Two
audiences: a treasury **owner**, who holds every power over their own funds, and the
**operator** (us), who runs the web app, the relay and the indexer and holds no power over
anyone's funds.

The CLI snippets assume `stellar` CLI 26 and a network entry for mainnet:

```sh
stellar network add eunomia-mainnet --rpc-url <a mainnet RPC> \
  --network-passphrase "Public Global Stellar Network ; September 2015"
T=<treasury C…>   OWNER=<the owner's CLI identity>   N="--network eunomia-mainnet"
```

Every owner action below is also in the app (Settings, Agent). The CLI is the path for when
the app is down or not to be trusted.

## Owner: an incident

| Situation | First move | In the app | CLI |
|---|---|---|---|
| The agent's key leaked, or the agent misbehaves | End the Leash: the key stops spending in the same ledger | Agent → Revoke | `stellar contract invoke --id $T --source $OWNER $N -- revoke_session`; on a v5 treasury `… -- revoke_all`, or `… -- revoke_budget --agent <G…>` for one agent |
| Unsure what is happening | Pause: every `pay`, `create_escrow` and `release_escrow` is refused; exits keep working | Settings → Pause spending | `… -- set_paused --paused true` |
| A payee is compromised | Remove it from the whitelist | Payments | `… -- remove_payee --payee <G…/C…>` |
| An escrow should not settle | Cancel it; the funds go back to the free balance | — | `… -- admin_cancel_escrow --id <n>` |
| Get out | Withdraw to an address you control | Settings → Withdraw | `… -- admin_withdraw --to <G…> --amount <stroops>` |
| The deposit is refused although you are under the cap | Someone sent tokens in directly (SECURITY.md, Known limitations): withdraw the excess | Settings → Withdraw | as above |

Order when in doubt: **revoke, pause, then think.** Neither loses anything: a revoked Leash
is replaced with a new key, a pause is undone with `set_paused --paused false`.

The web app is the soft spot (SECURITY.md): if `eunomia.finance` itself is suspect, sign
nothing there. Use the CLI, or a wallet whose own screen shows the call.

## Owner: the pause drill

Once, on a small treasury, before trusting an agent with a real one:

1. Start a Leash with a small cap and let the agent pay once.
2. Pause. Ask the agent to pay again: it must be refused (`#9`, paused).
3. Withdraw one stroop while paused: it must go through.
4. Resume, revoke the Leash, and check the agent's next payment is refused.

## Operator: routine

| What | Where | How often |
|---|---|---|
| Relay fee account `GCN5E5FB…46FXM` holds more than 10 XLM — and, to be able to spend a whole day's budget and still pay for exit calls, the floor + the daily budget + the reserve (5 + 20 + 5 = 30 XLM as configured) | [stellar.expert](https://stellar.expert/explorer/public/account/GCN5E5FBQCVBWY6BK2JQOI7SVUVEFF5FUCHCVHAVFHGUJV2DNQR46FXM) | weekly, and on any alert below |
| The indexer runs | `cd workers/chain-indexer && npx wrangler tail` shows `{"ok":true,"network":"mainnet",…}` every 15 minutes | on an alert (the watchdog reports a stall after three missed runs) |
| The passkey wallet wasm `fdefad64…` stays live | it was live to ledger 67,934,065 on 2026-10-24; extend well before | monthly |
| The code every treasury runs stays live: v5 `3833fe3a…af67` and the v5 factory to about 10 May 2027, v4 `c11a5c63…38ec` to about 1 March 2027 | below; extend each at least two weeks before. In its last week of lifetime a treasury's next call pays about 8 XLM to extend it, which is over the relay's per-call cap | monthly |
| The v5 factory was extended in the last two weeks | below; past that, a creation may cost more than `RELAY_MAX_CREATE_FEE_XLM` lets the relay pay | every two weeks while passkey users arrive |
| The provider plan is not near its limit | Validation Cloud dashboard (free plan: 50M compute units a month) | monthly |

Extending the passkey wasm, which every passkey wallet runs (anyone can pay for it):

```sh
stellar contract extend --wasm-hash fdefad64b96837147e1c333e51f537b696eab925e9f147e63d597c04e3c903f0 \
  --ledgers-to-extend 3000000 --source eunomia-deployer $N
```

The same command with a treasury's code hash extends that. The v5 factory needs both its own
entry and its code (about 6 XLM together the first time, 0.14 for each day after that):

```sh
stellar contract extend --id CD2LCU2XZSYIJD2LFJFN4DDZOGBOL2RZVKCR35L5USEJRF32PXMB3Z3L \
  --ledgers-to-extend 3110000 --source eunomia-deployer $N
stellar contract extend --wasm-hash 752045fd57f2fe1b6999ece931e88f9424d25698ae09765d82d008a085f53e22 \
  --ledgers-to-extend 3110000 --source eunomia-deployer $N
```

## Operator: alerts

**Pushed to the operator.** Every ten minutes the app worker's watchdog
(`web/src/lib/watchdog.ts`) checks the three things that stop the product without anyone
touching it, and writes to the operator's Telegram chat when one changes: once when it goes
wrong, again when it gets worse, every twelve hours while it lasts, and once when it is over.
The messages are in Turkish.

| Message starts with | Meaning | Action |
|---|---|---|
| `🟡 Relay hesabı azalıyor` | The fee account is within half a day's budget of its floor | Send XLM to the account in the message |
| `🔴 Relay durdu` | A call at the per-call cap would take the fee account under its floor: passkey users cannot transact (exit calls still run down to 2 XLM) | Send XLM now. Wallet users are unaffected |
| `🟡 Birinci RPC sağlayıcısı cevap vermiyor` | The first provider failed two checks in a row; the app, the relay and the indexer are being served by the second | Check the provider's status page and plan; nothing is down |
| `🟡 İkinci RPC sağlayıcısı cevap vermiyor` | The spare is gone; the first still serves | Check the second provider; rotate its key if it was revoked |
| `🔴 RPC sağlayıcılarının hiçbiri cevap vermiyor` | Nobody can read the chain through us: the page cannot load a treasury, the relay cannot submit | Owners with a wallet can still act from the Stellar CLI (first section). Fix a provider or put a new one in `RELAY_RPC_URL` |
| `🟡 … RPC sağlayıcısı zincirin N ledger gerisinde` | One provider is more than ~5 minutes behind the other | If it is the first, swap the two secrets until it catches up |
| `🟡 Indexer N dakikadır yazmıyor` | Three cron runs missed. Usage numbers and a treasury's older history go stale; no money path is affected | `cd workers/chain-indexer && npx wrangler tail`, read the failing run |
| `🟡 Indexer'ın durumu okunamıyor` | For an hour the indexer worker or its database did not answer | Check Supabase, then the indexer's deploy |
| `🟢 Düzeldi: …` | The thing named is back | — |

The watchdog keeps what it last said in the relay's Durable Object, so a deploy does not
repeat old alerts. Without `ALERT_TELEGRAM_TOKEN` and `ALERT_TELEGRAM_CHAT_ID` it still runs
and writes each message to the log as `[watch] not delivered: …`. Its first delivered message
is `🟢 Eunomia · Bekçi devrede.` with what it read.

**A drill that touches nothing users see:** put an unreachable URL in `RELAY_RPC_URL_2`
(`npx wrangler secret put RELAY_RPC_URL_2` in `web/`), wait for
`🟡 İkinci RPC sağlayıcısı cevap vermiyor` (two runs, up to twenty minutes), put the real URL
back, and wait for `🟢 Düzeldi`.

**In the log.** `cd web && npx wrangler tail` streams the app worker's log. The lines that
matter:

| Line | Meaning | Action |
|---|---|---|
| `[relay] fee account below floor` | Sponsorship is off: passkey users cannot transact | Send XLM to the fee account. Wallet users are unaffected |
| `[relay] daily budget reached` | The day's fee total (`RELAY_DAILY_BUDGET_XLM`) is spent; it resets at 00:00 UTC. Until then only an owner's exit calls are sponsored (revoke, pause, withdraw, cancel an escrow, remove a payee), from the reserve | If it is real use, raise the var in `wrangler.jsonc` and deploy. If not, find the caller first |
| `[relay] exit call charged to the reserve` | An owner got out while the day's budget was gone. The reserve is `RELAY_SAFETY_BUDGET_XLM` (default 5) a day, ten calls per wallet | Nothing, unless it repeats: then the budget is being emptied on purpose |
| `[relay] refused a … transaction (cap …)` | A single call priced above `RELAY_MAX_FEE_XLM` | Usually an abuse attempt; nothing to do |
| `[rpc] not configured` | `/api/rpc` lost `RELAY_RPC_URL` or its limiter | `npx wrangler secret put RELAY_RPC_URL` |
| `[rpc] upstream failed` | No provider produced an answer for that call: both are down, or the one a transaction was sent through failed mid-send (a send is never tried on the other provider) | Check the providers; rotate a key below |
| `{"watch":{"findings":[…]}}` | One watchdog run: the level of each check (`ok`, `warn`, `down`), messages sent, messages it could not deliver | Nothing; `undelivered` above 0 means Telegram is not reachable or not configured |
| `{"watch":"failed",…}` | The watchdog could not keep its notes (the Durable Object did not answer) | It runs again in ten minutes; if it repeats, redeploy |

A browser can see which provider answered a call: the response header `x-rpc-upstream` is `1`
or `2`.

## Operator: rotations

- **RPC provider key.** Make a new endpoint at the provider, then `npx wrangler secret put
  RELAY_RPC_URL` in `web/` and `npx wrangler secret put RPC_URL` in `workers/chain-indexer/`.
  Revoke the old endpoint last. The second provider is the same pair under `RELAY_RPC_URL_2`
  and `RPC_URL_2`; it should be another company's, or one outage takes both.
- **The alert bot.** A new token from BotFather, then `npx wrangler secret put
  ALERT_TELEGRAM_TOKEN` in `web/`. The bot can only send messages; a leaked token lets someone
  write to that chat as the bot, nothing more.
- **Relay fee key.** `stellar keys generate eunomia-relay-2`, fund it, then
  `stellar keys secret eunomia-relay-2 | npx wrangler secret put RELAY_SECRET` in `web/`.
  Move what is left on the old account to the new one. The key holds no role in any contract;
  a leak costs at most its balance.
- **Deployer key** (`eunomia-deployer`, in the Windows credential store). It holds no role in
  any contract and is only needed to deploy new code or extend TTLs.

## Operator: changes that need care

- **A new factory** (a cap change, the next treasury version). Factories have no admin and
  cannot be changed, so a new one is deployed beside the old; existing treasuries keep the cap
  and code they were born with. Update `web/src/networks.ts`, `RELAY_FACTORY_ID`, the docs,
  and keep the old treasury wasm hash in `relayGuard.allowedWasmHashes` so those owners can
  still use the relay.
- **Deploys** of the app and the indexer: `npm run deploy:cf` in `web/` with
  `EUNOMIA_RPC_URL=https://eunomia.finance/api/rpc`, and `npx wrangler deploy` in
  `workers/chain-indexer/`. After either, load the app and check the log for a minute.
