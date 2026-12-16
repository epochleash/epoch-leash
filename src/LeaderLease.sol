// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IArbSys} from "./interfaces/Interfaces.sol";

/// @title LeaderLease
/// @notice On-chain leader lease with fencing epochs. The vault that holds the position inherits this,
///         so the lease check and execution happen in the same contract.
/// @dev All time is in L2 blocks via `clock()`. Never wall-clock time.
abstract contract LeaderLease {
    // ---------------------------------------------------------------- types

    struct Lease {
        address holder;
        uint64 epoch;
        uint64 expiry; // last block (inclusive) in which `holder` may act
    }

    // ---------------------------------------------------------------- config (immutable)

    uint64 public immutable LEASE_BLOCKS; // L
    uint64 public immutable GRACE_BLOCKS; // G: orphan mode starts after expiry + G
    uint64 public immutable SETTLE_BLOCKS; // D: acquire allowed only after expiry + D
    uint64 public immutable REPLICA_TIMELOCK; // delay before a newly proposed replica is active

    address internal constant ARBSYS = address(100);

    // ---------------------------------------------------------------- state

    Lease internal _lease;
    address public owner;
    address public pendingOwner;
    mapping(address => bool) public isReplica;
    mapping(address => uint64) public replicaEta; // proposed replica -> block it may be activated

    // ---------------------------------------------------------------- events

    event Acquired(address indexed holder, uint64 indexed epoch, uint64 expiry);
    event Renewed(address indexed holder, uint64 indexed epoch, uint64 expiry);
    event Released(address indexed holder, uint64 indexed epoch, uint64 atBlock);
    event ReplicaProposed(address indexed replica, uint64 eta);
    event ReplicaAdded(address indexed replica);
    event ReplicaRemoved(address indexed replica, bool leaseRevoked);
    event ReplicaProposalCancelled(address indexed replica);
    event OwnershipTransferStarted(address indexed from, address indexed to);
    event OwnershipTransferred(address indexed from, address indexed to);

    // ---------------------------------------------------------------- errors

    error NotOwner();
    error NotReplica();
    error NotHolder();
    error StaleEpoch(uint64 given, uint64 current);
    error LeaseExpired(uint64 expiry, uint64 nowBlock);
    error LeaseNotSettled(uint64 earliestAcquireBlock, uint64 nowBlock);
    error StaleState(bytes32 given, bytes32 expected);
    error TimelockActive(uint64 eta, uint64 nowBlock);
    error NoProposal();
    error BadConfig();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address owner_, uint64 leaseBlocks, uint64 graceBlocks, uint64 settleBlocks, uint64 replicaTimelock, address[] memory replicas) {
        // Orphan mode must not begin before a new leader could even acquire.
        if (owner_ == address(0) || leaseBlocks == 0 || graceBlocks <= settleBlocks) revert BadConfig();
        owner = owner_;
        LEASE_BLOCKS = leaseBlocks;
        GRACE_BLOCKS = graceBlocks;
        SETTLE_BLOCKS = settleBlocks;
        REPLICA_TIMELOCK = replicaTimelock;
        for (uint256 i; i < replicas.length; ++i) {
            if (replicas[i] == address(0)) revert BadConfig();
            isReplica[replicas[i]] = true;
            emit ReplicaAdded(replicas[i]);
        }
    }

    // ---------------------------------------------------------------- clock

    /// @notice Current L2 block. On Arbitrum Orbit chains (Robinhood Chain) `block.number` returns the
    ///         parent-chain block, which advances in coarse jumps; ArbSys gives the real L2 block.
    function clock() public view virtual returns (uint64) {
        if (_isArbitrumChain()) {
            return uint64(IArbSys(ARBSYS).arbBlockNumber());
        }
        return uint64(block.number);
    }

    function _isArbitrumChain() internal view returns (bool) {
        uint256 id = block.chainid;
        // Robinhood Chain mainnet / testnet, Arbitrum One / Sepolia.
        return id == 4663 || id == 46630 || id == 42161 || id == 421614;
    }

    // ---------------------------------------------------------------- lease

    /// @notice Take the lease. Allowed only once the previous lease is past expiry + D.
    /// @param stateHash Must equal `leaseStateHash()`. This forces the replica to resync before steering.
    function acquire(bytes32 stateHash) external virtual {
        if (!isReplica[msg.sender]) revert NotReplica();
        uint64 now_ = clock();
        uint64 earliest = _lease.expiry + SETTLE_BLOCKS + 1;
        if (_lease.epoch != 0 && now_ < earliest) revert LeaseNotSettled(earliest, now_);
        bytes32 expected = leaseStateHash();
        if (stateHash != expected) revert StaleState(stateHash, expected);

        uint64 epoch = _lease.epoch + 1;
        uint64 expiry = now_ + LEASE_BLOCKS;
        _lease = Lease({holder: msg.sender, epoch: epoch, expiry: expiry});
        _onAcquire();
        emit Acquired(msg.sender, epoch, expiry);
    }

    /// @notice Extend the lease. Only the holder, only for the current epoch, only before expiry.
    function renew(uint64 epoch) external {
        _checkHolder(epoch);
        uint64 expiry = clock() + LEASE_BLOCKS;
        _lease.expiry = expiry;
        emit Renewed(msg.sender, epoch, expiry);
    }

    /// @notice Graceful step-down. The lease ends at the end of the previous block, so the holder cannot act
    ///         again. The next leader still waits D blocks.
    function release(uint64 epoch) external {
        _checkHolder(epoch);
        uint64 now_ = clock();
        _lease.expiry = now_ - 1;
        emit Released(msg.sender, epoch, now_);
    }

    function currentLease() external view returns (address holder, uint64 epoch, uint64 expiry) {
        Lease memory l = _lease;
        return (l.holder, l.epoch, l.expiry);
    }

    /// @notice Orphan = there was a leader, and nobody has held the lease for more than G blocks.
    function isOrphan() public view returns (bool) {
        return _lease.epoch != 0 && clock() > _lease.expiry + GRACE_BLOCKS;
    }

    /// @dev Reverts unless msg.sender is the live holder of `epoch`.
    function _checkHolder(uint64 epoch) internal view {
        Lease memory l = _lease;
        if (msg.sender != l.holder) revert NotHolder();
        if (epoch != l.epoch) revert StaleEpoch(epoch, l.epoch);
        uint64 now_ = clock();
        if (now_ > l.expiry) revert LeaseExpired(l.expiry, now_);
    }

    /// @notice Snapshot a new leader must acknowledge. See the implementing contract.
    function leaseStateHash() public view virtual returns (bytes32);

    /// @dev Hook for the vault (reset orphan state, etc).
    function _onAcquire() internal virtual;

    // ---------------------------------------------------------------- replica registry

    /// @notice Adding a replica is timelocked: a compromised owner key cannot instantly install a trader.
    function proposeReplica(address replica) external onlyOwner {
        if (replica == address(0)) revert BadConfig();
        uint64 eta = clock() + REPLICA_TIMELOCK;
        replicaEta[replica] = eta;
        emit ReplicaProposed(replica, eta);
    }

    function cancelReplicaProposal(address replica) external onlyOwner {
        if (replicaEta[replica] == 0) revert NoProposal();
        delete replicaEta[replica];
        emit ReplicaProposalCancelled(replica);
    }

    /// @notice Anyone can finalize once the timelock has passed.
    function activateReplica(address replica) external {
        uint64 eta = replicaEta[replica];
        if (eta == 0) revert NoProposal();
        uint64 now_ = clock();
        if (now_ < eta) revert TimelockActive(eta, now_);
        delete replicaEta[replica];
        isReplica[replica] = true;
        emit ReplicaAdded(replica);
    }

    /// @notice Removal is immediate (leaked-key response). If the removed key holds a live lease, the lease
    ///         is revoked at once.
    function removeReplica(address replica) external onlyOwner {
        isReplica[replica] = false;
        bool revoked;
        uint64 now_ = clock();
        if (_lease.holder == replica && now_ <= _lease.expiry) {
            _lease.expiry = now_ - 1;
            revoked = true;
        }
        emit ReplicaRemoved(replica, revoked);
    }

    // ---------------------------------------------------------------- ownership (2-step)

    function transferOwnership(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnershipTransferStarted(owner, to);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }
}
