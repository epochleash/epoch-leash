// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {FencedVault} from "../../src/FencedVault.sol";
import {MockERC20, MockSwapAdapter} from "../mocks/Mocks.sol";

/// @notice Random sequences of acquire / renew / release / order / poke / block rolls / venue faults,
///         from replicas and an outsider. Records every successful trade with the lease state the vault
///         saw, so invariants can check the guarantees after the fact.
contract Handler is CommonBase, StdCheats, StdUtils {
    FencedVault public vault;
    MockSwapAdapter public venue;
    MockERC20 public weth;
    address[3] public actors; // [0],[1] replicas, [2] outsider

    struct Trade {
        uint64 blk;
        address sender;
        uint64 epochArg;
        uint64 nonce;
        address holderSeen;
        uint64 epochSeen;
        uint64 expirySeen;
    }

    Trade[] public trades;
    uint256 public orderSwaps; // successful orders that moved tokens
    uint256 public pokeSwaps; // successful pokes that moved tokens
    uint256 public pokesCalledWhenDue;
    uint256 public pokesSucceeded;

    bool public livenessViolated; // a due poke reverted
    bool public overSold; // unwind went below target or increased risk
    bool public epochWentBack;
    bool public nonReplicaHeldLease;
    bool public pokedTooSoon; // two successful pokes in one episode closer than K
    uint64 internal prevPokeBlock;
    uint64 internal prevPokeEpisode;
    uint64 public maxEpochSeen;

    mapping(bytes32 => uint256) public calls;

    constructor(FencedVault v, MockSwapAdapter ven, MockERC20 w, address a, address b, address outsider) {
        vault = v;
        venue = ven;
        weth = w;
        actors = [a, b, outsider];
    }

    function tradeCount() external view returns (uint256) {
        return trades.length;
    }

    function getTrade(uint256 i) external view returns (Trade memory) {
        return trades[i];
    }

    // ---------------------------------------------------------------- actions

    function acquire(uint256 who, bool badHash) external {
        calls["acquire"]++;
        address a = actors[who % 3];
        bytes32 h = badHash ? keccak256("nope") : vault.leaseStateHash();
        vm.prank(a);
        try vault.acquire(h) {
            _afterLeaseChange();
        } catch {}
    }

    function renew(uint256 who, uint8 epochSkew) external {
        calls["renew"]++;
        address a = actors[who % 3];
        vm.prank(a);
        try vault.renew(_skewEpoch(epochSkew)) {} catch {}
    }

    function release(uint256 who, uint8 epochSkew) external {
        calls["release"]++;
        address a = actors[who % 3];
        vm.prank(a);
        try vault.release(_skewEpoch(epochSkew)) {} catch {}
    }

    function order(uint256 who, uint8 epochSkew, uint8 nonceMode, bool isBuy, uint256 amt) external {
        calls["order"]++;
        address a = actors[who % 3];
        uint64 epochArg = _skewEpoch(epochSkew);
        uint64 last = vault.lastNonce();
        uint64 nonce = nonceMode % 4 == 0 ? last : last + 1 + uint64(nonceMode % 3); // 1 in 4 is a replay

        uint256 amountIn;
        uint256 minOut;
        if (isBuy) {
            amountIn = bound(amt, 1e6, 5_000e6);
            minOut = amountIn * 1e12 / 3000 * 9900 / 10_000;
        } else {
            amountIn = bound(amt, 1e15, 2 ether);
            minOut = amountIn * 3000 / 1e12 * 9900 / 10_000;
        }

        (address holderSeen, uint64 epochSeen, uint64 expirySeen) = vault.currentLease();
        uint256 before = venue.logCount();
        vm.prank(a);
        try vault.order(epochArg, nonce, isBuy, amountIn, minOut) {
            trades.push(Trade(vault.clock(), a, epochArg, nonce, holderSeen, epochSeen, expirySeen));
            if (venue.logCount() > before) orderSwaps++;
        } catch {}
    }

    function poke(uint256 who) external {
        calls["poke"]++;
        (uint64 startBlock, uint64 lastPoke,,) = vault.orphan();
        bool due = vault.isOrphan() && (startBlock == 0 || vault.clock() >= lastPoke + vault.UNWIND_INTERVAL());
        uint256 riskBefore = weth.balanceOf(address(vault));
        uint256 before = venue.logCount();

        vm.prank(actors[who % 3]);
        try vault.poke() {
            pokesSucceeded++;
            (uint64 episode,,,) = vault.orphan();
            uint64 nowB = vault.clock();
            if (episode == prevPokeEpisode && pokesSucceeded > 1 && nowB < prevPokeBlock + vault.UNWIND_INTERVAL()) {
                pokedTooSoon = true;
            }
            (prevPokeEpisode, prevPokeBlock) = (episode, nowB);
            if (venue.logCount() > before) pokeSwaps++;
            (,, uint32 step, uint256 startSize) = vault.orphan();
            uint256 riskAfter = weth.balanceOf(address(vault));
            if (riskAfter > riskBefore) overSold = true;
            if (riskAfter < vault.unwindTarget(startSize, step)) overSold = true;
        } catch {
            if (due) livenessViolated = true;
        }
        if (due) pokesCalledWhenDue++;
    }

    function roll(uint256 n) external {
        calls["roll"]++;
        n = bound(n, 1, 40);
        vm.roll(block.number + n);
        vm.warp(block.timestamp + n * 2);
    }

    function venueFault(uint16 fillBps, bool fail) external {
        calls["venueFault"]++;
        venue.setFillBps(uint16(bound(fillBps, 0, 10_000)));
        venue.setFail(fail);
    }

    // ---------------------------------------------------------------- helpers

    function _skewEpoch(uint8 skew) internal view returns (uint64) {
        (, uint64 e,) = vault.currentLease();
        uint8 m = skew % 5; // 0..2 correct, 3 = stale, 4 = future
        if (m == 3) return e == 0 ? 0 : e - 1;
        if (m == 4) return e + 1;
        return e;
    }

    function _afterLeaseChange() internal {
        (address h, uint64 e,) = vault.currentLease();
        if (e < maxEpochSeen) epochWentBack = true;
        maxEpochSeen = e;
        if (!vault.isReplica(h)) nonReplicaHeldLease = true;
    }
}
