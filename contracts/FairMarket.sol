// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Roles} from "./lib/Roles.sol";
import {IBeefRegistry} from "./interfaces/IBeefRegistry.sol";

/// @title FairMarket  (C: better prices for farmers)
/// @notice Farmers sell live animals straight to abattoirs. A minimum price per kg protects
///         farmers from being underpaid, payment goes directly to the farmer's wallet, and every
///         sale updates a public average so all farmers can see what the market really pays.
contract FairMarket is ReentrancyGuard {
    struct Listing {
        address seller;
        uint256 priceWei;
        bool active;
    }

    IBeefRegistry public immutable registry;

    /// Minimum price per kilogram, in wei. Set by the regulator or farmers' cooperative.
    uint256 public floorPricePerKgWei;

    mapping(uint256 => Listing) public listings;

    // Public price board
    uint256 public totalPaidWei;
    uint256 public totalGramsSold;
    uint256 public salesCount;

    event FloorPriceSet(uint256 weiPerKg);
    event AnimalListed(uint256 indexed animalId, address indexed seller, uint256 priceWei);
    event ListingCancelled(uint256 indexed animalId);
    event AnimalSold(uint256 indexed animalId, address indexed seller, address indexed buyer, uint256 priceWei, uint256 pricePerKgWei);

    constructor(IBeefRegistry registry_) {
        registry = registry_;
    }

    function setFloorPrice(uint256 weiPerKg) external {
        require(registry.hasRole(Roles.REGULATOR, msg.sender), "Only a regulator can set the floor price");
        floorPricePerKgWei = weiPerKg;
        emit FloorPriceSet(weiPerKg);
    }

    /// Lowest price allowed for this animal, based on its weight.
    function minPriceFor(uint256 animalId) public view returns (uint256) {
        IBeefRegistry.Animal memory a = registry.getAnimal(animalId);
        return (floorPricePerKgWei * a.weightGrams) / 1000;
    }

    function listAnimal(uint256 animalId, uint256 priceWei) external {
        require(registry.hasRole(Roles.FARMER, msg.sender), "Only farmers can sell here");
        IBeefRegistry.Animal memory a = registry.getAnimal(animalId);
        require(a.id != 0, "Animal does not exist");
        require(a.owner == msg.sender, "You do not own this animal");
        require(!a.slaughtered, "Animal already slaughtered");
        require(priceWei >= (floorPricePerKgWei * a.weightGrams) / 1000, "Price is below the floor price");
        listings[animalId] = Listing(msg.sender, priceWei, true);
        emit AnimalListed(animalId, msg.sender, priceWei);
    }

    function cancelListing(uint256 animalId) external {
        require(listings[animalId].active, "Not listed");
        require(listings[animalId].seller == msg.sender, "Not your listing");
        listings[animalId].active = false;
        emit ListingCancelled(animalId);
    }

    /// An abattoir pays the asking price. The farmer is paid at once, the animal changes owner.
    function buyAnimal(uint256 animalId) external payable nonReentrant {
        require(registry.hasRole(Roles.ABATTOIR, msg.sender), "Only abattoirs can buy");
        Listing memory l = listings[animalId];
        require(l.active, "Not for sale");
        require(msg.value >= l.priceWei, "Not enough money sent");

        IBeefRegistry.Animal memory a = registry.getAnimal(animalId);
        require(a.owner == l.seller, "Seller no longer owns the animal");

        // 1. update our own records first
        listings[animalId].active = false;
        totalPaidWei += l.priceWei;
        totalGramsSold += a.weightGrams;
        salesCount += 1;

        // 2. move the animal
        registry.marketTransfer(animalId, msg.sender);

        // 3. pay the farmer, then return any extra
        _send(l.seller, l.priceWei);
        if (msg.value > l.priceWei) _send(msg.sender, msg.value - l.priceWei);

        emit AnimalSold(animalId, l.seller, msg.sender, l.priceWei, (l.priceWei * 1000) / a.weightGrams);
    }

    /// What the market has paid on average, per kilogram (in wei).
    function averagePricePerKgWei() external view returns (uint256) {
        if (totalGramsSold == 0) return 0;
        return (totalPaidWei * 1000) / totalGramsSold;
    }

    function _send(address to, uint256 amount) internal {
        (bool ok, ) = to.call{value: amount}("");
        require(ok, "Payment failed");
    }
}
