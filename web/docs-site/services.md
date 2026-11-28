# What your agent can buy

Your agent can pay for web APIs, such as reading a page or making an image, from a catalog of paid services. This page explains how a purchase works, why the agent pays from a small float on its own account, and every check `call_service` makes before it signs. It also lists the prices we have paid ourselves and the ones we have only read.

Buying a service uses the tools described in [Connect your agent](/connect-your-agent). The limits on what the treasury may send to the agent are in [The rules](/rules).

## The catalog

The catalog is the ROZO MPP Router: paid HTTP APIs that take USDC on Stellar mainnet. The agent searches it with `find_services` (free). You can filter by `query`, `category`, and `verifiedOnly`, and ask for 1 to 25 results. Each result has the `url` and `method` to call, the price, the address the payment settles to (`payTo`), and whether ROZO has paid through that route itself.

Almost every route settles to one router address. The app also knows a second address for the Stellar data routes. The agent can pay a route only after its `payTo` is an approved payee on your treasury.

## Why there is a float

Stellar's x402 and MPP payment services settle from a regular account. A contract treasury cannot be the payer, so the agent pays from a small balance on its own account, called the float. The float is not protected by the contract once it moves, so it is kept small and short-lived.

| Step | Tool | What it does |
| --- | --- | --- |
| 1 | `fund_float` | Moves an amount from the treasury to the agent's own account. It is an ordinary `pay()` to the agent's address, so every limit in [The rules](/rules) applies, including a monthly cap you put on that address. |
| 2 | `call_service` | Makes one request to a service and pays its `402` response from the float. |
| 3 | `sweep_float` | Sends what is left back to the treasury. With no amount it returns everything. |
| Any time | `float_status` | Shows the float's balance and what `call_service` bought: service, price, payee, transaction hash. |

The agent's account needs about 3 XLM before the first `fund_float`: account reserve, the USDC trustline and fees. **Connect agent** sends it from your wallet. A passkey owner sends it from any wallet. The agent adds the USDC trustline itself the first time it funds a float, and that costs the account 0.5 XLM of reserve.

On an XLM treasury, the float and the account's own XLM are the same balance. `sweep_float` with no amount refuses there, so the agent has to name the amount.

To bound the float, put a monthly cap on the agent's own address: **Settings**, *Cap one payee per month*. The page says: "Cap your agent's own address to bound what it can hold outside the treasury."

## What `call_service` checks before it signs

Nothing is signed unless every item below is true.

**The request**

- The URL uses `https`, is not `localhost`, `*.localhost` or `*.internal`, and resolves only to public addresses. Loopback, private, link-local and similar ranges are refused.
- The host is one the operator allows. The default is the catalog's host. `EUNOMIA_SERVICE_HOSTS` names other hosts, comma-separated, or `*` for any.
- Redirects are never followed.
- If the service answers without a `402`, nothing is paid and the answer comes back as it is.

**Your permission**

- The treasury is not paused, and its pause state could be read.
- A Leash is running for this agent. If it ended, you revoked it, or it belongs to another agent, the float cannot be spent. The agent should then run `sweep_float`.

**Each payment option the service offers** (the cheapest option that passes all of these is the one signed)

- The scheme is `exact`, the network is the treasury's network, and the asset is the treasury's token.
- The amount is a positive whole number.
- The price is within `maxPrice`, the amount the agent names for this call.
- The price is within `EUNOMIA_MAX_PRICE`, the operator's per-call ceiling.
- The price is within the treasury's per-payment limit.
- The price is no more than the float holds.
- `payTo` is an approved payee of the treasury, and under a task budget it is one the budget names.
- The service wants the payment collectable for no more than 300 seconds, as a whole number.
- No earlier payment to the same service and address is still collectable without a reported settlement.

`call_service` does not check the daily limit, the monthly budget or the payee cap. Those apply when the float is funded.

If the service takes a signed payment and reports no settlement, the result says `paymentHandedOver` with a `collectableUntil` time. The agent must not retry before then. `float_status` shows whether the money left.

### The per-call ceiling

`EUNOMIA_MAX_PRICE` is the most one `call_service` may pay, in the treasury's token. The default is `1`. The model cannot change it, because the server reads it from its own environment. Set it when you run `init`, and `init --client` writes it into the client's config. A service that charges up to the ceiling is still paid, so keep floats small.

## The service catalog option on the Agent page

When you press **Connect agent**, the box *Let it buy from the service catalog (web reading, search, images, Stellar data).* is ticked by default. It adds a signature that approves the catalog's two settlement addresses as payees. You can remove them any time on **Payments**. If you untick it, the agent can still be connected, but `call_service` is refused until you approve each service's `payTo` yourself.

## Prices we have paid ourselves

Agents have paid through these routes on mainnet, and the calls settled. `docs/EVIDENCE-SOW2.md` in the repository lists the transactions.

| Route | What it does | Price per call (USDC) |
| --- | --- | --- |
| `firecrawl_scrape` | Reads a web page | 0.002 |
| `fal_flux_schnell` | Makes an image | 0.003 |
| `mercury_txs_by_contract` | Soroban transaction history | 0.001 |

## Listed in the catalog, not bought by us

| Route | Price per call (USDC) |
| --- | --- |
| `stablephone_call` | 0.54 |
| `stabletravel_flights_search` | 0.054 |
| `stableemail_send` | 0.02 |
| `suno_suno_generate-music` | 0.105 |

These prices were read from the catalog on 28 November 2026. The catalog then listed 445 routes payable on Stellar from 83 providers.

Listed does not mean it works. On 28 November 2026 a builder's agent tried the phone-call route. The service did not complete the call, no payment settled, and the whole float went back to the treasury.

Buying gift cards through Bitrefill is planned and not live.
