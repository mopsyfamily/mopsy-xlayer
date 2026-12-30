// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DeployV3} from "../../script/DeployV3.s.sol";
import {FairLaunchFactoryV3} from "../../src/FairLaunchFactoryV3.sol";
import {FairLaunchHook} from "../../src/FairLaunchHook.sol";
import {BondingCurveV3} from "../../src/BondingCurveV3.sol";
import {XLayerV2} from "../helpers/XLayerV2.sol";

/// Deployment rehearsal: runs script/DeployV3.s.sol itself on an X Layer mainnet fork with an Owner Safe,
/// Treasury Safe, fee vault and MOPSY token created on it (all its pre- and post-deploy checks), then launches through the result.
contract DeployV3ForkTest is XLayerV2 {
    address lpCollector = makeAddr("lp-collector");
    address attester = makeAddr("attester");

    function setUp() public {
        vm.createSelectFork(vm.envOr("XLAYER_RPC_URL", string("xlayer")), 79_896_000);
        _setUpV2(); // its own call: two salt searches in one test exceed the EVM memory limit
    }

    function test_rehearsal_deployChecksAndLaunch() public {
        (address MOPSY, address OWNER_SAFE, address TREASURY_SAFE) = (mopsyToken, ownerSafe, treasurySafe);
        vm.setEnv("MOPSY", vm.toString(MOPSY));
        vm.setEnv("FEE_VAULT", vm.toString(feeVault));
        vm.setEnv("OWNER", vm.toString(OWNER_SAFE));
        vm.setEnv("TREASURY", vm.toString(TREASURY_SAFE));
        vm.setEnv("LP_COLLECTOR", vm.toString(lpCollector));
        vm.setEnv("ATTESTER", vm.toString(attester));
        vm.setEnv("DEPLOY_PLAN", "deployments/196-v3.test.plan.json");
        DeployV3 d = new DeployV3();
        vm.deal(address(this), 1 ether); // this test is the deployer
        // A MOPSY launched by anyone but the named wallet is a copycat: refused.
        vm.setEnv("MOPSY_CREATOR", vm.toString(makeAddr("someone-else")));
        vm.expectRevert("quote: MOPSY was not launched by MOPSY_CREATOR");
        d.run();
        vm.setEnv("MOPSY_CREATOR", vm.toString(makeAddr("mopsy-team")));
        (FairLaunchHook hook, FairLaunchFactoryV3 factory) = d.run();

        // The script's own checks passed; repeat them as an independent read of the result.
        d.postDeploy(hook, factory, OWNER_SAFE, TREASURY_SAFE, lpCollector, attester, true);

        // Smoke: a Direct launch with a creator buy, and a Bonding launch with a curve buy, all in MOPSY.
        address creator = makeAddr("mopsy-creator");
        deal(MOPSY, creator, 2_000_000 ether);
        FairLaunchFactoryV3.LaunchParams memory p;
        p.name = "Rehearsal";
        p.symbol = "RHR";
        p.totalSupply = 1_000_000_000 ether;
        p.quote = MOPSY;
        p.startTick = -46_000;
        p.buyFeeBps = 100;
        p.sellFeeBps = 200;
        p.feeRecipient = creator;
        p.buyAmount = 1_000_000 ether;
        vm.startPrank(creator);
        IERC20(MOPSY).approve(address(factory), type(uint256).max);
        (,, uint256 bought) = factory.launch(p);
        p.startTick = 0;
        p.buyAmount = 0;
        (, address bt,) = factory.launchBonding(p);
        BondingCurveV3 curve = factory.bonding();
        IERC20(MOPSY).approve(address(curve), 1_000_000 ether);
        uint256 out = curve.buy(bt, 1_000_000 ether, 1, block.timestamp);
        vm.stopPrank();
        assertGt(bought, 0);
        assertGt(out, 0);
        assertEq(factory.launchCount(), 2);
    }
}
