# Connect your agent

[`eunomia-mcp`](https://www.npmjs.com/package/eunomia-mcp) puts any MCP agent on a Leash —
Claude, Codex and the ChatGPT desktop app, Gemini, Cursor, VS Code, or a local model: it can
check its budget and pay from your treasury on its own, and everything outside your rules
is refused by the contract, not by the agent's good manners.

The agent's key is made **on the agent's machine and never leaves it**. You, the owner, sign
exactly one thing: a spending cap and a deadline for that key's public half.

## Three steps

**1 · On the agent's machine — make its key.**

```bash
npx -y eunomia-mcp@0.3.6 init --treasury <your treasury id> --client claude-code
```

`--client` names the program your agent runs in; the command then adds the server to it by
itself. Run again later — for a new release, or another client — it keeps the agent's key,
so nothing has to be signed again.

| `--client` | Sets up |
| --- | --- |
| `claude-code` · `claude-desktop` | Claude Code · Claude Desktop |
| `codex` | Codex CLI, the Codex IDE extension and the ChatGPT desktop app — they share one config |
| `gemini` | Gemini CLI (it connects in a folder you have trusted: `gemini trust`) |
| `cursor` · `windsurf` · `kiro` | Cursor · Windsurf · Kiro |
| `vscode` | VS Code with GitHub Copilot |
| `qwen` | Qwen Code |
| `opencode` | [opencode](https://opencode.ai) — the usual way to run a **local or open-source model** (Ollama, LM Studio) as an agent |

**Something else?** The server is plain MCP over stdio, so any program that speaks MCP can
start it. Leave `--client` out and `init` prints a block to paste;
`eunomia-mcp config --client zed` (or `goose`, `codex`, `vscode`, `opencode`, `json`) prints
it in that program's own notation. `json` is what Cline, LM Studio and the JetBrains
assistants read.

**What does not work:** a client that only takes *remote* MCP servers — ChatGPT on the web,
or Open WebUI without the `mcpo` bridge. The server runs on the agent's machine on purpose:
that is where the agent's key stays. Ollama itself runs models, it is not an MCP client —
run the model through opencode.

The agent talks to Stellar through `https://eunomia.finance/api/rpc` unless `EUNOMIA_RPC_URL`
names another mainnet RPC.

You don't have to type the id: the app prints this command with it filled in — on the
**Agent** page, and on the setup screen under *+ Connect an agent now*. (During setup the
treasury doesn't exist yet. Its address follows from a salt the form draws when it opens, so
the app can name it in advance — and one signature then creates the treasury *and* puts the
agent on its Leash.)

The command prints the **agent public key**.

**2 · In the app — connect it.** On the **Agent** page paste the public key, set a cap and a
duration, press **Connect agent**. Your wallet then asks for a few signatures in a row, one
for each thing the key still needs — the page lists them as it goes, and skips what is
already true:

- open the agent's account with 3 XLM from your wallet (a passkey owner sends the XLM from
  any wallet instead — a smart wallet cannot open an account);
- let the treasury pay the agent's own address, which is how task money reaches it;
- approve the service catalog's settlement addresses as payees, if the box is ticked;
- start the Leash.

If a signature is refused, press the button again: it continues from that step. The agent
adds its own USDC trustline the first time it funds a float. *Revoke the agent* on the same page
ends it instantly.

**3 · Add the server to your MCP client.** Easiest: copy the block `eunomia-mcp init`
printed in step 1 — your treasury id is already in it. Writing it by hand, replace `<C…>`
with your treasury id (56 characters, starts with C).

```bash
# Claude Code
claude mcp add eunomia -e EUNOMIA_TREASURY=<C…> -- npx -y eunomia-mcp@0.3.6
```

```json
{ "mcpServers": { "eunomia": { "command": "npx", "args": ["-y", "eunomia-mcp@0.3.6"],
  "env": { "EUNOMIA_TREASURY": "<C…>" } } } }
```

That JSON is the notation most clients read. Codex wants TOML, VS Code wants `servers`,
opencode wants one `command` array — `eunomia-mcp config --client <name>` writes each.

Check it: `npx -y eunomia-mcp@0.3.6 status --treasury <C…>` — `canSpend: true` with
`session.isThisAgent: true` means the handshake worked.

## What the agent gets

| Tool | |
| --- | --- |
| `check_budget` | What it may spend right now: per-payment cap, what is left of the rolling 24 hours, the Leash (cap, spent, expiry), free balance, and the `unit` every amount is in (`"USDC"`, `"XLM"`). Given an `amount`, it answers ahead of time with the **contract's own refusal codes**. |
| `list_allowed_payees` · `check_payee` | Who the treasury will pay — rebuilt from the contract's events and re-verified on-chain, or the exact answer for one address. |
| `pay` | `to` + `amount`, or an **x402** payment requirement (one entry of a `402` response's `accepts[]`, in the treasury's asset). Signed by the Leash key, no prompt. A refusal is not an error: it comes back with the stage it was refused at and the contract's code. |
| `find_services` | Paid APIs from the ROZO MPP Router catalog (Stellar mainnet USDC): what each one does, its price per call, the address it settles to, and whether ROZO has paid through it itself. Free to ask. |
| `fund_float` · `float_status` · `sweep_float` | Services are paid from a small **float** on the agent's own account. `fund_float` moves money there from the treasury — an ordinary `pay()`, so every limit applies; `float_status` shows what is in it and what was bought; `sweep_float` sends the rest back to the treasury. |
| `call_service` | One request to a paid service; its `402` is paid from the float — only while your Leash is running, within the price ceiling the agent names, the per-payment cap and the float, and only to a payee you approved. Returns the service's answer and the payment's transaction hash. |
| `request_budget` | For a task that needs more than the Leash allows: a link you open in the app and approve with one signature — an amount, a deadline, and the payees it may reach. |
| `request_exception` · `check_exception` | When the rules say no, the agent asks you. The request is a data entry on the agent's own Stellar account — no server in between — and shows up on your **Agent** page. You resolve it with an ordinary on-chain action (approve the payee, raise a limit, start a bigger Leash); the agent sees `approved` and pays. |

## What a refusal looks like

```json
{
  "paid": false,
  "amount": "1", "unit": "USDC",
  "stage": "simulation",
  "reasons": [{ "code": 2, "name": "PayeeNotWhitelisted", "detail": "payee is not on the owner's whitelist" }],
  "nextStep": "request_exception",
  "note": "This refusal is the treasury's policy working — the same rule the contract enforces on-chain."
}
```

That is the shape of a real run: an agent started from an empty directory with the published
package, a payment to the approved payee that went through, and this one, to a stranger,
that did not.

Full reference — environment variables, the CLI, the SDK:
[`packages/mcp/README.md`](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/README.md).
