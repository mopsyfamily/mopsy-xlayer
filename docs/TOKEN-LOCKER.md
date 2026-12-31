# TokenLocker: security review and deployment plan

**Status: deployed on X Layer on 2026-12-31** at `0x0553779B1A993e20b81d8B1a3360d84D305Ce41F`, block 79939088. `ops/rehearse-mainnet.sh` deploys and verifies it on a fork.

`src/TokenLocker.sol` holds two contracts:
- **TokenLocker:** creates locks and indexes them.
- **TokenLock:** one lock, deployed as an EIP-1167 clone.

The locker locks or vests any ERC-20, before or after a launch. It has no owner, no fees, no admin function and no
upgrade path.

## Security review

| Area | Finding |
|---|---|
| Principal protection | The locked token leaves a lock only through `claim`, paid to the beneficiary and capped at `vestedAmount(now) - claimed`. No function can withdraw early, shorten, cancel or redirect a lock. Token, beneficiary and schedule are written once, by `initialize`. |
| Initialization | Only the locker can initialize a clone, and only while its token is unset. It does so in the same transaction that creates the clone, so nobody can initialize it first. The implementation sets `token = address(1)` in its constructor, so it can never be initialized. |
| Sweep restrictions | `sweep(asset)` and `claimRewards` forward a whole balance to the beneficiary, never to the caller. They refuse the locked token. **Hardened in this review:** they also revert if the lock's total (balance + claimed) drops during the transfer. This blocks a token reachable through a second address, such as a legacy proxy, that the address check alone would miss. Covered by `test_sweepRefusesASecondEntryToTheLockedToken`, which fails without the check. |
| Reward claims | Locked MOPSY tokens keep earning holder rewards, because each lock is its own address and launch tokens fix their exclusions at creation. `claimRewards` claims what the token owes the lock and forwards the reward token (WOKB). WOKB pushed by the keeper's `payout` is forwarded with `sweep(WOKB)`. Anyone may call either; only the beneficiary receives. Rewards never touch the principal (fork tests). |
| Reentrancy | `claim` updates `claimed` before transferring. A beneficiary that re-enters `claim` or `sweep` from a token callback gets nothing extra (`test_reentrantBeneficiaryGetsNothingExtra`). A claim nested inside a sweep moves balance into `claimed`, which leaves the total unchanged, so the new sweep check doesn't block legitimate use. `_create` writes its indexes after the transfer; a re-entered `_create` only makes a separate lock. |
| Beneficiary permissions | Only the beneficiary can `claim` (`NotBeneficiary`). The beneficiary is fixed for the lifetime of the lock and can't be transferred. |
| Fee-on-transfer tokens | The lock records what arrived (`balanceOf(lock)` after the transfer), never the requested amount. |
| Top-ups | Tokens sent to a lock later vest on the same schedule: total = balance + claimed. |
| Bounds | `end` is at most `now + 1460 days` (the launch lock's bound). The schedule must satisfy `start <= cliff <= end`, `start < end` and `end > now`. Zero token, zero beneficiary and zero amount are refused. |

Known limitations, by design:
- **Rebasing tokens:** the vested total follows the balance. After a negative rebase, `claimable` can revert until
  vesting catches up. At `end`, everything left is claimable.
- **Beneficiary that can't receive:** a contract that rejects the token, or an address the token blacklists, leaves
  the tokens stuck. The beneficiary is fixed for the lifetime of the lock.
- **Very large balances:** amounts above ~2^216 overflow `total * elapsed` mid-schedule, so claims wait until `end`.
  No real token comes near this.
- **Spam locks:** anyone can create locks naming any beneficiary, at their own gas cost, including locks of worthless
  tokens. The app shows the token's own name; a lock of an unknown token links to the explorer, not to a MOPSY page.
- **Unpaginated id lists:** `locksOf*` return whole id lists. `getLocks(from, count)` pages through all locks.

Tests:
- Foundry: 22 locker unit tests (fuzzed vesting bounds and monotonicity, and principal that
  only ever leaves by claim) and 4 locker fork tests.
- Browser E2E on a mainnet fork, both flows through the app.

## Atomic launch-and-lock

The factory needs no change. A wallet that executes calls atomically (an EIP-5792 batch from an EIP-7702 smart
account) can launch and lock in one transaction:

1. `factory.launch{value}(params)`
2. `token.approve(locker, amount)`
3. `locker.lockTokens(token, beneficiary, amount, unlockTime)`

The batch targets the token address predicted from the factory's nonce: `CREATE(factory, nonce)`.
`test_atomicLaunchAndLock_viaWalletBatch` (fork, Prague rules) shows:
- the batch lands with the wallet as creator;
- with a stale prediction, the whole batch reverts and the launch count is unchanged.

Limitations:
- **Racing launch:** another launch landing first changes the predicted address, and the batch reverts as a whole.
  Only gas is lost.
- **Non-atomic wallets:** they send the calls one by one. With a stale prediction, the approval goes to an unrelated
  token and the lock fails; the launch itself still stands.
- **Not in the app's Create flow:** the app's own creator-buy lock remains the factory's VestingVault lock, which needs
  no prediction.
- **Lock amount:** lock `minTokensOut` (or less); the actual buy can be larger.

## Gas

All figures below are measured.

| Action | Gas |
|---|---|
| Deploy (TokenLocker + implementation, one transaction) | 1,484,015 (receipt on the fork) |
| `lockTokens` / `createVesting`, plain ERC-20 | ~292,500 (median) |
| `lockTokens` / `createVesting`, MOPSY launch token | 334,536 / 335,013 |
| `claim`, MOPSY launch token | 101,826 |
| `claimRewards`, MOPSY launch token | 257,117 |
| `sweep(WOKB)` | 40,510 |

The deployment is under 2M gas, and costs well under $0.1 at X Layer's
gas price.

A clone lock costs about 42% of a full per-lock deployment (~693k gas measured), so the minimal-proxy design is kept.

## Deployment gate

- **Deploy step (`script/DeployTokenLocker.s.sol`):**
  - Chain 196 only.
  - A broadcast to anything but a local development node needs `TOKEN_LOCKER_DEPLOY_APPROVED=196`.
  - The script reads the node's `web3_clientVersion` to tell a local node (anvil, Hardhat, Ganache) from X Layer.
    That check doesn't depend on the deployer account.
  - It writes no deployment record: a simulation can't prove the transaction was mined.
- **Verify-and-record step (`script/VerifyTokenLocker.s.sol`):**
  - Reads the deployed locker back from the chain and compares the bytecode of both contracts with a fresh build of
    this source, with immutables substituted. On the fork it rejected a locker built from the previous source.
  - Confirms the implementation refuses `initialize`, and checks `MAX_LOCK`.
  - Writes `deployments/196-token-locker.json` only with `WRITE_RECORD=true`, never on a local development node,
    and only for a `TOKEN_LOCKER_BLOCK` where the code first appears. The public RPC serves historical `eth_getCode`
    for this check.
- **Checked on the fork:**
  - a deploy from an arbitrary non-anvil account wrote no record;
  - the verify step passed for the matching build;
  - a record on the fork was refused.

## Deployment steps (after approval only)

1. Simulate against mainnet. This sends nothing; it prints both addresses,
   which change if the deployer sends any other transaction first:

   ```powershell
   forge script script/DeployTokenLocker.s.sol --rpc-url xlayer --sender <deployer>
   ```

2. Broadcast from the deployer's keystore:

   ```powershell
   $env:TOKEN_LOCKER_DEPLOY_APPROVED="196"; forge script script/DeployTokenLocker.s.sol --rpc-url xlayer --broadcast --account <keystore> --sender <deployer>
   ```

3. Verify and record. `<block>` is the block of the deployment receipt:

   ```powershell
   $env:TOKEN_LOCKER="<TokenLocker>"; forge script script/VerifyTokenLocker.s.sol --rpc-url xlayer
   ```

   ```powershell
   $env:WRITE_RECORD="true"; $env:TOKEN_LOCKER_BLOCK="<block>"; forge script script/VerifyTokenLocker.s.sol --rpc-url xlayer
   ```

4. Optional source verification on the explorer: `forge verify-contract` for TokenLocker and for the implementation,
   with solc 0.8.26, via-ir and the Cancun EVM.

## Mainnet smoke tests

Read-only, right after deployment:
- `VerifyTokenLocker` passes.
- `lockCount() == 0`.
- `eth_call initialize(...)` on the implementation reverts with `OnlyLocker`.

With the owner's wallet, small amounts:
1. **WOKB vesting:** vest 0.001 WOKB to the owner, ending in 2 days.
   - `getLock(0)` shows the terms.
   - `eth_call claim()` from another address reverts with `NotBeneficiary`.
   - `eth_call sweep(WOKB)` reverts with `LockedToken`.
   - The beneficiary's `claim` pays the vested part.
2. **MOPSY token lock:** lock a small amount for 1 day.
   - The token page lists it.
   - After keeper payouts, the lock shows WOKB rewards, and "Collect rewards" pays the beneficiary.
   - After 1 day, "Unlock tokens" returns the principal.

## Website rollout (after the contract is verified)

1. **Production setting:** set `NEXT_PUBLIC_LOCKER=<TokenLocker>` and `NEXT_PUBLIC_START_BLOCK` in the Vercel Production environment. This is
   an owner decision, because it changes a Production setting.
2. **Merge:** fast-forward main to the reviewed PR head and push. No `gh pr merge`. Vercel builds from main.
3. **Check production:**
   - `/locker` links the locker contract and enables the buttons;
   - Portfolio and token pages load;
   - the smoke-test locks show in My locks.
4. **Rollback:**
   - Unset `NEXT_PUBLIC_LOCKER` and redeploy: pages say the locker isn't deployed, and existing locks stay
     safe on chain.
   - Or promote the previous production deployment.
   - The locker itself can't be paused or removed. It needs no keeper and no server.
5. **Ecosystem:** add the address to the SDK, `deployment.json` in integrations, and the docs' addresses page; set
   `TOKEN_LOCKER` and `TOKEN_LOCKER_BLOCK` for the indexer.
