// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Roles} from "./lib/Roles.sol";
import {IBeefRegistry} from "./interfaces/IBeefRegistry.sol";

/// @title BeefRegistry  (A: farm side and identity)
/// @notice Holds all roles, the Merkle whitelist of verified farmers, and the live animals.
contract BeefRegistry is AccessControl, IBeefRegistry {
    // Public copies for the role hashes.
    bytes32 public constant FARMER_ROLE = Roles.FARMER;
    bytes32 public constant VET_ROLE = Roles.VET;
    bytes32 public constant ABATTOIR_ROLE = Roles.ABATTOIR;
    bytes32 public constant HALAL_CERTIFIER_ROLE = Roles.HALAL_CERTIFIER;
    bytes32 public constant TRANSPORTER_ROLE = Roles.TRANSPORTER;
    bytes32 public constant RETAILER_ROLE = Roles.RETAILER;
    bytes32 public constant REGULATOR_ROLE = Roles.REGULATOR;
    bytes32 public constant PROCESSING_CONTRACT_ROLE = Roles.PROCESSING_CONTRACT;
    bytes32 public constant MARKET_CONTRACT_ROLE = Roles.MARKET_CONTRACT;

    struct Treatment {
        string drug;
        uint64 givenAt;
        uint64 withdrawalEndsAt;
        address vet;
    }

    /// Merkle root of all wallets approved as farmers (published by the admin / regulator).
    bytes32 public farmerRoot;

    uint256 private _nextId = 1;
    mapping(uint256 => Animal) private animals;
    mapping(bytes32 => uint256) private idByTagHash;
    mapping(uint256 => Treatment[]) private treatments;

    event FarmerRootSet(bytes32 root);
    event FarmerClaimed(address indexed farmer);
    event AnimalRegistered(uint256 indexed id, address indexed farmer, string tag);
    event TreatmentRecorded(uint256 indexed id, string drug, uint64 withdrawalEndsAt);
    event AnimalTransferred(uint256 indexed id, address indexed from, address indexed to);
    event AnimalSlaughtered(uint256 indexed id);

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // ============ MERKLE: farmer whitelist ============

    /// The admin publishes ONE root instead of sending a transaction for every farmer.
    function setFarmerRoot(bytes32 root) external onlyRole(DEFAULT_ADMIN_ROLE) {
        farmerRoot = root;
        emit FarmerRootSet(root);
    }

    /// Anyone can check a proof without spending gas.
    function canClaim(address who, bytes32[] calldata proof) public view returns (bool) {
        return MerkleProof.verifyCalldata(proof, farmerRoot, _leaf(who));
    }

    /// A farmer proves they are on the approved list and gets the FARMER role.
    function claimFarmerRole(bytes32[] calldata proof) external {
        require(!hasRole(Roles.FARMER, msg.sender), "Already a farmer");
        require(canClaim(msg.sender, proof), "Not on the approved farmer list");
        _grantRole(Roles.FARMER, msg.sender);
        emit FarmerClaimed(msg.sender);
    }

    // Must match the way the JavaScript tree builds leaves (see merkle/farmerWhitelist.js).
    function _leaf(address who) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(who))));
    }

    // ============ ANIMALS ============

    function registerAnimal(
        string calldata tag,
        string calldata breed,
        string calldata origin,
        uint32 weightGrams
    ) external onlyRole(Roles.FARMER) returns (uint256 id) {
        require(bytes(tag).length > 0, "Tag is empty");
        require(weightGrams > 0, "Weight must be above 0");
        bytes32 h = keccak256(bytes(tag));
        require(idByTagHash[h] == 0, "Tag already used");

        id = _nextId++;
        Animal storage a = animals[id];
        a.id = id;
        a.farmer = msg.sender;
        a.owner = msg.sender;
        a.tag = tag;
        a.breed = breed;
        a.origin = origin;
        a.weightGrams = weightGrams;
        a.registeredAt = uint64(block.timestamp);
        idByTagHash[h] = id;
        emit AnimalRegistered(id, msg.sender, tag);
    }

    /// A vet records a drug and how many days must pass before slaughter.
    function recordTreatment(uint256 animalId, string calldata drug, uint32 withdrawalDays)
        external
        onlyRole(Roles.VET)
    {
        Animal storage a = animals[animalId];
        require(a.id != 0, "Animal does not exist");
        require(!a.slaughtered, "Animal already slaughtered");
        uint64 endsAt = uint64(block.timestamp) + uint64(withdrawalDays) * 1 days;
        treatments[animalId].push(Treatment(drug, uint64(block.timestamp), endsAt, msg.sender));
        if (endsAt > a.withdrawalEnd) a.withdrawalEnd = endsAt;
        emit TreatmentRecorded(animalId, drug, endsAt);
    }

    /// Hand a live animal straight to an abattoir (a sale outside the market contract).
    function transferAnimal(uint256 animalId, address to) external {
        Animal storage a = animals[animalId];
        require(a.id != 0, "Animal does not exist");
        require(a.owner == msg.sender, "Not the owner");
        _move(a, to);
    }

    // ============ CALLED BY OUR OTHER CONTRACTS ============

    /// The market contract moves an animal after it has been paid for.
    function marketTransfer(uint256 animalId, address to) external onlyRole(Roles.MARKET_CONTRACT) {
        Animal storage a = animals[animalId];
        require(a.id != 0, "Animal does not exist");
        _move(a, to);
    }

    /// The processing contract marks the animal as slaughtered.
    function markSlaughtered(uint256 animalId) external onlyRole(Roles.PROCESSING_CONTRACT) {
        Animal storage a = animals[animalId];
        require(a.id != 0, "Animal does not exist");
        require(!a.slaughtered, "Already slaughtered");
        a.slaughtered = true;
        emit AnimalSlaughtered(animalId);
    }

    function _move(Animal storage a, address to) internal {
        require(!a.slaughtered, "Animal already slaughtered");
        require(hasRole(Roles.ABATTOIR, to), "Live animals can only go to an abattoir");
        address from = a.owner;
        a.owner = to;
        emit AnimalTransferred(a.id, from, to);
    }

    // ============ READS ============

    function getAnimal(uint256 id) external view override returns (Animal memory) {
        return animals[id];
    }

    function animalIdByTag(string calldata tag) external view returns (uint256) {
        return idByTagHash[keccak256(bytes(tag))];
    }

    function getTreatments(uint256 animalId) external view returns (Treatment[] memory) {
        return treatments[animalId];
    }
}
