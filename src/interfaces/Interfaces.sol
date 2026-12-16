// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function decimals() external view returns (uint8);
}

/// @notice Chainlink-style price feed.
interface IAggregatorV3 {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @notice The only venue-specific piece. The vault approves `amountIn`, calls this, then measures
///         its own balance deltas. It never trusts the return value. A partial fill is allowed
///         (IOC semantics); the vault checks the price of whatever was filled.
interface ISwapAdapter {
    function swapExactIn(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, address recipient)
        external
        returns (uint256 amountOut);
}

/// @notice Arbitrum precompile. On Arbitrum chains `block.number` is the *parent* chain block number,
///         so the L2 block number must come from here.
interface IArbSys {
    function arbBlockNumber() external view returns (uint256);
}
