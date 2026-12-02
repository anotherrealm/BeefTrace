// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

/// What the other contracts are allowed to ask the registry.
interface IBeefRegistry is IAccessControl {
    struct Animal {
        uint256 id;             // 0 means "does not exist"
        address farmer;         // who first registered it
        address owner;          // who owns it now
        string tag;             // ear tag code
        string breed;
        string origin;          // farm name or location (no personal data)
        uint32 weightGrams;
        uint64 registeredAt;
        uint64 withdrawalEnd;   // cannot be slaughtered before this time
        bool slaughtered;
    }

    function getAnimal(uint256 id) external view returns (Animal memory);
    function markSlaughtered(uint256 id) external;
    function marketTransfer(uint256 id, address to) external;
}
