// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {FencedVault} from "../src/FencedVault.sol";
import {IERC20, IAggregatorV3, ISwapAdapter} from "../src/interfaces/Interfaces.sol";
import {MockERC20, MockOracle, MockSwapAdapter} from "./mocks/Mocks.sol";

abstract contract Base is Test {
    uint64 constant L = 20;
    uint64 constant G = 10;
    uint64 constant D = 3;
    uint64 constant TIMELOCK = 50;
    uint64 constant K = 5;
    uint16 constant STEP_BPS = 2000; // 20%
    uint16 constant SLIP_BPS = 100; // 1%
    uint256 constant MAX_NOTIONAL = 100_000e6;
    uint256 constant TIP = 1e6;
    uint256 constant PRICE = 3000e8; // 3000 USDG per WETH

    address owner = makeAddr("owner");
    address alice = makeAddr("replicaA");
    address bob = makeAddr("replicaB");
    address eve = makeAddr("outsider");
    address keeper = makeAddr("keeper");

    MockERC20 weth;
    MockERC20 usdg;
    MockOracle oracle;
    MockSwapAdapter venue;
    FencedVault vault;

    function setUp() public virtual {
        vm.roll(100);
        vm.warp(1_700_000_000);
        weth = new MockERC20("Wrapped Ether", "WETH", 18);
        usdg = new MockERC20("Global Dollar", "USDG", 6);
        oracle = new MockOracle(8, int256(PRICE));
        venue = new MockSwapAdapter(oracle, weth, usdg);

        address[] memory reps = new address[](2);
        reps[0] = alice;
        reps[1] = bob;
        vault = new FencedVault(
            FencedVault.Config({
                owner: owner,
                replicas: reps,
                riskToken: IERC20(address(weth)),
                quoteToken: IERC20(address(usdg)),
                adapter: ISwapAdapter(address(venue)),
                oracle: IAggregatorV3(address(oracle)),
                leaseBlocks: L,
                graceBlocks: G,
                settleBlocks: D,
                replicaTimelock: TIMELOCK,
                unwindInterval: K,
                stepBps: STEP_BPS,
                maxSlippageBps: SLIP_BPS,
                maxNotionalQuote: MAX_NOTIONAL,
                tipQuote: TIP,
                maxOracleAge: 3600,
                minPokeGas: 150_000
            })
        );
        weth.mint(address(vault), 10 ether);
        usdg.mint(address(vault), 10_000e6);
    }

    // ---------------------------------------------------------------- helpers

    function _acquire(address who) internal returns (uint64 epoch) {
        bytes32 h = vault.leaseStateHash();
        vm.prank(who);
        vault.acquire(h);
        (, epoch,) = vault.currentLease();
    }

    function _roll(uint256 n) internal {
        vm.roll(block.number + n);
        vm.warp(block.timestamp + n * 2);
    }

    function _expiry() internal view returns (uint64 e) {
        (,, e) = vault.currentLease();
    }

    /// @dev Fair min-out for selling `amt` WETH, at the allowed slippage floor.
    function _minOutSell(uint256 amt) internal pure returns (uint256) {
        return amt * 3000 / 1e12 * (10_000 - SLIP_BPS) / 10_000;
    }
}
