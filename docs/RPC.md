# X Layer RPC: limits and failover

## Public endpoints

Checked 2026-12-31, read-only, from one residential connection. None has an SLA.

| Endpoint | Operator | `eth_getLogs` range | Rate |
|---|---|---|---|
| `https://rpc.xlayer.tech` | OKX | **100 blocks** | about 13 requests a second per address, at most 10 in a batch. A burst of several hundred a second got the address refused (HTTP 403) for a while |
| `https://xlayerrpc.okx.com` | OKX | 100 blocks | the same service; not used |
| `https://xlayer.drpc.org` | dRPC | 100 blocks | lower than OKX's; at most 3 in a batch |

X Layer makes a block every second, so 100 blocks is under two minutes and one day of events is 864 requests.

**Production needs a dedicated RPC** that answers 10,000-block `eth_getLogs` ranges. `npm run check:env` refuses a production
build whose `NEXT_PUBLIC_RPC_URL` is unset or lists only public endpoints. Check the range with the provider before paying.

| Reader | Where it starts | Grows with |
|---|---|---|
| Price chart (`web/src/lib/history.ts`) | the token's launch | the token's age |
| Lock and claim history (`web/src/lib/locker.ts`, My locks, Claim) | the launch, or `NEXT_PUBLIC_START_BLOCK` | the deployment's age |
| Keeper (`START_BLOCK`), indexer (`FACTORY_BLOCK`) | the deployment, once; then only new blocks | nothing after the first pass |

Balances, launches, prices, locks and unlocking come from contract state and never depend on a log scan.

- The app (`web/src/lib/logs.ts`) asks for 10,000 blocks and goes on with half when a request fails, down to 64.
  On an endpoint as narrow as the public ones it shows about a day of history and says so for anything longer.
- A "rate limit" refusal on the last endpoint is waited out and repeated (`web/src/lib/transport.ts`); earlier ones hand over at once: the public RPCs send it with HTTP 200.
- **Limit:** with 10,000-block ranges a month is about 260 requests and six months about 1,600, on a visitor's first view.
  Before that, serve history from [mopsy-indexer](https://github.com/mopsyfamily/mopsy-xlayer-indexer).

Compare endpoints with `web/scripts/bench-rpc.mjs` (read-only, about 400 requests each; not for the public ones):

```powershell
node web/scripts/bench-rpc.mjs <your-endpoint>
```

## Failover in the app

The order is `NEXT_PUBLIC_RPC_URL` entries, then `rpc.xlayer.tech` and `xlayer.drpc.org` (`web/src/lib/chain.ts`). The public
fallbacks apply only when every configured endpoint is https, so a local fork never falls back to mainnet. Each endpoint
has a 10 s timeout and one retry with backoff, for errors that are safe to repeat. Failed reads are retried every 10 s
and when the browser comes back online. The CSP's `connect-src` is built from the same list (`web/next.config.ts`).
Wallets are handed only the public URL when they add the network. The URL in `NEXT_PUBLIC_RPC_URL` is public in the
browser, so restrict its key to the site's origin at the provider.

## Fork tests

Every fork test reads the same pinned block, but each test contract fetches its own copy, so a full `forge test` against a
public endpoint gets rate-limited. Put one local fork in between, as CI does, and each account and slot is fetched once:

```bash
anvil --fork-url https://xlayer.drpc.org --fork-block-number 79896000 --compute-units-per-second 150 --retries 20 --silent &
XLAYER_RPC_URL=http://127.0.0.1:8545 forge test
```

Without `XLAYER_RPC_URL` the tests use dRPC directly, throttled in `foundry.toml`.
Deployment and verify scripts make only a few hundred calls.
