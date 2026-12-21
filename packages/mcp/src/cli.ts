#!/usr/bin/env node
// eunomia-mcp: `serve` (default — what an MCP client spawns), `init`, `status`, `config`,
// `pay`, `hold`. `serve` must never write to stdout except MCP frames; diagnostics go to stderr.
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { computeBudget } from "./budget.js";
import { CLIENTS, CLIENT_LABEL, CLIENT_NEXT, SNIPPET_ONLY, snippetFor, writeClientConfig, type ClientName, type SnippetName } from "./clientConfig.js";
import { createCredential, credentialPath, isValidContractId, loadCredential, saveCredential } from "./credential.js";
import { addTrustline } from "./float.js";
import { toStroops, txUrl } from "./format.js";
import { homeDir, resolveNetwork } from "./network.js";
import { recordRejectionOnChain } from "./onchain.js";
import { payFromTreasury } from "./pay.js";
import { contextFromEnv, createServer, SERVER_VERSION } from "./server.js";
import { checkHold } from "./holds.js";
import { serializeBudget, serializeHold, serializeOutcome } from "./tools.js";
import { makeClient, readTreasury } from "./treasury.js";
import { treasuryUnit } from "./unit.js";

const USAGE = `eunomia-mcp ${SERVER_VERSION} — connect an AI agent to a Eunomia treasury on Stellar

usage:
  eunomia-mcp [serve]                       run the MCP server on stdio (what an MCP client spawns)
  eunomia-mcp init --treasury <C…> [--client <name>] [--force]
                                            create this agent's credential, print the key the owner authorises,
                                            and with --client add the server to that client's config;
                                            run again it keeps the key (--force makes a new one).
                                            --client: ${CLIENTS.join(" | ")}
                                            (codex is also the ChatGPT desktop app; opencode is the usual
                                            way to run a local model — Ollama, LM Studio — as an agent)
  eunomia-mcp trustline [--treasury <C…>]   let the agent's account hold the treasury's token (USDC);
                                            fund_float does this by itself when it is missing
  eunomia-mcp status [--treasury <C…>]      what this agent may spend right now (JSON)
  eunomia-mcp pay --to <G…|C…> --amount <decimal> [--task <n>] [--treasury <C…>] [--record-rejection]
                                            pay from the treasury with this agent's Leash key (JSON);
                                            exit 0 paid · 3 refused by policy · 4 held for the owner's
                                            approval · 1 error.
                                            --record-rejection: if the contract refuses, submit anyway so the
                                            refusal is recorded on the ledger with a tx hash (costs one fee)
  eunomia-mcp hold [--id <n>] [--treasury <C…>]
                                            where a payment stands that the treasury held for approval:
                                            waiting · paid · declined · expired (JSON). Without --id,
                                            the payments of this agent that are waiting
  eunomia-mcp config [--client <name>] [--treasury <C…>]
                                            print the server's entry in a client's own notation, to paste:
                                            any --client above, or ${SNIPPET_ONLY.join(" | ")}
                                            (json is what most other MCP clients read: Cline, LM Studio,
                                            the JetBrains assistants, …)

Stellar mainnet only.
env: EUNOMIA_TREASURY, EUNOMIA_RPC_URL (a mainnet RPC; default https://eunomia.finance/api/rpc), EUNOMIA_HOME (~/.eunomia), EUNOMIA_AGENT_SECRET,
     EUNOMIA_APP_URL (where budget requests link; default https://eunomia.finance),
     EUNOMIA_MAX_PRICE (the most one call_service may pay, in the treasury's token; default 1),
     EUNOMIA_SERVICE_HOSTS (hosts call_service may call, comma-separated, or * for any;
                            default: the service catalog's host)
buying real things (find_items … buy_item) also needs, in the environment the server starts with:
     ROZO_API_KEY + ROZO_APP_ID (a Wallet app's Orders key from partners.rozo.ai — the bridge),
     EUNOMIA_RECEIPT_EMAIL (where the seller sends its receipt),
     EUNOMIA_MAX_PURCHASE (the most one purchase may come to, in USDC; default 10)
`;

const { values: opts, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    treasury: { type: "string" },
    network: { type: "string" },
    client: { type: "string" },
    to: { type: "string" },
    amount: { type: "string" },
    task: { type: "string" },
    id: { type: "string" },
    "record-rejection": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const command = positionals[0] ?? "serve";

/** env as the subcommands see it: --treasury / --network override the process env. */
function effectiveEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (opts.treasury) env.EUNOMIA_TREASURY = opts.treasury;
  if (opts.network) env.EUNOMIA_NETWORK = opts.network;
  return env;
}

function requireTreasury(env: NodeJS.ProcessEnv): string {
  const id = env.EUNOMIA_TREASURY?.trim();
  if (!id) throw new Error("A treasury is required: pass --treasury <C…> or set EUNOMIA_TREASURY.");
  if (!isValidContractId(id)) throw new Error(`"${id}" is not a Stellar contract id (C…, 56 characters).`);
  return id;
}

/** The env a client starts the server with — never the agent's secret, which stays in the
 *  credential file. */
function serverEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const envBlock: Record<string, string> = { EUNOMIA_TREASURY: requireTreasury(env), EUNOMIA_NETWORK: resolveNetwork(env).name };
  if (env.EUNOMIA_RPC_URL) envBlock.EUNOMIA_RPC_URL = env.EUNOMIA_RPC_URL;
  if (env.EUNOMIA_HOME) envBlock.EUNOMIA_HOME = env.EUNOMIA_HOME;
  if (env.EUNOMIA_APP_URL) envBlock.EUNOMIA_APP_URL = env.EUNOMIA_APP_URL;
  // The operator's bounds on call_service travel with the config, so the server the client
  // starts is held to them — they are read from its environment, never from the model.
  if (env.EUNOMIA_MAX_PRICE) envBlock.EUNOMIA_MAX_PRICE = env.EUNOMIA_MAX_PRICE;
  if (env.EUNOMIA_SERVICE_HOSTS) envBlock.EUNOMIA_SERVICE_HOSTS = env.EUNOMIA_SERVICE_HOSTS;
  // The same for buying: the ceiling, the bridge app and the receipt address travel. The
  // bridge's key does not — this block is printed and written into client configs, and a key
  // is not something to print. The operator adds ROZO_API_KEY to the client's entry by hand.
  if (env.EUNOMIA_MAX_PURCHASE) envBlock.EUNOMIA_MAX_PURCHASE = env.EUNOMIA_MAX_PURCHASE;
  if (env.ROZO_APP_ID) envBlock.ROZO_APP_ID = env.ROZO_APP_ID;
  if (env.EUNOMIA_RECEIPT_EMAIL) envBlock.EUNOMIA_RECEIPT_EMAIL = env.EUNOMIA_RECEIPT_EMAIL;
  return envBlock;
}

const SNIPPET_NAMES: readonly string[] = [...CLIENTS, ...SNIPPET_ONLY];

/** The server's entry in a client's notation, as that client on this machine would start it. */
function configSnippet(env: NodeJS.ProcessEnv, client: string): string {
  if (!SNIPPET_NAMES.includes(client)) throw new Error(`Unknown --client "${client}" — use one of: ${SNIPPET_NAMES.join(", ")}.`);
  return snippetFor(client as SnippetName, serverEnv(env));
}

async function serve(): Promise<void> {
  const ctx = contextFromEnv(process.env);
  if (!ctx.treasuryId) console.error("eunomia-mcp: EUNOMIA_TREASURY is not set — tools will explain how to configure one.");
  else if (!ctx.credential) console.error(`eunomia-mcp: no credential for ${ctx.treasuryId} — run \`eunomia-mcp init --treasury ${ctx.treasuryId}\`; read tools still work.`);
  const server = createServer(ctx);
  await server.connect(new StdioServerTransport());
}

async function init(): Promise<void> {
  const env = effectiveEnv();
  const treasury = requireTreasury(env);
  const net = resolveNetwork(env);
  const home = homeDir(env);
  // A key this machine already holds for the treasury is kept: running `init` again — to move
  // to a new release, or to add another client — must not strand the Leash, the XLM and the
  // float that belong to the old key. Only --force makes a new one.
  const held = opts.force ? null : loadCredential(home, net.name, treasury);
  const cred = held ?? createCredential(net.name, treasury);
  if (held) {
    console.log(`Existing key kept: ${credentialPath(home, net.name, treasury)}`);
    console.log(`Agent public key: ${cred.agentPublicKey}`);
    console.log(`
The owner's authorisation for this key still stands; nothing has to be signed again.
(--force makes a new key instead — the old one's Leash, XLM and float do not move to it.)

${clientStep(env)}

Check it: eunomia-mcp status --treasury ${treasury}
`);
    return;
  }
  const path = saveCredential(home, cred, { force: opts.force });
  console.log(`Credential saved: ${path}`);
  console.log(`Agent public key: ${cred.agentPublicKey}`);
  console.log(`
Next, the treasury OWNER connects this key (the secret stays on this machine):
  Eunomia dashboard → your treasury → Agent → paste the public key above → Connect agent.
  That one button opens the agent's account with a little XLM, approves it and the service
  catalog as payees, and starts its Leash. Revoke it from the same page at any time.

${FUNDING}${clientStep(env)}

Check it: eunomia-mcp status --treasury ${treasury}
`);
}

const FUNDING = `The agent's account needs ~3 XLM (account reserve, the token trustline and fees). The
Agent page sends it for a wallet owner; a passkey owner sends it from any wallet. The
trustline is added by the agent itself the first time it funds a float.

`;

/** Write the client's config when --client names one we know; otherwise print the JSON. */
function clientStep(env: NodeJS.ProcessEnv): string {
  const asked = opts.client;
  // A client `init` cannot write for (Zed, Goose) still gets its own notation to paste.
  if (asked && (SNIPPET_ONLY as readonly string[]).includes(asked)) {
    return `Add this to your ${asked === "json" ? "MCP client" : asked} configuration:\n${configSnippet(env, asked)}`;
  }
  if (!asked || !(CLIENTS as readonly string[]).includes(asked)) {
    const unknown = asked ? `"${asked}" is not a client this command sets up by itself. ` : "";
    return `${unknown}Then add the server to your MCP client — rerun with --client ${CLIENTS.join(" | ")},
or paste this (the notation most MCP clients read; \`eunomia-mcp config --client <name>\` prints others):
${configSnippet(env, "json")}`;
  }
  const client = asked as ClientName;
  const label = CLIENT_LABEL[client];
  try {
    const done = writeClientConfig(client, serverEnv(env));
    const kept = done.backup ? ` (previous version kept as ${done.backup})` : "";
    return `Added to ${label}: ${done.where}${kept}\n${CLIENT_NEXT[client]}`;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return `Could not set up ${label} (${why}). Add this yourself:\n${configSnippet(env, client)}`;
  }
}

async function trustline(): Promise<void> {
  const env = effectiveEnv();
  requireTreasury(env);
  const ctx = contextFromEnv(env);
  const r = await addTrustline(ctx);
  console.log(JSON.stringify({ ...r, ...(r.txHash ? { link: txUrl(ctx.net.name, r.txHash) } : {}) }, null, 2));
  if (r.status === "FAILED") process.exitCode = 1;
}

async function status(): Promise<void> {
  const env = effectiveEnv();
  const ctx = contextFromEnv(env);
  const treasury = requireTreasury(env);
  const client = makeClient(ctx.net, treasury);
  const snap = await readTreasury(client, treasury, ctx.credential?.agentPublicKey ?? null);
  const budget = computeBudget(snap, ctx.credential?.agentPublicKey ?? null, Math.floor(Date.now() / 1000));
  const unit = await treasuryUnit(ctx.net, treasury, snap.config.token);
  console.log(JSON.stringify({ agentPublicKey: ctx.credential?.agentPublicKey ?? null, ...serializeBudget(budget, ctx.net.name, unit) }, null, 2));
}

async function pay(): Promise<void> {
  const env = effectiveEnv();
  const ctx = contextFromEnv(env);
  requireTreasury(env);
  if (!opts.to || !opts.amount) throw new Error("pay needs --to <address> and --amount <decimal>");
  if (opts.task !== undefined && !/^\d+$/.test(opts.task)) throw new Error("--task must be a non-negative integer");
  const args = { to: opts.to, amount: toStroops(opts.amount), taskId: BigInt(opts.task ?? "0") };
  const outcome = await payFromTreasury(ctx, args);
  const out: Record<string, unknown> = serializeOutcome(outcome, ctx.net.name, await treasuryUnit(ctx.net, requireTreasury(env)));
  if (!outcome.paid && outcome.reasons.length > 0 && opts["record-rejection"]) {
    // The simulation's verdict has no tx hash. Submit anyway so the refusal is on the ledger.
    const rec = await recordRejectionOnChain(ctx, args);
    out.recordedOnChain = {
      txHash: rec.txHash,
      ledger: rec.ledger,
      status: rec.status,
      reasons: rec.reasons,
      links: { tx: txUrl(ctx.net.name, rec.txHash) },
    };
    // The refused call is resubmitted with its real amount. If state moved since the
    // simulation (a window bucket rolled off, a limit was raised) it goes through, and
    // the money has moved: say so instead of reporting the refusal that no longer holds.
    if (rec.status === "SUCCESS") {
      for (const k of ["stage", "reasons", "blockers", "nextStep", "note"]) delete out[k];
      out.paid = true;
      out.txHash = rec.txHash;
      out.ledger = rec.ledger;
      out.message = "The treasury accepted the payment on resubmission — state changed after the simulation refused it.";
      console.log(JSON.stringify(out, null, 2));
      return;
    }
  }
  console.log(JSON.stringify(out, null, 2));
  // Exit codes: 0 paid, 3 refused by policy, 4 held for the owner's approval, 1 anything else.
  if (!outcome.paid) process.exitCode = outcome.stage === "held" ? 4 : outcome.reasons.length > 0 ? 3 : 1;
}

/** Where a held payment stands — the CLI's check_hold. With no --id: this agent's waiting ones. */
async function hold(): Promise<void> {
  const env = effectiveEnv();
  const ctx = contextFromEnv(env);
  const treasury = requireTreasury(env);
  if (opts.id !== undefined && !/^\d+$/.test(opts.id)) throw new Error("--id must be the holdId pay returned (a non-negative integer)");
  const unit = await treasuryUnit(ctx.net, treasury);
  if (opts.id === undefined) {
    const snap = await readTreasury(makeClient(ctx.net, treasury), treasury, ctx.credential?.agentPublicKey ?? null);
    const waiting = [];
    for (const h of snap.v5?.holds ?? []) waiting.push(serializeHold(await checkHold(ctx, h.id), ctx.net.name, unit));
    console.log(JSON.stringify({ treasury, waiting }, null, 2));
    return;
  }
  console.log(JSON.stringify({ treasury, ...serializeHold(await checkHold(ctx, BigInt(opts.id)), ctx.net.name, unit) }, null, 2));
}

async function main(): Promise<void> {
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  switch (command) {
    case "serve":
      return serve();
    case "init":
      return init();
    case "status":
      return status();
    case "pay":
      return pay();
    case "hold":
      return hold();
    case "trustline":
      return trustline();
    case "config":
      console.log(configSnippet(effectiveEnv(), opts.client ?? "json"));
      return;
    case "help":
      console.log(USAGE);
      return;
    default:
      throw new Error(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

main().catch((e) => {
  console.error(`eunomia-mcp: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
