# Instawards evidence — Eunomia, second Statement of Work (mainnet beta)

> Completed 29 November 2026. Everything below is live and can be checked without a wallet.
> The three screen recordings are in one folder:
> [recordings](https://drive.google.com/drive/folders/1NSa74KFBCOT7miQKapk9Sh5mMlcDe-4S).

Evidence for the second Instawards Statement of Work ("Mainnet beta"), laid out in the order of
the SOW's section 6.1. Every transaction is on **Stellar mainnet** and opens on stellar.expert.
The first SOW's evidence (testnet) stays in [`EVIDENCE.md`](EVIDENCE.md).

---

## Deliverable 1 — Mainnet beta

> *Planned evidence: mainnet contract IDs + stellar.expert links + repo release + live URL — v4
> contracts with the new limits (tests in CI); a tx where the contract refuses a payment above a
> per-payee or monthly cap; eunomia.finance served from Cloudflare; the indexer's weekly numbers
> for mainnet.*

| Evidence | Link |
| --- | --- |
| Treasury factory v4.1 (mainnet) | [`CBO5F4MR…FUPEB`](https://stellar.expert/explorer/public/contract/CBO5F4MRST2BH4W3SSXSQXKFBTK5Y5AWNTVDH47KO65MXJTBTYSFUPEB) — creates only XLM or USDC treasuries; deposit cap 500 XLM / 100 USDC per treasury while the contracts are unaudited |
| Treasury registry (mainnet) | [`CCQQBCR5…ZTNXB`](https://stellar.expert/explorer/public/contract/CCQQBCR55OZKAGHNIWOOX265XTYITLOAXITLTPJTZNYEOJYT2QDZTNXB) |
| The new v4 limits, in the contract | per-payee monthly cap (`set_payee_cap`, refusal `#14 ExceedsPayeeCap`) · calendar-month budget (`set_monthly_limit`, `#15 ExceedsMonthlyLimit`) · deposit cap (`#16 ExceedsDepositCap`) — [`contracts/treasury/src/lib.rs`](https://github.com/eunomia-finance/eunomia/blob/main/contracts/treasury/src/lib.rs) |
| Tests in CI | [CI runs](https://github.com/eunomia-finance/eunomia/actions/workflows/ci.yml) — contracts, web app, `eunomia-mcp` |
| **A payment refused above a per-payee cap, on mainnet** | [`4e222114…`](https://stellar.expert/explorer/public/tx/4e2221140ded4165694c0b5d38f71307d89ea85dfd752e0b4743cd058e2b5879) — a failed transaction (ledger 65631998, 23 November 2026): the agent asked the treasury for 0.2 USDC to an address the owner had capped at 0.35 USDC per month, with 0.3 already paid; the contract refused with `#14 ExceedsPayeeCap`. The cap itself was set in [`8a4d06ed…`](https://stellar.expert/explorer/public/tx/8a4d06ed587effa71fbbd7c16032f8bfd2d00a606844c706796f9273e95ed980). |
| App + relay on Cloudflare | [eunomia.finance](https://eunomia.finance) — the app, docs, RPC proxy and fee-sponsoring relay run as one Cloudflare Worker with static assets, with a strict Content-Security-Policy ([`web/scripts/headers.mjs`](https://github.com/eunomia-finance/eunomia/blob/main/web/scripts/headers.mjs)). The SOW said "Pages + Functions"; Workers with static assets is the same role on Cloudflare's current platform, and lets the relay keep its daily fee budget in a Durable Object. |
| npm releases with provenance | [`eunomia-mcp` 0.3.0 to 0.3.6](https://www.npmjs.com/package/eunomia-mcp?activeTab=versions) — published from GitHub Actions with SLSA provenance ([workflow](https://github.com/eunomia-finance/eunomia/blob/main/.github/workflows/publish-mcp.yml)) |
| Usage indexer on mainnet | [`workers/chain-indexer`](https://github.com/eunomia-finance/eunomia/tree/main/workers/chain-indexer) — reads treasury events from mainnet every 15 minutes into `chain_weekly` (treasuries, agent payments, refusals, repeat treasuries). Week of 23 November 2026, as read on 29 November: **7** treasuries created, **15** Leash sessions started, **13** treasury payments, **7** treasuries that paid — every one that was opened. Repeat use: the agents of **4** treasuries paid on more than one day, three builders' and the team's (the second-day transactions are under *Builder beta* below); the same check on testnet in October found none |

## Deliverable 2 — Agents pay real services

> *Planned evidence: short screen recording + mainnet tx hashes — an agent in Claude finds a
> service in the catalog, pays it from its task float and returns the result; the funding and
> the payment as mainnet tx hashes; the leftover swept back. Result of the direct-settlement test
> documented either way.*

| Evidence | Link |
| --- | --- |
| New MCP tools | `find_services` (the ROZO MPP Router catalog, Stellar mainnet USDC) · `fund_float` · `call_service` (pays x402 / MPP from the float) · `float_status` · `sweep_float` — [`packages/mcp`](https://github.com/eunomia-finance/eunomia/tree/main/packages/mcp) |
| Screen recording: agent in Claude finds a service, pays, returns the result | [recording](https://drive.google.com/file/d/16fKxs5a5SEd8c5fhibSbwUJvSmLUfh_U/view) — recorded on 23 November 2026: a 79-second cut of the run whose transactions follow (the agent asks for a budget, is approved once, funds its float, reads a page, makes an image, and is refused above the payee cap) |
| The run's treasury (USDC; 2/day, 0.5/payment, agent capped at 0.3/month) | [`CBZHAQ2V…NYQWR`](https://stellar.expert/explorer/public/contract/CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR) — created [`72efda9d…`](https://stellar.expert/explorer/public/tx/72efda9dd78197b6e0b3f7496428dc5c20e4c4901e057d1204d1b0ac3ee1b90f), funded with 2 USDC [`99077aba…`](https://stellar.expert/explorer/public/tx/99077aba376d44bd31cc5a8725558f9da3090e7518d7f3322035086761f78919) |
| Owner approves the agent's task budget once (0.5 USDC, 1 hour, payees: the agent's float + the catalog's address) | [`37927bdc…`](https://stellar.expert/explorer/public/tx/37927bdccc881b1a4e3dc37271679ec363341d85c03065c623d56a2555d57931) |
| Treasury funds the task float → agent's own account | 0.2 USDC — [`ec30a2be…`](https://stellar.expert/explorer/public/tx/ec30a2bec11aca3af437e1043a8cf78bdc3a4734fab0b55360d093d922011fb7) |
| Agent pays the service from the float | 10 paid calls, 0.027 USDC in total (23 November 2026): three page reads through `firecrawl_scrape` (0.002 each, e.g. [`2901921f…`](https://stellar.expert/explorer/public/tx/2901921fcde7dcdfb37d918f407cc7d3683458552bb6c50696f734c913719f65)) and seven images through `fal_flux_schnell` (0.003 each, e.g. [`87b04173…`](https://stellar.expert/explorer/public/tx/87b0417366fc3629713e4d0aa68af5cdd7d87748d23138418c2966188e030e5c)). No prompt after the one approval. |
| Leftover swept back to the treasury | 0.173 USDC — [`58a140de…`](https://stellar.expert/explorer/public/tx/58a140de63a1c3aa284cbaea1bf8adf785b370784cb05af28ab22fcc0516279d) |
| Direct-settlement test, documented | [`docs/MPP-DIRECT-SETTLEMENT.md`](MPP-DIRECT-SETTLEMENT.md) — **no**: today's MPP and x402 Stellar servers accept only a `G…` payer signing a plain token `transfer`, so a contract treasury cannot be the payer. The bounded float ships instead. |

## Deliverable 3 — Agent-requested task budgets + a simpler app

> *Planned evidence: screen recording + npm release + live app — the agent asks for a task
> budget, the owner approves once in the redesigned app, the agent completes the task without
> further popups; `eunomia-mcp init` writes the client config (shown on a clean machine).*

| Evidence | Link |
| --- | --- |
| Agent asks for a task budget | `request_budget` MCP tool → a signed link the owner opens; one approval sets amount, duration and allowed payees on-chain (`set_task_budget`) |
| npm release | [`eunomia-mcp`](https://www.npmjs.com/package/eunomia-mcp) 0.3.6 — `init --client` writes the config of ten MCP clients (Claude Code and Desktop, Cursor, Codex and the ChatGPT desktop app, Gemini CLI, VS Code, Windsurf, opencode for local models, Kiro, Qwen Code) |
| The redesigned app, live | [eunomia.finance](https://eunomia.finance) — one way in (a wallet, or a passkey for someone who has none), one button that connects an agent, an Overview that shows what the rules did, English and Turkish throughout; a landing page that shows the rules as drawings; the docs in both languages ([English](https://eunomia.finance/docs/), [Türkçe](https://eunomia.finance/docs/tr/)) |
| Screen recording: ask → approve once in the redesigned app → task done without popups | [recording](https://drive.google.com/file/d/1JyoXF_z3YcHs34X3APIEru6vQ_61_gyD/view) — builder 5's session on 29 November 2026, recorded from an empty machine to the last transaction (7 minutes, in the redesigned app): the agent asks for a budget of 0.2 USDC for one hour and prints the link; the owner opens it and approves once — [`a7ca1aa2…`](https://stellar.expert/explorer/public/tx/a7ca1aa24a4754fe5cea86005f53e8c96ee621ccb143df57bc31bda34168a2b1), a single `set_task_budget` naming the agent's float and the catalog's address; the agent then funds its float, reads a page and returns the rest with no further prompt. The approval itself falls between two clips of the recording (the owner connects his wallet in the tab the link opens); its transaction is the one linked here |
| `eunomia-mcp init` writes the client config on a clean machine | [the same recording](https://drive.google.com/file/d/1JyoXF_z3YcHs34X3APIEru6vQ_61_gyD/view), from 1:31: `npx -y eunomia-mcp@0.3.6 init --treasury … --client claude-code` on a Mac that had never run it prints the agent's key and "Added to Claude Code"; the next session has the tools |

---

## Builder beta — mainnet treasuries opened by builders

Each row is a builder outside the team who opened a capped treasury on mainnet with their own
wallet, funded it, and had their own agent buy from the service catalog. Setup blockers the
sessions exposed are listed underneath.

| Builder | Treasury | Funded | First paid task | Services paid | Leftover returned |
| --- | --- | --- | --- | --- | --- |
| 1 (27 November 2026) | [`CBIFWNBN…SPDJ`](https://stellar.expert/explorer/public/contract/CBIFWNBNEXMOTSDI3XCFW2TZ6F7MNVNLOKCWWD4CBNVZKBTLE5B5SPDJ) — created [`41235127…`](https://stellar.expert/explorer/public/tx/41235127585d4ae6c4958bd045d7b5deb6c98e1a413729c7108c67798ed2e7ff) | 2 USDC — [`d2825816…`](https://stellar.expert/explorer/public/tx/d2825816537031a97cabcaa707738380d0549f411f9f5a1787a88cb5ff925f51) | Float of 0.3 USDC to the agent's own account — [`2c7bf20f…`](https://stellar.expert/explorer/public/tx/2c7bf20f0197b80ee44a4bf561796977329449094a0f445a4bd4244e78bfca43) | Three services, 0.006 USDC: Soroban transaction history (`mercury_txs_by_contract`, 0.001 — [`846ae6e7…`](https://stellar.expert/explorer/public/tx/846ae6e709ebf25fe2cda99c3dc1acb34e94e5c800d2be190d28a8e52be0b846)), a page read (`firecrawl_scrape`, 0.002 — [`e90e1ee1…`](https://stellar.expert/explorer/public/tx/e90e1ee14bb5cef4c17f0101d56eeb90589005696c978e56d6f669b311da02ad)), an image (`fal_flux_schnell`, 0.003 — [`8f74a2a9…`](https://stellar.expert/explorer/public/tx/8f74a2a9a832a7e57a5cba16351aa094685dfe7114c04c61f6da0d2118955ee6)) | 0.294 USDC — [`4381fcc0…`](https://stellar.expert/explorer/public/tx/4381fcc09b70dfd88abf4794bd2333ca1b4173e346ba9d5a373c287fa196fa67) |
| 2 (27 November 2026, [recorded session](https://drive.google.com/file/d/147KhzMMowDZbczB2nRcHhiqxLsNVOUYX/view)) | [`CD3D7ABH…EGGE`](https://stellar.expert/explorer/public/contract/CD3D7ABHDYLUPLLR3SDWX5VWSZZBNX4A2DFN2XJATMK4SKTEURFDEGGE) — created [`b84aab00…`](https://stellar.expert/explorer/public/tx/b84aab00854671fcd09de290146d047c4531c1531976174da52c16d624a79a6f) | 3 USDC — [`3b665dc1…`](https://stellar.expert/explorer/public/tx/3b665dc1ec4da4aac7b06518f600557a8e1561c76b8a8ac3c62eab374caec069) | Float of 0.1 USDC — [`f2488c86…`](https://stellar.expert/explorer/public/tx/f2488c86666ce0dcf06f0147b1fe93bd7dc4acefdccff2ec42bce3fe1409a71f) | Three paid calls, 0.007 USDC: two page reads (`firecrawl_scrape`, 0.002 each — [`7b2323c8…`](https://stellar.expert/explorer/public/tx/7b2323c8188507f65926f648e9494cd3a1d30c0bd2c64ed1e9ec2040d6087259), [`95c1e746…`](https://stellar.expert/explorer/public/tx/95c1e7469cefe8f486b85fdf29c93780d5ce9373a38d341ef072eebc0772f1cf)) and an image (`fal_flux_schnell`, 0.003 — [`8b3970ec…`](https://stellar.expert/explorer/public/tx/8b3970ec9337af37998dfe9806012ee1cf8bf8bdab11565b4b9edcae6620cb5a)) | 0.083 USDC on 28 November, after three more paid calls — [`cbbc49be…`](https://stellar.expert/explorer/public/tx/cbbc49be1e7b04b84a166c2ada11de46e18be3281381a232270fc80dd93cde94) |
| 3 (27 November 2026) | [`CDMCRUTU…43ZO`](https://stellar.expert/explorer/public/contract/CDMCRUTUKTX5F25H642SIBYGIW3F7JKYGPCDQP2XBTP3C3GF5B6243ZO) — created [`27f842b7…`](https://stellar.expert/explorer/public/tx/27f842b761f5e8015b0f08b40288fba06252ce72bdd683834a63d2ef089ad5e3) | 3 USDC — [`3a1a0a69…`](https://stellar.expert/explorer/public/tx/3a1a0a6935cecedd8bea442426886b9d1d1e381eafe2e50b0a0d95ed78b7ef98) | Float of 0.1 USDC — [`f125bf65…`](https://stellar.expert/explorer/public/tx/f125bf65c92cbc0964ba179e81a5a99c3a9fdf60e0fe3593f7433f6ab69d8c86) | A page read (`firecrawl_scrape`, 0.002 — [`374690f5…`](https://stellar.expert/explorer/public/tx/374690f5f3dd939875d97d071269dd19f9456b732aaf42b9885967a9cda6820c)) | 0.096 USDC on 28 November, after one more paid call — [`1101781a…`](https://stellar.expert/explorer/public/tx/1101781a115d3e446b684c3f94b6ffcbf954aebcbc86a5cd9ce4fb9cccb2e24c) (the first day's sweep was refused for its fee; see blockers) |
| 4 (28 November 2026) | [`CBGM4BKN…ICWT`](https://stellar.expert/explorer/public/contract/CBGM4BKNJ3PM7M32XACGFMMXI3PRZ5FEHZ6ECNOHYYCIXEKNEW2OICWT) — created [`ba6517b4…`](https://stellar.expert/explorer/public/tx/ba6517b4e0d843e70f145658954965a709743093ac97196863c8a656efd85776) | 3 USDC — [`9b740a28…`](https://stellar.expert/explorer/public/tx/9b740a282641b917d61e091b597bbdcbf328e29fd131271593ba93542b031a8c) | Float of 0.1 USDC — [`c0e1e706…`](https://stellar.expert/explorer/public/tx/c0e1e7061b329862eb0ce45d46be630ea6992f2e917b243be15593434d7dcc0b) | Two paid calls, 0.009 USDC, both settled to the catalog's address: 0.007 — [`ac4f0602…`](https://stellar.expert/explorer/public/tx/ac4f0602549b42b6d6c793bdd856d2ba9ff01610c4b9e8ea9c4b36dfd0d111ab), 0.002 — [`12036e3a…`](https://stellar.expert/explorer/public/tx/12036e3afea8f8f189c41e02bc722e1821f432de732da79a87a2eaae32014115) | 0.091 USDC — [`72358a2a…`](https://stellar.expert/explorer/public/tx/72358a2aeee8e1f3b3b91371579513811daaf0665c2621c435c39c2f7efc4eca) |
| 5 (29 November 2026, [recorded from an empty machine](https://drive.google.com/file/d/1JyoXF_z3YcHs34X3APIEru6vQ_61_gyD/view)) | [`CA6YSGXK…V6UB`](https://stellar.expert/explorer/public/contract/CA6YSGXKCCOFWEP6I5B6E5HZFQU3XWEKZZJJUC5HOKFEITL3JYREV6UB) — created [`0fcaee38…`](https://stellar.expert/explorer/public/tx/0fcaee389217aad61ef356591e6a12f778349743b2cfc369495ab516c7bc72b4) | 3 USDC — [`7800790d…`](https://stellar.expert/explorer/public/tx/7800790d5efbb9dcc1668d25f9e81ea50727ebc247385d53dc483351712841c6) | Float of 0.1 USDC, inside a task budget the agent asked for and the owner approved once ([`a7ca1aa2…`](https://stellar.expert/explorer/public/tx/a7ca1aa24a4754fe5cea86005f53e8c96ee621ccb143df57bc31bda34168a2b1)) — [`f4a18b2c…`](https://stellar.expert/explorer/public/tx/f4a18b2cff6634ce1f018311f43557de105408698ea396f2b6e68f10a30e3d30) | A page read (`firecrawl_scrape`, 0.002 — [`2d092f4e…`](https://stellar.expert/explorer/public/tx/2d092f4e859e381a6e9513c43ff354c99515310001361a3838e8ceed347b81fe)) | 0.098 USDC — [`52392e53…`](https://stellar.expert/explorer/public/tx/52392e53d12d519b902e19fe322ba4613a5af01b0db3cbcde97ad8f4f831c091) |

Builders 2 and 3 connected their agents with the one-button flow that came out of builder 1's
session: the account, the three payee approvals and the Leash were five signatures in forty
seconds (builder 2: [`b60ef852…`](https://stellar.expert/explorer/public/tx/b60ef85244aeea82f8f352a41b087794f8a384d391689437c173d06b4ec38745) to [`27cf4346…`](https://stellar.expert/explorer/public/tx/27cf4346737a6737d71fffc2305256a13760704d8ac86d717d05c824670ac951)), and each agent added its own USDC trustline on its first float.

Builder 4 went from a new wallet to a settled service payment in fifteen minutes (account
opened 18:20 UTC, first paid call 18:35) on the release that sets up ten clients, and is the
first builder whose agent was **refused by the contract on the ledger**: a payment of 6 USDC
against a per-payment limit of 5 failed with the contract's error #3, `ExceedsTaskLimit` —
[`a99e7252…`](https://stellar.expert/explorer/public/tx/a99e7252c3db537b5666a0b2fb91f28a52225c4e39c6af7610b49b7f28b4f292).
Nothing moved. The same session tried a route we had not bought through ourselves, a phone
call at 0.54 USDC: the agent took a float of 0.6 ([`8ad89116…`](https://stellar.expert/explorer/public/tx/8ad8911620ad68a2b4392bde1e67df052f5e54d0795f0ff9bb0d32c82a31e75d)),
the service did not complete the call, no payment settled, and the whole 0.6 went back to
the treasury a minute later ([`bd096864…`](https://stellar.expert/explorer/public/tx/bd0968647568a9d9ff383a3bb58040e0d13eca48b3d79363f833b5ed1f1d2152)).
Why the service declined is not known yet.

Builder 5 started with nothing — no Stellar wallet, no treasury, a Mac that had never run
`eunomia-mcp` — and recorded the whole way: wallet, treasury (3 USDC a day, 0.5 a payment),
deposit, `init`, **Connect agent**, then a task budget asked for by the agent and approved
once. From the treasury's creation to the swept float took twenty-seven minutes (22:02 to
22:29 UTC). A team member ran the same flow beside him on a treasury of his own
([`CAY5USBE…6BRD`](https://stellar.expert/explorer/public/contract/CAY5USBE54II6NMP6MFXQ4MCRUIINTC5J6AGDFVWYYCV6FDIL6RU6BRD));
it is not counted as a builder.

**Setup blockers found in these sessions**

| Blocker | Status |
| --- | --- |
| Claude Desktop on Windows showed no Eunomia tools after `init --client claude-desktop` ran without an error: the app keeps its config in a folder `init` did not write to, and rewrites the file when it closes. Two builders lost about two hours here | A repair script found and fixed the file on both machines ([`scripts/fix-claude-desktop.js`](../scripts/fix-claude-desktop.js)); `init` writes the packaged install's folder too from 0.3.5. Still open: `init` should refuse to write while Claude Desktop is running |
| A sweep was refused with `txInsufficientFee` and then dropped: the agent bid the 100-stroop minimum while mainnet was at 79% of capacity and contract calls cleared at 200 | Fixed in 0.3.5 — the agent bids up to 0.001 XLM and is charged what the ledger clears at. Checked on mainnet at the same 79% load: a sweep went through on the first try ([`f9f61dbe…`](https://stellar.expert/explorer/public/tx/f9f61dbeeeea622ea926e4b7f40d040686a25c83819c2b8895d7e0aaa11f01bd)) |
| The command was pasted into the Claude chat instead of a terminal; Node.js was not installed on one machine | Open — the Agent page should say "open PowerShell / Terminal" and check for Node |
| A builder connected an agent to a treasury that was still empty, and read the payee count as the balance | Open — the Agent page should say when the treasury holds nothing |
| Claude Code in auto mode blocks `fund_float` as a risky action until the user says they allow it | Not ours to remove; the agent says what to type |
| The app is English only, which slowed every Turkish-speaking builder | Fixed 28 November — the app is in Turkish and English, and the docs followed |
| A builder with a wallet pressed the small "I already made a treasury with a passkey — sign in" link on the entry screen and got "No treasury wallet belongs to that passkey" (builder 4) | Fixed the same day — the message now says what to press ("Connect wallet") by the words on the buttons, in the page's language; the recovery screens are in Turkish too. The link itself is unchanged |
| `pay --record-rejection` cannot put a "payee not on the list" refusal on the ledger (it needs a passing one-stroop payment to the same payee), and its message does not say which refusals can be recorded (builder 4) | Open — say it in the message and the docs: an approved payee, an amount over a limit |
| Seconds after a new account was funded, look-alike addresses (same first and last four characters as the funder's and as the agent's) sent it 0.0001 XLM — address poisoning aimed at anyone who copies an address from their history (builder 4) | Not ours to stop; the app shows full addresses where one is approved, and the guide should warn about it |
| No service could be paid after mainnet moved to protocol 30: the pinned Stellar SDK could not read the new ledger header, so the agent stopped before signing | Fixed the same day in `eunomia-mcp` 0.3.3 (SDK 16.4.1); the first paid call after the fix is builder 1's `846ae6e7…` |
| A request body the model sent as serialised JSON was refused by the service ("Request body must be a JSON object") | Fixed in 0.3.3 |
| Approving a task budget does not approve its payees: the builder approved the budget link and the agent still could not pay, until the two service addresses were added on the Payments page | Fixed the same day for the Leash path — **Connect agent** approves the payees in the same run of signatures. The budget-link card is unchanged |
| Moving to a new `eunomia-mcp` release has no path that keeps the agent's key: `init --force` makes a new key, which then needs XLM, a trustline and a new Leash | Fixed in 0.3.4 — `init` run again keeps the key |
| A fresh agent account needs XLM and a USDC trustline before it can hold a float; these are two separate manual steps | Fixed in 0.3.4 — **Connect agent** opens the account, the agent adds its own trustline |
| The agent's budget link opened in a new browser tab, and the new tab asked for the wallet again before it showed the request (builder 5) | Open — a session is kept per tab; the link should find the wallet that is already connected, or say why it is asking |

**Short interviews (asked right after the session)**

| Builder | Approve each payment, or once per task? | Are the daily and per-payment limits enough? | What would you really use it for? |
| --- | --- | --- | --- |
| 1 | Each payment | Enough as they are | Buying international flight tickets |
| 2 | Once per task — "the agent asks once and then carries on for a while without asking again" | Enough; may fall short for expensive items | Watching a product's price and buying when it drops to the right level |
| 3 | Neither: small amounts without asking, approval above a set amount or for a first payment to a new payee | A single cap is not enough — wants layers: per-transaction, time-based, frequency, and payee restrictions | Team agents with a monthly-capped treasury that top up API quota or server credit by themselves when it runs low |
| 4 | Once per task — "ask once at the start of the task and carry on" | Enough — "neither short nor too much, just what I needed" | E-commerce: an agent that follows a piece of clothing and completes the purchase inside the rules and the limit he set |

Four builders, three different answers on approval: one wants every payment, two want one
approval per task, one wants it to depend on the amount and on whether the payee is new. The
hypothesis that one approval per task is what owners want (H2) has the most votes and is
still not the only answer. Builder 5 was not interviewed.

Builder 4 was also asked about the refusal he had just watched land on the ledger: "Seeing
the payment refused raised my trust — the contract did what was promised and blocked it. I
would put more in the treasury." Asked where he got stuck, he pointed at the wallet picker.

**Second sessions.** All three of the first day's builders came back the next day
(28 November 2026), on their own machines, at the check-in the plan set out. Builder 1: a float of 0.1 USDC ([`69f30a83…`](https://stellar.expert/explorer/public/tx/69f30a832e284fb6c0dd7787b8b6ab9fbdabb42f26bb42ab0b9e7c8db1240696)),
two paid calls — 0.007 ([`892447d3…`](https://stellar.expert/explorer/public/tx/892447d36ebb4fcebd9a4655c342635dbca77de067e3130623042f6f3f95943f))
and 0.002 ([`699c5b45…`](https://stellar.expert/explorer/public/tx/699c5b4565d0e532f3363e99504154cafd810571ee1c1bf31952ba1cda31b336)) —
and 0.091 USDC back to the treasury ([`7d74b2e6…`](https://stellar.expert/explorer/public/tx/7d74b2e6607664ee7b010e04f5fbdee869b4bc17452b2d9688d4553649e21349)),
all inside two minutes and with no failed transaction. Builder 2, after moving to release
0.3.6 with `init` run again (the agent's key was kept, nothing was signed again): three paid
calls from the float left over from the day before — 0.004
([`00a2fc55…`](https://stellar.expert/explorer/public/tx/00a2fc559338222b7b114c3c58e6877b65c01ce02db79a3865ad15b700520d94)),
0.004 ([`edf80fa3…`](https://stellar.expert/explorer/public/tx/edf80fa3a4f4c2cac48f932958fc294787722f334cd3a0c3019469fa0e1f463c))
and 0.002 ([`f8e38d94…`](https://stellar.expert/explorer/public/tx/f8e38d94a5c1f49f4d3467834f6ac785f7ae174573fa3e5626bbc9bd16ba5039)) —
the remaining 0.083 USDC back to the treasury
([`cbbc49be…`](https://stellar.expert/explorer/public/tx/cbbc49be1e7b04b84a166c2ada11de46e18be3281381a232270fc80dd93cde94)),
and a second refusal on the ledger: 0.6 USDC against a per-payment limit of 0.5, error #3
`ExceedsTaskLimit` ([`6f7f1dc0…`](https://stellar.expert/explorer/public/tx/6f7f1dc0cad711361afa087aa7cf87262bedc9cd71ff1452914a126fbcd95797)).
Builder 3: a refusal on the ledger first — 0.6 USDC against 0.5, error #3
([`db8736bf…`](https://stellar.expert/explorer/public/tx/db8736bffae641063848edb19824fec77a298f6ecd4e80621e831787a1a24c05)) —
then a page read for 0.002
([`de5131ea…`](https://stellar.expert/explorer/public/tx/de5131ea3daabbf77da4ad396b716ad9a13b0d6d63161afcf6bbe3c86e14c22f))
and the 0.096 USDC that had been left in the agent's account since the first day back to
the treasury ([`1101781a…`](https://stellar.expert/explorer/public/tx/1101781a115d3e446b684c3f94b6ffcbf954aebcbc86a5cd9ce4fb9cccb2e24c)) —
the sweep that was refused for its fee on the first day went through on the first try.
Between the two, Claude Desktop had lost the server again: `init` for the new release was
run while the app was open, and the app rewrote its config when it closed. The repair script
put it back. Three builders' agents have now been refused by the contract on the ledger, and
no float is left outside a treasury.

## Security before real money

Before the first real-money runs a fifth review covered the contracts and everything off-chain;
the six off-chain findings were fixed and deployed on 17 November 2026 — see
[`SECURITY.md`](https://github.com/eunomia-finance/eunomia/blob/main/SECURITY.md) and
[`CHANGELOG.md`](https://github.com/eunomia-finance/eunomia/blob/main/CHANGELOG.md).

## Honest scope

- **Capped beta.** Deposits are capped per treasury (500 XLM / 100 USDC) because the contracts
  have had internal reviews, not an independent audit.
- **The float leaves the contract.** Sellers accept only a `G…` payer, so the agent spends from a
  small float in its own account; the contract bounds how much can reach it, and the rest is
  swept back.
- Out of scope, as the SOW says: audit, TRY ramp, Turkish bill pay, cross-chain.
