// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IColdChainLog {
    /// logged = a temperature record was committed; breached = it went above the safe limit
    function status(uint256 shipmentId) external view returns (bool logged, bool breached);
}
