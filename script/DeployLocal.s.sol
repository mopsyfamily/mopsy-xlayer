// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {FairLaunchFactory} from "../src/FairLaunchFactory.sol";
import {FairLaunchHook} from "../src/FairLaunchHook.sol";
import {ProtocolFeeVault} from "../src/ProtocolFeeVault.sol";
import {SocialFeeVault} from "../src/SocialFeeVault.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {XLayer} from "../src/XLayer.sol";

/// Deploys MOPSY onto a LOCAL anvil fork of X Layer for end-to-end tests. Never for a real network:
/// it only runs from anvil's public test account #0 holding anvil's test balance, which cannot exist on chain.
///   anvil --fork-url https://rpc.xlayer.tech --chain-id 196
///   forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
contract DeployLocal is Script {
    address constant ANVIL_0 = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
    address constant ANVIL_1 = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8; // owner
    address constant ANVIL_9 = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720; // protocol treasury (local only)
    // v2 roles, disposable placeholders (public anvil keys; local only)
    address constant ANVIL_5 = 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc; // social-claim attester
    address constant ANVIL_7 = 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955; // LP collector (Admin Wallet)
    address constant ANVIL_8 = 0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f; // LP fee recipient (Recipient Wallet)

    function run() external returns (FairLaunchHook hook, FairLaunchFactory factory) {
        require(block.chainid == XLayer.CHAIN_ID, "needs an X Layer fork (chain 196)");
        require(msg.sender == ANVIL_0, "local fork only: sender must be anvil test account #0");
        require(msg.sender.balance >= 1_000 ether, "local fork only: anvil test balance missing");

        uint64 nonce = vm.getNonce(msg.sender);
        address feeVault = vm.computeCreateAddress(msg.sender, nonce);
        address socialVault = vm.computeCreateAddress(msg.sender, nonce + 1);
        address predicted = vm.computeCreateAddress(msg.sender, nonce + 3);
        bytes32 initHash = keccak256(
            abi.encodePacked(
                type(FairLaunchHook).creationCode, abi.encode(XLayer.POOL_MANAGER, predicted, XLayer.WOKB, feeVault)
            )
        );
        (bytes32 salt, address hookAddr) = XLayer.mineSalt(XLayer.CREATE2_DEPLOYER, initHash);

        vm.startBroadcast();
        new ProtocolFeeVault(IERC20(XLayer.WOKB), ANVIL_9);
        SocialFeeVault social = new SocialFeeVault(IERC20(XLayer.WOKB), predicted, hookAddr, ANVIL_1, ANVIL_5, ANVIL_9);
        hook = new FairLaunchHook{salt: salt}(IPoolManager(XLayer.POOL_MANAGER), predicted, XLayer.WOKB, feeVault);
        factory = new FairLaunchFactory(
            ANVIL_1,
            IPoolManager(XLayer.POOL_MANAGER),
            IPositionManager(XLayer.POSITION_MANAGER),
            IAllowanceTransfer(XLayer.PERMIT2),
            hook,
            XLayer.quoteAssets(),
            social,
            ANVIL_7,
            ANVIL_8
        );
        vm.stopBroadcast();

        require(
            address(hook) == hookAddr && address(factory) == predicted && address(social) == socialVault,
            "address prediction failed"
        );
        console.log("FACTORY", address(factory));
        console.log("HOOK   ", address(hook));
        console.log("FEE_VAULT", feeVault);
        console.log("SOCIAL_VAULT", socialVault);
        console.log("LOCKER ", address(factory.locker()));
    }
}
