// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {LeaderLease} from "../src/LeaderLease.sol";
import {FencedVault} from "../src/FencedVault.sol";

contract LeaseTest is Base {
    function test_firstAcquire_setsEpochAndExpiry() public {
        uint64 e = _acquire(alice);
        (address h, uint64 ep, uint64 exp) = vault.currentLease();
        assertEq(h, alice);
        assertEq(ep, 1);
        assertEq(e, 1);
        assertEq(exp, uint64(block.number) + L);
    }

    function test_acquire_revertsForNonReplica() public {
        bytes32 h = vault.leaseStateHash();
        vm.prank(eve);
        vm.expectRevert(LeaderLease.NotReplica.selector);
        vault.acquire(h);
    }

    function test_acquire_revertsWithWrongStateHash() public {
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.StaleState.selector);
        vault.acquire(bytes32(uint256(123)));
    }

    function test_acquire_revertsWhileLeaseLive() public {
        _acquire(alice);
        _roll(L);
        bytes32 h = vault.leaseStateHash();
        vm.prank(bob);
        vm.expectPartialRevert(LeaderLease.LeaseNotSettled.selector);
        vault.acquire(h);
    }

    /// Regression (correction #1): acquire in expiry+1 .. expiry+D must revert.
    function test_acquire_revertsDuringSettleWindow() public {
        _acquire(alice);
        uint64 exp = _expiry();
        for (uint64 i = 1; i <= D; ++i) {
            vm.roll(exp + i);
            bytes32 h = vault.leaseStateHash();
            vm.prank(bob);
            vm.expectPartialRevert(LeaderLease.LeaseNotSettled.selector);
            vault.acquire(h);
        }
        vm.roll(exp + D + 1);
        _acquire(bob);
        (address holder, uint64 ep,) = vault.currentLease();
        assertEq(holder, bob);
        assertEq(ep, 2);
    }

    function test_renew_extends() public {
        uint64 e = _acquire(alice);
        _roll(L / 2);
        vm.prank(alice);
        vault.renew(e);
        assertEq(_expiry(), uint64(block.number) + L);
    }

    function test_renew_revertsForNonHolder_staleEpoch_expired() public {
        uint64 e = _acquire(alice);
        vm.prank(bob);
        vm.expectRevert(LeaderLease.NotHolder.selector);
        vault.renew(e);

        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.StaleEpoch.selector);
        vault.renew(e + 1);

        vm.roll(_expiry() + 1);
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.LeaseExpired.selector);
        vault.renew(e);
    }

    function test_release_endsLeaseImmediately() public {
        uint64 e = _acquire(alice);
        vm.prank(alice);
        vault.release(e);
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.LeaseExpired.selector);
        vault.order(e, 1, false, 0.1 ether, _minOutSell(0.1 ether));
        // Bob still has to wait D.
        _roll(D);
        _acquire(bob);
    }

    function test_removeReplica_revokesLiveLease() public {
        uint64 e = _acquire(alice);
        vm.prank(owner);
        vault.removeReplica(alice);
        assertFalse(vault.isReplica(alice));
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.LeaseExpired.selector);
        vault.order(e, 1, false, 0.1 ether, _minOutSell(0.1 ether));
    }

    function test_addReplica_isTimelocked() public {
        vm.prank(owner);
        vault.proposeReplica(eve);
        vm.expectPartialRevert(LeaderLease.TimelockActive.selector);
        vault.activateReplica(eve);
        _roll(TIMELOCK);
        vault.activateReplica(eve);
        assertTrue(vault.isReplica(eve));
    }

    function test_onlyOwnerManagesRegistry() public {
        vm.prank(alice);
        vm.expectRevert(LeaderLease.NotOwner.selector);
        vault.proposeReplica(eve);
        vm.prank(alice);
        vm.expectRevert(LeaderLease.NotOwner.selector);
        vault.removeReplica(bob);
    }

    function test_ownership_twoStep() public {
        vm.prank(owner);
        vault.transferOwnership(eve);
        assertEq(vault.owner(), owner);
        vm.prank(eve);
        vault.acceptOwnership();
        assertEq(vault.owner(), eve);
    }

    function test_notOrphanBeforeFirstLeader() public {
        _roll(1000);
        assertFalse(vault.isOrphan());
        vm.expectRevert(FencedVault.NotOrphan.selector);
        vault.poke();
    }
}

contract OrderTest is Base {
    uint64 epoch;

    function setUp() public override {
        super.setUp();
        epoch = _acquire(alice);
    }

    function test_order_sellAndBuy() public {
        vm.prank(alice);
        (uint256 spent, uint256 got) = vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
        assertEq(spent, 1 ether);
        assertEq(got, 3000e6);
        assertEq(weth.balanceOf(address(vault)), 9 ether);

        vm.prank(alice);
        (spent, got) = vault.order(epoch, 2, true, 3000e6, 0.99 ether);
        assertEq(spent, 3000e6);
        assertEq(got, 1 ether);
        assertEq(vault.lastNonce(), 2);
        assertEq(usdg.allowance(address(vault), address(venue)), 0, "approval reset");
    }

    function test_order_emitsCloid() public {
        vm.expectEmit(true, true, false, true);
        emit FencedVault.OrderSent(epoch, 7, (uint256(epoch) << 64) | 7, false, 1 ether, 3000e6);
        vm.prank(alice);
        vault.order(epoch, 7, false, 1 ether, _minOutSell(1 ether));
    }

    function test_order_revertsForNonHolder() public {
        vm.prank(bob);
        vm.expectRevert(LeaderLease.NotHolder.selector);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
    }

    function test_order_revertsOnStaleEpoch() public {
        // Alice's lease lapses, Bob takes over. Alice's late tx from the old epoch must die.
        vm.roll(_expiry() + D + 1);
        _acquire(bob);
        vm.prank(alice);
        vm.expectRevert(LeaderLease.NotHolder.selector);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));

        // Even if Alice re-acquires later, an order signed for the old epoch is rejected.
        uint64 bobEpoch = epoch + 1;
        vm.prank(bob);
        vault.release(bobEpoch);
        _roll(D);
        _acquire(alice);
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.StaleEpoch.selector);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
    }

    function test_order_revertsAfterExpiry() public {
        vm.roll(_expiry() + 1);
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.LeaseExpired.selector);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
    }

    function test_order_okAtExactExpiryBlock() public {
        vm.roll(_expiry());
        vm.prank(alice);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
    }

    function test_order_revertsOnReplayedOrOldNonce() public {
        vm.prank(alice);
        vault.order(epoch, 5, false, 0.1 ether, _minOutSell(0.1 ether));
        vm.prank(alice);
        vm.expectPartialRevert(FencedVault.BadNonce.selector);
        vault.order(epoch, 5, false, 0.1 ether, _minOutSell(0.1 ether));
        vm.prank(alice);
        vm.expectPartialRevert(FencedVault.BadNonce.selector);
        vault.order(epoch, 4, false, 0.1 ether, _minOutSell(0.1 ether));
    }

    function test_order_nonceIsGlobalAcrossEpochs() public {
        vm.prank(alice);
        vault.order(epoch, 10, false, 0.1 ether, _minOutSell(0.1 ether));
        vm.roll(_expiry() + D + 1);
        uint64 e2 = _acquire(bob);
        vm.prank(bob);
        vm.expectPartialRevert(FencedVault.BadNonce.selector);
        vault.order(e2, 10, false, 0.1 ether, _minOutSell(0.1 ether));
        vm.prank(bob);
        vault.order(e2, 11, false, 0.1 ether, _minOutSell(0.1 ether));
    }

    function test_order_guardrail_notional() public {
        usdg.mint(address(vault), 1_000_000e6);
        vm.prank(alice);
        vm.expectPartialRevert(FencedVault.NotionalTooLarge.selector);
        vault.order(epoch, 1, true, MAX_NOTIONAL + 1, 0);
    }

    function test_order_guardrail_minOutFloor() public {
        // A leaked key can't dump at a bad price by passing minOut = 0.
        vm.prank(alice);
        vm.expectPartialRevert(FencedVault.MinOutTooLow.selector);
        vault.order(epoch, 1, false, 1 ether, 0);
    }

    function test_order_partialFill_keepsUnusedInput() public {
        venue.setFillBps(4000);
        vm.prank(alice);
        (uint256 spent, uint256 got) = vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
        assertEq(spent, 0.4 ether);
        assertEq(got, 1200e6);
        assertEq(weth.balanceOf(address(vault)), 9.6 ether);
        assertEq(weth.allowance(address(vault), address(venue)), 0);
    }

    function test_order_revertsOnStaleOracle() public {
        oracle.setUpdatedAt(block.timestamp - 3601);
        vm.prank(alice);
        vm.expectRevert(FencedVault.OracleStale.selector);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
    }

    function test_withdraw_onlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(LeaderLease.NotOwner.selector);
        vault.withdraw(weth, alice, 1 ether);
        vm.prank(owner);
        vault.withdraw(weth, owner, 1 ether);
        assertEq(weth.balanceOf(owner), 1 ether);
    }
}

contract OrphanTest is Base {
    uint64 epoch;

    function setUp() public override {
        super.setUp();
        epoch = _acquire(alice);
    }

    function _toOrphan() internal {
        vm.roll(_expiry() + G + 1);
    }

    function test_orphanStartsAtExpiryPlusGPlusOne() public {
        vm.roll(_expiry() + G);
        assertFalse(vault.isOrphan());
        vm.expectRevert(FencedVault.NotOrphan.selector);
        vault.poke();
        vm.roll(_expiry() + G + 1);
        assertTrue(vault.isOrphan());
    }

    /// Liveness: with 100% fills, the position is flat exactly at step ceil(10000/stepBps), never below target.
    function test_unwind_reachesZeroOnSchedule() public {
        _toOrphan();
        uint32 n = vault.totalUnwindSteps();
        assertEq(n, 5);
        uint256 start = weth.balanceOf(address(vault));
        for (uint32 i = 1; i <= n; ++i) {
            if (i > 1) _roll(K);
            vm.prank(keeper);
            vault.poke();
            uint256 expected = start * (10_000 - uint256(i) * STEP_BPS) / 10_000;
            assertEq(weth.balanceOf(address(vault)), expected, "on schedule");
        }
        assertEq(weth.balanceOf(address(vault)), 0);
        assertEq(usdg.balanceOf(keeper), TIP * n, "tip per step");
    }

    function test_poke_respectsInterval() public {
        _toOrphan();
        vault.poke();
        _roll(K - 1);
        vm.expectPartialRevert(FencedVault.PokeTooSoon.selector);
        vault.poke();
        _roll(1);
        vault.poke();
    }

    /// Regression (correction #3): a step that does not fill is caught up by the next step.
    function test_unwind_failedStepIsCaughtUp() public {
        _toOrphan();
        venue.setFail(true);
        vm.prank(keeper);
        vault.poke(); // step 1 fails, step still advances, no tip
        assertEq(weth.balanceOf(address(vault)), 10 ether);
        assertEq(usdg.balanceOf(keeper), 0);

        venue.setFail(false);
        _roll(K);
        vm.prank(keeper);
        vault.poke(); // step 2: target = 60%, sells 4 ETH in one go
        assertEq(weth.balanceOf(address(vault)), 6 ether);
        assertEq(usdg.balanceOf(keeper), TIP);
    }

    function test_unwind_partialFillIsCaughtUp() public {
        _toOrphan();
        venue.setFillBps(5000);
        vault.poke(); // wants 2, sells 1
        assertEq(weth.balanceOf(address(vault)), 9 ether);
        venue.setFillBps(10_000);
        _roll(K);
        vault.poke(); // target 6, sells 3
        assertEq(weth.balanceOf(address(vault)), 6 ether);
    }

    function test_unwind_rejectsBadPrice() public {
        _toOrphan();
        venue.setSlipBps(500); // venue 5% worse than oracle, cap is 1%
        vault.poke();
        assertEq(weth.balanceOf(address(vault)), 10 ether, "no dump below cap");
    }

    function test_unwind_staleOracleBlocksPoke() public {
        _toOrphan();
        oracle.setUpdatedAt(block.timestamp - 3601);
        vm.expectRevert(FencedVault.OracleStale.selector);
        vault.poke();
    }

    function test_poke_lowGasCannotGriefStep() public {
        _toOrphan();
        // Too little gas for the swap: the whole poke reverts instead of burning a step.
        vm.expectRevert();
        vault.poke{gas: 120_000}();
        (,, uint32 step,) = vault.orphan();
        assertEq(step, 0);
    }

    function test_noOrderOrRenewWhileOrphan() public {
        _toOrphan();
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.LeaseExpired.selector);
        vault.order(epoch, 1, false, 1 ether, _minOutSell(1 ether));
        vm.prank(alice);
        vm.expectPartialRevert(LeaderLease.LeaseExpired.selector);
        vault.renew(epoch);
    }

    /// Demo #3: a new leader must ack the current state (which changes with each poke) to take over.
    function test_newLeaderMustAckStateAndClearsOrphan() public {
        _toOrphan();
        bytes32 before = vault.leaseStateHash();
        vault.poke();
        bytes32 afterPoke = vault.leaseStateHash();
        assertTrue(before != afterPoke);

        vm.prank(bob);
        vm.expectPartialRevert(LeaderLease.StaleState.selector);
        vault.acquire(before);

        vm.prank(bob);
        vault.acquire(afterPoke);
        assertFalse(vault.isOrphan());
        (uint64 startBlock,, uint32 step,) = vault.orphan();
        assertEq(startBlock, 0);
        assertEq(step, 0);
        vm.expectRevert(FencedVault.NotOrphan.selector);
        vault.poke();
    }

    function test_donationCannotGriefAcquire() public {
        bytes32 h = vault.leaseStateHash();
        weth.mint(address(vault), 1); // dust front-run
        vm.roll(_expiry() + D + 1);
        vm.prank(bob);
        vault.acquire(h);
    }

    function test_unwindSwap_onlySelf() public {
        vm.expectRevert(FencedVault.OnlySelf.selector);
        vault.unwindSwap(1 ether, 0);
    }
}
