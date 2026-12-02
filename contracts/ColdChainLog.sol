// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {IBeefProcessing} from "./interfaces/IBeefProcessing.sol";
import {IColdChainLog} from "./interfaces/IColdChainLog.sol";

/// @title ColdChainLog  (temperature proof with Merkle trees)
/// @notice A truck can record hundreds of temperature readings. Storing each one on-chain is far
///         too expensive, so the carrier commits ONE Merkle root of all readings. Later, anyone can
///         prove a single reading belongs to that root, and an auditor can re-build the tree from
///         the full log to check nothing was changed after the trip.
contract ColdChainLog is IColdChainLog {
    struct Commit {
        bool exists;
        bytes32 root;
        uint16 readingCount;
        int16 maxTempX10;   // highest reading, in tenths of a degree C (38 = 3.8 C)
        address by;
        uint64 at;
    }

    /// Chilled beef must stay at or below 5.0 C.
    int16 public constant MAX_SAFE_TEMP_X10 = 50;

    IBeefProcessing public immutable processing;
    mapping(uint256 => Commit) private commits;

    event ReadingsCommitted(uint256 indexed shipmentId, bytes32 root, uint16 readingCount, int16 maxTempX10, bool breached);

    constructor(IBeefProcessing processing_) {
        processing = processing_;
    }

    /// Only the carrier chosen for this shipment can commit its readings, and only once.
    function commitReadings(uint256 shipmentId, bytes32 root, uint16 readingCount, int16 maxTempX10) external {
        require(processing.shipmentCarrier(shipmentId) == msg.sender, "Only the shipment carrier can commit");
        require(!commits[shipmentId].exists, "Already committed");
        require(root != bytes32(0) && readingCount > 0, "Empty log");
        commits[shipmentId] = Commit(true, root, readingCount, maxTempX10, msg.sender, uint64(block.timestamp));
        emit ReadingsCommitted(shipmentId, root, readingCount, maxTempX10, maxTempX10 > MAX_SAFE_TEMP_X10);
    }

    /// Prove one reading was part of the committed log. Free to call.
    function verifyReading(uint256 shipmentId, uint64 timestamp, int16 tempX10, bytes32[] calldata proof)
        external
        view
        returns (bool)
    {
        Commit storage c = commits[shipmentId];
        if (!c.exists) return false;
        // Must match the JavaScript tree which is in  merkle/coldChain.js
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(timestamp, tempX10))));
        return MerkleProof.verifyCalldata(proof, c.root, leaf);
    }

    function status(uint256 shipmentId) external view override returns (bool logged, bool breached) {
        Commit storage c = commits[shipmentId];
        return (c.exists, c.exists && c.maxTempX10 > MAX_SAFE_TEMP_X10);
    }

    function getCommit(uint256 shipmentId) external view returns (Commit memory) {
        return commits[shipmentId];
    }
}
