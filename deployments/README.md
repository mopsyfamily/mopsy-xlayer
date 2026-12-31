# Deployment records

- `196.plan.json`: written by `script/Deploy.s.sol` on every run, dry or broadcast. It is the plan that passed the pre-deployment checks, never proof of deployment (Forge runs the script before it sends anything). Not committed.
- `196.json`: written by `script/Verify.s.sol` with `WRITE_RECORD=1` after the live contracts pass every post-deployment check. Commit it.
- `rehearsal-*.json`: local fork rehearsals (`DEPLOY_PLAN=...`, `RECORD=...`). Not committed.

- `196-token-locker.json`, `196-v3.json`: the same for the TokenLocker and V3, written by `script/VerifyTokenLocker.s.sol` and `script/VerifyV3.s.sol`. Commit them.

## X Layer mainnet, 2026-12-31

| Contract | Address | Block | Code hash |
|---|---|---|---|
| ProtocolFeeVault | [`0x814E8170dADE0C76a9D47a31EFFe47687Dc5cE6a`](https://www.oklink.com/xlayer/address/0x814E8170dADE0C76a9D47a31EFFe47687Dc5cE6a) | 79938932 | `0x63130a7f6c0bf1ba296fe3a5cb997e43dd5183f69ab38025809498835b669699` |
| SocialFeeVault | [`0x3A6d7F123B7170Aaf8F716d71D733c821fbA9Ef7`](https://www.oklink.com/xlayer/address/0x3A6d7F123B7170Aaf8F716d71D733c821fbA9Ef7) | 79938936 | `0x6233bc0951cbecd0071cc9dd7df3fb0fef8e4116702d635c1c181b7902729f42` |
| FairLaunchHook | [`0x3241C0f699de31C4d1537bc9D1d2B57e1b5de0Cc`](https://www.oklink.com/xlayer/address/0x3241C0f699de31C4d1537bc9D1d2B57e1b5de0Cc) | 79938941 | `0x9abe1696115defc3d697a6c7758fb94745b1f02942b6e57e865489b0ddd72341` |
| FairLaunchFactory | [`0xCb578a03efE1375479D75373a4fd9637dBaBb50B`](https://www.oklink.com/xlayer/address/0xCb578a03efE1375479D75373a4fd9637dBaBb50B) | 79938944 | `0x627aad3ca7c2593ecf04b35baf368c35b903bfb3344b0544af80548cb6d040da` |
| BondingCurve | [`0x761e4AE29C894BEfa367026C733e9e91B3EEcdcB`](https://www.oklink.com/xlayer/address/0x761e4AE29C894BEfa367026C733e9e91B3EEcdcB) | 79938944 | `0x51f52919b0750a66cbd41ec99c1c8bc20215512560a8b6a47d49f420ffb66f1d` |
| ProtocolLPLocker | [`0xFA58b110363fAE2fc6632c97C2d5878d97BC8d62`](https://www.oklink.com/xlayer/address/0xFA58b110363fAE2fc6632c97C2d5878d97BC8d62) | 79938944 | `0xcb96a028ea13670672e137ad5ed82148426727b6ecc3161353145306caca63dc` |
| VestingVault | [`0x47Be29D80b28D451cb6ACe3828DF4dB94e9245F6`](https://www.oklink.com/xlayer/address/0x47Be29D80b28D451cb6ACe3828DF4dB94e9245F6) | 79938944 | `0x5c3d89d1f7941c754454f94e5dcb3ef932dbdfdbe1dac019b1861cb8019b7414` |
| TokenLocker | [`0x0553779B1A993e20b81d8B1a3360d84D305Ce41F`](https://www.oklink.com/xlayer/address/0x0553779B1A993e20b81d8B1a3360d84D305Ce41F) | 79939088 | `0x72deb14b09d9de5b2c05cfecc784195b7d4c4918d33445c4131275342f692bd6` |

The factory's transaction also created the BondingCurve, ProtocolLPLocker and VestingVault. V3 is not deployed yet. How each step
is run: [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md).

`196.json` keeps the roles as they were at deployment. The attester in it is being replaced: the Owner Safe proposed a new one on
2026-12-31, and it can be accepted after the contract's 48-hour delay.
