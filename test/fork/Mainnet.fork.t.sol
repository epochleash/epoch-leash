// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {FencedVault} from "../../src/FencedVault.sol";
import {LeaderLease} from "../../src/LeaderLease.sol";
import {UniswapV3Adapter, ISwapRouter02} from "../../src/adapters/UniswapV3Adapter.sol";
import {IERC20, IAggregatorV3, ISwapAdapter} from "../../src/interfaces/Interfaces.sol";


/// @notice Runs the vault against the real Robinhood Chain mainnet state: real WETH, USDG,
///         Chainlink ETH/USD and the Uniswap v3 WETH/USDG pool. No funds are spent; it is a local fork.
/// Run: RH_MAINNET_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-path test/fork/* -vv
contract MainnetForkTest is Test {
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant ETH_USD = 0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9;
    address constant ROUTER = 0xCaf681a66D020601342297493863E78C959E5cb2;
    uint24 constant FEE = 100;

    address owner = makeAddr("owner");
    address rook = makeAddr("rook");
    address brann = makeAddr("brann");
    address wren = makeAddr("wren");

    FencedVault vault;

    function setUp() public {
        string memory rpc = vm.envOr("RH_MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        // Foundry serves ArbSys on Arbitrum forks with the frozen fork block, which vm.roll cannot move.
        // Off the Arbitrum chain ids the vault clocks on block.number, which vm.roll does move. The ArbSys
        // path itself is exercised on the live testnet.
        vm.chainId(31337);

        UniswapV3Adapter adapter = new UniswapV3Adapter(ISwapRouter02(ROUTER), FEE);
        address[] memory reps = new address[](2);
        reps[0] = rook;
        reps[1] = brann;
        vault = new FencedVault(
            FencedVault.Config({
                owner: owner,
                replicas: reps,
                riskToken: IERC20(WETH),
                quoteToken: IERC20(USDG),
                adapter: ISwapAdapter(address(adapter)),
                oracle: IAggregatorV3(ETH_USD),
                leaseBlocks: 20,
                graceBlocks: 10,
                settleBlocks: 3,
                replicaTimelock: 50,
                unwindInterval: 5,
                stepBps: 2000,
                maxSlippageBps: 100,
                maxNotionalQuote: 5_000e6,
                tipQuote: 1e6,
                maxOracleAge: 90_000,
                minPokeGas: 300_000
            })
        );
        deal(WETH, address(vault), 1 ether);
        deal(USDG, address(vault), 2_000e6);
    }

    function _roll(uint256 k) internal {
        vm.roll(block.number + k);
    }

    function _minOut(bool isBuy, uint256 amountIn) internal view returns (uint256) {
        uint256 p = vault.oraclePrice(); // 8 decimals, USD per ETH
        uint256 fair = isBuy ? amountIn * 1e20 / p : amountIn * p / 1e20; // 18 <-> 6 decimals with 8-dec price
        return fair * 9_950 / 10_000; // 0.5% under oracle, inside the 1% cap
    }

    function test_fork_leaderTradesBothWays() public {
        bytes32 h_rook = vault.leaseStateHash();
        vm.prank(rook);
        vault.acquire(h_rook);
        (, uint64 epoch,) = vault.currentLease();

        uint256 mo1 = _minOut(false, 0.2 ether);
        vm.prank(rook);
        (uint256 spent, uint256 got) = vault.order(epoch, 1, false, 0.2 ether, mo1);
        emit log_named_uint("sold WETH", spent);
        emit log_named_uint("got USDG ", got);
        assertEq(spent, 0.2 ether);
        assertGt(got, 0);

        uint256 mo2 = _minOut(true, 300e6);
        vm.prank(rook);
        (spent, got) = vault.order(epoch, 2, true, 300e6, mo2);
        emit log_named_uint("spent USDG", spent);
        emit log_named_uint("got WETH  ", got);
        assertGt(got, 0);
    }

    function test_fork_staleEpochAndOutsiderRevert() public {
        bytes32 h_rook = vault.leaseStateHash();
        vm.prank(rook);
        vault.acquire(h_rook);
        (, uint64 e1,) = vault.currentLease();

        uint256 mo3 = _minOut(false, 0.1 ether);
        vm.prank(brann);
        vm.expectRevert(LeaderLease.NotHolder.selector);
        vault.order(e1, 1, false, 0.1 ether, mo3);

        _roll(20 + 3 + 1); // past expiry + D
        bytes32 h_brann = vault.leaseStateHash();
        vm.prank(brann);
        vault.acquire(h_brann);

        // Rook's late order from epoch 1 must not execute.
        uint256 mo4 = _minOut(false, 0.1 ether);
        vm.prank(rook);
        vm.expectRevert(LeaderLease.NotHolder.selector);
        vault.order(e1, 2, false, 0.1 ether, mo4);
    }

    function test_fork_orphanUnwindsToFlatThroughRealPool() public {
        bytes32 h_rook = vault.leaseStateHash();
        vm.prank(rook);
        vault.acquire(h_rook);
        _roll(20 + 10 + 1); // past expiry + G: orphaned
        assertTrue(vault.isOrphan());

        uint256 start = IERC20(WETH).balanceOf(address(vault));
        for (uint256 i; i < 5; ++i) {
            vm.prank(wren);
            vault.poke();
            uint256 bal = IERC20(WETH).balanceOf(address(vault));
            emit log_named_uint("WETH left", bal);
            assertLe(bal, vault.unwindTarget(start, uint32(i + 1)));
            _roll(5);
        }
        assertEq(IERC20(WETH).balanceOf(address(vault)), 0);
        assertEq(IERC20(USDG).balanceOf(wren), 5e6); // one tip per step that sold
    }
}
