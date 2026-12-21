// The tools that let an agent buy a real thing for its owner: find it at the seller, price
// it with nothing created, ask the owner for a budget that shows the item and the total, buy
// it from the float across the bridge, and follow it to delivery. The work is in purchase.ts;
// this is the wording the model reads.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BRIDGE_NAME } from "./bridge.js";
import { encodeBudgetRequest, MAX_REQUEST_HOURS, MAX_TASK_CHARS, REQUEST_TTL_SEC } from "./budgetRequestCodec.js";
import { isValidContractId } from "./credential.js";
import { errText } from "./errors.js";
import { fromStroops, toStroops, txUrl } from "./format.js";
import {
  BRIDGE_NOT_CONFIGURED,
  buyItem,
  checkPurchase,
  EMAIL_NOT_CONFIGURED,
  findItems,
  MAX_FOLLOW_SEC,
  quoteItem,
  type ItemQuote,
  type PurchaseReport,
} from "./purchase.js";
import { encodePurchaseItem, type PurchaseItem } from "./purchaseRequestCodec.js";
import { SELLER_NAME } from "./seller.js";
import type { ServerContext } from "./server.js";
import { agentKeypair } from "./signer.js";
import { budgetRequestNotes } from "./spendTools.js";
import { isPayee, makeClient } from "./treasury.js";

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};
const ok = (v: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(v, null, 2) }],
  structuredContent: v,
});
const fail = (msg: string): ToolResult => ({ isError: true, content: [{ type: "text", text: msg }] });

const NEEDS_SETUP =
  "Needs a treasury and an agent credential: set EUNOMIA_TREASURY and run `eunomia-mcp init --treasury <id>`.";

const ready = (ctx: ServerContext): string | null =>
  !ctx.treasuryId || !isValidContractId(ctx.treasuryId) || !ctx.credential ? NEEDS_SETUP : null;

/** What the operator still has to set before this server can price or buy, or null. */
export function purchaseSetupProblem(ctx: ServerContext, forBuying: boolean): string | null {
  if (!ctx.purchase?.bridgeKey || !ctx.purchase.bridgeAppId) return BRIDGE_NOT_CONFIGURED;
  if (forBuying && !ctx.purchase.receiptEmail) return EMAIL_NOT_CONFIGURED;
  return null;
}

export function serializeQuote(q: ItemQuote): Record<string, unknown> {
  return {
    item: q.item,
    sellerPrice: fromStroops(q.sellerPrice),
    bridgeFee: fromStroops(q.bridgeFee),
    total: fromStroops(q.total),
    totalStroops: q.total.toString(),
    budgetToAskFor: fromStroops(q.budget),
    budgetToAskForStroops: q.budget.toString(),
    unit: "USDC",
    bridge: BRIDGE_NAME,
    bridgePayee: q.bridgePayee,
    note:
      "Nothing was created. sellerPrice is what the seller lists; its invoice follows the exchange rate of the minute and can come in a little higher, which is what budgetToAskFor allows for. The purchase is refused if it would come to more than the maxTotal you give buy_item.",
  };
}

/** A report as the transport can carry it: no bigint, amounts in decimal and in stroops. */
export function serializeReport(r: PurchaseReport, network: ServerContext["net"]["name"]): Record<string, unknown> {
  const { total, sellerPrice, txHash, ...rest } = r;
  return {
    ...rest,
    ...(total !== undefined ? { total: fromStroops(total), totalStroops: total.toString() } : {}),
    ...(sellerPrice !== undefined ? { sellerPrice: fromStroops(sellerPrice) } : {}),
    ...(total !== undefined && sellerPrice !== undefined ? { bridgeFee: fromStroops(total - sellerPrice) } : {}),
    ...(txHash ? { txHash, links: { tx: txUrl(network, txHash) } } : {}),
  };
}

/** The sentence the owner reads on the approval screen, inside the request's length limit. */
export function purchaseTask(q: ItemQuote, recipient: string | null): string {
  const what = `${q.item.name} ${q.item.denomination} ${q.item.currency}`;
  const tail = ` from ${q.item.seller}${recipient ? ` for ${recipient}` : ""} — ${fromStroops(q.total)} USDC with the bridge fee`;
  const room = MAX_TASK_CHARS - "Buy ".length - tail.length;
  return `Buy ${what.length > room ? `${what.slice(0, Math.max(room - 1, 1))}…` : what}${tail}`.slice(0, MAX_TASK_CHARS);
}

export function registerPurchaseTools(server: McpServer, ctx: ServerContext): void {
  const now = ctx.now ?? (() => Math.floor(Date.now() / 1000));

  server.registerTool(
    "find_items",
    {
      title: "Find things to buy",
      description: `Search ${SELLER_NAME}'s catalogue for real things an agent can buy for its owner: gift cards for shops, phone top-ups, eSIMs. Free; creates nothing. Each result has the \`productId\` to pass to quote_item. What a gift card buys is balance at a shop — the owner redeems the code there themselves.`,
      inputSchema: {
        query: z.string().optional().describe('A brand or shop name, e.g. "Amazon", "Migros", "Vodafone". Leave out to list everything for the country'),
        country: z.string().regex(/^[A-Za-z]{2}$/).describe('Two-letter country code the item is for, e.g. "TR"'),
      },
    },
    async ({ query, country }) => {
      try {
        const products = await findItems(ctx, { query, country: country.toUpperCase() });
        return ok({
          seller: SELLER_NAME,
          count: products.length,
          products: products.slice(0, 25).map((p) => ({ productId: p.id, name: p.name, type: p.type, currency: p.currency, inStock: p.inStock, url: p.url })),
          note: "quote_item shows the denominations and what one costs in full. Nothing here is a price.",
        });
      } catch (e) {
        return fail(`find_items failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "quote_item",
    {
      title: "Price one item",
      description: `What one item would cost in full, with nothing created on either side: the seller's listed price in USDC, the fee of the bridge that carries the payment from Stellar (${BRIDGE_NAME}), and the total that would leave the float. Also says whether the item needs a recipient (a phone number for a top-up), and the amount a budget should ask for. Ask this before request_item_budget and buy_item. An unknown denomination is answered with the ones the seller lists.`,
      inputSchema: {
        productId: z.string().min(1).describe("From find_items"),
        denomination: z.string().min(1).describe('The face value as the seller lists it, e.g. "25"'),
      },
    },
    async ({ productId, denomination }) => {
      const missing = purchaseSetupProblem(ctx, false);
      if (missing) return fail(missing);
      try {
        return ok(serializeQuote(await quoteItem(ctx, { productId, denomination })));
      } catch (e) {
        return fail(`quote_item failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "request_item_budget",
    {
      title: "Ask the owner for a budget to buy one item",
      description:
        "Ask the treasury owner for a budget for one purchase. Prices the item first (as quote_item does), then returns a link to give the owner: their app shows the item, the seller's price, the bridge's fee and the total, and one signature starts the budget. The budget names this agent's own key (the float is paid to it) and the bridge's Stellar address (the purchase is paid to it), and covers the total plus a small allowance for the seller's exchange rate; what is not spent is swept back. Signed with this agent's key, so an edited link will not verify. Poll check_budget, then fund_float and buy_item.",
      inputSchema: {
        productId: z.string().min(1).describe("From find_items"),
        denomination: z.string().min(1).describe('The face value as the seller lists it, e.g. "25"'),
        recipient: z.string().max(120).optional().describe("For a top-up: the phone number or account it goes to, as the owner gave it"),
        hours: z.number().int().min(1).max(MAX_REQUEST_HOURS).optional().describe("How long the budget lasts; default 24"),
      },
    },
    async ({ productId, denomination, recipient, hours }) => {
      const notReady = ready(ctx);
      if (notReady) return fail(notReady);
      const missing = purchaseSetupProblem(ctx, false);
      if (missing) return fail(missing);
      try {
        const quote = await quoteItem(ctx, { productId, denomination });
        const to = recipient?.trim() || null;
        if (quote.item.recipientType !== "none" && to === null) {
          return fail(`${quote.item.name} is a top-up: it needs the ${quote.item.recipientType.replace(/_/g, " ")} it goes to (recipient).`);
        }
        const agent = ctx.credential!.agentPublicKey;
        const payees = [agent, quote.bridgePayee];
        const request = {
          network: ctx.net.name,
          treasury: ctx.treasuryId!,
          agent,
          limit: quote.budget,
          hours: hours ?? 24,
          payees,
          task: purchaseTask(quote, to),
          expires: now() + REQUEST_TTL_SEC,
        };
        const item: PurchaseItem = {
          seller: quote.item.seller,
          productId: quote.item.productId,
          name: quote.item.name.slice(0, 120),
          denomination: quote.item.denomination,
          currency: quote.item.currency,
          recipient: to ?? "",
          sellerPrice: quote.sellerPrice,
          bridgeFee: quote.bridgeFee,
          total: quote.total,
        };
        const kp = agentKeypair(ctx.credential!);
        const params = encodePurchaseItem(encodeBudgetRequest(request, kp), item, kp);
        // Opens on the Approvals page, where the owner sees the item, the seller's price and the
        // total beside the budget before signing.
        const approvalUrl = `${(ctx.appUrl ?? "https://eunomia.finance").replace(/\/$/, "")}/?${params}#approvals`;
        // An unreadable answer is left out rather than reported as "not approved".
        const client = makeClient(ctx.net, ctx.treasuryId!);
        const approved: Record<string, boolean> = {};
        await Promise.all(
          payees.map(async (p) => {
            try {
              approved[p] = await isPayee(client, p);
            } catch {
              /* unknown */
            }
          }),
        );
        const notes = budgetRequestNotes(payees, agent, approved);
        return ok({
          requested: true,
          approvalUrl,
          ...(notes.ownerMustApproveFirst.length > 0 ? { ownerMustApproveFirst: notes.ownerMustApproveFirst } : {}),
          ...(notes.warnings.length > 0 ? { warnings: notes.warnings } : {}),
          agentPublicKey: agent,
          ...serializeQuote(quote),
          request: { ...request, limit: fromStroops(quote.budget), unit: "USDC" },
          expiresAt: new Date(request.expires * 1000).toISOString(),
          howOwnerApproves:
            "Give the owner this link and this agent's public key (agentPublicKey). The app shows what is being bought, the seller's price, the bridge's fee and the total, with the amount, duration and payees of the budget. One signature starts it. The link expires in 24 hours; prices can move in that time, and buy_item refuses a purchase that no longer fits.",
          then: "check_budget until the budget is live, fund_float budgetToAskFor, buy_item with maxTotal = budgetToAskFor, sweep_float",
        });
      } catch (e) {
        return fail(`request_item_budget failed: ${errText(e)}`);
      }
    },
  );

  server.registerTool(
    "buy_item",
    {
      title: "Buy one item",
      description: `Buy one item from ${SELLER_NAME} and pay for it from the task float with ONE Stellar payment: the seller's invoice is created, a ${BRIDGE_NAME} bridge order is created for exactly that invoice, the two are checked against each other, and the float pays the bridge's Stellar address with the order's memo. Nothing is signed unless a Leash for this agent is running and the treasury is not paused, the total is within \`maxTotal\`, the operator's per-purchase ceiling, the treasury's per-payment cap and the float, and the bridge's address is a payee the treasury approves (inside the task budget when there is one). Where the money goes and how much are taken from the invoice, never from these arguments. Calling it again for the same item resumes the same purchase — it is never paid twice, and for a day after an item was paid for the answer is that purchase, not a new one (\`another: true\` buys a second on purpose). \`stage\` says where it stands. \`not_sent\` means nothing left the float. \`submitted\` means wait and check_purchase. Once paid it is followed for up to waitSeconds; then check_purchase.`,
      inputSchema: {
        productId: z.string().min(1).describe("From find_items"),
        denomination: z.string().min(1).describe('The face value as the seller lists it, e.g. "25"'),
        maxTotal: z.string().describe('The most the whole purchase may come to, in USDC, bridge fee included, e.g. "0.55". quote_item gives budgetToAskFor'),
        recipient: z.string().max(120).optional().describe("For a top-up: the phone number or account it goes to"),
        waitSeconds: z.number().int().min(0).max(MAX_FOLLOW_SEC).optional().describe("How long to follow the purchase after paying; default 60"),
        another: z.boolean().optional().describe("Only when the owner wants the same item a second time: without it, an item paid for in the last 24 hours is answered with that purchase, not bought again"),
      },
    },
    async ({ productId, denomination, maxTotal, recipient, waitSeconds, another }) => {
      const notReady = ready(ctx);
      if (notReady) return fail(notReady);
      const missing = purchaseSetupProblem(ctx, true);
      if (missing) return fail(missing);
      try {
        const report = await buyItem(ctx, { productId, denomination, maxTotal: toStroops(maxTotal), recipient, waitSeconds, another });
        return ok(serializeReport(report, ctx.net.name));
      } catch (e) {
        // Thrown before or between steps; what is on record says whether anything was paid.
        return fail(`buy_item failed: ${errText(e)}. If a purchase was started, check_purchase says where it stands — call buy_item again only with the same arguments.`);
      }
    },
  );

  server.registerTool(
    "check_purchase",
    {
      title: "Where a purchase stands",
      description:
        "Where a purchase started with buy_item is: unpaid, submitted, paid, bridge_paid_in, bridge_paid_out, seller_confirmed, delivered, failed or expired. Once delivered it returns what the seller delivered — a gift code or PIN, which is the owner's: hand it to them and to nobody else, and do not repeat it elsewhere. A top-up has nothing to hand over. `ownerLink` opens the order at the seller without a login and is for the owner only. Never pays: it only reads. When the purchase is delivered or has failed, sweep_float.",
      inputSchema: {
        purchaseId: z.string().optional().describe("From buy_item; default: the most recent purchase"),
        waitSeconds: z.number().int().min(0).max(MAX_FOLLOW_SEC).optional().describe("Keep checking for this long before answering; default 0"),
      },
    },
    async ({ purchaseId, waitSeconds }) => {
      const notReady = ready(ctx);
      if (notReady) return fail(notReady);
      const missing = purchaseSetupProblem(ctx, false);
      if (missing) return fail(missing);
      try {
        return ok(serializeReport(await checkPurchase(ctx, { purchaseId, waitSeconds }), ctx.net.name));
      } catch (e) {
        return fail(`check_purchase failed: ${errText(e)}`);
      }
    },
  );
}
