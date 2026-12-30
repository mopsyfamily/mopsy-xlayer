// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {FairLaunchFactory} from "../src/FairLaunchFactory.sol";
import {XLayer} from "../src/XLayer.sol";

/// Launches a stand-in MOPSY token through the V2 factory on a LOCAL anvil fork, for the V3 rehearsal and end-to-end
/// tests (V3 is quoted in MOPSY). Never for a real network: only anvil's public account #0 with its test balance. The
/// real MOPSY is launched by the team on the website, without holder rewards: DeployV3 refuses a MOPSY that has them.
///   FACTORY=<V2 factory> TREASURY=<fee recipient> forge script script/LaunchMopsyLocal.s.sol \
///     --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
contract LaunchMopsyLocal is Script {
    function run() external returns (address token) {
        require(block.chainid == XLayer.CHAIN_ID, "needs an X Layer fork (chain 196)");
        require(msg.sender == 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266, "local fork only: anvil test account #0");
        require(msg.sender.balance >= 1_000 ether, "local fork only: anvil test balance missing");
        FairLaunchFactory factory = FairLaunchFactory(vm.envAddress("FACTORY"));
        FairLaunchFactory.LaunchParams memory p;
        p.name = "MOPSY";
        p.symbol = "MOPSY";
        p.totalSupply = 1_000_000_000 ether;
        p.quote = XLayer.WOKB;
        p.startTick = -171_800; // about 34 OKB ($3,000) of market cap
        p.buyFeeBps = 100;
        p.sellFeeBps = 100;
        p.feeRecipient = vm.envAddress("TREASURY");
        vm.startBroadcast();
        (, token,) = factory.launch{value: 2.7 ether}(p); // a creator buy, so the pool holds WOKB to route through
        vm.stopBroadcast();
        console.log("MOPSY", token);
        console.log("HOOK ", address(factory.hook()));
    }
}
