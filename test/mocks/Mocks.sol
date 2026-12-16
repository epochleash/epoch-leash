// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20, IAggregatorV3, ISwapAdapter} from "../../src/interfaces/Interfaces.sol";

contract MockERC20 is IERC20 {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, string memory s, uint8 d) {
        name = n;
        symbol = s;
        decimals = d;
    }

    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
        totalSupply += amt;
    }

    function burn(address from, uint256 amt) external {
        balanceOf[from] -= amt;
        totalSupply -= amt;
    }

    function transfer(address to, uint256 amt) external returns (bool) {
        balanceOf[msg.sender] -= amt;
        balanceOf[to] += amt;
        return true;
    }

    function transferFrom(address from, address to, uint256 amt) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amt;
        balanceOf[from] -= amt;
        balanceOf[to] += amt;
        return true;
    }

    function approve(address spender, uint256 amt) external returns (bool) {
        allowance[msg.sender][spender] = amt;
        return true;
    }
}

contract MockOracle is IAggregatorV3 {
    uint8 public immutable decimals;
    int256 public answer;
    uint256 public fixedUpdatedAt; // 0 = always fresh (block.timestamp)

    constructor(uint8 d, int256 a) {
        decimals = d;
        answer = a;
    }

    function set(int256 a) external {
        answer = a;
    }

    function setUpdatedAt(uint256 t) external {
        fixedUpdatedAt = t;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        uint256 t = fixedUpdatedAt == 0 ? block.timestamp : fixedUpdatedAt;
        return (1, answer, t, t, 1);
    }
}

/// @notice Venue mock. Fills at oracle price minus `slipBps`, fills only `fillBps` of the input (IOC partial
///         fill), and logs every swap so tests can check that nothing bypassed the vault's gates.
contract MockSwapAdapter is ISwapAdapter {
    MockOracle public immutable oracle;
    MockERC20 public immutable risk;
    MockERC20 public immutable quote;

    uint16 public fillBps = 10_000;
    uint16 public slipBps = 0;
    bool public failNext;

    struct SwapLog {
        address caller;
        address tokenIn;
        uint256 spent;
        uint256 received;
        uint256 blockNumber;
    }

    SwapLog[] public logs;

    constructor(MockOracle o, MockERC20 r, MockERC20 q) {
        oracle = o;
        risk = r;
        quote = q;
    }

    function setFillBps(uint16 b) external {
        fillBps = b;
    }

    function setSlipBps(uint16 b) external {
        slipBps = b;
    }

    function setFail(bool f) external {
        failNext = f;
    }

    function logCount() external view returns (uint256) {
        return logs.length;
    }

    function swapExactIn(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, address recipient)
        external
        returns (uint256 out)
    {
        require(!failNext, "mock: no liquidity");
        uint256 used = amountIn * fillBps / 10_000;
        if (used == 0) return 0;
        uint256 price = uint256(oracle.answer());
        uint256 od = 10 ** oracle.decimals();
        if (tokenIn == address(risk)) {
            out = used * price * (10 ** quote.decimals()) / (od * (10 ** risk.decimals()));
        } else {
            out = used * od * (10 ** risk.decimals()) / (price * (10 ** quote.decimals()));
        }
        out = out * (10_000 - slipBps) / 10_000;
        // Pro-rata min-out, like an IOC with a limit price.
        require(out * amountIn >= minAmountOut * used, "mock: slippage");
        MockERC20(tokenIn).transferFrom(msg.sender, address(this), used);
        MockERC20(tokenOut).mint(recipient, out);
        logs.push(SwapLog(msg.sender, tokenIn, used, out, block.number));
    }
}
