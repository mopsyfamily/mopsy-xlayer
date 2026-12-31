<p align="center">
  <a href="https://mopsy.family"><img src="docs/assets/mopsy-banner.png" width="100%" alt="MOPSY on X Layer: launch a token, its liquidity locked for good"></a>
</p>

<p align="center">
  <a href="https://mopsy.family"><b>mopsy.family</b></a>
  &nbsp;·&nbsp;
  <a href="https://x.com/usemopsy">X</a>
  &nbsp;·&nbsp;
  <a href="https://t.me/Usemopsy">Telegram</a>
  &nbsp;·&nbsp;
  <a href="#contracts-on-x-layer">Contracts</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/mopsyfamily/mopsy-xlayer-docs">Docs</a>
  &nbsp;·&nbsp;
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="https://github.com/mopsyfamily/mopsy-xlayer/actions/workflows/test.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/mopsyfamily/mopsy-xlayer/test.yml?branch=main&style=flat-square&label=CI&labelColor=111113&color=3b3f46"></a>
  <a href="https://www.oklink.com/xlayer/address/0xCb578a03efE1375479D75373a4fd9637dBaBb50B"><img alt="X Layer: mainnet 196" src="https://img.shields.io/badge/X%20Layer-mainnet%20196-3b3f46?style=flat-square&labelColor=111113"></a>
  <img alt="Uniswap v4 hooks" src="https://img.shields.io/badge/Uniswap-v4%20hooks-3b3f46?style=flat-square&labelColor=111113">
  <img alt="Solidity 0.8.26" src="https://img.shields.io/badge/Solidity-0.8.26-3b3f46?style=flat-square&labelColor=111113">
</p>

MOPSY is a token launchpad on X Layer (chain 196). A launch is one transaction: it deploys a fixed-supply token and
puts the supply into a Uniswap v4 pool, or onto a bonding curve that graduates into one. Pool liquidity is locked
permanently. Nobody, MOPSY included, can withdraw it.

The contracts have no proxies and no upgrade path. Trading, liquidity and locks can't be paused; the only pause
switch holds social-fee claims (see [SECURITY.md](SECURITY.md)). Each launch's rules are written on chain when it is
created and can't be changed afterwards.

## Contents

- [Launch modes](#launch-modes)
- [How a launch works](#how-a-launch-works)
- [Fees](#fees)
- [Permanent liquidity](#permanent-liquidity)
- [Creator buy and token locks](#creator-buy-and-token-locks)
- [Holder rewards](#holder-rewards)
- [Social fee recipients](#social-fee-recipients)
- [Contracts on X Layer](#contracts-on-x-layer)
- [Ecosystem](#ecosystem)
- [Repository](#repository)
- [Build and test](#build-and-test)
- [Security](#security)

## Launch modes

| | **Direct** | **Bonding curve** |
|---|---|---|
| Where trading starts | A Uniswap v4 pool, opened in the launch transaction | A constant-product curve held by the `BondingCurve` contract |
| Supply | Fixed at launch, all of it in the pool | 1,000,000,000 tokens, all of them on the curve |
| Opening price | Set at launch | A $3,000 starting market cap, priced in OKB from a validated OKB/USD reference |
| Moves to Uniswap v4 | Already there | At graduation: 16.67× the starting market cap (about $50,000 at launch prices), after 80.32% of supply is sold |
| Liquidity | Locked permanently at launch | The remaining 19.68% of supply and the OKB raised open the pool at the curve's last price, then lock permanently |
| Fees | The creator's buy and sell tiers | The same tiers, on the curve and after graduation |

The bonding curve is fixed in OKB when it opens, so the USD value of the graduation point moves with the OKB price.
The pool opens at exactly the curve's final price, so there is no price jump to arbitrage at graduation.

## How a launch works

```mermaid
flowchart LR
    C([Creator]) -->|launch tx| F[FairLaunchFactory]
    F --> T[LaunchToken<br/>fixed supply]
    F -->|Direct| P[(Uniswap v4 pool<br/>+ FairLaunchHook)]
    F -->|Bonding| B[BondingCurve]
    B -->|graduation| P
    P --> L[ProtocolLPLocker<br/>locked forever]
    F -.->|optional creator buy| V[VestingVault<br/>time lock]
```

Everything shown happens in the launch transaction, except graduation. That happens in the buy that reaches it, and
if it fails there, anyone can finish it with `BondingCurve.graduate`.

## Fees

Two fees apply to each trade:

| Fee | Rate | Paid in | Goes to |
|---|---|---|---|
| **Trading fee** | The creator's tier, set separately for buys and sells: 1%, 2%, 3% or 5% | WOKB | 0.4% to the MOPSY treasury; the rest is the creator side, split as below |
| **Pool fee** | 1% (Uniswap v4 LP fee) | OKB on buys, launch tokens on sells | The locked LP position, collected as protocol revenue |

The creator side of the trading fee (0.6%, 1.6%, 2.6% or 4.6%) goes to one destination, or to two in any split. It is
fixed at launch:

```mermaid
flowchart LR
    S[Trade] --> H[FairLaunchHook]
    H -->|0.4%| PT[Protocol treasury]
    H -->|creator side| D{Split fixed at launch}
    D --> W[Creator wallet]
    D --> R[Holder rewards]
    D --> X[Recipient wallet<br/>or social account]
```

Fees are taken only on amounts that actually trade, and always in the quote asset. Full rules:
[docs/FEES.md](docs/FEES.md).

## Permanent liquidity

Each launch's liquidity is one Uniswap v4 position owned by `ProtocolLPLocker`, and there is no way to take it out:

- **No exit functions:** the locker has no withdraw, transfer, approve or unlock function, and no upgrade path.
- **No permits:** it has no `isValidSignature`, so no permit can act for it, and no `onERC721Received`.
- **Two actions only:** the factory registers a position once, and the collector collects the 1% pool fee with a
  zero-liquidity decrease. Principal never moves.
- **Owner's powers:** the Owner Safe can replace the collector and the fee recipient. Nothing else.

Details: [docs/V2.md](docs/V2.md).

## Creator buy and token locks

- **Creator buy:** a creator can buy in the launch transaction, in either mode, at the same price and fees as any
  buyer. The buy is capped at 10% of supply.
- **Locks:** any share of that buy can be locked in `VestingVault` for 1 day to 4 years. Nothing unlocks before the
  end date, and everything unlocks at it.
- **Beneficiary:** the wallet that sent the launch. Locks are write-once, and nobody can shorten or redirect them.
- **In the app:** Portfolio → My locks shows each lock's countdown and unlocks it once it expires.
- **Locker:** the standalone `TokenLocker` locks or vests any ERC-20, MOPSY tokens included, before or after a
  launch: a token lock, or linear vesting with an optional cliff, to any beneficiary, for up to 4 years. Each lock is
  its own contract and keeps earning holder rewards for its beneficiary. No owner, no fees. Review, gas and
  deployment: [docs/TOKEN-LOCKER.md](docs/TOKEN-LOCKER.md).

Details: [docs/CREATOR-BUY.md](docs/CREATOR-BUY.md).

## Holder rewards

A creator can send part or all of their fee side to holders:

- **Streaming:** each fee is streamed over the next hour, pro rata to balance and time held. Tokens held for a moment,
  such as flash-borrowed ones, earn nothing.
- **Excluded:** pool reserves, locked tokens and protocol contracts.
- **Claiming:** holders call `claimRewards()` on the token. An optional keeper can also pay out automatically.

Details: [docs/REWARDS.md](docs/REWARDS.md).

## Social fee recipients

Instead of a wallet, a creator can name a GitHub account as the fee recipient. The share builds up in
`SocialFeeVault` until the account's owner signs in on mopsy.family and claims to a wallet of their choice. Claims
aren't open yet: see [Contracts on X Layer](#contracts-on-x-layer).
The contracts also accept X accounts; X sign-in on the site isn't enabled yet.

Details: [docs/V2.md](docs/V2.md).

## Contracts on X Layer

V2 has been live on X Layer mainnet (chain 196) since 2026-12-31, and [mopsy.family](https://mopsy.family) runs on it.

| Contract | Address | Block |
|---|---|---|
| FairLaunchFactory | [`0xCb578a03efE1375479D75373a4fd9637dBaBb50B`](https://www.oklink.com/xlayer/address/0xCb578a03efE1375479D75373a4fd9637dBaBb50B) | 79938944 |
| BondingCurve | [`0x761e4AE29C894BEfa367026C733e9e91B3EEcdcB`](https://www.oklink.com/xlayer/address/0x761e4AE29C894BEfa367026C733e9e91B3EEcdcB) | 79938944 |
| FairLaunchHook | [`0x3241C0f699de31C4d1537bc9D1d2B57e1b5de0Cc`](https://www.oklink.com/xlayer/address/0x3241C0f699de31C4d1537bc9D1d2B57e1b5de0Cc) | 79938941 |
| ProtocolLPLocker | [`0xFA58b110363fAE2fc6632c97C2d5878d97BC8d62`](https://www.oklink.com/xlayer/address/0xFA58b110363fAE2fc6632c97C2d5878d97BC8d62) | 79938944 |
| VestingVault | [`0x47Be29D80b28D451cb6ACe3828DF4dB94e9245F6`](https://www.oklink.com/xlayer/address/0x47Be29D80b28D451cb6ACe3828DF4dB94e9245F6) | 79938944 |
| SocialFeeVault | [`0x3A6d7F123B7170Aaf8F716d71D733c821fbA9Ef7`](https://www.oklink.com/xlayer/address/0x3A6d7F123B7170Aaf8F716d71D733c821fbA9Ef7) | 79938936 |
| ProtocolFeeVault | [`0x814E8170dADE0C76a9D47a31EFFe47687Dc5cE6a`](https://www.oklink.com/xlayer/address/0x814E8170dADE0C76a9D47a31EFFe47687Dc5cE6a) | 79938932 |
| TokenLocker | [`0x0553779B1A993e20b81d8B1a3360d84D305Ce41F`](https://www.oklink.com/xlayer/address/0x0553779B1A993e20b81d8B1a3360d84D305Ce41F) | 79939088 |

Every contract above is source verified on [Sourcify](https://repo.sourcify.dev/196/0xCb578a03efE1375479D75373a4fd9637dBaBb50B) with an exact match.
All except FairLaunchFactory are also verified on OKLink, whose verifier returns a server error for that contract.

| Role | Held by |
|---|---|
| Owner | Safe multisig [`0x0DD67ED8b8587354B84062f7FeE2280605c0630B`](https://www.oklink.com/xlayer/address/0x0DD67ED8b8587354B84062f7FeE2280605c0630B) |
| Treasury and guardian | Safe multisig [`0xa7Efe2A8CFB9302c8eC7c01F62E44B47e12a7CEc`](https://www.oklink.com/xlayer/address/0xa7Efe2A8CFB9302c8eC7c01F62E44B47e12a7CEc) |
| LP fee recipient | Safe multisig [`0x5E7612eCc24Aca2eefB032A30Ed99dead653Dfcd`](https://www.oklink.com/xlayer/address/0x5E7612eCc24Aca2eefB032A30Ed99dead653Dfcd) |

**Not live yet:**

- **MOPSY token.** None exists on X Layer yet. Its address will be published in these repositories and on mopsy.family first; treat any other token using the name as unofficial.
- **MOPSY pairs (V3).** Built and tested on forks, not deployed. See [docs/V3-BLUEPRINT.md](docs/V3-BLUEPRINT.md).
- **Social fee claims.** Fees owed to GitHub accounts already accrue in `SocialFeeVault`. Claiming opens once the
  attester that signs claims has been replaced, a change the contract delays by 48 hours.
- **Source verification** on the block explorer. Until then, compare code hashes: `script/Verify.s.sol` does.

Addresses, roles and code hashes are recorded in [`deployments/`](deployments), and `script/Verify.s.sol` checks a live
deployment's bytecode, wiring and ownership without sending anything. The runbook is
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

MOPSY builds on Uniswap v4 as deployed on X Layer: PoolManager [`0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`](https://www.oklink.com/xlayer/address/0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32),
PositionManager [`0xcF1EAFC6928dC385A342E7C6491d371d2871458b`](https://www.oklink.com/xlayer/address/0xcF1EAFC6928dC385A342E7C6491d371d2871458b),
Permit2 [`0x000000000022D473030F116dDEE9F6B43aC78BA3`](https://www.oklink.com/xlayer/address/0x000000000022D473030F116dDEE9F6B43aC78BA3). The quote asset is WOKB,
[`0xe538905cf8410324e03A5A23C1c177a474D59b2b`](https://www.oklink.com/xlayer/address/0xe538905cf8410324e03A5A23C1c177a474D59b2b).

## Ecosystem

```mermaid
flowchart LR
    X[(X Layer<br/>MOPSY contracts)]
    X -->|events| I[mopsy-xlayer-indexer]
    X <-->|reads and transactions| S[mopsy-xlayer-sdk]
    M[mopsy-xlayer<br/>contracts, app, keeper] -->|deploys| X
    M -->|ABIs, addresses| N[mopsy-xlayer-integrations]
    M -->|ABIs, curve math| S
    N --> T[Trackers, bots, wallets]
    S --> T
    I --> T
    D[mopsy-xlayer-docs] -.->|figures checked against| X
```

| Repository | |
|---|---|
| **mopsy-xlayer** | This repository: the contracts, the web app and the keeper |
| [mopsy-xlayer-docs](https://github.com/mopsyfamily/mopsy-xlayer-docs) | Documentation for creators, traders and developers |
| [mopsy-xlayer-sdk](https://github.com/mopsyfamily/mopsy-xlayer-sdk) | TypeScript SDK on viem: discovery, launches, quotes, transactions, bonding progress and token locks |
| [mopsy-xlayer-indexer](https://github.com/mopsyfamily/mopsy-xlayer-indexer) | Event indexer: launches, trades, graduations, locks and releases in SQLite, with a JSON API |
| [mopsy-xlayer-integrations](https://github.com/mopsyfamily/mopsy-xlayer-integrations) | ABIs, addresses and event topics, with guides for trackers, aggregators, bots and wallets |

## Repository

| Path | Contents |
|---|---|
| [`src/`](src) | Solidity contracts (Foundry) |
| [`test/`](test) | Foundry tests: unit, fuzz, invariant, and integration tests on a pinned X Layer mainnet fork |
| [`script/`](script) | Deployment with pre- and post-deployment checks, and read-only verification |
| [`web/`](web) | The mopsy.family app: Next.js 16, TypeScript, Tailwind CSS 4, wagmi 3 and viem 2 |
| [`web/keeper/`](web/keeper), [`ops/keeper/`](ops/keeper) | The optional payout keeper and its systemd service |
| [`deployments/`](deployments) | Deployment records |
| [`docs/`](docs) | Design notes, fee and reward rules, runbooks and review records |

## Build and test

```sh
git clone --recursive https://github.com/mopsyfamily/mopsy-xlayer.git
cd mopsy-xlayer
forge test                                   # contracts; most suites run on a pinned X Layer fork

cd web && npm ci && npm run lint && npm run build
```

CI runs the contract suite, the web lint, type check, build and dependency audit, and a secret scan on every push to `main` and every
pull request. Nothing in the test suites broadcasts a transaction.

## Security

MOPSY's contracts have had internal reviews and extensive testing, but **no external audit**. Launch tokens are
volatile and can lose all of their value. Read [SECURITY.md](SECURITY.md) for the known risks and how to report a
vulnerability.

MOPSY is non-custodial software. Nothing here is investment advice. MOPSY is not affiliated with or
endorsed by the X Layer Foundation or Uniswap Labs.
