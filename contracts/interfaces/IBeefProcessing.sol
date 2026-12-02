// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IBeefProcessing {
    function shipmentCarrier(uint256 shipmentId) external view returns (address);
}
