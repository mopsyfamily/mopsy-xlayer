// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {FairLaunchFactory} from "../../src/FairLaunchFactory.sol";
import {FairLaunchHook} from "../../src/FairLaunchHook.sol";
import {ProtocolFeeVault} from "../../src/ProtocolFeeVault.sol";
import {SocialFeeVault} from "../../src/SocialFeeVault.sol";
import {XLayer} from "../../src/XLayer.sol";
import {DeployChecks} from "../../script/DeployChecks.sol";

interface ISafeFactory {
    function createProxyWithNonce(address singleton, bytes memory init, uint256 salt) external returns (address);
}

interface ISafeInit {
    function setup(address[] calldata, uint256, address, bytes calldata, address, address, uint256, address payable)
        external;
}

/// What must exist on X Layer before V3 (TOKEN/MOPSY) can be deployed, created on the fork in the launch order: two Safes,
/// the V2 contracts, and the MOPSY token launched through the V2 factory with an OKB buy.
abstract contract XLayerV2 is Test {
    address internal ownerSafe;
    address internal treasurySafe;
    address internal feeVault;
    address internal v2Hook;
    address internal mopsyToken;

    function _setUpV2() internal {
        vm.setNonce(address(this), 1_000); // the first addresses a Foundry test deploys to already hold WOKB on X Layer
        ownerSafe = _newSafe("owner");
        treasurySafe = _newSafe("treasury");
        feeVault = address(new ProtocolFeeVault(IERC20(XLayer.WOKB), treasurySafe));
        uint64 nonce = vm.getNonce(address(this));
        address predicted = vm.computeCreateAddress(address(this), nonce + 2);
        bytes32 salt;
        (salt, v2Hook) = XLayer.mineSalt(
            address(this),
            keccak256(
                abi.encodePacked(
                    type(FairLaunchHook).creationCode, abi.encode(XLayer.POOL_MANAGER, predicted, XLayer.WOKB, feeVault)
                )
            )
        );
        SocialFeeVault social = new SocialFeeVault(
            IERC20(XLayer.WOKB), predicted, v2Hook, ownerSafe, makeAddr("v2-attester"), treasurySafe
        );
        FairLaunchHook hook =
            new FairLaunchHook{salt: salt}(IPoolManager(XLayer.POOL_MANAGER), predicted, XLayer.WOKB, feeVault);
        FairLaunchFactory v2 = new FairLaunchFactory(
            ownerSafe,
            IPoolManager(XLayer.POOL_MANAGER),
            IPositionManager(XLayer.POSITION_MANAGER),
            IAllowanceTransfer(XLayer.PERMIT2),
            hook,
            XLayer.quoteAssets(),
            social,
            makeAddr("v2-collector"),
            treasurySafe
        );
        assertEq(address(v2), predicted);

        FairLaunchFactory.LaunchParams memory p;
        p.name = "MOPSY";
        p.symbol = "MOPSY";
        p.totalSupply = 1_000_000_000 ether;
        p.quote = XLayer.WOKB;
        p.startTick = -201_000; // about 1.9 OKB ($3,000) of market cap
        p.buyFeeBps = 100;
        p.sellFeeBps = 100;
        p.feeRecipient = treasurySafe;
        address team = makeAddr("mopsy-team");
        vm.deal(team, 0.1 ether);
        vm.prank(team);
        (, mopsyToken,) = v2.launch{value: 0.1 ether}(p);
    }

    function _newSafe(string memory tag) internal returns (address) {
        address[] memory s = new address[](3);
        for (uint256 i; i < 3; ++i) {
            s[i] = makeAddr(string.concat(tag, "-signer-", vm.toString(i)));
        }
        bytes memory init = abi.encodeCall(
            ISafeInit.setup,
            (s, 2, address(0), "", DeployChecks.SAFE_FALLBACK_1_4_1, address(0), 0, payable(address(0)))
        );
        return ISafeFactory(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67)
            .createProxyWithNonce(DeployChecks.SAFE_L2_1_4_1, init, uint256(keccak256(bytes(tag))));
    }

    /// The MOPSY/WOKB pool (V2 hook), in address order.
    function _mopsyKey() internal view returns (PoolKey memory) {
        (address a, address b) = mopsyToken < XLayer.WOKB ? (mopsyToken, XLayer.WOKB) : (XLayer.WOKB, mopsyToken);
        return PoolKey(Currency.wrap(a), Currency.wrap(b), 10_000, 200, IHooks(v2Hook));
    }
}
