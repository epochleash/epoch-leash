// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "../interfaces/Interfaces.sol";

/// @notice Minimal SafeERC20: tolerates tokens that return nothing (USDT-style).
library SafeTransfer {
    error TransferFailed();
    error ApproveFailed();

    function safeTransfer(IERC20 token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function safeTransferFrom(IERC20 token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = address(token).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    /// @dev Sets allowance to exactly `amount`, resetting to 0 first for tokens that require it.
    function forceApprove(IERC20 token, address spender, uint256 amount) internal {
        if (!_approve(token, spender, amount)) {
            if (!_approve(token, spender, 0) || !_approve(token, spender, amount)) revert ApproveFailed();
        }
    }

    function _approve(IERC20 token, address spender, uint256 amount) private returns (bool) {
        (bool ok, bytes memory data) = address(token).call(abi.encodeCall(IERC20.approve, (spender, amount)));
        return ok && (data.length == 0 || abi.decode(data, (bool)));
    }
}
