# Deployment records

- `196.plan.json`: written by `script/Deploy.s.sol` on every run, dry or broadcast. It is the plan that passed the pre-deployment checks, never proof of deployment (Forge runs the script before it sends anything). Not committed.
- `196.json`: written by `script/Verify.s.sol` with `WRITE_RECORD=1` after the live contracts pass every post-deployment check. Commit it.
- `rehearsal-*.json`: local fork rehearsals (`DEPLOY_PLAN=...`, `RECORD=...`). Not committed.

- `196-token-locker.json`, `196-v3.json`: the same for the TokenLocker and V3, written by `script/VerifyTokenLocker.s.sol` and `script/VerifyV3.s.sol`. Commit them.

Nothing is deployed on X Layer yet. See [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md).
