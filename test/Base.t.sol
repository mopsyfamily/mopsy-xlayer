// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20Mock} from "@openzeppelin/contracts/mocks/token/ERC20Mock.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {FairLaunchFactory} from "../src/FairLaunchFactory.sol";
import {FairLaunchHook} from "../src/FairLaunchHook.sol";
import {ProtocolFeeVault} from "../src/ProtocolFeeVault.sol";
import {ProtocolLPLocker} from "../src/ProtocolLPLocker.sol";
import {SocialFeeVault} from "../src/SocialFeeVault.sol";
import {LaunchToken} from "../src/LaunchToken.sol";
import {XLayer} from "../src/XLayer.sol";

interface IWOKB {
    function deposit() external payable;
}

/// Shared fork setup: real X Layer mainnet PoolManager, PositionManager, Permit2 and quote assets, pinned block.
/// Read-only fork; nothing is broadcast. Our contracts are deployed into the fork only.
abstract contract ForkBase is Test {
    uint256 constant FORK_BLOCK = 79_896_000;
    // tick of (quote per token) ~ 1e-8: 1B supply opens at ~10 quote of market cap.
    int24 constant START_TICK = -184_200;
    uint256 constant SUPPLY = 1_000_000_000 ether;

    IPoolManager pm = IPoolManager(XLayer.POOL_MANAGER);
    IPositionManager posm = IPositionManager(XLayer.POSITION_MANAGER);
    FairLaunchFactory factory;
    FairLaunchHook hook;
    ProtocolFeeVault feeVault;
    SocialFeeVault social;
    ProtocolLPLocker locker;
    PoolSwapTest router;

    address owner = makeAddr("mopsy-owner");
    address creator = makeAddr("mopsy-creator");
    address feeRecipient = makeAddr("mopsy-feeRecipient");
    address treasury = makeAddr("mopsy-treasury");
    address guardian = makeAddr("mopsy-guardian"); // the Treasury Safe on mainnet
    address alice = makeAddr("mopsy-alice");
    address bob = makeAddr("mopsy-bob");
    address eve = makeAddr("mopsy-eve");
    // v2 roles (placeholders): the LP Admin Wallet, the LP Recipient Wallet, and the social-claim attester key.
    address lpCollector = makeAddr("mopsy-lpCollector");
    address lpRecipient = makeAddr("mopsy-lpRecipient");
    uint256 attesterKey = 0xA77E57;
    address attester = vm.addr(attesterKey);

    address otherQuote; // an ERC-20 the factory owner allows as a quote and the hook still refuses

    function setUp() public virtual {
        // FORK_LATEST=true revalidates everything against current mainnet state instead of the pinned block.
        if (vm.envOr("FORK_LATEST", false)) vm.createSelectFork(vm.envOr("XLAYER_RPC_URL", string("xlayer")));
        else vm.createSelectFork(vm.envOr("XLAYER_RPC_URL", string("xlayer")), FORK_BLOCK);
        assertEq(block.chainid, XLayer.CHAIN_ID);
        vm.setNonce(address(this), 1_000); // the first addresses a Foundry test deploys to already hold WOKB on X Layer
        feeVault = new ProtocolFeeVault(IERC20(XLayer.WOKB), treasury);
        otherQuote = address(new ERC20Mock());
        uint64 nonce = vm.getNonce(address(this));
        // social vault (nonce), hook CREATE2 (nonce + 1), factory (nonce + 2)
        address predicted = vm.computeCreateAddress(address(this), nonce + 2);
        bytes32 initHash = keccak256(
            abi.encodePacked(
                type(FairLaunchHook).creationCode, abi.encode(address(pm), predicted, XLayer.WOKB, address(feeVault))
            )
        );
        (bytes32 salt, address hookAddr) = XLayer.mineSalt(address(this), initHash);
        social = new SocialFeeVault(IERC20(XLayer.WOKB), predicted, hookAddr, owner, attester, guardian);
        hook = new FairLaunchHook{salt: salt}(pm, predicted, XLayer.WOKB, address(feeVault));
        assertEq(address(hook), hookAddr);
        address[] memory quotes = new address[](2);
        (quotes[0], quotes[1]) = (XLayer.WOKB, otherQuote);
        factory = new FairLaunchFactory(
            owner, pm, posm, IAllowanceTransfer(XLayer.PERMIT2), hook, quotes, social, lpCollector, lpRecipient
        );
        assertEq(address(factory), predicted);
        locker = factory.locker();
        router = new PoolSwapTest(pm);
    }

    function _params(address quote) internal view returns (FairLaunchFactory.LaunchParams memory p) {
        p.name = "MOPSY Test";
        p.symbol = "MOPT";
        p.totalSupply = SUPPLY;
        p.quote = quote;
        p.startTick = START_TICK;
        p.buyFeeBps = 200;
        p.sellFeeBps = 300;
        p.rewardBps = 5_000;
        p.feeRecipient = feeRecipient;
    }

    function _launch(FairLaunchFactory.LaunchParams memory p) internal returns (uint256 id, LaunchToken t) {
        vm.prank(creator);
        address a;
        (id, a,) = factory.launch(p);
        t = LaunchToken(a);
    }

    /// Launch with the creator's initial buy of `value` OKB (sent as msg.value). Returns the tokens it bought.
    function _launchBuy(FairLaunchFactory.LaunchParams memory p, uint256 value)
        internal
        returns (uint256 id, LaunchToken t, uint256 bought)
    {
        vm.deal(creator, creator.balance + value);
        vm.prank(creator);
        address a;
        (id, a, bought) = factory.launch{value: value}(p);
        t = LaunchToken(a);
    }

    /// Hook fees traders paid that are not paid out yet: this pool's creator side plus every pool's protocol part.
    /// Equals the whole hook fee only while a test trades a single pool between readings.
    function _fees(PoolId pid) internal view returns (uint256) {
        return hook.pendingFees(pid) + hook.pendingProtocol();
    }

    function _key(uint256 id) internal view returns (PoolKey memory key) {
        FairLaunchFactory.Launch memory l = factory.getLaunch(id);
        bool tokenIs0 = l.token < l.quote;
        key = PoolKey(
            Currency.wrap(tokenIs0 ? l.token : l.quote),
            Currency.wrap(tokenIs0 ? l.quote : l.token),
            factory.LP_FEE(),
            factory.TICK_SPACING(),
            IHooks(address(hook))
        );
    }

    /// The Admin Wallet collects one launch's LP fees; they go to the Recipient Wallet.
    function _collect(uint256 positionId) internal {
        uint256[] memory ids = new uint256[](1);
        ids[0] = positionId;
        vm.prank(lpCollector);
        locker.collectFees(ids);
    }

    function _fundWokb(address to, uint256 amount) internal {
        vm.deal(to, amount);
        vm.prank(to);
        IWOKB(XLayer.WOKB).deposit{value: amount}();
    }

    /// exactIn: amount < 0. Returns the caller's balance delta. No price limit.
    function _swap(address who, uint256 id, bool buy, int256 amountSpecified) internal returns (BalanceDelta d) {
        FairLaunchFactory.Launch memory l = factory.getLaunch(id);
        bool zeroForOne = buy == (l.quote < l.token); // buying sends quote in
        return
            _swapAt(
                who, id, buy, amountSpecified, zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            );
    }

    function _swapAt(address who, uint256 id, bool buy, int256 amountSpecified, uint160 limit)
        internal
        returns (BalanceDelta d)
    {
        FairLaunchFactory.Launch memory l = factory.getLaunch(id);
        bool zeroForOne = buy == (l.quote < l.token);
        vm.startPrank(who);
        IERC20(l.quote).approve(address(router), type(uint256).max);
        IERC20(l.token).approve(address(router), type(uint256).max);
        d = router.swap(
            _key(id), SwapParams(zeroForOne, amountSpecified, limit), PoolSwapTest.TestSettings(false, false), ""
        );
        vm.stopPrank();
    }

    /// External wrapper so tests can try/catch a swap.
    function swapExt(address who, uint256 id, bool buy, int256 amountSpecified, uint160 limit)
        external
        returns (BalanceDelta)
    {
        return _swapAt(who, id, buy, amountSpecified, limit);
    }

    /// The exact revert the PoolManager raises when the hook rejects a partial fill.
    function _partialFillErr() internal view returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            address(hook),
            IHooks.afterSwap.selector,
            abi.encodeWithSelector(FairLaunchHook.PartialFill.selector),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }
}
