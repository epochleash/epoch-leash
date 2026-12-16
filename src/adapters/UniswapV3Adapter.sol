// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20, ISwapAdapter} from "../interfaces/Interfaces.sol";
import {SafeTransfer} from "../libraries/SafeTransfer.sol";

/// @notice Uniswap SwapRouter02 (no `deadline` field). This is the router Uniswap deploys on newer chains.
interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

/// @title UniswapV3Adapter
/// @notice Stateless single-pool adapter. Fill-or-revert: Uniswap enforces `amountOutMinimum`.
///         The vault re-checks the price from its own balance deltas anyway.
/// @dev Holds no funds between calls. Anyone may use it; there is nothing to steal.
contract UniswapV3Adapter is ISwapAdapter {
    using SafeTransfer for IERC20;

    ISwapRouter02 public immutable ROUTER;
    uint24 public immutable FEE;

    error BadConfig();

    constructor(ISwapRouter02 router, uint24 fee) {
        if (address(router) == address(0)) revert BadConfig();
        ROUTER = router;
        FEE = fee;
    }

    function swapExactIn(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, address recipient)
        external
        returns (uint256 amountOut)
    {
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenIn).forceApprove(address(ROUTER), amountIn);
        amountOut = ROUTER.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: FEE,
                recipient: recipient,
                amountIn: amountIn,
                amountOutMinimum: minAmountOut,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(tokenIn).forceApprove(address(ROUTER), 0);
    }
}
