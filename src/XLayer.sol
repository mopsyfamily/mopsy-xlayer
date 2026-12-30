// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";

/// X Layer mainnet (chain 196) addresses. The Uniswap ones are from Uniswap's deployment list
/// (developers.uniswap.org/contracts/v4/deployments); each was checked on chain on 2026-12-31 (block ~79,896,000).
library XLayer {
    uint256 internal constant CHAIN_ID = 196;

    // Uniswap v4 (PositionManager.poolManager() == POOL_MANAGER; name "Uniswap v4 Positions NFT").
    address internal constant POOL_MANAGER = 0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32;
    address internal constant POSITION_MANAGER = 0xcF1EAFC6928dC385A342E7C6491d371d2871458b;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    // The one quote asset: wrapped OKB, the chain's gas coin, as named by PositionManager.WETH9(). Not a proxy.
    // The OP Stack predeploy 0x4200000000000000000000000000000000000006 is also called WOKB here, but nothing uses it.
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;

    uint160 internal constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    function quoteAssets() internal pure returns (address[] memory q) {
        q = new address[](1);
        q[0] = WOKB;
    }

    /// CREATE2 salt giving `deployer` a hook address whose low 14 bits equal HOOK_FLAGS. The preimage is reused in place:
    /// allocating it per try makes an unlucky search (~1 in 16,384 per try) run out of gas on memory.
    function mineSalt(address deployer, bytes32 initCodeHash) internal pure returns (bytes32 salt, address hook) {
        bytes memory preimage = abi.encodePacked(bytes1(0xff), deployer, bytes32(0), initCodeHash);
        for (uint256 i; i < 1_000_000; ++i) {
            bytes32 h;
            assembly ("memory-safe") {
                mstore(add(preimage, 53), i) // after the length word, 0xff and the deployer
                h := keccak256(add(preimage, 32), 85)
            }
            hook = address(uint160(uint256(h)));
            if (uint160(hook) & Hooks.ALL_HOOK_MASK == HOOK_FLAGS) return (bytes32(i), hook);
        }
        revert("no salt");
    }
}
