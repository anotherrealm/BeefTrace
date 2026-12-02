// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Shared role names. Everyone imports this file so all contracts agree on the same role hashes.
library Roles {
    bytes32 internal constant FARMER = keccak256("FARMER_ROLE");
    bytes32 internal constant VET = keccak256("VET_ROLE");
    bytes32 internal constant ABATTOIR = keccak256("ABATTOIR_ROLE");
    bytes32 internal constant HALAL_CERTIFIER = keccak256("HALAL_CERTIFIER_ROLE");
    bytes32 internal constant TRANSPORTER = keccak256("TRANSPORTER_ROLE");
    bytes32 internal constant RETAILER = keccak256("RETAILER_ROLE");
    bytes32 internal constant REGULATOR = keccak256("REGULATOR_ROLE");
    // Given to our own contracts so they may call the registry on a person's behalf.
    bytes32 internal constant PROCESSING_CONTRACT = keccak256("PROCESSING_CONTRACT_ROLE");
    bytes32 internal constant MARKET_CONTRACT = keccak256("MARKET_CONTRACT_ROLE");
}
