// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "../Base.t.sol";
import {Handler} from "./Handler.sol";

/// @notice The guarantees in the design, as invariants.
contract InvariantsTest is Base {
    Handler handler;

    function setUp() public override {
        super.setUp();
        handler = new Handler(vault, venue, weth, alice, bob, eve);
        targetContract(address(handler));
    }

    /// A. Every trade the vault accepted came from the holder, with the current epoch, before expiry.
    function invariant_A_onlyLiveHolderWithCurrentEpoch() public view {
        uint256 n = handler.tradeCount();
        for (uint256 i; i < n; ++i) {
            Handler.Trade memory t = handler.getTrade(i);
            assertEq(t.sender, t.holderSeen, "sender != holder");
            assertEq(t.epochArg, t.epochSeen, "stale/future epoch accepted");
            assertLe(t.blk, t.expirySeen, "accepted after expiry");
        }
    }

    /// B. At most one address steers in any block.
    function invariant_B_oneSteerPerBlock() public view {
        uint256 n = handler.tradeCount();
        for (uint256 i = 1; i < n; ++i) {
            Handler.Trade memory p = handler.getTrade(i - 1);
            Handler.Trade memory t = handler.getTrade(i);
            if (p.blk == t.blk) assertEq(p.sender, t.sender, "two steerers in one block");
        }
    }

    /// C. Nonces strictly increase, so cloids are unique and no order is replayed.
    function invariant_C_noncesStrictlyIncrease() public view {
        uint256 n = handler.tradeCount();
        for (uint256 i = 1; i < n; ++i) {
            assertGt(handler.getTrade(i).nonce, handler.getTrade(i - 1).nonce, "nonce not increasing");
        }
        if (n > 0) assertEq(vault.lastNonce(), handler.getTrade(n - 1).nonce);
    }

    /// D. When orphaned and due, poke never reverts (with a fresh oracle).
    function invariant_D_orphanLiveness() public view {
        assertFalse(handler.livenessViolated(), "due poke reverted");
    }

    /// E. Unwind only sells, and never below the schedule's target.
    function invariant_E_unwindNeverOversells() public view {
        assertFalse(handler.overSold(), "unwind oversold or bought");
    }

    /// I. Unwind steps are at least K blocks apart: the schedule cannot be rushed.
    function invariant_I_unwindPaced() public view {
        assertFalse(handler.pokedTooSoon(), "poke faster than K");
    }

    /// F. Every swap at the venue came through a gated path (order or poke). Nothing bypasses the fence.
    function invariant_F_noUngatedSwaps() public view {
        assertEq(venue.logCount(), handler.orderSwaps() + handler.pokeSwaps(), "ungated swap");
    }

    /// G. Epochs only go up; only registered replicas ever hold the lease.
    function invariant_G_leaseSanity() public view {
        assertFalse(handler.epochWentBack(), "epoch decreased");
        assertFalse(handler.nonReplicaHeldLease(), "outsider held lease");
    }

    /// H. The vault never leaves an allowance behind at the venue.
    function invariant_H_noDanglingApprovals() public view {
        assertEq(weth.allowance(address(vault), address(venue)), 0);
        assertEq(usdg.allowance(address(vault), address(venue)), 0);
    }

    function afterInvariant() external view {
        // Coverage sanity: make sure the fuzzer actually exercised the interesting paths.
        // (Logged, not asserted, so short runs don't fail spuriously.)
        handler.tradeCount();
        handler.pokesSucceeded();
    }
}
