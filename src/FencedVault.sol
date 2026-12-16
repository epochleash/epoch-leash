// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LeaderLease} from "./LeaderLease.sol";
import {IERC20, IAggregatorV3, ISwapAdapter} from "./interfaces/Interfaces.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";

/// @title FencedVault
/// @notice Spot vault on Robinhood Chain. Holds a risk token (e.g. WETH) and a quote token (e.g. USDG).
///         - Only the live lease holder can trade, and only with the current epoch and a fresh nonce.
///         - Trades settle synchronously in the same tx (Uniswap), so there are no in-flight orders and no
///           resting orders. Fencing is exact.
///         - If no leader holds the lease for more than G blocks, anyone may `poke()` to sell the risk
///           token down toward a target schedule, one step every K blocks, and earn a small tip.
///         - The leader can never withdraw. Only the owner can.
contract FencedVault is LeaderLease {
    using SafeTransfer for IERC20;

    // ---------------------------------------------------------------- config

    struct Config {
        address owner;
        address[] replicas;
        IERC20 riskToken;
        IERC20 quoteToken;
        ISwapAdapter adapter;
        IAggregatorV3 oracle; // price of 1 risk token in quote units
        uint64 leaseBlocks; // L
        uint64 graceBlocks; // G
        uint64 settleBlocks; // D (can be 0 here: swaps are synchronous)
        uint64 replicaTimelock;
        uint64 unwindInterval; // K
        uint16 stepBps; // fraction of the orphan-start size removed per step
        uint16 maxSlippageBps; // vs oracle, for both leader trades and unwind
        uint256 maxNotionalQuote; // per leader order, in quote units
        uint256 tipQuote; // paid to the poker per unwind step that sells something
        uint256 maxOracleAge; // seconds
        uint256 minPokeGas; // gas floor so a keeper can't make the unwind swap fail on purpose
    }

    IERC20 public immutable RISK;
    IERC20 public immutable QUOTE;
    ISwapAdapter public immutable ADAPTER;
    IAggregatorV3 public immutable ORACLE;
    uint64 public immutable UNWIND_INTERVAL;
    uint16 public immutable STEP_BPS;
    uint16 public immutable MAX_SLIPPAGE_BPS;
    uint256 public immutable MAX_NOTIONAL_QUOTE;
    uint256 public immutable TIP_QUOTE;
    uint256 public immutable MAX_ORACLE_AGE;
    uint256 public immutable MIN_POKE_GAS;
    uint8 internal immutable RISK_DEC;
    uint8 internal immutable QUOTE_DEC;
    uint8 internal immutable ORACLE_DEC;

    uint16 internal constant BPS = 10_000;

    // ---------------------------------------------------------------- state

    uint64 public lastNonce; // global, never reset

    struct Orphan {
        uint64 startBlock; // 0 = not unwinding
        uint64 lastPokeBlock;
        uint32 step;
        uint256 startSize; // risk balance when unwind began
    }

    Orphan public orphan;
    uint256 private _locked = 1;

    // ---------------------------------------------------------------- events

    event OrderSent(
        uint64 indexed epoch, uint64 indexed nonce, uint256 cloid, bool isBuy, uint256 spent, uint256 received
    );
    event Orphaned(uint64 atBlock, uint256 startSize);
    event Poked(
        address indexed keeper, uint32 step, uint256 target, uint256 sizeBefore, uint256 sold, uint256 received, uint256 tip
    );
    event UnwindSwapFailed(uint32 step, bytes reason);
    event OrphanCleared(uint64 indexed newEpoch);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    // ---------------------------------------------------------------- errors

    error BadNonce(uint64 given, uint64 last);
    error NotionalTooLarge(uint256 notional, uint256 cap);
    error MinOutTooLow(uint256 minOut, uint256 floor);
    error PriceTooBad();
    error OverSpent();
    error NotOrphan();
    error PokeTooSoon(uint64 nextBlock, uint64 nowBlock);
    error OracleStale();
    error OracleBad();
    error Reentrancy();
    error OnlySelf();
    error NotEnoughGas();
    error ZeroAmount();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(Config memory c)
        LeaderLease(c.owner, c.leaseBlocks, c.graceBlocks, c.settleBlocks, c.replicaTimelock, c.replicas)
    {
        if (
            address(c.riskToken) == address(0) || address(c.quoteToken) == address(0) || c.riskToken == c.quoteToken
                || address(c.adapter) == address(0) || address(c.oracle) == address(0) || c.unwindInterval == 0
                || c.stepBps == 0 || c.stepBps > BPS || c.maxSlippageBps >= BPS
        ) revert BadConfig();
        RISK = c.riskToken;
        QUOTE = c.quoteToken;
        ADAPTER = c.adapter;
        ORACLE = c.oracle;
        UNWIND_INTERVAL = c.unwindInterval;
        STEP_BPS = c.stepBps;
        MAX_SLIPPAGE_BPS = c.maxSlippageBps;
        MAX_NOTIONAL_QUOTE = c.maxNotionalQuote;
        TIP_QUOTE = c.tipQuote;
        MAX_ORACLE_AGE = c.maxOracleAge;
        MIN_POKE_GAS = c.minPokeGas;
        RISK_DEC = c.riskToken.decimals();
        QUOTE_DEC = c.quoteToken.decimals();
        ORACLE_DEC = c.oracle.decimals();
    }

    // ---------------------------------------------------------------- leader path

    /// @notice Trade as the leader. Fenced by holder + epoch + expiry + strictly increasing nonce.
    /// @param isBuy true = quote -> risk, false = risk -> quote
    /// @param amountIn exact input amount (partial fill allowed, unused input stays in the vault)
    /// @param minAmountOut for the full `amountIn`; must be within MAX_SLIPPAGE_BPS of the oracle
    function order(uint64 epoch, uint64 nonce, bool isBuy, uint256 amountIn, uint256 minAmountOut)
        external
        nonReentrant
        returns (uint256 spent, uint256 received)
    {
        _checkHolder(epoch);
        if (nonce <= lastNonce) revert BadNonce(nonce, lastNonce);
        if (amountIn == 0) revert ZeroAmount();
        lastNonce = nonce;

        _checkGuardrails(isBuy, amountIn, minAmountOut);
        (spent, received) = isBuy ? _swap(QUOTE, RISK, amountIn, minAmountOut) : _swap(RISK, QUOTE, amountIn, minAmountOut);

        emit OrderSent(epoch, nonce, cloidOf(epoch, nonce), isBuy, spent, received);
    }

    /// @dev Notional cap, plus a min-out floor so a leaked replica key cannot dump at any price.
    function _checkGuardrails(bool isBuy, uint256 amountIn, uint256 minAmountOut) internal view {
        uint256 price = _oraclePrice();
        uint256 notional = isBuy ? amountIn : _riskToQuote(amountIn, price);
        if (notional > MAX_NOTIONAL_QUOTE) revert NotionalTooLarge(notional, MAX_NOTIONAL_QUOTE);
        uint256 fair = isBuy ? _quoteToRisk(amountIn, price) : notional;
        uint256 floor = fair * (BPS - MAX_SLIPPAGE_BPS) / BPS;
        if (minAmountOut < floor) revert MinOutTooLow(minAmountOut, floor);
    }

    /// @notice Client order id, unique across epochs: (epoch << 64) | nonce.
    function cloidOf(uint64 epoch, uint64 nonce) public pure returns (uint256) {
        return (uint256(epoch) << 64) | uint256(nonce);
    }

    // ---------------------------------------------------------------- orphan path

    /// @notice Anyone may call when orphaned. Sells risk down to
    ///         target = startSize * (1 - step * STEP_BPS / 10000), at most once per K blocks.
    ///         Target-based: a failed or partial step is caught up by the next one.
    function poke() external nonReentrant returns (uint256 sold, uint256 received) {
        if (!isOrphan()) revert NotOrphan();
        uint64 now_ = clock();
        Orphan memory o = orphan;

        if (o.startBlock == 0) {
            o.startBlock = now_;
            o.startSize = RISK.balanceOf(address(this));
            emit Orphaned(now_, o.startSize);
        } else {
            uint64 next = o.lastPokeBlock + UNWIND_INTERVAL;
            if (now_ < next) revert PokeTooSoon(next, now_);
        }

        o.step += 1;
        o.lastPokeBlock = now_;
        orphan = o;

        uint256 target = unwindTarget(o.startSize, o.step);
        uint256 cur = RISK.balanceOf(address(this));
        uint256 tip;

        if (cur > target) {
            if (gasleft() < MIN_POKE_GAS) revert NotEnoughGas();
            uint256 amountIn = cur - target;
            uint256 minOut = _riskToQuote(amountIn, _oraclePrice()) * (BPS - MAX_SLIPPAGE_BPS) / BPS;
            try this.unwindSwap(amountIn, minOut) returns (uint256 s, uint256 r) {
                (sold, received) = (s, r);
            } catch (bytes memory reason) {
                emit UnwindSwapFailed(o.step, reason);
            }
            if (sold != 0) {
                tip = _payTip(msg.sender);
            }
        }

        emit Poked(msg.sender, o.step, target, cur, sold, received, tip);
    }

    /// @dev External only so `poke` can try/catch it. Callable by the vault itself only.
    function unwindSwap(uint256 amountIn, uint256 minOut) external returns (uint256, uint256) {
        if (msg.sender != address(this)) revert OnlySelf();
        return _swap(RISK, QUOTE, amountIn, minOut);
    }

    function unwindTarget(uint256 startSize, uint32 step) public view returns (uint256) {
        uint256 cut = uint256(step) * STEP_BPS;
        if (cut >= BPS) return 0;
        return startSize * (BPS - cut) / BPS;
    }

    /// @notice Number of steps to reach a target of zero.
    function totalUnwindSteps() external view returns (uint32) {
        return uint32((uint256(BPS) + STEP_BPS - 1) / STEP_BPS);
    }

    // ---------------------------------------------------------------- lease hooks

    /// @notice What a new leader must acknowledge: the fencing counters plus unwind progress.
    /// @dev Balances are left out on purpose. Swaps are synchronous, so there is no in-flight state to wait
    ///      for. Anyone can send dust tokens to the vault, so including balances would let a griefer front-run
    ///      every `acquire` with a 1-wei transfer. These fields only change through gated paths.
    function leaseStateHash() public view override returns (bytes32) {
        Orphan memory o = orphan;
        return keccak256(abi.encode(address(this), _lease.epoch, lastNonce, o.step, o.startBlock));
    }

    function _onAcquire() internal override {
        if (orphan.startBlock != 0) {
            delete orphan;
            emit OrphanCleared(_lease.epoch);
        }
    }

    // ---------------------------------------------------------------- owner

    /// @notice Only the owner moves funds out. Replicas never can.
    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner nonReentrant {
        token.safeTransfer(to, amount);
        emit Withdrawn(address(token), to, amount);
    }

    // ---------------------------------------------------------------- internals

    /// @dev Exact-approve, call the adapter, measure real deltas, check the filled price pro rata, reset approval.
    function _swap(IERC20 tin, IERC20 tout, uint256 amountIn, uint256 minOut)
        internal
        returns (uint256 spent, uint256 received)
    {
        uint256 inBefore = tin.balanceOf(address(this));
        uint256 outBefore = tout.balanceOf(address(this));

        tin.forceApprove(address(ADAPTER), amountIn);
        ADAPTER.swapExactIn(address(tin), address(tout), amountIn, minOut, address(this));
        tin.forceApprove(address(ADAPTER), 0);

        uint256 inAfter = tin.balanceOf(address(this));
        uint256 outAfter = tout.balanceOf(address(this));
        if (inAfter > inBefore || outAfter < outBefore) revert OverSpent();
        spent = inBefore - inAfter;
        received = outAfter - outBefore;
        if (spent > amountIn) revert OverSpent();
        if (spent == 0) revert ZeroAmount();
        // received / spent >= minOut / amountIn
        if (received * amountIn < minOut * spent) revert PriceTooBad();
    }

    function _payTip(address to) internal returns (uint256) {
        uint256 bal = QUOTE.balanceOf(address(this));
        uint256 tip = TIP_QUOTE < bal ? TIP_QUOTE : bal;
        if (tip != 0) QUOTE.safeTransfer(to, tip);
        return tip;
    }

    function _oraclePrice() internal view returns (uint256) {
        (, int256 answer,, uint256 updatedAt,) = ORACLE.latestRoundData();
        if (answer <= 0) revert OracleBad();
        if (updatedAt > block.timestamp || block.timestamp - updatedAt > MAX_ORACLE_AGE) revert OracleStale();
        return uint256(answer);
    }

    function _riskToQuote(uint256 amt, uint256 price) internal view returns (uint256) {
        return amt * price * (10 ** QUOTE_DEC) / (10 ** (uint256(RISK_DEC) + ORACLE_DEC));
    }

    function _quoteToRisk(uint256 amt, uint256 price) internal view returns (uint256) {
        return amt * (10 ** (uint256(RISK_DEC) + ORACLE_DEC)) / (price * (10 ** QUOTE_DEC));
    }

    // ---------------------------------------------------------------- views for SDK / dashboard

    function oraclePrice() external view returns (uint256) {
        return _oraclePrice();
    }

    function balances() external view returns (uint256 risk, uint256 quote) {
        return (RISK.balanceOf(address(this)), QUOTE.balanceOf(address(this)));
    }
}
