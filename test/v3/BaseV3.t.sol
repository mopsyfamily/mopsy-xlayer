// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {FairLaunchFactoryV3} from "../../src/FairLaunchFactoryV3.sol";
import {FairLaunchHook} from "../../src/FairLaunchHook.sol";
import {ProtocolFeeVault} from "../../src/ProtocolFeeVault.sol";
import {ProtocolLPLocker} from "../../src/ProtocolLPLocker.sol";
import {SocialFeeVaultV3} from "../../src/SocialFeeVaultV3.sol";
import {BondingCurveV3} from "../../src/BondingCurveV3.sol";
import {LaunchToken} from "../../src/LaunchToken.sol";
import {TokenLocker} from "../../src/TokenLocker.sol";
import {XLayer} from "../../src/XLayer.sol";
import {XLayerV2} from "../helpers/XLayerV2.sol";

/// V3 fork setup on real X Layer mainnet Uniswap v4: the V2 contracts and the MOPSY token are created on the fork first
/// (XLayerV2), then V3 with MOPSY as quote and the shared ProtocolFeeVault. Read-only fork: nothing is broadcast.
abstract contract ForkBaseV3 is XLayerV2 {
    uint256 constant FORK_BLOCK = 79_896_000;
    uint256 constant SUPPLY = 1_000_000_000 ether;
    // tick of (MOPSY per token) ~ 0.01: a 1B supply opens at ~10M MOPSY of market cap, like the bonding start.
    int24 constant START_TICK = -46_000;

    address MOPSY;
    address FEE_VAULT; // shared with V2
    address TREASURY_SAFE;
    address OWNER_SAFE;
    address V2_HOOK;
    address TOKEN_LOCKER;
    uint256 constant WINDOW_FLOOR = 5_000_000 ether; // the approved V3 claim window floor (owner, 2026-12-13)

    IPoolManager pm = IPoolManager(XLayer.POOL_MANAGER);
    IPositionManager posm = IPositionManager(XLayer.POSITION_MANAGER);
    IERC20 mopsy;
    FairLaunchFactoryV3 factory;
    FairLaunchHook hook;
    SocialFeeVaultV3 social;
    ProtocolLPLocker locker;
    BondingCurveV3 bonding;
    PoolSwapTest router;

    address creator = makeAddr("mopsy-creator");
    address feeRecipient = makeAddr("mopsy-feeRecipient");
    address guardian = makeAddr("mopsy-guardian");
    address alice = makeAddr("mopsy-alice");
    address bob = makeAddr("mopsy-bob");
    address lpCollector = makeAddr("mopsy-lpCollector");
    uint256 attesterKey = 0xA77E57;
    address attester = vm.addr(attesterKey);

    function setUp() public virtual {
        if (vm.envOr("FORK_LATEST", false)) vm.createSelectFork(vm.envOr("XLAYER_RPC_URL", string("xlayer")));
        else vm.createSelectFork(vm.envOr("XLAYER_RPC_URL", string("xlayer")), FORK_BLOCK);
        assertEq(block.chainid, XLayer.CHAIN_ID);
        _setUpV2();
        (MOPSY, FEE_VAULT, TREASURY_SAFE, OWNER_SAFE, V2_HOOK) = (mopsyToken, feeVault, treasurySafe, ownerSafe, v2Hook);
        mopsy = IERC20(MOPSY);
        TOKEN_LOCKER = address(new TokenLocker());
        assertEq(address(ProtocolFeeVault(FEE_VAULT).treasury()), TREASURY_SAFE);

        uint64 nonce = vm.getNonce(address(this));
        // social vault (nonce), hook CREATE2 (nonce + 1), factory (nonce + 2)
        address predicted = vm.computeCreateAddress(address(this), nonce + 2);
        bytes32 initHash = keccak256(
            abi.encodePacked(type(FairLaunchHook).creationCode, abi.encode(address(pm), predicted, MOPSY, FEE_VAULT))
        );
        (bytes32 salt, address hookAddr) = XLayer.mineSalt(address(this), initHash);
        social = new SocialFeeVaultV3(mopsy, WINDOW_FLOOR, predicted, hookAddr, OWNER_SAFE, attester, guardian);
        hook = new FairLaunchHook{salt: salt}(pm, predicted, MOPSY, FEE_VAULT);
        assertEq(address(hook), hookAddr);
        factory = new FairLaunchFactoryV3(
            OWNER_SAFE, pm, posm, IAllowanceTransfer(XLayer.PERMIT2), hook, social, lpCollector, TREASURY_SAFE
        );
        assertEq(address(factory), predicted);
        locker = factory.locker();
        bonding = factory.bonding();
        router = new PoolSwapTest(pm);
    }

    function _params() internal view returns (FairLaunchFactoryV3.LaunchParams memory p) {
        p.name = "V3 Test";
        p.symbol = "V3T";
        p.totalSupply = SUPPLY;
        p.quote = MOPSY;
        p.startTick = START_TICK;
        p.buyFeeBps = 200;
        p.sellFeeBps = 300;
        p.rewardBps = 5_000;
        p.feeRecipient = feeRecipient;
    }

    function _bondingParams() internal view returns (FairLaunchFactoryV3.LaunchParams memory p) {
        p = _params();
        p.startTick = 0;
    }

    function _fund(address to, uint256 amount) internal {
        deal(MOPSY, to, mopsy.balanceOf(to) + amount);
    }

    function _launch(FairLaunchFactoryV3.LaunchParams memory p)
        internal
        returns (uint256 id, LaunchToken t, uint256 bought)
    {
        if (p.buyAmount != 0) {
            _fund(creator, p.buyAmount);
            vm.prank(creator);
            mopsy.approve(address(factory), p.buyAmount);
        }
        vm.prank(creator);
        address a;
        (id, a, bought) = factory.launch(p);
        t = LaunchToken(a);
    }

    function _launchBonding(FairLaunchFactoryV3.LaunchParams memory p)
        internal
        returns (uint256 id, LaunchToken t, uint256 bought)
    {
        if (p.buyAmount != 0) {
            _fund(creator, p.buyAmount);
            vm.prank(creator);
            mopsy.approve(address(factory), p.buyAmount);
        }
        vm.prank(creator);
        address a;
        (id, a, bought) = factory.launchBonding(p);
        t = LaunchToken(a);
    }

    function _curveBuy(address who, address token, uint256 amount) internal returns (uint256 out) {
        _fund(who, amount);
        vm.startPrank(who);
        mopsy.approve(address(bonding), amount);
        out = bonding.buy(token, amount, 0, block.timestamp);
        vm.stopPrank();
    }

    function _curveSell(address who, address token, uint256 amount) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(token).approve(address(bonding), amount);
        out = bonding.sell(token, amount, 0, block.timestamp);
        vm.stopPrank();
    }

    function _key(uint256 id) internal view returns (PoolKey memory key) {
        FairLaunchFactoryV3.Launch memory l = factory.getLaunch(id);
        bool tokenIs0 = l.token < l.quote;
        key = PoolKey(
            Currency.wrap(tokenIs0 ? l.token : l.quote),
            Currency.wrap(tokenIs0 ? l.quote : l.token),
            factory.LP_FEE(),
            factory.TICK_SPACING(),
            IHooks(address(hook))
        );
    }

    /// exactIn: amount < 0. Swaps a V3 pool directly through the PoolManager test router.
    function _swap(address who, uint256 id, bool buy, int256 amountSpecified) internal returns (BalanceDelta d) {
        FairLaunchFactoryV3.Launch memory l = factory.getLaunch(id);
        bool zeroForOne = buy == (l.quote < l.token);
        vm.startPrank(who);
        mopsy.approve(address(router), type(uint256).max);
        IERC20(l.token).approve(address(router), type(uint256).max);
        d = router.swap(
            _key(id),
            SwapParams(
                zeroForOne, amountSpecified, zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            ),
            PoolSwapTest.TestSettings(false, false),
            ""
        );
        vm.stopPrank();
    }
}
