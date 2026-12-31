# Deploying MOPSY on X Layer

Done on mainnet on 2026-12-31: sections A to C except explorer source verification, D1 (TokenLocker), E (first bonding
reference) and G (mopsy.family). Addresses, blocks and code hashes: [deployments/](../deployments/README.md). Not done: the MOPSY
token, V3 and the keeper. Every mainnet step needs the owner's explicit approval, and the owner enters the keystore password and signs the
Safe transactions. No key belongs in a file, a chat or a command line.

X Layer: chain 196, RPC `https://rpc.xlayer.tech`, explorer https://www.oklink.com/xlayer. Uniswap v4, Permit2 and
WOKB addresses and their code hashes are fixed in `src/XLayer.sol` and `script/DeployChecks.sol`; every script stops if the
chain disagrees.

## A. Before the first transaction

1. **Two Safes, or three.** Create them at https://app.safe.global (X Layer), Safe 1.4.1, at least 2 of 3:
   - **Owner Safe** (`OWNER`): sets the bonding reference, rotates roles.
   - **Treasury Safe** (`TREASURY`): receives protocol fees; also the social `GUARDIAN` unless another Safe is given. No
     signer in common with the Owner Safe.
   - **LP fee Safe** (`LP_RECIPIENT`): receives V2 LP fees. The script requires a Safe different from the other two. V3's
     LP fees go to the Treasury Safe.
2. **Hot roles**, fresh addresses with no other use: `LP_COLLECTOR` (triggers LP fee collection), `ATTESTER` (signs social
   claims; its key lives only in the web host's secret store).
3. **Deployer:** a fresh keystore account (`cast wallet import`), funded with at least 0.005 OKB on X Layer. It holds no role
   afterwards.
4. **Check each Safe:** `bash ops/safe-check.sh <safe> <deployer> <other safe>`.

Don't reuse a key, Safe salt or service secret from a deployment on another chain.

## B. Deploy V2

1. **Rehearse** on a fork with the real addresses: `bash ops/rehearse-mainnet.sh` (its header lists the inputs).
2. **Dry run** (sends nothing, writes `deployments/196.plan.json`):

   ```powershell
   $env:OWNER="<safe>"; $env:TREASURY="<safe>"; $env:LP_RECIPIENT="<safe>"; $env:LP_COLLECTOR="<address>"; $env:ATTESTER="<address>"; $env:GUARDIAN="<treasury safe>"
   ```

   ```powershell
   forge script script/Deploy.s.sol --rpc-url xlayer --sender <deployer>
   ```

3. **Review** the plan: every role, address and code hash.
4. **Broadcast.** Set `MOPSY_DEPLOY_APPROVED=196` and every `EXPECTED_*` value from the plan (listed at the top of
   `script/Deploy.s.sol`), then:

   ```powershell
   forge script script/Deploy.s.sol --rpc-url xlayer --broadcast --slow --account <keystore> --sender <deployer>
   ```

   The script stops before sending anything if a role, address, build, nonce or Safe nonce differs from the plan. Forge
   does not wait for approval between transactions: if one fails, stop and read the chain before sending anything else.

## C. Verify and record

```powershell
$env:FACTORY="<factory>"; $env:PLAN="deployments/196.plan.json"; $env:WRITE_RECORD="1"; forge script script/Verify.s.sol --tc Verify --rpc-url xlayer
```

Commit `deployments/196.json`. Verify the sources on the explorer with `forge verify-contract` (solc 0.8.26, via-IR,
200 runs, Cancun): `--verifier sourcify`, then `--verifier oklink --verifier-url
https://www.oklink.com/api/v5/explorer/contract/verify-source-code-plugin/XLAYER`. Neither needs an API key.

## D. TokenLocker, MOPSY, V3

1. **TokenLocker:** [TOKEN-LOCKER.md](TOKEN-LOCKER.md).
2. **MOPSY token:** launch it through the V2 factory from the wallet that should be its creator: supply 1,000,000,000,
   symbol `MOPSY`, **no holder rewards**. Nothing about it can be changed afterwards.
   Anyone can launch a token with the same name: keep the address from your own launch transaction.
3. **V3 amounts, before deploying:** the 10M MOPSY bonding start, the 5M social claim floor and the presets were chosen
   for a MOPSY worth about $9,500 in total. They can't change after deployment, so compare them with MOPSY's price first.
4. **V3:** set `MOPSY`, `MOPSY_CREATOR` (the wallet that launched it), `FEE_VAULT` and the roles, then dry-run, review and broadcast `script/DeployV3.s.sol` like V2
   (`MOPSY_V3_DEPLOY_APPROVED=196`). Record it:

   ```powershell
   $env:FACTORY_V3="<factory>"; $env:WRITE_RECORD="true"; $env:V3_BLOCK="<block>"; forge script script/VerifyV3.s.sol --rpc-url xlayer
   ```

## E. Bonding reference

Bonding launches are refused until the Owner Safe sets the reference, and again whenever it is more than 7 days old.
Direct launches and V3 never need it.

```powershell
node web/scripts/prepare-renewal.mjs
```

It reads two price sources, simulates the call as the Safe, and prints `to` and `data` for the Safe's Transaction Builder.
Two signers sign there. Repeat weekly. OKB trades mostly on OKX, so CoinGecko may largely repeat OKX's price: check the first value against a third
source before signing. Never type the value by hand: the
factory accepts anything from 0.01 to 1,000,000 OKB the first time, and later moves at most 2x a day.

## F. Levers

- **Pause social claims:** `SocialFeeVault.setClaimsPaused(true)`, by the Owner Safe or the guardian. Only the guardian
  resumes.
- **Stop new launches:** `FairLaunchFactory.setQuoteAsset(WOKB, false)`, by the Owner Safe. Existing launches keep trading.
- **Rotate** the LP collector and recipient (at once) or the attester (48 hours, vetoable by the guardian).
- Nothing can pause trading, move locked liquidity or change a launch.

### Quote assets

The factory's allow-list holds WOKB only. The hook accepts only WOKB, so allowing another asset there has no effect.

## G. Website

A separate Vercel project (root directory `web`), not the project of any other MOPSY deployment.

1. A dedicated RPC in `NEXT_PUBLIC_RPC_URL` ([RPC.md](RPC.md)) and, from the committed records: `NEXT_PUBLIC_FACTORY`, `NEXT_PUBLIC_LOCKER`,
   `NEXT_PUBLIC_START_BLOCK`; for V3 also `NEXT_PUBLIC_FACTORY_V3`, `NEXT_PUBLIC_MOPSY` and `NEXT_PUBLIC_HOOK`. The rest
   are described in `web/.env.example`. `npm run build:production` refuses values that don't match the records and the
   chain.
2. New secrets for this project: Pinata JWT ([PINATA.md](PINATA.md)), GitHub OAuth app, session secret, attester key and
   Redis database ([OAUTH-SETUP.md](OAUTH-SETUP.md)).
3. **Rollback:** promote the previous deployment. Contracts are unaffected.

### Image uploads

The upload route limits each server instance on its own. Add a firewall rule for `/api/upload` at the host
([PINATA.md](PINATA.md)).

## H. Keeper

Optional. [ops/keeper/README.md](../ops/keeper/README.md), with its own gas wallet, and `START_BLOCK` set.

## Limits specific to X Layer

- **Gas coin:** OKB. Launches pair with WOKB at `0xe538905cf8410324e03A5A23C1c177a474D59b2b`, the one Uniswap uses. The OP Stack
  predeploy `0x4200000000000000000000000000000000000006` is also named WOKB but is empty: never use it.
- **Gas per transaction:** X Layer accepted transactions over 16,777,216 gas in 2026-12, but other OP Stack chains enforce
  that cap (EIP-7825). Every deployment transaction fits it, and the keeper stays under 13,000,000.
- **Universal Router:** the app uses 2.1.2 (`0x1cd182C94fcF42277B80DBB9060F88024809E61E`). The oldest one Uniswap lists
  (`0xDa00aE15d3A71466517129255255db7c0c0956d3`) reverts on the swap layout MOPSY uses.
- **Event history:** public RPCs answer only 100 blocks at a time. Production needs a dedicated RPC ([RPC.md](RPC.md)).
