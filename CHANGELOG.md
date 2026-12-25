# Changelog

Notable changes to Eunomia (PRISM until the 2026-08 rename — older entries keep the name
they were written under), grouped by release wave. Full detail lives in the
[conventional-commit history](https://github.com/eunomia-finance/eunomia/commits/main);
deployed addresses and on-chain proofs in [`DEPLOYMENT.md`](DEPLOYMENT.md).

## [Unreleased]

- **Deployed (treasury v5 on mainnet, 2026-12-25)** — the v5 factory
  [`CD2LCU2X…3Z3L`](https://stellar.expert/explorer/public/contract/CD2LCU2XZSYIJD2LFJFN4DDZOGBOL2RZVKCR35L5USEJRF32PXMB3Z3L)
  stands beside the v4.1 one, with the same registry and deposit caps, and installs the
  reviewed code `3833fe3a…af67`. New treasuries are created through it; the ones that exist
  keep their code and their factory. The relay names it (`RELAY_FACTORY_V5_ID`) and pays up
  to 3 XLM for a creation. Three new pages in the docs, in English and Turkish: team
  treasuries, approvals, buying a real thing.

- **Released (`eunomia-mcp` 0.4.0: real-world purchases and team treasuries)** — the two
  entries below marked *in 0.4.0* go out together: the five purchase tools (`find_items`,
  `quote_item`, `request_item_budget`, `buy_item`, `check_purchase`), and everything an agent
  needs on a v5 treasury (a budget of its own, `pay` answering `held`, `check_hold`). New in
  the release itself: a budget request's link opens on the app's **Approvals** page, where
  the owner sees the item, the seller's price and the total beside the budget;
  `eunomia-mcp hold [--id n]` is `check_hold` from the command line, and `pay` exits `4` for
  a held payment; `npm run tool -- <name> '<json>'` calls any of the server's tools through
  the MCP protocol itself, for a check without a model in the loop. A treasury created
  before v5 is read and paid from exactly as 0.3.6 did.

- **Added (the app opens a v5 treasury, and shows one with several agents)** — Setup creates
  through the v5 factory once its id and the treasury's code hash are named (`OPENS_V5`), and
  offers what v5 adds behind one fold: ask above an amount, ask about a new payee, a second
  approver. A v5 treasury's address depends on its owner, so the app computes
  `sha256(owner ‖ salt)` itself — an agent connected during setup is given the id before the
  owner signs — and the factory's own test pins the same vector
  (`the_address_is_the_arithmetic_the_app_does`). The first deposit is measured against what
  the address already holds, so a stroop sent to it ahead of time cannot make the creation
  fail (S9). **The Agent page lists a team treasury's agents**: what is left of each budget
  and until when, whom it may pay, how many of its payments wait for the owner, and per agent
  a new budget or the budget taken away. Overview and Payments read every agent's account;
  the Activity feed has a group for held payments and their answers; the Approvals rules hand
  the second approver their link. **The relay gives a treasury creation a fee ceiling of its
  own** (`RELAY_MAX_CREATE_FEE_XLM`, on `create` at a factory the deployment names and on
  nothing else): a v5 creation costs more than the 1 XLM every call is held to — on the test
  network 0.20 XLM for a plain treasury, 0.75 for a team one, 1.94 for the first from freshly
  uploaded code — and `npm run rehearse:v5:team` now prints those figures.

- **Added (the package for an outside reviewer of v5) and fixed (what writing it found)** —
  [`docs/REVIEW-PACKAGE-V5.md`](docs/REVIEW-PACKAGE-V5.md): what to review and how to
  reproduce the build, who may call what, every way money enters or leaves with its checks in
  order, forty invariants each tied to the function that enforces it and the test that
  exercises it, the threat model with the worst case per actor, storage and lifetimes, errors
  and events, the known limitations. It was written against the code, not against the notes,
  and that found three things, fixed before any deployment (`SECURITY.md`, S13 to S15).
  **The approver releases only to the owner's own list**: with the reputation gate on, it
  could release an over-threshold payment to an address only the registry admitted; and a
  release no longer asks the registry anything, so one that stops answering cannot block the
  owner. **A payee's cap is kept alive by the payments it governs**, as its approval was.
  **The v5 factory keeps itself alive**, refuses a negative first deposit and passes a
  threshold on for the treasury to judge. 124 treasury tests and 25 factory tests; the
  treasury code the factory pins is now `3833fe3a…af67`. Also: the weekly numbers of the
  sprint ([`docs/metrics/WEEKLY-SOW3.md`](docs/metrics/WEEKLY-SOW3.md)), and the first real
  purchase paid from Stellar, written up ([`docs/PURCHASE-TESTS.md`](docs/PURCHASE-TESTS.md)).

- **Added (`eunomia-mcp` buys a real thing; in 0.4.0)** — the route walked by hand on
  18 December (`docs/PURCHASE-TESTS.md`) is in the package: a gift card or a phone top-up
  from Bitrefill, bought as a guest, paid from the task float with **one classic Stellar
  payment** that ROZO's order API carries to the seller on Base. Five tools. `find_items`
  searches the seller's catalogue and `quote_item` prices one item — the seller's listed
  price, the bridge's fee, the total — with nothing created on either side.
  `request_item_budget` is a budget request for that one purchase: it names the agent's key
  and the bridge's Stellar address, and the link carries the item, the price, the fee and the
  total, signed by the agent together with the request's own signature
  (`purchaseRequestCodec.ts`), so the owner's app can show what is being approved and a
  description cannot be moved to another request. `buy_item` creates the invoice, creates one
  bridge order for exactly that invoice, checks the order against the invoice field by field,
  and pays the bridge's address with the order's memo; `check_purchase` follows it to delivery
  and hands back the code. **Where the money goes and how much are never the model's to say**
  — they come from the invoice and the bridge's answer. The float's rules apply unchanged (a
  live Leash, treasury not paused, the bridge's address an approved payee and inside the task
  budget, the per-payment cap, the float), with two ceilings on top: `maxTotal` on the call
  and the operator's `EUNOMIA_MAX_PURCHASE`. **Never twice:** the purchase is written down
  before each step that could cost money and the payment's hash before it is sent, so a retry
  or a restart resumes the same purchase, signs nothing while an earlier payment's fate is
  unknown, and for a day answers a repeated request with the purchase already made. A fee bid
  the ledger refuses is raised and tried again, and a payment the network never took is
  reported as *not sent* — the first real purchase met exactly that refusal. Without the
  bridge's key (`ROZO_API_KEY`, `ROZO_APP_ID`) the five tools say what is missing and the
  rest of the package is unchanged. 54 new tests; the first two steps were checked live,
  read-only, through the package's own code. (Written before the owner's screen for the item
  existed; it is the Approvals page now.)

- **Added (`eunomia-mcp` speaks to a v5 treasury; in 0.4.0)** — the package asks a
  treasury which version it is and reads either in one shape: on v5 the agent's own budget
  stands where v4's one Leash did, and `pay` names the agent. `pay` has a fourth answer
  beside paid, refused and failed: **held** — the treasury recorded the payment and is
  waiting for its owner. It is not a refusal and not a payment, so the agent is told not to
  send it again and to follow it with the new `check_hold`, which says whether it is still
  waiting, was released (with the transaction), was declined, or has run out its seven days,
  and can withdraw the agent's own request. Once a hold is answered the contract's storage
  no longer has it, so the answer is read from the `approved` / `declined` events for that
  id. `check_budget` says when the owner wants to be asked and whether a given amount would
  wait; an address the owner has not approved is no longer reported as a refusal on a
  treasury that asks about new payees. Codes 18–23 have names and plain words.
  `packages/treasury-v5-client` holds the generated binding (CI keeps the package's copy
  identical). **Rehearsed on the test network, through the package's own code**
  (`npm run rehearse:v5`): a v5 treasury is deployed from the built wasm with throwaway keys,
  and thirteen steps come out as the contract promises — a small payment that goes, a larger
  one held and released by the owner, one withdrawn by the agent, a new payee approved with
  its payment, a payment over the cap refused and that refusal put on the ledger, and the
  agent's budget charged for exactly what was sent.

- **Added (treasury v5 and its factory, in the repository, not deployed)** — what the beta's
  users asked for, as a new contract beside the one that is live: `contracts/treasury_v5` and
  `contracts/treasury_factory_v5`. `contracts/treasury` stays as deployed and no existing
  treasury changes. **A budget per agent:** v4 had one Leash at a time and approving a budget
  replaced the one that was running; a treasury now keeps up to eight agents, each with its
  own cap, deadline and optional payee list, and `pay` names the agent, who signs. v4's "root
  agent" is gone: the only key that spends without a budget is the owner's. **Approval by
  amount and for a new payee:** a limit could only pass a payment or refuse it, and four
  builders gave three answers to when they want to be asked. The owner can now set a
  threshold (zero asks every time) and choose to be asked about an address they have not
  approved. Such a payment is not sent: `pay` returns `Held(id)`, nothing is reserved and no
  limit is charged, and `approve_hold` releases that one payment — checking every limit again
  at that moment, so an approval never lets through what the policy would refuse — or
  `decline_hold` drops it. Seven days, sixteen at once, four per agent. **A second approver**
  — neither the owner nor an agent — may release a held payment to an approved payee, decline
  one and pause; it cannot release a payment held for a new payee, approve a payee, change a
  limit, touch an agent, withdraw or resume. **The three low findings left for this version
  are closed:** entries the owner wrote once are given the network's longest lifetime on the
  write that creates them and when used, and anyone can `bump` a quiet treasury (L1); an
  escrow deadline further out than an entry can be kept alive is refused by name where v4
  trapped (L2); the factory derives the treasury's address from `sha256(owner ‖ salt)`, so a
  salt somebody else uses first lands elsewhere (L4). Error codes 1–17 mean what they meant;
  18–23 are new. 118 treasury tests (v4's, ported, and the new ones) and 22 factory tests.
  Two independent review passes before any deployment found no way to drain a treasury and
  twelve smaller things, fixed or written down in `SECURITY.md` (sixth round) — among them
  the root agent above, and a lifetime fix that passed its tests and would have done nothing
  on mainnet, whose new entries start with more lifetime than the test ledger's.

- **Added (the indexer reads what agents did themselves, and what treasuries refused)** — the
  usage numbers were built on the treasury's events, and two things the product is for publish
  none: an agent pays a service from its own account, after the treasury's `paid` handed it
  the money, and a refused payment is a failed transaction. Repeat use was undercounted for
  the same reason — a float taken one day and spent the next is one treasury payment and two
  days of use — so the week of 23 November read 2 repeat treasuries where the chain showed 4,
  and the figure was counted by hand. After the events, each indexer run now reads the
  accounts of the agents authorised in the last 45 days from Horizon
  (`workers/chain-indexer/src/agents.ts`) and stores three more kinds beside them: `spent`
  (agent → service), `swept` (agent → its treasury) and `refused` (a failed `pay` on its
  treasury, with the payee and amount it asked for — the same shape in v4 and v5). Checked
  against one builder's first session on mainnet: two payments, two returns and the refusal
  come out as they happened. Migration `0009_agent_payments` adds the agent and asset
  columns, the per-agent cursor, and `chain_weekly` columns for agent payments, refusals and
  team treasuries; repeat treasuries now count a treasury payment or an agent's own payment
  on two or more days. Until it is applied the step says so in the log and steps aside. The
  indexer also keeps the v5 events `held`, `approved` and `declined`.

- **Added (a second RPC provider, and an alarm that reaches the operator)** — the first two
  mainnet-readiness gates of the third Instawards sprint. **One provider was a single point of
  failure:** the page, the relay and the indexer all read Stellar through it, so its outage or
  a spent plan meant nobody could load a treasury and a passkey owner could not pause one.
  `RELAY_RPC_URL_2` (the indexer's `RPC_URL_2`) names a second provider; a read the first
  cannot serve — unreachable, 5xx, 429, or silent for ten seconds — is answered by the second,
  and a provider that just failed is passed over for thirty seconds
  (`web/src/lib/rpcFailover.ts`). A `sendTransaction` is never tried on both: a send whose
  answer was lost may still land, and the same envelope sent again can come back `txBadSeq`,
  which the relay answers by rebuilding under a new sequence. It goes once, to the provider
  the calls just before it found alive; from the browser, a provider this worker instance has
  not heard from in thirty seconds is asked whether it is there first. `/api/rpc` says which
  provider answered in `x-rpc-upstream`. **The conditions that stop the product were log
  lines,** which reach nobody who is not already looking. The app worker now runs a watchdog
  every ten minutes (`web/src/lib/watchdog.ts`): each provider's health and how far apart
  their ledgers are, the fee account against the floor the relay itself enforces, and the
  indexer's last write — asked through a service binding, since the indexer has no public
  URL and now answers `GET /status` to that binding alone. A change goes to the operator on
  Telegram: once when it goes wrong, again if it gets worse, every twelve hours while it
  lasts, once when it is over; a probe has to fail twice before it is called an outage, a
  balance read off the ledger is believed at once. What it last said is kept in the relay's
  Durable Object under its own key prefix. `docs/EVIDENCE-SOW3.md` starts the sprint's
  evidence file, one row per commitment. `web/.gitignore` now ignores `.dev.vars`.

- **Fixed (a treasury opened on a second device; the feed's units; the top bar)** — four
  things found while retaking the screenshots. **A treasury on a fresh device** showed "places
  it may pay: 0" and "4 · now: ask it for something" although it had three approved payees and
  an agent that had been buying for days: both are derived from events the RPC forgets after
  its retention window, and the only other copy was in the browser that had read them. The
  app now also reads the treasury's payments and payee changes from the chain indexer
  (`chain_events`, readable through migration `0008`), merged into the same ledger by event
  id; and a service the agent paid from its task money counts as a payment for that fourth
  step. **The Activity page** wrote a deposit into a USDC treasury as "3 XLM": the platform
  feed spans everyone's treasuries and the log spells every amount in XLM. Each row's unit is
  now read from its own treasury, once, and kept; until it is known the amount stands bare.
  **The feedback pill** covered the Settings tab wherever the pages are a bar along the bottom
  (up to 1180px); it is the small round mark there now, as on a phone. **The top bar** no
  longer lets its right-hand group shrink under what it holds: with the wider Turkish tabs
  the treasury id used to wrap, and around 1200px the tabs ran over the language switch.
  The README's team section says who does what today.

- **Changed (the README shows the product as it is)** — its first picture was still the
  cream-and-lime dashboard with a testnet banner. It is the app's Overview on a mainnet
  treasury now, in the light and the dark palette (GitHub serves the one the reader's theme
  asks for), and the page under it follows the landing: what an agent can buy, the rules with
  the contract's own codes, what happened on mainnet with its transactions, the payment gate
  in the order v4 checks it (task budget, payee cap and monthly budget were missing), all
  twelve agent tools instead of six, and a plain list of what is not live. The architecture
  drawing is redrawn in the product's palette — the old one still routed lira through an
  anchor. The three screenshots of the try-it guides are retaken, with Turkish ones for the
  Turkish pages; `docs/TRY-IT-TR.md` had kept the English button names and now matches the
  Turkish docs page. In the app's header, the treasury's id no longer breaks onto two lines
  under the longer Turkish tab names on a desktop-wide window.

- **Changed (docs in the product's palette; what tonight's sessions exposed, fixed)** — the
  docs site still wore the first identity (cream, lime, red links). It is ivory paper with
  forest ink now: a link is ink with a gold line under it, the page you are on carries the
  gold bar, code sits in forest blocks, the name in the header is the wordmark's serif.
  From the sessions: the wallet picker listed **Freighter**, which has been **Varial** since
  29 October 2026 — a builder who had installed Varial did not find it; the picker and the
  entry screen now say both. The passkey messages come out in the page's language and name
  the buttons as they are written; the recovery-code screens are in Turkish too. The
  landing page counts four builders, and the evidence file has the week's numbers from the
  indexer and release 0.3.6. Docs: the comparison's own line no longer says the mainnet
  beta "is just starting", the architecture page says the agent buys services, and the
  Turkish pages use one word for a service and for a catalog route.
- **Added (docs: four pages that were missing, and all of it in Turkish)** — the docs site
  had a quick start, the agent page and reference for reviewers, and nothing in between.
  Four pages written from the code: **The rules** (every limit the contract enforces, where
  it is set, the error an agent gets, and the order the contract checks them in), **What
  your agent can buy** (the catalog, the float, every check `call_service` makes, the
  prices we have paid and the ones we have only read), **Your controls** (each thing an
  owner can do, where it is, which contract function it calls) and **When something does
  not work** (the problems builders hit, with the exact messages). The sidebar now opens
  with what an owner needs and keeps the developer material — architecture, contracts, ZK,
  playbook, comparison, roadmap — under its own heading. Every page exists in Turkish under
  `/docs/tr/`, with the app's own Turkish labels; the old `/docs/try-it-tr` forwards there.
  *Try it* named a button the app calls **Deposit**.
- **Fixed (docs: what no longer matched the app)** — an audit of the docs site against the
  code. The site's *Try it* pages (English and Turkish) had fallen behind their copies in
  `docs/`: an unpinned command, an RPC variable that is no longer needed, a button that is
  now **Connect agent** and a multi-signature flow they did not mention. Both copies also
  named an entry screen that is gone — it is *Start with a passkey* / *Connect wallet* now —
  and *Revoke Leash*, which reads *Revoke the agent*. *Connect your agent* listed six of the
  server's twelve tools: the six that buy services (`find_services`, `call_service`, the
  float, `request_budget`) are there now. The roadmap still called the mainnet deployment
  the next step, a month after it happened. The security page counted three reviews of
  five, and its open list now names the float, the agent's key file and the deposit cap's
  limits. The factory's test count was 12 of 17.
- **Changed (landing page, second pass)** — after the first review on the live site.
  *Hero:* the lede now says what Eunomia is, and the bottom of the screen is the path to a
  paying agent in four steps (open a treasury · fund it and set the rules · connect the
  agent · ask for something), one open at a time; the connect step carries the command, its
  client chosen inside the command itself. *Services:* the act opens with what the owner is
  spared — no API keys, no subscriptions, no card — and shows six routes instead of four:
  two we have paid through on mainnet and four that are only listed (a phone call, a flight
  search, an email, music), each card stamped WE PAID or LISTED; the count (445 payable
  routes, 83 providers) was read from the catalog on 28 Nov 2026. *Rules:* each rule takes
  the screen with a drawing the scroll plays — payments filling a day, discs meeting an
  opening, lines to approved payees, a ring of time that ends as the mark — and ends on the
  contract's own refusal code. The amounts in them are examples and are labelled so.
  *Proof:* one framed sheet: the refusal drawn to scale and stamped, three notes under it.
  *Next:* eight shelves of names from Bitrefill's Turkey store, in dashes, under "not live
  yet". *The call:* the mark is frosted glass with no glow, and the footer is a framed
  panel. The still page (phones, reduced motion) has all of it; its drawings play once when
  they scroll into view.
- **Changed (app and docs: the ten clients, one place for the command)** — the Agent page
  offered three programs and the docs named three. Both now list what `eunomia-mcp` 0.3.6
  sets up — Claude Code, Claude Desktop, Cursor, Codex (and the ChatGPT desktop app),
  Gemini CLI, VS Code, Windsurf, opencode for a local model, Kiro, Qwen Code — plus
  "Another", which prints the block any other MCP client takes. The release and the list
  live in `web/src/lib/mcpClients.ts`; a test holds them to the package's own version and
  client list, so the app cannot print a command for a release or a client that is not
  there. *Connect your agent* says what does not work and why (remote-only clients; Ollama
  is a model runner, not a client).
- **Added (eunomia-mcp 0.3.6: more clients than Claude and Cursor)** — `init --client` set
  up three programs; an owner who ran their agent in anything else was left with a JSON block
  and their client's documentation. It now sets up ten: `codex` (the Codex CLI, its IDE
  extension and the ChatGPT desktop app, which share one config — through `codex mcp add`),
  `gemini`, `vscode` (GitHub Copilot), `windsurf`, `kiro`, `qwen`, and `opencode`, which is
  how a local or open-source model (Ollama, LM Studio) is run as an agent. Each file is
  merged and backed up as before; one that is not plain JSON is left alone and the entry
  printed instead. `config --client <name>` prints the entry in a client's own notation —
  TOML for Codex, `servers` for VS Code, `context_servers` for Zed, YAML for Goose — and
  `json` for the many that read `mcpServers`. Every shape was read from the client's own
  documentation or schema; Gemini CLI and opencode were run against the written file
  (opencode connected to the server; Gemini lists it, and connects in a trusted folder).
  Clients that take only remote MCP servers — ChatGPT on the web — are not supported: the
  server stays on the agent's machine because the agent's key does.
- **Changed (the landing page, and the way in)** — the landing page is a new one: a WebGL
  scene driven by the scroll, in the forest, ivory and gold of the app. Six acts — the one
  sentence behind a glass prism; what an agent can buy today, as cards with the catalog's
  prices; the four rules as words that flow around the camera; the proof on ivory, with the
  refused mainnet payment drawn to scale; what is next, plainly marked as not live; and the
  call, where the mark lands. Every figure is a catalog price or a mainnet transaction. A
  phone, a browser without WebGL 2 and a reader who asked for reduced motion get the same
  words as a still page; the scene and three.js are a separate chunk that the app never
  loads. The page has one door now, **Open the app**, and the choice it used to ask up front
  (four buttons) is made in the app's gate as one question: *I have a wallet* / *I don't*.
  Creating a passkey wallet, saving its recovery code and restoring access moved there with
  it. Also: the page declares its language from the first paint, so Turkish capitals are
  right (`ÖDENDİ`, not `ÖDENDI`).
- **Changed (the mark)** — the E with a detached middle arm is replaced. The new mark is an
  epsilon whose waist runs out into a line; a payment rides the line to a circle that an
  upright limit cuts in two — the slice inside the limit is solid (the budget the agent was
  given), beyond it only the outline is left (the wallet it cannot reach). It is drawn as
  filled shapes from one set of numbers (`web/src/lib/mark.ts`), with a heavier hairline at
  small sizes and a short form (epsilon and payment) for a phone's top bar and for squares.
  Favicon, touch icon and share card follow; the share card is forest, ivory and gold.
- **Added (what the agent bought, in the ledger)** — the ledger showed the treasury handing
  the agent its task money and nothing after that: the service the agent then paid, and what
  it sent back, are not treasury calls, so the treasury emits no event for them. They are read
  from the agent's own account on Horizon now (token transfers it sent, in the treasury's
  token, issuer checked) and listed on Overview, Payments and Activity — "Agent paid a
  service" with the catalog's name and the transaction, "Unspent money came back" for a sweep.
  Also fixed: the Activity feed listed rows without a transaction hash (a payee approval, a
  backup) once per time it re-read the history; and the WalletConnect window can load its
  own typeface (`fonts.reown.com` in `font-src`).
- **Fixed (eunomia-mcp 0.3.5, from the second builder session)** — `init --client
  claude-desktop` on Windows wrote only `%APPDATA%\Claude`, which a packaged Claude Desktop
  (Microsoft Store, and the current installer) may never read: it has its own copy of Roaming
  under its package folder. Two builders ran `init` without an error and got a Claude with no
  Eunomia tools. The config is now written to every such package folder as well. The agent
  also bid only the 100-stroop minimum for a place in a ledger, so with mainnet near capacity
  a sweep was refused (`txInsufficientFee`) and then dropped; it now bids up to 0.001 XLM and
  pays what the ledger clears at.
- **Changed (connecting an agent, from the first builder session)** — a builder took two
  hours over a five-minute setup, most of it between pages. Connecting an agent is now one
  button on the Agent page: paste the key, press **Connect agent**, and the wallet signs in a
  row whatever the key still needs — its account (3 XLM), the treasury's approval to pay the
  agent and the service catalog, the Leash — skipping what is already true and resuming where
  a refused signature stopped. The command the page prints names the AI client, so `init`
  sets it up itself; the Leash defaults to 30 days. In `eunomia-mcp` 0.3.4 the agent adds its
  own token trustline when it first funds a float (no second command), `init` run again keeps
  the agent's key instead of refusing or, with `--force`, silently stranding the old one, and
  `init --client claude-code` works on Windows (it failed with EINVAL and started the server
  with a bare `npx`).
- **Fixed (eunomia-mcp 0.3.3, from the first builder session)** — `call_service` could not
  pay any service once mainnet moved to protocol 30: the pinned Stellar SDK (16.3.1) could
  not read the new ledger header, so signing stopped with "unknown StellarValueType member"
  before a payment was made. The SDK is now 16.4.1. A request body the model sent as
  already-serialised JSON is no longer serialised a second time, which services refused with
  "Request body must be a JSON object".
- **Changed (eunomia-mcp 0.3.2, from the first mainnet run)** — `EUNOMIA_RPC_URL` is no
  longer required: the agent talks to Stellar through the app's own RPC proxy
  (`https://eunomia.finance/api/rpc`) unless the operator names another, so the command the
  app prints works as printed. `request_budget` now tells the agent which of the payees it
  named the treasury does not pay yet — a budget approves none — and warns when the float's
  own key or the service's pay-to address is missing from the request. `pay
  --record-rejection` says plainly when a refusal cannot be recorded because the cap is
  completely used.
- **Fixed (app, from the first mainnet run)** — "New treasury" did nothing when pressed on
  the Wallet or Activity view; the Wallet page could not send XLM to an account that does
  not exist yet (a fresh agent key); the budget card now says why its button is off; and the
  `init` command the app prints names the release it was tested with.

- **Fixed (relay, fifth review F1)** — anyone could empty the relay's daily fee budget in
  about a minute, at no cost, and leave every passkey owner unable to revoke an agent, pause
  or withdraw until midnight UTC. A signed envelope was admitted on its first host function
  alone and charged to the day before it was sent; when the network refused it, the charge
  stayed. Now: a charge is given back when the network does not take the transaction in; an
  envelope is admitted only as what passkey-kit sends (one signed deployment of the wallet
  code, for this network); a call nobody had to sign is not paid for; a wallet's rate limit
  is counted only after the chain accepted its signature; and an owner's exit calls
  (`revoke_session`, `set_paused`, `admin_withdraw`, `admin_cancel_escrow`, `remove_payee`)
  keep a reserve of their own (`RELAY_SAFETY_BUDGET_XLM`, default 5) and a lower balance
  floor, so they go through when the day's budget is gone.
- **Fixed (app, fifth review F3)** — an agent's exception request showed its payee as four
  characters and four, and one click approved it for good. The address is shown whole and
  the button stays off until the owner pastes the address they mean to pay.
- **Fixed (eunomia-mcp 0.3.1, fifth review F2, F4–F6)** — `call_service` spends the float
  only while a Leash for this agent is running on a treasury that is not paused: revoking,
  pausing and the deadline now stop it, and an expired task budget no longer widens who may
  be paid (F2). The operator bounds every call from the server's environment, where the
  model cannot reach: `EUNOMIA_SERVICE_HOSTS` (default: the service catalog's host only; `*`
  for any) and `EUNOMIA_MAX_PRICE` (default 1, in the treasury's token) — **breaking** for
  anyone calling other x402 hosts, who now names them (F4). A service may keep a signed
  payment collectable for at most 300 seconds, and one that took a payment without reporting
  a settlement is not handed another until the first has run out; the tool says
  `paymentHandedOver` instead of a bare "not paid" (F5). Client configs written by `init`
  and printed by `config` start `eunomia-mcp@<this version>`, the package ships an
  `npm-shrinkwrap.json`, and CI and the publish workflow install with `npm ci` under a named
  npm version (F6).

- **Changed (mainnet only)** — the app, the relay, the chain indexer and `eunomia-mcp` run on
  Stellar mainnet and nothing else. Removed: the guided testnet demo and its embedded agent
  key, the in-browser Leash key (the agent always brings its own key), friendbot and the
  faucet, the TRY anchor sandbox, and the testnet Playwright specs. `npm run build` is the
  mainnet build and needs `EUNOMIA_RPC_URL`, `EUNOMIA_FACTORY_ID` and `EUNOMIA_REGISTRY_ID`.
  The testnet record is summarised in `DEPLOYMENT.md` → Retired testnet history.
- **Changed (factory v4.1)** — one deposit cap per token, and only the listed tokens: the
  constructor takes `caps: Vec<TokenCap>`, `deposit_cap(token)` answers `Option<i128>`, and
  `tokens()` lists them. The beta factory accepts 500 XLM and 100 USDC.
- **Fixed (registry, review H2)** — `register` refuses a treasury whose admin is not the
  owner; `unregister` drops an entry. The app also refuses a treasury that does not run the
  shipped wasm.
- **Added** — `/api/rpc`: the page reaches the RPC provider through the worker, which holds
  the provider's keyed URL as a secret and forwards only the methods the app uses.
- **Breaking (eunomia-mcp 0.3.0, the first release since 0.2.2)** — mainnet only: `EUNOMIA_RPC_URL` is required,
  `EUNOMIA_NETWORK` may only be `pubnet` (a config that says `testnet` now stops the server),
  `init` no longer funds the key (`--skip-fund` is gone) and prints how much XLM to send it,
  `call_service` calls https only, and a budget request link must name `pubnet`.

- **Added (eunomia-mcp 0.3.0, SOW 2 deliverables 2-3)** — agents buy real services.
  `find_services` searches the ROZO MPP Router catalog (hundreds of paid APIs on Stellar
  mainnet USDC); `fund_float` tops up the agent's own account through the treasury's
  `pay()`; `call_service` pays a 402 from that float with the official x402 client, only
  inside the treasury's rules (token, price caps, approved payee, task budget) — nothing is
  signed otherwise; `sweep_float` returns the rest; `float_status` lists what was bought.
  `request_budget` gives the owner a signed link the app's Agent page shows and approves with
  one signature (`set_task_budget`). `init --client claude-desktop|cursor|claude-code` writes
  the client config itself (merged, with a `.bak`); `trustline` prepares a mainnet agent
  account for USDC. Proven on testnet end to end (`scripts/live-spend.ts`, DEPLOYMENT.md).
  The direct-settlement test came back negative and is written up in
  [`docs/MPP-DIRECT-SETTLEMENT.md`](docs/MPP-DIRECT-SETTLEMENT.md).

- **Fixed (the 08-07 silent deploy)** — a relayed transaction could be announced as done
  before the ledger agreed. The relay waits a few seconds and then answers 200 with whatever
  it saw, PENDING and NOT_FOUND included; the app kept only the hash and the treasury setup
  returned the id its simulation predicted. Every passkey submission now waits for the
  ledger's own SUCCESS (`ledgerConfirm`), reports FAILED as failed, and a still-unconfirmed
  one as pending with its hash — never as "Treasury created ✓".
- **Added (treasury v4, SOW 2 deliverable 1)** — the limits users asked for: a UTC
  calendar-month budget (`set_monthly_limit`) and a monthly cap per payee (`set_payee_cap`),
  both charged at escrow commitment like the daily window; task budgets
  (`set_task_budget`: a Leash that may only pay the payees it names); and a deposit cap fixed
  at deploy and enforced by `deposit`, the path the app and the factory fund through. New
  codes 14-17 (13 stays the token contract's). The factory pins the deposit cap, takes the
  monthly budget and payee caps in `Setup` and funds through `deposit` — still one owner
  signature. Live on testnet: [`DEPLOYMENT.md`](DEPLOYMENT.md#treasury-v4--monthly-budget-payee-caps-task-budgets-deposit-cap-2026-10-19).
  `eunomia-mcp` pre-flights the new limits and reports `monthly` and `taskPayees` in the
  budget; the chain indexer keeps the four new events.

- **Fixed (found in a user session)** — a payee with no trustline for the treasury's token
  was approved without a word, then every payment to it failed with a bare `#13` that the
  agent could not explain. `#13` is the token contract's `TrustlineMissingError`, not the
  treasury's policy; testers hit it by paying their agent's own key, which `eunomia-mcp init`
  funds with XLM only. `eunomia-mcp` now names the code, checks the payee's trustline before
  paying (refusing up front instead of simulating), reports `canReceive` in `check_payee`,
  and does not file an exception the owner could never approve. The dashboard warns before
  approving such a payee, and says so when it is the agent's own key.
- **Fixed (same sessions)** — a config pasted with the docs' `<C…>` placeholder left in
  reached the agent as a bare "Invalid contract ID". Every tool now names the bad value and
  where the real treasury id is; the docs say to replace the placeholder or copy the block
  `init` prints.

- **Added (ZK in the loop)** — a period of real agent payments closes with an on-chain
  attestation. `circuits/scripts/prove-and-submit.ts` now reads the period's payments from
  the treasury's own `paid` events, refuses a batch that does not add up to `period_spent`,
  and rebuilds the payee root from real Stellar addresses (`payeeField.ts`: SHA-256 of the
  StrKey, top 248 bits; every member confirmed with `is_payee`) — the root was a declared
  set of placeholder numbers before. Proving runs on snarkjs directly, so WSL is no longer
  needed. `packages/prover/src/check-attestation.ts` checks an attestation from its tx hash
  alone. Evidence: [`docs/EVIDENCE.md`](docs/EVIDENCE.md)
- **Changed** — `packages/prover` on `@stellar/stellar-sdk` ^16.2.0 like the other packages
  (it declared ^14 and had 13 installed, which cannot parse today's simulation responses)
- **Docs** — [`docs/PLAYBOOK.md`](docs/PLAYBOOK.md): how to build policy-bounded agent
  spending on Stellar — choosing a base, nine patterns with the code and testnet transaction
  behind each, integration, the gotchas we paid for. [`COMPARISON.md`](COMPARISON.md): Eunomia
  among the platform layer (OpenZeppelin smart accounts, Confidential Tokens, SPP, x402/MPP),
  SCF-funded projects and the 2026 hackathon wave, every row sourced as of 2026-09-24. Both
  on the docs site. The ZK page corrected to the live verifier (a 16-payment batch bound to
  the treasury's recorded total — it still described the retired deploy-time policy anchor)

## [0.9.0] — 2026-09-18 → 09-19 · Money in: the TRY on-ramp, USDC treasuries, `eunomia-mcp` on npm

The budget can now start as ordinary money, and any MCP agent can be connected with a
published package. Architecture and evidence: [`docs/ANCHOR.md`](docs/ANCHOR.md).

- **Added (anchor leg)** — `web/src/lib/anchor`: SEP-1 discovery, SEP-10 sign-in, SEP-38
  quotes, SEP-6 `deposit-exchange` / `withdraw-exchange`, SEP-12 payout IBAN, against the
  TRY ⇄ USDC sandbox anchor. Only inputs: a home domain and an asset code. The SEP-10
  challenge is verified before it is signed (sequence 0, manage-data only, this account,
  this home domain, the toml's key). A per-treasury **funding account** bridges what the
  anchor cannot do — it signs in and pays out G-accounts only — and forwards the USDC into
  the treasury; an interrupted transfer is found and finished the next time the form opens
- **Added (product)** — a treasury is created over **USDC or XLM** (the factory always took
  the token; only the web client pinned it). "Add funds" on a USDC treasury is the TRY flow:
  live price → bank details at a locked rate → each leg reported with its transaction. No
  wallet prompt on that path: a passkey owner reaches a funded treasury with one signature
  and without ever holding XLM (measured on the live site). Every amount label follows the
  treasury's token
- **Added (off-ramp)** — *Settings → Withdraw to your bank*: unspent USDC leaves the treasury
  and arrives at an IBAN as TRY, through the same anchor. The rate and the anchor's
  instructions are taken **before** the treasury releases anything; the owner signs once
  (`admin_withdraw` into the funding account); the IBAN is checksum-verified (ISO 13616)
- **Added (ledger)** — payments an agent makes through `eunomia-mcp` appear in the owner's
  decision ledger, read from the treasury's own `paid` events and matched to the activity
  log by tx hash — the owner sees what the agent did without having been there
- **Added (setup)** — "Connect an agent now" works: a treasury's address is the hash of
  (network, factory, salt), so the form settles it before the treasury exists and prints
  `eunomia-mcp init` with it — one signature creates the treasury *and* puts the agent on
  its Leash. The Agent page prints the same command for an existing treasury
- **Published** — `eunomia-mcp` **0.2.0 → 0.2.1** on npm. 0.2.1 names the `unit` of every
  amount ("USDC", "XLM"), read from the token contract's own `symbol()`; publish checks run
  on Windows (`cmp`/`cp` replaced by a node script)
- **Fixed** — starting funds of 0 never validated although the form promised "0 opens it
  empty" · the setup nudge rendered "Add funds" before the state loaded and turned into
  "Approve a payee" under the cursor · the smoke spec had been stale since the redesign
  (dead selector, unscoped button, an absolute balance expectation)
- **Tests** — `live.test.ts` (TRY in → USDC treasury → agent pays → stranger refused, on
  testnet), `try-funding.spec.ts`, `setup-agent.spec.ts` (runs the published package with
  the command read off the screen), `passkey-try.live.spec.ts` (production, virtual passkey:
  exactly one signature for setup, none for funding) · 378 web tests · 63 package tests
- **Docs** — README rewritten for the product as it stands (agent connection, anchor leg,
  current addresses, the ZK layer described by what it proves); architecture diagram redrawn;
  SECURITY.md brought to September; nine PRISM-era images removed; screenshots re-taken from
  a real run (`playwright.shots.config.ts`); the try-it guides (EN/TR), the demo script,
  SKILL.md and the roadmap rewritten for the current flow; the docs site gains *Connect your
  agent* and *The anchor leg*, current addresses, and a security page that lists what is
  still open instead of claiming everything is closed. README's policy-gate listing corrected
  against the contract (it named error codes that do not exist)
- **Fixed (testnet data)** — the app's sample vendor could not receive the anchor's USDC (no
  trustline), so "use the sample vendor" led a USDC treasury into a failed payment; trustline
  added

## [0.8.0] — 2026-09-16 → 09-17 · One-signature setup + the control-room dashboard

- **Added (contract)** — `treasury_factory`: deploy + policy + payees + Leash + funding +
  registry under **one owner signature**, atomically — replacing a five-transaction setup.
  The factory keeps no authority over what it creates
- **Added (web)** — sign in with an existing passkey (a return visit no longer mints a new
  wallet) · the dashboard rebuilt as a **ledger of what the rules did**: one dark panel for
  the latest verdict, the decision ledger, a rolling-24h meter, Leash, rules; phone layout
  keeps time · verdict · what. Design language in `web/docs/design/design-dna.md`
- **Fixed** — the Supabase `activity.action` constraint had been silently dropping the
  Leash-era verbs since the first agent week; migration `0005` + a guard test · wallet
  balance read until the faucet lands; setup never blocks on a displayed balance

## [0.7.0] — 2026-09-14 → 09-15 · `eunomia-mcp`: any MCP agent on a Leash

- **Added** — `packages/mcp`: stdio MCP server + TypeScript SDK + CLI (`init`, `status`,
  `pay`, `config`). The agent generates its own key; the owner authorises only the public
  half from the Agent page. Tools: `check_budget` (with pre-flight refusal reasons in the
  contract's own codes), `list_allowed_payees` (rebuilt from contract events, each address
  re-verified on-chain), `check_payee`, `pay` (address + amount, or an **x402** payment
  requirement), `request_exception` / `check_exception` — serverless: a request is a data
  entry on the agent's own account that the owner's dashboard reads and resolves with an
  on-chain action
- **Proven on testnet** — first autonomous payment and first on-chain recorded refusal,
  hashes in [`DEPLOYMENT.md`](DEPLOYMENT.md)

## [0.6.0] — 2026-08-05 → 08-12 · Third audit round, proofs bound to chain state, x402 v2

- **Security** — full-scope review (contracts, data layer, web, CI/CD, supply chain, git
  history); no path found to drain a treasury. Fixed: the rolling window freed spend after
  23h (25 buckets now), a replayable proof under `periodId + r` (canonical signals only),
  escrows bypassing the window, a test-signer bypass reachable in a build, Playwright traces
  leaking the funded test key from a public repo, unpinned Actions. Status of every finding
  in [`SECURITY.md`](SECURITY.md)
- **Changed (ZK)** — the attestation is **bound to the treasury**: the verifier is
  multi-tenant, holds no policy, and re-reads limits, payee root and the period total from
  the treasury named in the call; the circuit forces the batch to equal that total; only the
  admin attests, periods are closed and strictly advancing. Widened to a 16-payment batch
- **Changed (x402)** — requirements aligned with the v2 Stellar `exact` scheme; a real 402
  handshake with the bounded gate as client policy; interop proven with a funded agent
- **Changed** — the PRISM → Eunomia rename finished across docs, packages and tests; docs
  site gains search, edit links and a way back to the app; faucet allocations capped per day

## [0.5.0] — 2026-07-08 → 08-04 · The app shell, passkeys, and a new name

- **Added (app)** — the per-user product became an application: hash router, sidebar +
  mobile tabs, treasury switcher, Overview · Payments · Agent · Activity · Settings pages, a
  toast system, a durable activity ledger (Supabase history + Realtime merged with chain
  events) that survives the RPC retention window, anomaly notice, customer-language pass
- **Added (passkeys)** — sign up with Face ID / fingerprint / PIN: a WebAuthn passkey
  controls a Stellar smart wallet that deploys and owns the treasury. A fail-closed **relay**
  sponsors fees (admission by contract address or treasury wasm hash, host function decoded
  server-side) and a capped **faucet** gives smart wallets their first XLM; a `TxExecutor`
  seam keeps the wallet path exactly as it was
- **Changed (brand)** — PRISM became **Eunomia**: mark, Kalnia wordmark, cream/ink/green
  identity, redesigned landing, eunomia.finance
- **Added** — VitePress docs site at `/docs` · wallets offered by what works on the device
  in front of you (WalletConnect first on mobile, Stellar-speaking wallets only) · the
  architecture diagram
- **Fixed** — verifier rejects policy anchors wider than the circuit's comparator widths ·
  E2E wallets kept out of the registry and the user-count evidence · iOS zoom on form fields

## [0.4.1] — 2026-07-07 · Fresh-eyes review wave (treasury v3.1 + UX hardening)

A four-track independent review (contracts, web libs, UX flow, cross-consistency)
before the user-acquisition push; every confirmed finding fixed the same day.

- **Fixed (contract v3.1)** — `admin_cancel_escrow`: the owner can unilaterally unwind an
  open escrow (a compromised agent could previously tie up the whole treasury in escrows
  only it could refund) · escrow deadlines validated (`#12 InvalidDeadline`) · escrow
  entries get TTL extended past their deadline (archived-entry / stranded-`Locked` risk) ·
  whitelist + reputation-gate mutations now emit events (`payee_add`/`payee_rm`/`rep_gate`)
  · 48 tests
- **Fixed (web)** — selected wallet module persisted across reloads (a reconnected
  xBull/Lobstr/WalletConnect session no longer signs through Freighter) · `agentPay` stops
  labeling permanent failures as retryable (+ `TRY_AGAIN_LATER` now retried) · session
  start signs first, friendbot-funds after (declines no longer burn rate-limited friendbot
  calls) · corrupted session keys get a guided message · registry recovery StrKey-filters
  ids · per-action busy states (buttons show progress; no more frozen-app feel) · stale
  wallet state fully reset on account switch · persistent "back up your ID" hint (was a
  transient status message the next action erased) · XLM/USDC expectation set before
  deploy + two-approval flow explained upfront · `PayResult`/`PrismState`/`errText`
  single-sourced · `prism.ts` finally under test (92 web tests)
- **Docs** — circuit test count 6/6 · dated milestone counts in DEPLOYMENT · TRY-IT
  (EN/TR) covers agent sessions + owner controls · per-package READMEs
  (treasury-client/registry-client/prover) · prover on stellar-sdk v14 · SECURITY gains
  the review-wave findings table

## [0.4.0] — 2026-07-07 · M2 agent infrastructure (treasury v3 + registry)

The gap between "a human signs every payment" and "an agent spends autonomously,
safely" — closed ([design spec](docs/superpowers/specs/2026-07-07-prism-m2-design.md)).

- **Added (contract v3)** — agent **sessions**: time-bound, spend-capped, instantly
  revocable credentials that are the *only* spender while active (single-spender rule) ·
  lifecycle: `set_paused` (exit paths never lock), `admin_withdraw` (free balance,
  window-exempt), `set_limits` (validated, immediate), `set_agent` rotation ·
  **rolling 24h window** replaces the fixed UTC day (hourly buckets; audit finding C2
  closed with an on-chain-provable boundary test) · constructor limit validation (C5) ·
  new errors `#9 Paused`, `#10 ExceedsSessionLimit`, `#11 InvalidLimits` · 45 tests
- **Added (registry)** — permissionless `treasury_registry` contract (owner → treasuries)
  + best-effort registration on deploy + cross-device recovery in the Workspace
- **Added (app)** — Controls (pause/resume, withdraw, limit updates) · Agent session
  section with zero-popup **Run autonomous task** (browser session key signs; wallet
  popups only to start/revoke) · legacy-treasury detection (pre-M2 treasuries keep
  working, new sections hide) · friendly messages for #9–#11
- **Changed** — `day_spent()` now reports the rolling 24h window (UI label "Last 24h");
  the `DaySpent` calendar-day key is gone from v3; per-user deploys instantiate the v3
  wasm — earlier treasuries stay on their original immutable code
- **Decided** — the contract remains **non-upgradeable by design**: the exit is
  pause + withdraw + redeploy, not "trust the admin"

## [0.3.2] — 2026-07-06 · Hardening wave

- **Fixed (contract)** — `pay()` can no longer spend escrow-locked funds (free-balance
  invariant, `#6`); +10 hardening tests (auth-negatives, escrow lifecycle edges)
- **Fixed (web)** — head-based event paging (newest events never dropped; ~1 RPC per
  refresh) · multi-treasury localStorage schema (second deploy no longer overwrites the
  first id) · per-treasury monitor counters · friendly contract-error messages (#1..#8)
  from a single map · generated client regenerated from the v2.1 wasm (escrow +
  reputation callable; single-source `npm run generate` + CI byte-sync guard)
- **Docs** — stale claims synced (feedback → Google Form, test counts, DEMO wording);
  orphan in-app feedback modal removed

## [0.3.1] — 2026-07-02 · Onboarding & UX hardening

First-real-users wave: everything a cold wallet hits in its first five minutes.

- **Added** — testnet funding gate (friendbot one-click for empty wallets) · treasury-ID
  copy + save hint + contract-id validation · sample-vendor payee fill + spend prefill ·
  global wallet chip in a redesigned nav (connect / copy / disconnect, shared across
  landing and app) · hash routing (refresh keeps the current view) · Turkish quickstart
  ([`docs/TRY-IT-TR.md`](docs/TRY-IT-TR.md)) · [`ROADMAP.md`](ROADMAP.md) · [`SECURITY.md`](SECURITY.md)
- **Fixed** — activity feed now watches the connected user's own treasury and pages
  `getEvents` to the ledger head (day-wide windows span multiple RPC pages) · wallet view
  hydrates the shared connection · deploy/fund/whitelist/pay errors surface in human
  language · mobile nav no longer hides all links · fixed-width spend bars
- **Docs** — README refocused on the product (Level 1-3 requirement-proof sections removed,
  per-user product screenshots added) · honest testnet-USDC/XLM scope

## [0.3.0] — 2026-07-01 · Per-user product (Level 4)

From spectator demo to a product you can use with your own wallet.

- **Added** — connect any Stellar wallet → deploy **your own** bounded treasury
  (non-custodial, native XLM) → fund → whitelist payees → spend; policy violations rejected
  on-chain · analytics & monitoring (payments, totals, violations, errors from on-chain
  events) · in-app feedback (Supabase, insert-only RLS) · on-chain activity logging
  (proof-of-usage backbone)

## [0.2.0] — 2026-06-18 → 06-23 · Confidential ZK + open-economy trust layer

Built during Stellar Hacks: Real-World ZK; submitted to DoraHacks.

- **Added (ZK)** — Circom/BN254 compliance circuit (per-task range + daily-sum bounds +
  Poseidon commitments + Merkle whitelist membership) · Groth16 trusted setup (Hermez ptau) ·
  **on-chain BN254 verifier** with anchored-policy binding + replay guard, live on testnet
  with a replay-rejected proof · CSPRNG commitment salts
- **Added (trust)** — reputation-gated payees (whitelist OR earned ERC-8004-style trust) ·
  outcome-bound escrow (lock → release / refund) · bounded x402 buyer (policy gate before
  settle, live on-chain settle) · Treasury v2 on testnet
- **Added (app)** — multi-wallet support via StellarWalletsKit · real-time on-chain event
  feed · Vitest suites + 3-job CI (contracts / web / packages)

## [0.1.0] — 2026-06-03 · Bounded agent treasury (IBW 2026)

🏆 2nd place, AGENTIC category — Stellar Build On Hackathon (IBW 2026, Istanbul).

- **Added** — Soroban bounded treasury: payee whitelist · per-task limit · daily limit,
  enforced on-chain with per-task accounting (checks-effects-interactions, atomic
  constructor init) · autonomous-agent demo dashboard (prompt-injection rejected on-chain) ·
  muxed-account funding rail (zero-cost sub-address attribution) · spectral landing + pitch
  deck · build-time guard refusing the demo key off-testnet

[0.3.1]: https://github.com/eunomia-finance/eunomia/commits/main
[0.3.0]: https://github.com/eunomia-finance/eunomia/commits/main
[0.2.0]: https://github.com/eunomia-finance/eunomia/commits/main
[0.1.0]: https://github.com/eunomia-finance/eunomia/commits/main
