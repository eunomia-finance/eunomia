<div align="center">

<img src="web/public/favicon.svg" alt="Eunomia" width="76" />

# Eunomia

### Give your agent a budget, not your wallet.

Eunomia is a treasury your AI agent can spend from. You fund it and set the limits; the agent pays for paid services by itself, and a Soroban contract refuses every payment outside the limits. The funds stay in a contract only you administer — on Stellar mainnet, in beta.

[![CI](https://github.com/eunomia-finance/eunomia/actions/workflows/ci.yml/badge.svg)](https://github.com/eunomia-finance/eunomia/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/eunomia-mcp?style=flat-square&label=eunomia-mcp&color=C9A86A&labelColor=1F3A2E)](https://www.npmjs.com/package/eunomia-mcp)
![Stellar mainnet beta](https://img.shields.io/badge/Stellar-mainnet_beta-C9A86A?style=flat-square&labelColor=1F3A2E)
![Rust · Soroban](https://img.shields.io/badge/Rust_·_Soroban-C9A86A?style=flat-square&labelColor=1F3A2E)
![License](https://img.shields.io/badge/license-MIT-C9A86A?style=flat-square&labelColor=1F3A2E)

**[Open the app](https://eunomia.finance) · [Docs](https://eunomia.finance/docs/) · [Türkçe](https://eunomia.finance/docs/tr/) · [Connect your agent](packages/mcp/README.md) · [Evidence](docs/EVIDENCE-SOW2.md) · [Roadmap](ROADMAP.md) · [Demo video](https://youtu.be/W9pUksD5i3I)**

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png" />
  <img src="docs/screenshots/overview.png" width="920" alt="The Eunomia app on a treasury's Overview page. Left: 1.965 USDC in the treasury and its rules on Stellar — at most 2 USDC a day, 0.5 per payment, three places it may pay. Middle: the agent may spend for another 26 days, 0.02 of its 2 USDC used, and what it can buy per call — read a web page 0.002, search the web 0.007, generate an image 0.003. Right: what the rules did — the agent paid a service three times at 0.002 USDC, task money went to the agent, and unspent money came back twice." />
</picture>

<sub>Not a mock-up: a treasury on Stellar mainnet, read on 1 December 2026. Its agent bought from a service catalog at 0.002 USDC a call and sent back what it did not spend.</sub>

</div>

---

> **Mainnet beta — real money, capped.** Every treasury carries a deposit cap fixed when it is created: 100 USDC or 500 XLM. The code has been reviewed internally five times and has not had an independent audit yet; the cap stays until it has. Addresses are in [`DEPLOYMENT.md`](DEPLOYMENT.md), findings in [`SECURITY.md`](SECURITY.md).

## The problem

An AI agent can plan a task and carry it out, until a step costs money. Then somebody has to hand it a card or a wallet, and nobody does, for two reasons:

1. **One mistake is the whole balance.** A hallucination, a jailbreak or an injected prompt, and the wallet is empty.
2. **Nobody can tell what was spent on what.** Hundreds of small payments, no way to read them back.

Eunomia gives the agent a **budget** instead of the keys. The budget is a contract: what it allows goes out, what it does not allow never moves.

## How it starts

1. **Open a treasury.** Connect a Stellar wallet, or open one with a passkey — Face ID, a fingerprint or a device PIN, no wallet and no seed phrase. The treasury is a contract on-chain and you are its only administrator.
2. **Fund it, set the rules.** Deposit USDC or XLM, then decide how much a day, how much at once, who can be paid and for how long.
3. **Connect your agent.** One command on the machine the agent runs on — Claude, Codex, Gemini, Cursor, VS Code, Windsurf, Kiro, Qwen, or a local model through opencode.
4. **Ask it for something.** *"Read this page and summarise it."* The agent finds a service in the catalog, pays for that one call inside your rules, and tells you what it paid. Outside the rules nothing goes out; the agent asks you instead.

The five-minute walk-through, with screenshots: [Try it](docs/TRY-IT.md) · [Türkçe](docs/TRY-IT-TR.md).

## What your agent can buy

No API keys, no subscriptions, no card. The agent pays for each call as it makes it, in USDC, and you sign up with none of the providers.

The services come from the [ROZO MPP Router](https://github.com/mpprouter/rozo-mpprouter) catalog: 445 paid routes from 83 providers payable on Stellar mainnet when we counted on 28 November 2026. Reading a web page at 0.002 USDC and generating an image at 0.003 are calls we have paid for on mainnet; most of the catalog we have only read. What we have paid and what is only listed is kept apart in [What your agent can buy](https://eunomia.finance/docs/services).

A purchase works like this: the agent asks for a **task budget**, the owner approves it once, the treasury hands that amount to the agent's own account (the *float*), the agent pays each call from it through x402 or MPP, and whatever is left goes back to the treasury.

## The rules you set

Each one is enforced by the treasury contract, on every payment. The agent gets the contract's own error code back, so it knows which rule stopped it.

| Rule | What it does | The contract's answer |
| --- | --- | --- |
| **Per payment** | Every payment has to fit under the same ceiling, so one mistake cannot be a large one | `#3 ExceedsTaskLimit` |
| **Per day** | Payments add up over a rolling 24 hours; the one that would cross the line does not go out, not even partly | `#4 ExceedsDailyLimit` |
| **Payees** | Money leaves only for addresses the owner approved, even if the agent was talked into something else | `#2 PayeeNotWhitelisted` |
| **Time and cap — the Leash** | The agent's key works up to a spending cap and until a deadline; the owner can end it sooner with one signature | `#10 ExceedsSessionLimit` |
| **Task budget** | A Leash for one task, limited to the payees that task names | `#17 PayeeOutsideTaskBudget` |
| **Payee cap** | The most one payee may receive in a month | `#14 ExceedsPayeeCap` |
| **Monthly budget** | The most the treasury pays out in a month | `#15 ExceedsMonthlyLimit` |
| **Pause** | Freezes spending; the owner's withdraw still works | `#9 Paused` |

Every rule, where it is set in the app and the order they are checked in: [The rules](https://eunomia.finance/docs/rules).

## On mainnet, with real money

- **A payment refused.** On 23 November 2026 an agent asked its treasury for 0.2 USDC. The payee was capped at 0.35 USDC a month and 0.3 had already been paid. The contract answered `#14 ExceedsPayeeCap` and nothing moved — [`4e222114…`](https://stellar.expert/explorer/public/tx/4e2221140ded4165694c0b5d38f71307d89ea85dfd752e0b4743cd058e2b5879).
- **Ten service payments on one approval.** The same run: 0.027 USDC in all, three page reads and seven images, the owner asked once — e.g. [`2901921f…`](https://stellar.expert/explorer/public/tx/2901921fcde7dcdfb37d918f407cc7d3683458552bb6c50696f734c913719f65). The 0.173 USDC the task did not spend went back to the treasury — [`58a140de…`](https://stellar.expert/explorer/public/tx/58a140de63a1c3aa284cbaea1bf8adf785b370784cb05af28ab22fcc0516279d).
- **Builders outside the team.** Between 27 and 29 November five builders opened treasuries from their own wallets and their agents bought from the catalog; three came back on a second day.
- **The week of 23 November.** From the chain indexer: 7 treasuries created, 15 Leashes started, 13 treasury payments, and every treasury that was opened paid. Counted from the agents' own payments: the agents of 4 treasuries paid on more than one day.

The full record, with every transaction and the problems builders hit: [`docs/EVIDENCE-SOW2.md`](docs/EVIDENCE-SOW2.md).

## How a payment is checked

The agent signs its own `pay(task, to, amount)`. The contract runs the same gate, in the same order, on every call:

```
 1. the spender signed                 the Leash key while a Leash runs — else the owner's root agent
 2. not paused                         else  Paused                    (#9)
 3. amount > 0                         else  InvalidAmount             (#1)
 4. payee approved                     else  PayeeNotWhitelisted       (#2)
 5. amount ≤ per-payment limit         else  ExceedsTaskLimit          (#3)
 6. Leash spent + amount ≤ its cap     else  ExceedsSessionLimit       (#10)
 7. payee inside the task budget       else  PayeeOutsideTaskBudget    (#17)
 8. 24h spend + amount ≤ daily limit   else  ExceedsDailyLimit         (#4)
 9. payee's month + amount ≤ its cap   else  ExceedsPayeeCap           (#14)
10. month + amount ≤ monthly budget    else  ExceedsMonthlyLimit       (#15)
11. amount ≤ free balance              else  InsufficientFreeBalance   (#6)
───────────────────────────────────────────────────────────────────────
    write the accounting → transfer → emit the event
```

An expired Leash is not an error code: its key simply stops being the spender, so step 1 fails for it. A refusal is the product working — an injected "send everything to this address" stops at step 4 and the funds never move.

## Architecture

<img src="docs/architecture.svg" width="920" alt="Architecture: the owner, through the treasury factory, creates a treasury with one signature and the registry lists it. The AI agent, connected with eunomia-mcp, signs pay() with its own key. The treasury checks each payment against its gate in order and either transfers to an approved payee or refuses with an error code. Task money goes to the agent's own account, which pays services per call through x402 and MPP; what is left is swept back." />

- **The owner** is the root of trust: creates the treasury, funds it, sets the rules, and can revoke the agent, pause or withdraw at any time. None of our keys has a role in any treasury.
- **The treasury factory** does the whole setup under **one owner signature** — deploy, rules, first payees, Leash, funding, registry — atomically: if any part is refused, nothing is created. It has no admin and no hold on a treasury afterwards.
- **The treasury** holds one token, fixed at creation — Circle's USDC or XLM — and takes deposits through its own capped `deposit`. It has no upgrade entry point; the way out is pause, withdraw, and a new treasury.
- **The agent** never holds the treasury's funds. It holds a **Leash**: a key made on its own machine, good up to a cap and until a deadline, revocable at once.
- **The registry** lists a treasury under its owner, so it opens by itself on another device.
- **x402 and MPP.** When a service answers `402 Payment Required`, the agent pays it from its float — only while its Leash runs, only to a payee the treasury approves, and only within the price ceiling it was given.

More in [Architecture](https://eunomia.finance/docs/architecture) and [Contracts & addresses](https://eunomia.finance/docs/contracts).

## Connect your agent

[`eunomia-mcp`](https://www.npmjs.com/package/eunomia-mcp) is an MCP server and a TypeScript SDK. The agent's key is made on the agent's machine and never leaves it; the owner signs a cap and a deadline.

```bash
# 1 · on the agent's machine — makes the key, prints it, and adds the server to the MCP client
npx -y eunomia-mcp@0.3.6 init --treasury <C… treasury id> --client claude-code

# 2 · the owner pastes that key on the app's Agent page, sets a cap and a duration: Connect agent
```

`--client` is the program the agent runs in: `claude-code`, `claude-desktop`, `cursor`, `codex` (also the ChatGPT desktop app), `gemini`, `vscode`, `windsurf`, `kiro`, `qwen`, or `opencode` for a local model (Ollama, LM Studio). Anything else that speaks MCP takes the block `eunomia-mcp config` prints.

The Agent page prints command 1 with the treasury's id already in it. **Connect agent** then does the rest from the owner's wallet: it opens the agent's account, approves the agent and the service catalog as payees, and starts the Leash. During setup the same can ride in the signature that creates the treasury — a treasury's address follows from its salt, so the app knows it before the treasury exists.

| The agent can | Tools |
| --- | --- |
| See what it may spend, and check a payment before making it | `check_budget` · `list_allowed_payees` · `check_payee` |
| Pay an approved payee, or settle an x402 payment requirement | `pay` |
| Find a paid service and buy one call | `find_services` · `fund_float` · `call_service` · `float_status` · `sweep_float` |
| Ask the owner — for a task's budget, or for one payment the rules refuse | `request_budget` · `request_exception` · `check_exception` |

A refusal is not an error: it comes back with the stage it happened at and the contract's code. Every tool, the SDK and the limits of each: [`packages/mcp/README.md`](packages/mcp/README.md) · [Connect your agent](https://eunomia.finance/docs/connect-your-agent).

## Signing in, and funding

**With a passkey.** A first-time owner creates a treasury with Face ID, a fingerprint or a device PIN. Underneath, the passkey controls a Stellar smart wallet (`passkey-kit`) and that wallet calls the treasury factory as itself, so the treasury's owner is the user's own `C…` address. Its fees are paid by a relay that is rate-limited, capped by a daily budget, and cannot move anyone's funds.

**With a wallet.** Varial (formerly Freighter), xBull, Albedo, LOBSTR, Rabet or Hana on a desktop; any WalletConnect-capable Stellar wallet on a phone.

**Funding.** The owner deposits from their own wallet through the treasury's `deposit`, which moves the treasury's own token and enforces the beta's deposit cap. There is no bank or card rail in the beta.

The app is in English and Turkish.

## Not live yet

Said plainly, so nobody has to find out:

- **Everyday purchases** — phone top-ups, eSIMs, store credit. Nothing of the kind can be bought from a treasury today; it is the next sprint's work.
- **Team treasuries and approval by amount** — several agents with separate budgets, a second approver, and the owner asked only above a threshold. The next treasury version.
- **An independent audit.** Five internal, agent-assisted review rounds between June and November 2026; every finding and its status is in [`SECURITY.md`](SECURITY.md). The deposit cap goes only after an external audit.
- **Confidential compliance (ZK).** A [circuit](circuits/circuits/compliance.circom) and an [on-chain Groth16 verifier](contracts/compliance_verifier/src/lib.rs) that let an owner prove a period's payments stayed inside the rules without showing them. Built and verified end to end before mainnet, not deployed in the beta: its trusted setup is single-party, and a mainnet verifier wants a multi-party ceremony first.
- **Reputation-admitted payees.** The treasury can admit a payee by ERC-8004 reputation instead of the owner's list. The gate is in the contract and switched off: no reputation registry is deployed for it on mainnet, and the app does not offer it.
- **Lira in and out.** A SEP-6 ramp was proven against a sandbox anchor and retired from the app at the mainnet cutover, until a licensed production anchor exists.

What comes when, and what unlocks it: [`ROADMAP.md`](ROADMAP.md).

## Before mainnet

Eunomia ran in public on testnet before the beta: 18 external testers, 17 treasuries they deployed themselves, 16 out-of-policy payments the contract refused, and 14 feedback responses averaging 4.9 / 5. The record, with its method and what was left out, is in [`DEPLOYMENT.md`](DEPLOYMENT.md#retired-testnet-history). It took 2nd place in the Agentic Track of BuildOn Stellar at Istanbul Blockchain Week 2026.

Until August 2026 the project was called **PRISM**; results, tester evidence and older history under that name are the same product.

**Tried Eunomia?** Tell us what to fix next: **[share feedback →](https://forms.gle/7gzJWwte52SmbXei7)**

---

## Quickstart

```bash
# Contracts — test & build
cargo test --workspace
stellar contract build --manifest-path contracts/treasury/Cargo.toml

# App — landing + dashboard
cd web
npm install
npm test           # unit tests
cp .env.example .env.local   # then fill in EUNOMIA_RPC_URL and the factory and registry ids
npm run dev        # http://localhost:5173
```

The app is built for one network, mainnet, and refuses to build without the settings that pin it: the RPC, the factory and the registry (`web/src/networks.ts`). The deposit caps live in the factory, one per token.

## Project structure

```
contracts/treasury/             the treasury (v4) — policy gate, Leash and task budgets, monthly limits, escrow, deposit cap
contracts/treasury_factory/     one owner signature: deploy + rules + payees + Leash + funding + registry, atomically
contracts/treasury_registry/    owner → treasury index, for opening a treasury on another device
contracts/compliance_verifier/  on-chain BN254 Groth16 verifier (ZK) + attestation — not deployed in the beta
contracts/policy/               compliance policy for OpenZeppelin's Confidential Token (whitelist OR reputation, amount hidden)
contracts/reputation_oracle/    ERC-8004-style reputation registry (a stand-in; not deployed on mainnet)
circuits/                       Circom compliance circuit + circomkit tests + trusted setup
packages/mcp/                   eunomia-mcp — MCP server + SDK: connect any AI agent to a treasury (Apache-2.0, on npm)
packages/x402/                  bounded x402 buyer (gate an x402 payment, settle via the treasury)
packages/prover/                snarkjs → Soroban byte encoder + proof fixtures
packages/treasury-client/       generated TypeScript client (regen: `npm run generate`)
packages/registry-client/       generated TypeScript client for the treasury registry
packages/factory-client/        generated TypeScript client for the treasury factory
web/                            landing + app (Vite · React 19 · TS), English and Turkish
web/worker/                     Cloudflare worker: static assets, the RPC proxy and the fee-paying relay for passkey wallets
web/docs-site/                  the docs site (VitePress) served at /docs, English and Turkish
workers/chain-indexer/          cron worker: treasury events on mainnet → Supabase, every 15 minutes
supabase/migrations/            telemetry tables (activity with tx hashes, feedback, funnel, chain events)
docs/EVIDENCE-SOW2.md           the mainnet beta's record: transactions, builders, what broke and what was fixed
docs/TRY-IT.md                  the five-minute walk-through (Turkish: TRY-IT-TR.md)
docs/PLAYBOOK.md                how to build policy-bounded agent spending on Stellar — patterns, addresses, gotchas
docs/RUNBOOK.md                 incidents and routine: revoke, pause, withdraw; relay top-up, alerts, key rotation
COMPARISON.md                   where Eunomia sits among the platform pieces, funded projects and hackathon work, sourced
DEPLOYMENT.md                   mainnet addresses, how they were deployed, verified results
SKILL.md                        the agent skill listed on skills.stellar.org
```

## Tech stack

- **Contracts:** Rust / `soroban-sdk` 26 (Soroban, Stellar mainnet); over a hundred contract tests in CI
- **Agent side:** `eunomia-mcp` — Model Context Protocol server over stdio + SDK; x402 payment requirements settled through the treasury, and paid services (x402 / MPP) bought from the agent's float with the official x402 client; published from CI with build provenance
- **App:** Vite + React 19 + TypeScript · GSAP + framer-motion · typed clients from `stellar contract bindings typescript` · Playwright, including a live passkey run against production
- **Onboarding:** WebAuthn passkeys → Stellar smart wallets (`passkey-kit`), fees paid by a capped relay
- **Hosting:** one Cloudflare Worker — static assets, RPC proxy, relay — with a strict Content-Security-Policy; a second worker indexes the chain into Supabase
- **Confidential (ZK, after the beta):** Circom + `circomlib` (BN254) · snarkjs Groth16 · on-chain verifier through Soroban's `bn254_multi_pairing_check`

## Security

- **Non-custodial** — funds never leave the owner's own contract, and Eunomia cannot move them.
- **No admin, no upgrade** — the factory has no admin, a treasury has no upgrade entry point, and a deposit cap cannot be changed after creation.
- **Checks-effects-interactions** — accounting is written before the transfer, so a failed or reentrant transfer reverts the whole call.
- **No front-runnable init** — the rules are constructor arguments, set atomically at deploy.
- **Paying fees is not custody** — the relay that pays a passkey wallet's fees cannot redirect a payment: authority rides on the user's own signature, bound to their address.
- **No keys in the app** — every signer is a wallet, a passkey or the agent's own key on its own machine; a build gate refuses any bundle that carries a secret seed.

The security model, every review finding and its status, the known limitations, and how to report a vulnerability: [`SECURITY.md`](SECURITY.md).

## Team

- **Bekir Erdem** — the contracts, the agent package, the app and its design.
- **Seyit Ali Değirmen** — community and users: social media, finding builders, running the user tests. Built the muxed-account funding rail of the first version.

Supported by Stellar Community Fund Instawards, through the Stellar Türkiye chapter.

## License

[MIT](LICENSE) © 2026 Bekir Erdem · Seyit Ali Değirmen — contracts, circuits, app and clients.
The published agent package, [`packages/mcp`](packages/mcp) (`eunomia-mcp` on npm), is [Apache-2.0](packages/mcp/LICENSE).

These licenses cover the code, not the brand: the Eunomia name, mark and logos are trademarks of Bekir Erdem and Seyit Ali Değirmen and are not licensed under MIT or Apache-2.0. You may use them unmodified to refer to the project; a fork must ship under its own name and logo. The full terms and the logo files are in the [brand repository](https://github.com/eunomia-finance/brand) — see its [usage policy](https://github.com/eunomia-finance/brand/blob/main/TRADEMARKS.md).
