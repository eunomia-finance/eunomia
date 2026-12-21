# eunomia-mcp

Connect any MCP-capable AI agent to a [Eunomia](https://eunomia.finance) treasury on Stellar — Claude, Codex and the ChatGPT desktop app, Gemini CLI, Cursor, VS Code, Windsurf, or a local model run through opencode.

The agent gets a **scoped, revocable credential**. The treasury contract enforces the owner's budget **on-chain** — per-payment cap, rolling 24h limit, approved payees, a time-bound session cap — and refuses anything outside it. The agent never holds the funds and never sees the owner's key.

> Published on npm as [`eunomia-mcp`](https://www.npmjs.com/package/eunomia-mcp). The agent **finds and buys paid services** (the ROZO MPP Router catalog, any x402 seller) from a bounded float, **pays** treasury payees directly, reads every refusal as the **contract's own error code**, and **asks the owner for a task budget** or an exception. Stellar **mainnet** only, in beta: real funds, capped deposits.

## Connect your agent

**1. Create the agent's credential** (on the machine that runs the agent):

```bash
npx -y eunomia-mcp@0.3.6 init --treasury <C…treasury id>
```

The agent reads and submits through `https://eunomia.finance/api/rpc` unless `EUNOMIA_RPC_URL` names another Stellar mainnet RPC ([providers](https://developers.stellar.org/docs/data/apis/rpc/providers)) — set it if you would rather not depend on ours; the endpoint is rate-limited per address. `init` generates an Ed25519 key, stores it at `~/.eunomia/pubnet/<treasury>.json` (mode 0600) and prints the **agent public key**. The secret never leaves this machine.

The key pays its own transaction fees, so its account needs XLM before it can do anything: about 3 XLM (account reserve, the USDC trustline and fees). The dashboard's **Connect agent** button sends it from the owner's wallet; a passkey owner sends it from any wallet. Run `init` again later — a new release, another client — and it keeps the key (`--force` makes a new one).

**2. The treasury owner authorises that key** — Eunomia dashboard → your treasury → **Agent** → paste the public key, choose a spending cap and a duration → **Connect agent**. The owner's wallet signs, in a row, whatever the key still needs: its account, `add_payee` for the agent's own address and for the service catalog's settlement addresses, and one `set_session` for the Leash. The owner revokes it from the same page at any time (`revoke_session`), instantly.

**3. Add the server to your MCP client** — let `init` do it: add `--client <name>` to the command in step 1.

| `--client` | Sets up | How |
|---|---|---|
| `claude-code` | Claude Code | runs `claude mcp add` |
| `claude-desktop` | Claude Desktop | writes `claude_desktop_config.json` (and the packaged Windows install's own copy) |
| `cursor` | Cursor | writes `~/.cursor/mcp.json` |
| `codex` | Codex CLI, the Codex IDE extension and the ChatGPT desktop app (they share one config) | runs `codex mcp add` |
| `gemini` | Gemini CLI | writes `~/.gemini/settings.json` — the server connects only in a folder you have trusted (`gemini trust`) |
| `vscode` | VS Code with GitHub Copilot | writes the user `mcp.json` (the file **MCP: Open User Configuration** opens) |
| `windsurf` | Windsurf | writes `~/.codeium/windsurf/mcp_config.json` |
| `opencode` | [opencode](https://opencode.ai) — the usual way to run a **local or open-source model** (Ollama, LM Studio, …) as an agent | writes `~/.config/opencode/opencode.json` |
| `kiro` | Kiro | writes `~/.kiro/settings/mcp.json` |
| `qwen` | Qwen Code | writes `~/.qwen/settings.json` |

A config file is merged (other servers and settings stay), the old one is kept beside it as `.bak`, and on Windows the server is started through `cmd` so the client finds `npx`. A file `init` cannot read as plain JSON — one with comments in it — is left alone, and the entry is printed for you to paste. Then start the client again. Needs Node 20 or newer.

**Any other MCP client** — the server is plain MCP over stdio, so anything that speaks MCP can start it. `eunomia-mcp config --client <name>` prints the entry in that client's own notation: any name above, plus `zed`, `goose`, and `json` — the `mcpServers` notation Cline, LM Studio and the JetBrains assistants read. Without `--client`, `init` prints `json`.

**What does not work:** a client that only takes *remote* MCP servers — ChatGPT on the web, Open WebUI without the [`mcpo`](https://github.com/open-webui/mcpo) bridge. This server runs on the agent's machine on purpose: that is where the agent's key stays. Ollama itself is a model runner, not an MCP client; run the model through opencode (`--client opencode`) or another client from the list.

The manual steps below are for doing it by hand.

**Claude Desktop** (works on the free plan; no `claude mcp add`, that command is for Claude Code):

1. Open **Settings → Developer → Edit Config**. That opens `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\Claude\`).
2. Add the server under `mcpServers`. If the file already has `"mcpServers": {}`, replace that line; if it lists other servers, add `"eunomia"` next to them. Do not overwrite the rest of the file. Replace `<C…>` with your treasury id (56 characters, starts with C) — or copy the block `eunomia-mcp init` printed, which has it filled in.

   ```json
   "mcpServers": {
     "eunomia": {
       "command": "npx",
       "args": ["-y", "eunomia-mcp@0.3.6"],
       "env": { "EUNOMIA_TREASURY": "<C…>" }
     }
   }
   ```

   Keep the version in that line. The client runs it on every start, in the process that holds the agent's key: without a version, each start installs whatever was published last. `init --client` and `eunomia-mcp config` write the version of the release you ran them with; to upgrade, run them again with the new one.

3. **Quit Claude Desktop completely** (the menu's Quit, not just closing the window) and reopen it. The server only loads on a fresh start.
4. Under **Settings → Developer**, `eunomia` should show as running, and its tools appear in the chat's tool menu. If it shows an error, open its log from that screen.

If Claude Desktop cannot find `npx` (common when Node came from nvm), set `"command"` to the full path from `which npx` (macOS/Linux) or `where npx` (Windows).

**Claude Code:**

```bash
claude mcp add eunomia -e EUNOMIA_TREASURY=<C…> -- npx -y eunomia-mcp@0.3.6
```

**Codex** (`~/.codex/config.toml`, shared with the ChatGPT desktop app):

```toml
[mcp_servers.eunomia]
command = "npx"
args = ["-y", "eunomia-mcp@0.3.6"]

[mcp_servers.eunomia.env]
EUNOMIA_TREASURY = "<C…>"
```

**opencode** (`~/.config/opencode/opencode.json`) — the command and its arguments are one array, and the variables are `environment`:

```json
{ "mcp": { "eunomia": { "type": "local", "command": ["npx", "-y", "eunomia-mcp@0.3.6"],
    "environment": { "EUNOMIA_TREASURY": "<C…>" } } } }
```

**VS Code** (user `mcp.json`) uses `servers` and names the transport:

```json
{ "servers": { "eunomia": { "type": "stdio", "command": "npx", "args": ["-y", "eunomia-mcp@0.3.6"],
    "env": { "EUNOMIA_TREASURY": "<C…>" } } } }
```

Most others (Cursor, Gemini CLI, Windsurf, Kiro, Qwen Code, Cline, LM Studio, Antigravity, …) take the same `mcpServers` JSON shown above for Claude Desktop, in their own config file.

**4. Check it:** `eunomia-mcp status --treasury <C…>` prints what the agent may spend right now — `canSpend: true` with `session.isThisAgent: true` means the handshake worked.

## Tools

| Tool | Input | Returns |
|---|---|---|
| `check_budget` | `amount?` (e.g. `"2.5"`) | Per-payment cap, rolling 24h limit and remainder, free balance, the Leash session (agent, cap, spent, expiry, whether it is *this* agent), pause state, `canSpend`, `spendableNow`, human-readable `blockers`. With `amount`: a pre-flight `decision` carrying the **contract's own error codes** (`ExceedsTaskLimit`, `ExceedsDailyLimit`, `ExceedsSessionLimit`, …). |
| `list_allowed_payees` | — | Owner-approved payees, each **re-verified on-chain** with `is_payee`, plus the reputation gate if the owner set one, and a `coverage` block saying how the list was built. |
| `check_payee` | `address` | The exact on-chain answer to "will this treasury pay this address?". |
| `pay` | `to` + `amount` (+ `taskId?`), **or** `x402` (one element of a 402 response's `accepts[]`) | Signs `pay(task_id, to, amount)` with the Leash key and submits it. `paid: true` + `txHash` + explorer link, or `paid: false` with the `stage` the refusal came from (`preflight` / `simulation` / `onchain`) and `reasons[]` in the contract's codes. A refusal is not an error — it is the policy working. |
| `check_hold` | `holdId?` (+ `withdraw?`) | On a treasury whose owner asked to be asked, `pay` can answer `held`: recorded on chain, not sent, nothing charged. This says where that payment stands — `waiting`, `paid` (released, with its `txHash`), `declined`, `expired` (seven days passed) or `gone`. Without a `holdId` it lists this agent's waiting payments; `withdraw: true` takes a waiting request back. |
| `request_exception` | `to`, `amount` (+ `taskId?`) | Files a request the owner sees on the dashboard's Approvals page (see below); returns its `id`, the request `txHash`, the `reasons` and what the owner can do about each. Refuses to file when the payment is already inside policy. |
| `check_exception` | `id` (+ `close?`) | `approved` when the treasury would now accept that payment (then call `pay`), `pending` while it would still refuse, `closed` when the entry is gone. `close: true` removes the entry. |
| `find_services` | `query?`, `category?`, `verifiedOnly?`, `limit?` | Paid APIs from the ROZO MPP Router catalog (Stellar mainnet USDC): `url`, `method`, price, `payTo` and whether ROZO has paid through the route itself. Free. |
| `fund_float` | `amount` (+ `taskId?`) | Moves `amount` from the treasury to the agent's own account — an ordinary `pay()`, so every on-chain limit applies, including a monthly cap the owner sets on the agent's address. |
| `call_service` | `url`, `maxPrice` (+ `method?`, `body?`, `service?`) | One HTTP request to a host the operator allows; its `402` is paid from the float with the official x402 client — only while a Leash for this agent is running and the treasury is not paused, and only if the price is within `maxPrice`, the operator's per-call ceiling, the per-payment cap and the float, and `payTo` is a treasury-approved payee (inside the task budget when there is one). Returns the service's answer and the payment `txHash`; a refusal lists each payment option and why, with nothing signed. `paymentHandedOver` means a signed payment was given and no settlement came back: the service may still collect it until `collectableUntil`, and no second one is signed before then. |
| `sweep_float` | `amount?` | Sends the rest of the float back to the treasury. |
| `float_status` | `last?` | The float's balance and what `call_service` bought (service, price, payee, tx hash). |
| `request_budget` | `amount`, `hours`, `payees[]`, `task` | A link for the owner: their app shows the request and approves it with one signature (`set_task_budget`). The request is signed with the agent's key, so an edited link does not verify. |
| `find_items` | `country` (+ `query?`) | **Not in the published release yet.** Gift cards, phone top-ups and eSIMs from the seller's catalogue (Bitrefill), each with the `productId` the next tools take. Free; creates nothing. |
| `quote_item` | `productId`, `denomination` | What one item costs in full, with nothing created: the seller's listed price in USDC, the bridge's fee, the total that would leave the float, whether it needs a recipient, and the amount a budget should ask for. |
| `request_item_budget` | `productId`, `denomination` (+ `recipient?`, `hours?`) | A budget request link like `request_budget`'s, for one purchase: it names the agent's key and the bridge's Stellar address as payees, and carries the item, the seller's price, the bridge's fee and the total, signed, for the owner's app to show. |
| `buy_item` | `productId`, `denomination`, `maxTotal` (+ `recipient?`, `waitSeconds?`, `another?`) | Creates the seller's invoice and one bridge order for exactly that invoice, checks one against the other, and pays the bridge's Stellar address from the float with **one classic payment carrying the order's memo**. Refused, with nothing signed, outside the same rules as `call_service` plus `maxTotal` and the operator's per-purchase ceiling. `stage` says where the purchase stands; calling it again resumes the same purchase. |
| `check_purchase` | `purchaseId?`, `waitSeconds?` | Where a purchase is — `unpaid`, `submitted`, `paid`, `bridge_paid_in`, `bridge_paid_out`, `seller_confirmed`, `delivered`, `failed`, `expired` — and, once delivered, what the seller delivered (a code is the owner's; a top-up has nothing to hand over). Reads only. |

Every call reads the chain fresh. Amounts are decimal strings in the treasury's token, with raw stroops alongside where an agent would compute with them. Which token that is comes back as **`unit`** next to every amount (`"USDC"`, `"XLM"`) — read from the token contract's own `symbol()`, so it is right for whatever the treasury holds; `token` carries the contract id, which is what an x402 requirement is matched against. `unit` is `null` only when the chain could not be asked, and never blocks a payment.

### Refusals are coded, at every stage

`pay` never guesses. Blockers the chain cannot express (no credential, a Leash for another key, an expired one) are named before anything is signed. Then the contract itself runs in simulation and its `Error(Contract, #N)` becomes `{ code, name, detail }` — `3 ExceedsTaskLimit`, `2 PayeeNotWhitelisted`, `10 ExceedsSessionLimit`, … — with no fee spent. If state moves between simulation and apply (another spender, a revoke), the transaction lands as failed and the same code is read back out of its diagnostics, with the hash.

### Held is not refused

A team treasury (treasury v5) gives every agent a budget of its own, and its owner can ask to be asked: about a payment above an amount, or about a payee not approved yet. Such a payment is neither sent nor refused. `pay` answers `paid: false`, `stage: "held"` and a `holdId`; nothing left the treasury and no limit was charged. The owner — or a second approver the owner named, for a payee already approved — answers on the app's Approvals page, and `check_hold` reads the answer from the chain: `paid` with the transaction that released it, `declined`, or `expired` after seven days. Do not pay again while one waits: the released payment is the payment. An agent may have four waiting at a time, a treasury sixteen.

On such a treasury `check_budget` reports the agent's own budget, and the other agents' spending does not use it up; the treasury's daily and monthly limits are shared by all of them.

### x402

Stellar's x402 has one scheme, `exact`. Hand `pay` an `accepts[]` entry from a `402 Payment Required` response (or decode the `PAYMENT-REQUIRED` header with the SDK's `decodePaymentRequired`) and it is vetted — scheme, network, the treasury's asset — then settled through the treasury's on-chain `pay()` to `payTo`, under the same policy as any other payment. That suits a seller who only needs to be paid; a seller whose facilitator settles the payment itself (ROZO, most x402 APIs) is bought with `call_service` from the float, below.

### Buying services: the float

Stellar's x402 and MPP facilitators settle from a regular `G…` account only (stellar/stellar-mpp-sdk#90, x402-foundation/x402#3158), so a contract treasury cannot be the payer of a 402 itself. The agent pays from a **float** on its own account instead, and the float is bounded on every side: it is funded by the treasury's own `pay()` (all limits, plus a monthly payee cap on the agent's address), `call_service` signs only within the rules above, and `sweep_float` returns what the task did not use. Almost every ROZO route settles to one router address — approving it opens the catalog, and a cap on it is one bucket for all of it; narrower limits are per call (`maxPrice`) and per task (`request_budget`).

The agent's account needs ~3 XLM before the first `fund_float`. The USDC trustline it adds itself, the first time it funds a float (`eunomia-mcp trustline` does the same by hand).

### Buying real things: a seller on another chain

*In the repository, not in the published release yet.*

A gift card or a phone top-up is sold for USDC on Base; the treasury lives on Stellar. The agent still signs on Stellar only. `buy_item` creates the seller's invoice (Bitrefill, as a guest — no account), asks a bridge (ROZO's order API) for one order that delivers **exactly the invoice's amount to exactly the invoice's address**, and pays that order with one classic Stellar payment from the float, to the bridge's Stellar address, with the order's memo. The bridge pays the seller on Base; the seller delivers. The route was first walked on mainnet on 18 December 2026: 31 seconds from the Stellar payment to the code ([`docs/PURCHASE-TESTS.md`](../../docs/PURCHASE-TESTS.md)).

```
find_items → quote_item → request_item_budget → (owner approves) → fund_float → buy_item → check_purchase → sweep_float
```

What holds it to what the owner meant:

- **The float's rules, unchanged.** A Leash for this agent must be running and the treasury not paused; the bridge's Stellar address must be a payee the treasury approves, and one the task budget names when there is one; the total must fit the per-payment cap and the float.
- **Two more ceilings.** `maxTotal` on the call, and the operator's `EUNOMIA_MAX_PURCHASE` (default 10 USDC), which the model cannot raise.
- **The model never says where money goes or how much.** The address and amount come from the seller's invoice, go to the bridge unchanged, and the bridge's order is checked against the invoice field by field — chain, token, address, amount, the Stellar asset (Circle's USDC), a valid account to pay, a memo — before anything is signed. An order that differs is never paid.
- **No memo, no payment.** The bridge's Stellar address is shared; the memo is what makes a payment belong to an order.
- **Never twice.** The purchase is written to `<treasury>.orders.json` before each step that could cost money, and the payment's hash before it is sent. A second `buy_item` for the same item — the model retrying, a restarted server — resumes that purchase: it creates no second invoice or order, and signs nothing while an earlier payment's fate is unknown. For a day after an item was paid for, asking again answers with that purchase; `another: true` buys a second on purpose.
- **"Not sent" means not sent.** A fee bid the ledger refuses (`txInsufficientFee`) is raised and tried again, up to 0.1 XLM; refused at every bid, or for any other reason at submission, the answer is `not_sent` and the float is untouched. An answer that never came is `submitted` — unknown, not unpaid — until the ledger has it or the transaction's own sixty-second deadline has passed.
- **Two hosts, fixed.** The seller's and the bridge's, over HTTPS, no redirects. Neither is configurable.

The seller's listed price and its invoice differ by the exchange rate of the minute (the first purchase was listed at 0.51 and invoiced at 0.52), so `request_item_budget` asks for the total plus 3%, at least two cents. What is not spent goes back with `sweep_float`.

**What the operator sets, in the environment the server starts with:**

| Variable | |
|---|---|
| `ROZO_API_KEY`, `ROZO_APP_ID` | The bridge: register at partners.rozo.ai, create a **Wallet** app and an **Orders** key. `eunomia-mcp init` and `config` carry the app id into a client's entry but never the key — add it to the entry by hand. |
| `EUNOMIA_RECEIPT_EMAIL` | Where the seller sends its receipt. The code does not depend on it: it is read from the order. |
| `EUNOMIA_MAX_PURCHASE` | The most one purchase may come to, in USDC. Default 10. |

Without the bridge's key the five tools say what is missing; nothing else in the package needs it. The package registers its own guest client at the seller the first time it is needed and keeps it in `seller-guest.json`; that file and `<treasury>.orders.json` hold credentials (the order's access token opens the order, code included) and are written owner-only.

The item on the budget link (`purchaseRequestCodec.ts`): parameters `iv`, `is` (seller), `ip` (product id), `in` (name), `id` (denomination), `ic` (its currency), `ir` (recipient, empty for a code), `isp` (seller's price), `ibf` (bridge's fee), `it` (total) — amounts in stroops — and `isig`, the agent's signature over them and over the budget request's own signature, so a description cannot be moved to another request or edited. It verifies only beside a budget request that verifies.

### Task budgets

`request_budget` asks for an amount, a duration and the payees a task needs. The owner opens the link, sees exactly that and the agent's key, and signs `set_task_budget` once; the agent then pays inside it with no prompts, and the contract refuses any payee the budget does not name (`17 PayeeOutsideTaskBudget`). A budget replaces whatever Leash was running.

### Exceptions, without a server

`request_exception` writes the request as a **data entry on the agent's own Stellar account** (`manageData`, 56-byte payload: payee, amount, task, the reason codes, time — name `eunomia.x.<treasury>.<id>`). Only the Leash key can write there, so the owner's dashboard reads it straight from Horizon and trusts nothing but the chain. The owner resolves it the way rules are always changed — approve the payee, raise a limit, resume, start a bigger Leash — and the request counts as **approved the moment the contract would accept the payment**; there is no off-chain approval flag to forge. A successful `pay` closes the request it satisfied; `check_exception` with `close: true` withdraws one. Each open request holds the account's 0.5 XLM base reserve until it is closed.

## CLI

```bash
eunomia-mcp pay --treasury <C…> --to <G…|C…> --amount 2.5 [--task 402]
eunomia-mcp hold --treasury <C…> [--id 3]
```

Each prints the same JSON its tool returns (`hold` is `check_hold`: one held payment by its id, or this agent's waiting ones). `pay` exits `0` paid, `3` refused by policy, `4` held for the owner's approval, `1` error. Add `--record-rejection` to submit a refused payment anyway so the refusal is **recorded on the ledger** (a failed transaction with the contract's error in its diagnostics — costs the agent one fee). That is how the evidence in `DEPLOYMENT.md` was produced; the MCP tool never does it on its own.

## How the credential works

- The treasury's `set_session(agent, valid_until, limit)` makes one key the **only** spender while active, capped and time-bound; `revoke_session` ends it instantly. That is the whole credential — there is no API key, no server-side secret, nothing to leak but a key bounded by its cap and its expiry.
- Root agent, admin and owner keys are never on the agent's machine. The session key signs `pay` (and its own exception requests) locally; the owner only ever signs policy changes.
- `EUNOMIA_AGENT_SECRET` overrides the file (CI, containers). `EUNOMIA_HOME` moves the store.

## Limits, honestly

- **Payee listing is rebuilt from events.** The whitelist is not enumerable on-chain, so `list_allowed_payees` replays the contract's `payee_add` / `payee_rm` events (the public RPC keeps ~7 days) and a local cache, then confirms each address with `is_payee`. A payee approved before that window on a machine that never saw it will not be listed — `check_payee` is exact for any address.
- **Exception requests are visible while the Leash is.** The dashboard reads them from the session agent's account; after a revoke there is no agent to read. There is no "deny" signal yet — an unresolved request simply stays pending until the agent closes it (Week 3 folds requests into the activity feed).
- **The float is outside the contract.** What `fund_float` moved is the agent's until it is spent or swept; the bounds above keep it small and short-lived, not untouchable. Purchases are logged locally (`float_status`) — the chain records the payment, not the service.
- **Which service is bought is decided here, not on chain.** A task budget names addresses, and almost every catalog route settles to one. What keeps a call to what the owner meant is this server: the hosts it may call (`EUNOMIA_SERVICE_HOSTS` — the catalog's host unless you name others, comma-separated, or `*` for any), the most one call may pay (`EUNOMIA_MAX_PRICE`, in the treasury's token; default `1`), the approved payees, and a running Leash — once the owner revokes it, pauses the treasury or its deadline passes, `call_service` stops and what is left goes back with `sweep_float`. Both variables are read from the server's environment, so the model cannot change them; `init --client` carries them into the config it writes. A service on an allowed host that charges too much inside the ceiling is still paid: keep floats small.
- **A signed payment lasts minutes.** `call_service` refuses a service that wants its payment collectable for more than 300 seconds.
- **A purchase depends on two companies after the money has left.** Once the Stellar payment is on the ledger, delivery is the bridge's and the seller's to do. If either fails, `check_purchase` says `failed`, names which and gives the owner the order's page and the ids to quote; getting a refund is then between the owner and them, not something the contract or this package can force. What a gift card buys is balance at a shop, redeemed by a person. One purchase is never worked on twice inside one server; two servers started for the same treasury at the same moment are not protected from each other.
- **Mainnet only.** There is no test-network mode: `EUNOMIA_NETWORK`, if set, must say `pubnet`, and a client config written for another network stops the server instead of signing on mainnet.
- `check_budget` is a pre-flight. The contract is the final word at payment time; the two use the same rules and the same error codes.

## SDK

Everything the server does is exported:

```ts
import { computeBudget, makeClient, readTreasury, resolveNetwork, payFromTreasury, contextFromEnv } from "eunomia-mcp";

const net = resolveNetwork(process.env);
const client = makeClient(net, treasuryId);
const snapshot = await readTreasury(client, treasuryId);
const budget = computeBudget(snapshot, agentPublicKey, Math.floor(Date.now() / 1000), 25_000_000n);

const ctx = contextFromEnv({ ...process.env, EUNOMIA_TREASURY: treasuryId });
const outcome = await payFromTreasury(ctx, { to, amount: 25_000_000n, taskId: 402n });
```

## Contracts

Deployed addresses, wasm hashes and the on-chain evidence for every claim above live in the repo's [`DEPLOYMENT.md`](../../DEPLOYMENT.md). Architecture and the ZK compliance layer: [eunomia.finance/docs](https://eunomia.finance/docs).

## Develop

```bash
npm install
npm test          # unit tests (node:test)
npm run build     # dist/
EUNOMIA_TREASURY=<C…> EUNOMIA_RPC_URL=<…> npm run smoke   # read tools through the MCP protocol
# + pay / request_exception / check_exception — moves real money, so you name both payees:
EUNOMIA_TREASURY=<C…> EUNOMIA_RPC_URL=<…> SMOKE_WRITE=1 SMOKE_PAYEE=<G…> SMOKE_EXC_TO=<G…> npm run smoke
```

`src/bindings/treasury.ts` is a vendored copy of `packages/treasury-client/src/index.ts` and `src/exceptionCodec.ts` is copied verbatim into the dashboard (`web/src/lib/exceptionCodec.ts`); `npm run check:bindings` and `npm run check:codec` (both in CI) keep the copies byte-identical.

## License

Apache-2.0 — see [LICENSE](./LICENSE).
