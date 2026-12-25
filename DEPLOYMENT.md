# Eunomia — Deployment

Network: **Stellar mainnet** (`Public Global Stellar Network ; September 2015`) — the only one
the app, the relay, the indexer and `eunomia-mcp` run on.

## Mainnet contracts

Deployed 2026-10-24 by `GCTLFU5Y…A2G7B` (a key used for nothing else; it holds no role in
any contract), for about 42 XLM in all, most of it the treasury wasm upload.

| Item | Value |
|---|---|
| Treasury v4 wasm | `c11a5c63e610be259cdcf23d276fdf6f3069fdc6069c4d713b52d556f24238ec` (the code `web/src/lib/treasuryWasm.ts` pins) — upload [`578f33b2…`](https://stellar.expert/explorer/public/tx/578f33b289e9e352488451d6fb9ce9ec1912415ed41f56487c3cf385573d6829) |
| **Treasury factory** v4.1 | [`CBO5F4MRST2BH4W3SSXSQXKFBTK5Y5AWNTVDH47KO65MXJTBTYSFUPEB`](https://stellar.expert/explorer/public/contract/CBO5F4MRST2BH4W3SSXSQXKFBTK5Y5AWNTVDH47KO65MXJTBTYSFUPEB) — wasm `fd9ddbda…ae0a`; `web/src/networks.ts`, `RELAY_FACTORY_ID` |
| **Treasury registry** | [`CCQQBCR55OZKAGHNIWOOX265XTYITLOAXITLTPJTZNYEOJYT2QDZTNXB`](https://stellar.expert/explorer/public/contract/CCQQBCR55OZKAGHNIWOOX265XTYITLOAXITLTPJTZNYEOJYT2QDZTNXB) — wasm `9a83b99c…514c`; `web/src/networks.ts`, `RELAY_ALLOWED_CONTRACTS`, the indexer's `REGISTRY_ID` |
| Treasury v5 wasm | `3833fe3a4a6d781d688bffe2f0433ce862922af53dabbd5470b62348b174af67` (listed in `web/src/lib/treasuryWasm.ts`) — upload [`281e220e…`](https://stellar.expert/explorer/public/tx/281e220efa9cce4c4e82f25df4908c1af331ca8e5ebd0fee65bc7bc8fef1b2ef), 2026-12-25 |
| **Treasury factory** v5 | [`CD2LCU2XZSYIJD2LFJFN4DDZOGBOL2RZVKCR35L5USEJRF32PXMB3Z3L`](https://stellar.expert/explorer/public/contract/CD2LCU2XZSYIJD2LFJFN4DDZOGBOL2RZVKCR35L5USEJRF32PXMB3Z3L) — wasm `752045fd…3e22`, upload [`468ce865…`](https://stellar.expert/explorer/public/tx/468ce8652316883e12c1cf2d94735ad7bea35b6d61ac91e95b5053eb71eff5b7), created [`e41e9e75…`](https://stellar.expert/explorer/public/tx/e41e9e7555c2639f81f2b697658d8a7105d2edb9d4cf61d928fca3d9c0cf29b1), 2026-12-25; `web/src/networks.ts`, `RELAY_FACTORY_V5_ID` |
| Deposit caps (beta) | each factory's constructor, one per token: **500 XLM** and **100 USDC** (about the same in dollars on 2026-10-24); any other token is refused |
| Passkey smart-wallet wasm | `fdefad64b96837147e1c333e51f537b696eab925e9f147e63d597c04e3c903f0` (`passkey-kit`; admitted by the relay through `RELAY_ALLOWED_WASM`) |
| XLM (SAC) | `CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA` |
| Circle USDC (SAC of `USDC:GA5ZSEJY…KZVN`) | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` |

The factory has no admin: the treasury wasm, the registry and the accepted tokens with their
deposit caps are pinned at its own deploy (v4.1: a single cap had meant 100 XLM and 100 USDC
alike, two bounds about six times apart). Raising a cap means a new factory; a treasury keeps
the cap it was born with. The registry refuses to list a treasury whose admin is not the
owner, and has `unregister` (review H2); the app also checks that a treasury it opens runs the
shipped wasm, since a contract can claim any admin. The compliance verifier (ZK) is not part of the beta; see `SECURITY.md`.

## Treasury v4 — what every treasury enforces

Monthly budget, payee caps, task budgets and a deposit cap on top of the v3 policy gate.
`cargo test -p treasury` → 91, `cargo test -p treasury_factory` → 17.

- **Monthly budget** — `set_monthly_limit`; agent-moved value per UTC calendar month
  (`month_of`: integer civil-from-days, no host call), charged at escrow commitment.
- **Payee cap** — `set_payee_cap`; most one payee may receive per month. Narrows, never
  approves. Capping the agent's own float address bounds money that left the treasury.
- **Task budget** — `set_task_budget(agent, valid_until, limit, payees)`: a Leash restricted
  to ≤16 named payees; `set_session` and `revoke_session` clear the scope.
- **Deposit cap** — a constructor argument with no setter; `deposit` refuses to take the
  balance over it. A bare SAC transfer to the address cannot be refused by any contract, so
  the cap binds every client that funds through `deposit` — the app and the factory do.

## Error codes

`1` InvalidAmount · `2` PayeeNotWhitelisted · `3` ExceedsTaskLimit · `4` ExceedsDailyLimit ·
`5` BelowReputationThreshold · `6` InsufficientFreeBalance · `7` EscrowNotFound · `8` DeadlineNotReached ·
`9` Paused · `10` ExceedsSessionLimit · `11` InvalidLimits · `12` InvalidDeadline ·
`14` ExceedsPayeeCap · `15` ExceedsMonthlyLimit · `16` ExceedsDepositCap · `17` PayeeOutsideTaskBudget.
13 is skipped on purpose: it is the token contract's `TrustlineMissing`, and a failure inside
the token surfaces with the token's own numbering.

## Treasury v5 — team treasuries

`contracts/treasury_v5` and `contracts/treasury_factory_v5`, on mainnet since **2026-12-25**
(addresses above; 49.6 XLM in all). The v5 factory stands beside the v4.1 one, with the same
registry and the same deposit caps: `deposit_cap(token)` is how anyone checks that. Nothing here changes a treasury that exists: v4 treasuries keep their
code, their caps and their factory, and `contracts/treasury` stays as deployed.
`cargo test -p treasury_v5` → 124 (v4's tests, ported, and the new ones),
`cargo test -p treasury_factory_v5` → 25. Reviewed on 2026-12-12 and again on 2026-12-18
while the package for an outside reviewer was written
([`docs/REVIEW-PACKAGE-V5.md`](docs/REVIEW-PACKAGE-V5.md); `SECURITY.md`, sixth round), before
any deployment. The treasury code the factory pins:
`3833fe3a4a6d781d688bffe2f0433ce862922af53dabbd5470b62348b174af67`.

- **A budget per agent** — `set_budget(agent, valid_until, limit, payees)`, `revoke_budget`,
  `revoke_all`, `agents`, `budget`. Up to 8 agents, each with its own cap, deadline and
  (optional, ≤16) payee list; setting one again replaces only that agent's. `pay` and
  `create_escrow` name the agent, and that agent signs. There is no "root agent" any more:
  the constructor takes none, `set_agent` is gone, and the only key that spends without a
  budget is the owner's (`Config.agent` is kept for the struct's shape and always equals the
  admin). The owner pays through `pay` too, inside the treasury's limits.
- **Approval by amount and for a new payee** — `set_approval(ask_enabled, ask_above,
  ask_new_payee)`. A payment that passes every limit but is above the threshold, or goes to an
  address the owner has not approved, is not sent: `pay` returns `Held(id)` and records it.
  Nothing is reserved and no limit is charged until it is released. `approve_hold(by, id,
  add_payee)` releases that one payment, checking every limit again at that moment and
  charging the budget of the agent that asked; `decline_hold(by, id)` drops it. A hold lasts
  seven days; at most 16 wait at once, 4 per agent. What the policy refuses is refused,
  never held. The owner's own payment is never held.
- **A second approver** — `set_approver` / `clear_approver`; neither the owner nor an agent.
  It may release a held payment to a payee on the owner's own list (an address only the
  reputation gate admits is not on it), decline one, and pause (`pause_by`). It cannot release a payment that was held for a new payee, pay an unapproved
  address, approve a payee, change a limit, touch an agent, withdraw or resume.
- **Lifetimes** — approved payees, payee caps and task totals are extended to the network's
  maximum when written and when used (review L1), and anyone can `bump` a quiet treasury —
  its own entry, and up to 16 payees and 16 escrows a call — to that maximum. An
  escrow whose deadline is further out than the network keeps an entry alive is refused
  (`#12`) where v4 trapped (L2).
- **The factory** — `Setup` carries the budgets, the approval settings and the approver; the
  treasury's address is derived from `sha256(owner ‖ salt)`, so a salt someone else uses first
  lands elsewhere (L4), and `treasury_address(owner, salt)` says where a treasury will be.
- **Events** — `paid` keeps its value `(payee, amount)` and adds the agent as a third topic;
  new: `held`, `approved`, `declined`, `approval`, `approver`. Every budget publishes `session`
  and `budget` (v4: `session` for a Leash, `budget` for a task budget only); `revoked` carries
  the agent when one budget is taken away and nothing when all are.

New error codes: `18` HoldNotFound · `19` TooManyHolds · `20` NotAuthorized ·
`21` NoActiveBudget · `22` TooManyAgents · `23` HoldExpired. `1`–`17` mean what they meant.

## The app and its relay — Cloudflare

`web/wrangler.jsonc` + `web/worker/index.ts`: the built app as Workers static assets,
`/api/relay` handled by the host-neutral `src/lib/relayHandler.ts`, and `/api/rpc` by
`src/lib/rpcProxy.ts`. Deploy: `npm run deploy:cf`.

- **Build settings.** `npm run build` refuses to start until `EUNOMIA_RPC_URL`,
  `EUNOMIA_FACTORY_ID` and `EUNOMIA_REGISTRY_ID` are set (`web/src/networks.ts`). For a
  deployed build the RPC is the app's own `https://<host>/api/rpc`.
- **The RPC behind a key (2026-10-24).** The provider (Validation Cloud, free plan) is reached
  through a URL that carries the account key, so it is the worker secret `RELAY_RPC_URL` and
  never enters the bundle. `/api/rpc` forwards one JSON-RPC call per request, only the methods
  the app uses (reads, `simulateTransaction`, `sendTransaction`), at most 64 KB, behind
  `RPC_LIMITER` (300 a minute per IP), and fails closed without the secret or the limiter. It
  adds no authority: anything sent through it could go to any public RPC. The chain indexer
  takes the same URL as its secret `RPC_URL`. `check:no-secrets` fails any bundle that carries a secret
  seed, a test-network endpoint or the retired demo's addresses; CI builds with stand-in ids
  on every push.
- **A second provider (2026-12-12).** `RELAY_RPC_URL_2` (optional secret; the indexer's is
  `RPC_URL_2`) names a second provider, another company's. A read the first cannot serve
  (unreachable, 5xx, 429, or no answer in ten seconds) is answered by the second, and a
  provider that just failed is passed over for thirty seconds (`src/lib/rpcFailover.ts`). A
  `sendTransaction` is never tried on both: a send whose answer was lost may still land, and
  sending it again can come back `txBadSeq`, which the relay answers by rebuilding under a new
  sequence. It goes once, to the provider the calls just before it found alive. Every answer
  from `/api/rpc` says which provider served it in `x-rpc-upstream` (1 or 2). Without the
  second secret everything behaves as before.
- **The watchdog (2026-12-12).** The app worker runs on a cron every ten minutes
  (`triggers` in `wrangler.jsonc`, `src/lib/watchdog.ts`): it asks each provider for its
  health, reads the fee account's balance against the relay's own floor, and asks the
  indexer — through a service binding, the indexer has no public URL — when it last wrote.
  Changes go to the operator's Telegram chat (`ALERT_TELEGRAM_TOKEN`, `ALERT_TELEGRAM_CHAT_ID`,
  both secrets; without them it only logs). What each message means is in
  [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **What the relay pays for.** `RELAY_FACTORY_ID`, the contracts in `RELAY_ALLOWED_CONTRACTS`,
  and contracts running a wasm we ship (the treasury, in code; the passkey wallet, through
  `RELAY_ALLOWED_WASM`). No native-XLM transfers: a treasury is funded through its own
  `deposit`. `RELAY_RPC_URL` (a secret) and `RELAY_DAILY_BUDGET_XLM` are required, and nothing is
  sponsored without both limiters and the budget bound. The fee account is `RELAY_SECRET`.
- **Rate limits.** `RELAY_LIMITER`: 20 requests a minute per client IP; `RELAY_WALLET_LIMITER`:
  10 a minute per signing wallet; each per Cloudflare location. Cloudflare documents them as
  permissive and eventually consistent; a 120-request burst returned 10 × 429. They slow a
  caller down; they do not bound the bill.
- **What a v5 creation costs (simulated on mainnet, 2026-12-25).** About 0.12 XLM for a plain
  treasury, 0.33 for a team one, 0.98 for the fullest there is. A creation also pays to keep
  the factory alive when its lifetime is more than a week short of the network's maximum:
  6 XLM for the first one after the deployment, about 0.14 for each day since the last
  extension after that. `RELAY_MAX_CREATE_FEE_XLM` is 3, after the relay's 30% padding; the
  extension that keeps creations under it is in [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **Fee limits (2026-10-22, review M2).** Every transaction is priced before it is sent
  (inclusion fee plus the padded resource fee: the most it may cost) and refused when it
  costs more than `RELAY_MAX_FEE_XLM` (default 1; a factory create measured 0.32 XLM of
  resource fee), would leave the fee account under `RELAY_MIN_BALANCE_XLM` (default 5; logged
  as `fee account below floor`, the line to alert on), or would take the UTC day past
  `RELAY_DAILY_BUDGET_XLM`. The day's total lives in one Durable Object (`RELAY_BUDGET`,
  `worker/relayBudget.ts`) so every instance charges the same counter; an unreachable counter
  refuses. A send rejected `txBadSeq` (two requests on the same fee-account sequence) is
  rebuilt on the fresh sequence, up to three sends, charged once.
- **Strict CSP** (`scripts/headers.mjs` → `dist/_headers`): `script-src 'self'` plus the hash
  of every inline script in the build (the docs' page-hash map changes with the docs, so the
  hashes are computed after `vite build`, CRLF-normalised the way the browser parses them),
  `connect-src` limited to Stellar, the pinned RPC's origin, Supabase, WalletConnect and the
  analytics beacon, `frame-ancestors 'none'`.
- **USDC deposits (2026-10-23).** A USDC treasury is funded the way an XLM one is: the owner's
  wallet (classic or passkey) calls the treasury's `deposit`, which moves the treasury's own
  token under the same cap. The fund form shows the wallet's USDC first, read from the SAC (a
  missing trustline reads as 0). A failed deposit is worded by `depositErr`: only #1 and #16
  are the treasury's, every other code is the token's. Each token has its own cap in the
  factory (v4.1), so the bound is the same in dollars whichever token a treasury holds.
- **No test network, no keys in the app (2026-10-24).** The guided demo, its embedded agent
  key, the in-browser Leash key, friendbot, the faucet and the TRY anchor sandbox are gone
  from the code; the Leash is always the agent's own key, registered by its public half.

- **eunomia.finance (2026-10-24).** The zone moved to Cloudflare (Porkbun stays the
  registrar) and the worker serves the apex as a custom domain (`routes` in `wrangler.jsonc`);
  `www` redirects to it by a zone rule. The domain is the passkey `rp.id`, so passkeys work
  there only. The workers.dev host is off, and the Vercel app and its `api/relay.ts` are gone.
  Mail for hello@ is still forwarded by Porkbun: the zone keeps its MX and SPF records.

## Usage metrics — chain indexer

`activity` only sees what the web app logs; payments an agent makes through eunomia-mcp never
reach it. `workers/chain-indexer` is a Cloudflare Worker that, every 15 minutes, pages Stellar
RPC events for the registry (`regd`) and every known treasury (`paid`, `session`, `revoked`,
`withdrawn`, escrow, payee and limit changes) into Supabase (migration `0006_chain_events`),
each row labelled `mainnet`. A stored cursor continues where the last run stopped — the RPC
keeps only ~7 days of events.

- **What events do not carry (2026-12-12, migration `0009_agent_payments`).** An agent pays a
  service from its own account, after the treasury's `paid` handed it the money, and a payment
  the contract refuses is a failed transaction with no events. After the events, each run reads
  the accounts of the agents authorised in the last 45 days from Horizon (`src/agents.ts`,
  up to 20 a run, the ones read longest ago first) and stores `spent` (agent → service),
  `swept` (agent → its treasury) and `refused` (a failed `pay` on its treasury, with the payee
  and amount it asked for) in the same table, with the agent and the asset. Until the
  migration is applied the step says so in the log and the events are stored as before.
- Weekly numbers: `select * from chain_weekly;` — new treasuries, sessions, treasury payments,
  paying treasuries, repeat treasuries (a treasury payment or an agent's own payment on 2+
  distinct days), agent payments, refusals, team treasuries (2+ agents that each paid).
- It answers `GET /status` (when it last wrote, and the chain head it saw) to the app worker's
  service binding only; the app's watchdog raises an alert after three missed runs. Deploy the
  indexer before the app: the app's binding names this worker.
- Deploy: set `RPC_URL` and `REGISTRY_ID` in `wrangler.jsonc`, then `cd workers/chain-indexer &&
  npm i && npx wrangler secret put SUPABASE_URL && npx wrangler secret put
  SUPABASE_SERVICE_ROLE_KEY && npx wrangler deploy`.

## Retired testnet history

Everything below ran on Stellar testnet before the mainnet beta (2026-07 → 2026-10-23). The
test network is no longer used by any part of Eunomia and its state is wiped on SDF's resets;
the transaction-level record (addresses, hashes, ledgers) is in this file's git history up to
2026-10-23. What was measured there:

- **Policy gate on chain.** A rogue payment to a non-whitelisted address reverted with
  `#2`; over-cap payments with `#3` / `#4`; a paused treasury refused with `#9` while
  `admin_withdraw` still worked; a lowered per-payment limit applied to the very next call.
- **Agent sessions (v3).** The session key was the only spender while active (the root
  agent's signature stopped authorising `pay`), over-cap refused with `#10`, revoke restored
  the root agent. Escrow commitments counted against the daily limit at creation (v3.3).
- **Reputation and escrow (v2).** A non-whitelisted payee above the reputation threshold was
  paid; escrow released on approval and refunded after its deadline.
- **Treasury factory.** One owner signature created a treasury with policy, payee, Leash,
  funding and registry entry — from a wallet and from a passkey on the live site, where the
  authenticator's counter moved by exactly one across the create step.
- **v4.** A payee cap refused the payment past it (`#14`), the deposit cap refused one stroop
  over (`#16`), a task budget refused a payee it did not name (`#17`), a monthly budget set to
  exactly what was spent refused one stroop more (`#15`), and the factory's address
  prediction matched the deployed treasury.
- **eunomia-mcp.** The agent's own key paid in budget over MCP, was refused in simulation with
  the contract's codes, recorded one refusal on the ledger (`--record-rejection`, `#3`), filed
  an exception request that turned `approved` once the owner approved the payee, and closed it
  with the payment. 0.3.0 funded a float, bought from an x402 seller settled by the official
  `@x402/stellar` facilitator, was refused a payee outside its task budget and over its payee
  cap, and swept the rest back.
- **ZK compliance.** The verifier refused a valid proof of a fabricated batch
  (`SpendMismatch`), an open period and a replay, and attested a closed period of real agent
  payments whose total equalled the treasury's `period_spent`.
- **Relay on Cloudflare.** A passkey call relayed through the worker confirmed on the ledger.
- **Testers.** 18 external testers (16 with on-chain proof: 12 wallets registered in the
  registry, 9 of which funded their treasury, plus 4 from before the registry existed; 2 who
  explored and reported back), 17 treasuries they deployed, 22 funding and payment
  transactions, 16 payments the contract refused; 14 feedback responses averaging 4.9 / 5.
  Our own and end-to-end wallets were excluded (`docs/metrics/e2e-exclude.json`); the
  cumulative count is `docs/metrics/registered-users.json`.
