// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {FencedVault} from "../src/FencedVault.sol";
import {UniswapV3Adapter, ISwapRouter02} from "../src/adapters/UniswapV3Adapter.sol";
import {IERC20, IAggregatorV3, ISwapAdapter} from "../src/interfaces/Interfaces.sol";
import {MockERC20, MockOracle, MockSwapAdapter} from "../test/mocks/Mocks.sol";

/// @notice Deploys an Epoch vault.
///
/// Mainnet (chain 4663): real WETH / USDG, Chainlink ETH/USD, Uniswap v3 WETH/USDG 0.01% pool.
/// Testnet (chain 46630): Uniswap and Chainlink are not there, so it deploys mock tokens, a mock oracle and
///                        a mock venue. The lease, fencing and unwind logic are the same contract either way.
///
/// Env:
///   PRIVATE_KEY        deployer key (pays gas)
///   OWNER              vault owner, the only address that can withdraw (default: deployer)
///   REPLICAS           comma-separated replica addresses
///   MAX_NOTIONAL_USDG  per-order cap in whole USDG (default 500)
///   LEASE_BLOCKS / GRACE_BLOCKS / SETTLE_BLOCKS / UNWIND_BLOCKS  override L / G / D / K (local tests)
///
/// Block timing on Robinhood Chain is ~9.5 L2 blocks per second (measured), so:
///   L = 1800  (~3 min lease, renewed every ~90 s: ~960 renews/day, ~0.0012 ETH/day at 0.02 gwei)
///   D = 20    (~2 s settle; swaps are synchronous, so this only absorbs RPC skew)
///   G = 1800  (~3 min after expiry before anyone may brake)
///   K = 600   (~60 s between unwind steps), 20% per step, 5 steps to flat
///   replica timelock = 864000 (~1 day)
contract Deploy is Script {
    // Robinhood Chain mainnet, verified on-chain (symbol/decimals, router.factory/WETH9, feed description).
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant ETH_USD = 0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9;
    address constant ROUTER = 0xCaf681a66D020601342297493863E78C959E5cb2;
    uint24 constant FEE = 100; // deepest WETH/USDG pool

    function run() external returns (FencedVault vault) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address owner = vm.envOr("OWNER", deployer);
        address[] memory replicas = vm.envAddress("REPLICAS", ",");
        uint256 cap = vm.envOr("MAX_NOTIONAL_USDG", uint256(500));

        vm.startBroadcast(pk);

        address risk;
        address quote;
        address oracle;
        address adapter;
        uint256 maxOracleAge;

        // MAINNET_VENUE=true on a local fork of mainnet (anvil --fork-url ... --chain-id 31337) uses the real
        // WETH/USDG pool and Chainlink feed, so the bots can be exercised end to end without real money.
        bool realVenue = block.chainid == 4663 || vm.envOr("MAINNET_VENUE", false);
        if (realVenue) {
            risk = WETH;
            quote = USDG;
            oracle = ETH_USD;
            adapter = address(new UniswapV3Adapter(ISwapRouter02(ROUTER), FEE));
            maxOracleAge = 90_000; // Chainlink heartbeat (24 h) plus margin
        } else if (block.chainid == 46630 || block.chainid == 31337) {
            MockERC20 w = new MockERC20("Test Wrapped Ether", "tWETH", 18);
            MockERC20 u = new MockERC20("Test Global Dollar", "tUSDG", 6);
            MockOracle o = new MockOracle(8, 1_377e8);
            adapter = address(new MockSwapAdapter(o, w, u));
            (risk, quote, oracle) = (address(w), address(u), address(o));
            maxOracleAge = 3_600;
        } else {
            revert("unsupported chain");
        }

        vault = new FencedVault(
            FencedVault.Config({
                owner: owner,
                replicas: replicas,
                riskToken: IERC20(risk),
                quoteToken: IERC20(quote),
                adapter: ISwapAdapter(adapter),
                oracle: IAggregatorV3(oracle),
                leaseBlocks: uint64(vm.envOr("LEASE_BLOCKS", uint256(1_800))),
                graceBlocks: uint64(vm.envOr("GRACE_BLOCKS", uint256(1_800))),
                settleBlocks: uint64(vm.envOr("SETTLE_BLOCKS", uint256(20))),
                replicaTimelock: 864_000,
                unwindInterval: uint64(vm.envOr("UNWIND_BLOCKS", uint256(600))),
                stepBps: 2_000,
                maxSlippageBps: 100,
                maxNotionalQuote: cap * 1e6,
                tipQuote: 0.5e6,
                maxOracleAge: maxOracleAge,
                minPokeGas: 300_000
            })
        );

        if (!realVenue) {
            // Testnet: seed the vault so the demo has something to trade and unwind.
            MockERC20(risk).mint(address(vault), 2 ether);
            MockERC20(quote).mint(address(vault), 5_000e6);
        }

        vm.stopBroadcast();

        console2.log("chain   ", block.chainid);
        console2.log("vault   ", address(vault));
        console2.log("adapter ", adapter);
        console2.log("risk    ", risk);
        console2.log("quote   ", quote);
        console2.log("oracle  ", oracle);
        console2.log("owner   ", owner);
    }
}
