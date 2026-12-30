# MOPSY V3: TOKEN/MOPSY launches

Status: built and tested on forks of X Layer mainnet. Not deployed. V3 is a second factory and hook where launches pair with
**MOPSY** instead of WOKB, in Direct and Bonding mode, with permanent LP locks. Every fee is taken and paid in MOPSY,
never converted. V2 is not changed by it.

## Order on X Layer

V3 needs the official MOPSY token, which is itself a V2 launch:

1. Deploy V2 (`script/Deploy.s.sol`).
2. Launch MOPSY through the V2 factory: supply 1,000,000,000, symbol `MOPSY`, **no holder rewards**. The reward setting
   is immutable, and `script/DeployV3.s.sol` refuses a MOPSY token with rewards: its transfers would call out in the
   middle of V3 accounting.
3. Deploy V3 (`script/DeployV3.s.sol`), which reads the token from `MOPSY` and the shared fee vault from `FEE_VAULT`.

## Rules

1. **Bonding opens at a fixed 10M MOPSY** market cap for the 1B supply (`BONDING_START_MCAP`). V2's graduation ratio
   (50/3) and supply split (about 80.3% sold on the curve, 19.7% into the locked pool) are kept, so every bonding launch
   graduates at about **166.7M MOPSY** after raising about **32.8M MOPSY**, all locked in the launch's pool. No owner
   setter, no reference to renew.
2. **Direct presets are 10M, 30M and 100M MOPSY**, or a custom value of at least 5M. The contracts never read a USD
   price; the site shows USD only as information.
3. **Protocol revenue** goes to the Treasury Safe in MOPSY: the 0.4% share through the shared ProtocolFeeVault, the 1% LP
   fees directly. No conversion, buyback or burn.
4. **Social fee claims**: at most 20% of what is owed per rolling 24 hours, or 5M MOPSY if larger. Guardian and attester
   rules are V2's.

## Architecture

```
                 V2                                          V3
   FairLaunchFactory ── FairLaunchHook(WOKB)     FairLaunchFactoryV3 ── FairLaunchHook(MOPSY)
        │                    │                           │                     │
   BondingCurve(WOKB)   TOKEN/WOKB pools        BondingCurveV3(MOPSY)    TOKEN/MOPSY pools
   ProtocolLPLocker      VestingVault             ProtocolLPLocker (new)   VestingVault (new)
   SocialFeeVault(WOKB)                          SocialFeeVaultV3(MOPSY)
                └──────── ProtocolFeeVault (shared, forwards any token) ────────┘
                └──────── TokenLocker (shared, token-agnostic) ──────────────────┘
   MOPSY/WOKB pool (V2 hook) = the only bridge between OKB and every V3 pool
```

- **Hook:** the V2 source, deployed again with MOPSY as its quote (its getter is still named `wokb`).
- **`FairLaunchFactoryV3`:** `launch` and `launchBonding` are not payable; the creator buy is `p.buyAmount` MOPSY, pulled
  with `transferFrom`. One immutable quote. **No owner.**
- **`BondingCurveV3`:** V2's maths and graduation, with no native coin paths.
- **`SocialFeeVaultV3`:** pays MOPSY; the window floor is a constructor parameter.
- **`LaunchToken`, `ProtocolLPLocker`, `VestingVault`:** V2 code, new instances.

## Security points

1. **Routes from OKB** cross two return-delta hooks: WOKB → MOPSY (V2 hook, fee in WOKB), then MOPSY → TOKEN (V3 hook, fee
   in MOPSY). Each hook only handles its own pool's quote, and the PoolManager nets the deltas. Tested exact-in and
   exact-out against the same swaps done one at a time.
2. **Nested hooks:** `distribute` and `sweepProtocol` use `poolManager.unlock`, which reverts inside a swap.
3. **Creator buy:** Direct pulls exactly `buyAmount` and pays exactly the swap's input. Bonding approves the curve for
   exactly `buyAmount`; the 10% cap is far below graduation, so it can never be refunded.
4. **Pricing:** the opening tick and the bonding start are MOPSY figures, so moving MOPSY's price before a launch changes
   nothing the creator signs. Graduation is decided by the curve's own reserves.
5. **The curve can't be called inside a v4 unlock:** during bonding, buy MOPSY first, then buy on the curve.
6. **OKB sells are exact-out:** the router unwraps into itself and transfers exactly the amount shown, so WOKB stranded
   in the router never reaches the seller.
7. **Accepted from V2:** a final buy sent from inside an unlock can leave a curve pending; anyone finishes it with
   `graduate`.

## Risks to state plainly

- **Stacked fees** from OKB: MOPSY's own tier + 1%, then the launch's tier + 1%, 4% or more each way.
- **Thin pools and reflexivity:** every V3 price is TOKEN/MOPSY × MOPSY/OKB, and one MOPSY/WOKB pool carries all OKB in
  and out. Large MOPSY holders can move every V3 pair.
- **MOPSY locked for good:** each graduation locks about 3.3% of MOPSY's supply.
- **Trackers** may not list pairs that aren't quoted in the native coin.

## Tests

`test/v3/`: wiring, both launch modes, fees, rewards, social claims, the locker, routes, the curve's invariants, and the
deployment script with its refusals, on an X Layer fork with a stand-in MOPSY launched through a V2 factory on that fork.
