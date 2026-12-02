// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Roles} from "./lib/Roles.sol";
import {IBeefRegistry} from "./interfaces/IBeefRegistry.sol";
import {IColdChainLog} from "./interfaces/IColdChainLog.sol";

/// @title BeefProcessing  (abattoir, halal, shipments and recalls)
/// @notice Turns an animal into a carcass, checks it (vet + halal), ships it to butcheries
///         with a Merkle root listing every pack, and lets regulators recall one carcass or one farm.
contract BeefProcessing {
    enum HalalState { NotCertified, Certified, Revoked }

    struct Carcass {
        uint256 id;
        uint256 animalId;
        string code;
        uint32 weightGrams;
        uint32 shippedGrams;    // total already sent out in shipments
        address abattoir;
        uint64 slaughteredAt;
    }

    struct Inspection {
        bool done;
        bool passed;
        address vet;
        uint64 at;
        string note;
    }

    struct HalalCert {
        HalalState state;
        address certifier;
        uint64 at;
        string certRef;
        string note;
    }

    struct Recall {
        bool active;
        address by;
        uint64 at;
        string reason;
    }

    /// One delivery of packs from the abattoir to one butchery.
    /// packRoot is the Merkle root of the list of packs inside (code, cut name, grams).
    struct Shipment {
        uint256 id;
        uint256 carcassId;
        address from;
        address to;
        address carrier;
        bytes32 packRoot;
        uint16 packCount;
        uint32 totalGrams;
        uint64 createdAt;
    }

    /// Everything a shopper wants to know, in one call.
    struct PackReport {
        bool packValid;          // false means the label is fake or wrong
        string carcassCode;
        string animalTag;
        string farm;
        address retailer;
        uint64 slaughteredAt;
        bool inspected;
        bool inspectionPassed;
        HalalState halal;
        string halalCertRef;
        bool recalled;
        string recallReason;
        bool coldChainLogged;
        bool coldChainBroken;
    }

    uint256 public constant MAX_FARM_RECALL = 200;

    IBeefRegistry public immutable registry;
    IColdChainLog public coldChain;

    uint256 private _nextCarcass = 1;
    uint256 private _nextShipment = 1;

    mapping(uint256 => Carcass) private carcasses;
    mapping(bytes32 => uint256) private carcassIdByCodeHash;
    mapping(uint256 => uint256) public carcassOfAnimal;
    mapping(bytes32 => uint256[]) private farmCarcasses;
    mapping(uint256 => Inspection) private inspections;
    mapping(uint256 => HalalCert) private halalCerts;
    mapping(uint256 => Recall) private recalls;
    mapping(uint256 => Shipment) private shipments;
    mapping(uint256 => uint256[]) private shipmentsOf;

    event Slaughtered(uint256 indexed carcassId, uint256 indexed animalId, string code);
    event MeatInspected(uint256 indexed carcassId, bool passed, address vet);
    event HalalCertified(uint256 indexed carcassId, address certifier, string certRef);
    event HalalRevoked(uint256 indexed carcassId, address certifier, string reason);
    event ShipmentCreated(uint256 indexed shipmentId, uint256 indexed carcassId, address indexed to, bytes32 packRoot);
    event CarcassRecalled(uint256 indexed carcassId, address by, string reason);
    event RecallLifted(uint256 indexed carcassId, address by);
    event ColdChainLogSet(address coldChain);

    modifier onlyRole(bytes32 role) {
        require(registry.hasRole(role, msg.sender), "Missing role");
        _;
    }

    constructor(IBeefRegistry registry_) {
        registry = registry_;
    }

    /// Admin links the cold chain contract so shopper reports can include temperature status.
    function setColdChainLog(IColdChainLog log) external {
        require(registry.hasRole(0x00, msg.sender), "Only admin");
        coldChain = log;
        emit ColdChainLogSet(address(log));
    }

    // ============ SLAUGHTER AND CHECKS ============

    function slaughter(uint256 animalId, string calldata carcassCode, uint32 weightGrams)
        external
        onlyRole(Roles.ABATTOIR)
        returns (uint256 id)
    {
        IBeefRegistry.Animal memory a = registry.getAnimal(animalId);
        require(a.id != 0, "Animal does not exist");
        require(a.owner == msg.sender, "You do not own this animal");
        require(!a.slaughtered, "Already slaughtered");
        require(block.timestamp >= a.withdrawalEnd, "Drug withdrawal period not over");
        require(bytes(carcassCode).length > 0, "Code is empty");
        require(weightGrams > 0, "Weight must be above 0");
        bytes32 h = keccak256(bytes(carcassCode));
        require(carcassIdByCodeHash[h] == 0, "Code already used");

        registry.markSlaughtered(animalId);

        id = _nextCarcass++;
        carcasses[id] = Carcass(id, animalId, carcassCode, weightGrams, 0, msg.sender, uint64(block.timestamp));
        carcassIdByCodeHash[h] = id;
        carcassOfAnimal[animalId] = id;
        farmCarcasses[keccak256(bytes(a.origin))].push(id);
        emit Slaughtered(id, animalId, carcassCode);
    }

    function inspectMeat(uint256 carcassId, bool passed, string calldata note) external onlyRole(Roles.VET) {
        _mustExist(carcassId);
        require(!inspections[carcassId].done, "Already inspected");
        inspections[carcassId] = Inspection(true, passed, msg.sender, uint64(block.timestamp), note);
        emit MeatInspected(carcassId, passed, msg.sender);
    }

    function certifyHalal(uint256 carcassId, string calldata certRef, string calldata note)
        external
        onlyRole(Roles.HALAL_CERTIFIER)
    {
        _mustExist(carcassId);
        require(halalCerts[carcassId].state == HalalState.NotCertified, "Already decided");
        halalCerts[carcassId] = HalalCert(HalalState.Certified, msg.sender, uint64(block.timestamp), certRef, note);
        emit HalalCertified(carcassId, msg.sender, certRef);
    }

    function revokeHalal(uint256 carcassId, string calldata reason) external onlyRole(Roles.HALAL_CERTIFIER) {
        _mustExist(carcassId);
        require(halalCerts[carcassId].state == HalalState.Certified, "Not certified");
        halalCerts[carcassId].state = HalalState.Revoked;
        halalCerts[carcassId].note = reason;
        emit HalalRevoked(carcassId, msg.sender, reason);
    }

    // ============ SHIPMENTS (MERKLE: pack manifest) ============

    /// Send packs from a carcass to a butchery. Instead of storing every pack on-chain,
    /// we store ONE Merkle root. Each pack label carries a proof that it is in this root.
    function createShipment(
        uint256 carcassId,
        address to,
        address carrier,
        bytes32 packRoot,
        uint16 packCount,
        uint32 totalGrams
    ) external onlyRole(Roles.ABATTOIR) returns (uint256 id) {
        _mustExist(carcassId);
        Carcass storage c = carcasses[carcassId];
        require(c.abattoir == msg.sender, "Not your carcass");
        require(inspections[carcassId].done && inspections[carcassId].passed, "Carcass not cleared by vet");
        require(!recalls[carcassId].active, "Carcass is recalled");
        require(registry.hasRole(Roles.RETAILER, to), "Receiver is not a butchery");
        require(
            registry.hasRole(Roles.TRANSPORTER, carrier) || carrier == msg.sender,
            "Carrier must be a transporter or you"
        );
        require(packRoot != bytes32(0) && packCount > 0, "Empty shipment");
        require(c.shippedGrams + totalGrams <= c.weightGrams, "More meat than the carcass has");

        c.shippedGrams += totalGrams;
        id = _nextShipment++;
        shipments[id] = Shipment(id, carcassId, msg.sender, to, carrier, packRoot, packCount, totalGrams, uint64(block.timestamp));
        shipmentsOf[carcassId].push(id);
        emit ShipmentCreated(id, carcassId, to, packRoot);
    }

    /// Is this pack really inside this shipment? Free to call.
    function verifyPack(
        uint256 shipmentId,
        string calldata code,
        string calldata cutName,
        uint32 grams,
        bytes32[] calldata proof
    ) public view returns (bool) {
        return _verifyPack(shipmentId, code, cutName, grams, proof);
    }

    /// The shopper's view: scan the label, get the whole story in one call.
    function packReport(
        uint256 shipmentId,
        string calldata code,
        string calldata cutName,
        uint32 grams,
        bytes32[] calldata proof
    ) external view returns (PackReport memory r) {
        if (!_verifyPack(shipmentId, code, cutName, grams, proof)) return r; // packValid stays false

        Shipment storage s = shipments[shipmentId];
        Carcass storage c = carcasses[s.carcassId];
        IBeefRegistry.Animal memory a = registry.getAnimal(c.animalId);

        r.packValid = true;
        r.carcassCode = c.code;
        r.animalTag = a.tag;
        r.farm = a.origin;
        r.retailer = s.to;
        r.slaughteredAt = c.slaughteredAt;
        r.inspected = inspections[s.carcassId].done;
        r.inspectionPassed = inspections[s.carcassId].passed;
        r.halal = halalCerts[s.carcassId].state;
        r.halalCertRef = halalCerts[s.carcassId].certRef;
        r.recalled = recalls[s.carcassId].active;
        r.recallReason = recalls[s.carcassId].reason;
        if (address(coldChain) != address(0)) {
            (r.coldChainLogged, r.coldChainBroken) = coldChain.status(shipmentId);
        }
    }

    function _verifyPack(
        uint256 shipmentId,
        string calldata code,
        string calldata cutName,
        uint32 grams,
        bytes32[] calldata proof
    ) internal view returns (bool) {
        if (shipmentId == 0 || shipmentId >= _nextShipment) return false;
        // Must match the JavaScript tree (see merkle/packManifest.js)
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(code, cutName, grams))));
        return MerkleProof.verifyCalldata(proof, shipments[shipmentId].packRoot, leaf);
    }

    // ============ RECALLS ============

    /// One bad carcass: pull only the shipments made from it.
    function recallCarcass(uint256 carcassId, string calldata reason) external {
        require(
            registry.hasRole(Roles.REGULATOR, msg.sender) || registry.hasRole(Roles.VET, msg.sender),
            "Not allowed to recall"
        );
        _mustExist(carcassId);
        require(!recalls[carcassId].active, "Already recalled");
        _recall(carcassId, reason);
    }

    /// A lab traces the problem to one farm: recall only the carcasses from that farm,
    /// so other farmers in the area are left alone.
    function recallFarm(string calldata farm, string calldata reason)
        external
        onlyRole(Roles.REGULATOR)
        returns (uint256 count)
    {
        uint256[] storage ids = farmCarcasses[keccak256(bytes(farm))];
        require(ids.length <= MAX_FARM_RECALL, "Too many carcasses, recall one by one");
        for (uint256 i = 0; i < ids.length; i++) {
            if (!recalls[ids[i]].active) {
                _recall(ids[i], reason);
                count++;
            }
        }
    }

    function liftRecall(uint256 carcassId) external onlyRole(Roles.REGULATOR) {
        _mustExist(carcassId);
        require(recalls[carcassId].active, "Not recalled");
        recalls[carcassId].active = false;
        emit RecallLifted(carcassId, msg.sender);
    }

    function _recall(uint256 carcassId, string memory reason) internal {
        recalls[carcassId] = Recall(true, msg.sender, uint64(block.timestamp), reason);
        emit CarcassRecalled(carcassId, msg.sender, reason);
    }

    // ============ READS ============

    function _mustExist(uint256 carcassId) internal view {
        require(carcassId != 0 && carcassId < _nextCarcass, "Carcass does not exist");
    }

    function getCarcass(uint256 id) external view returns (Carcass memory) {
        _mustExist(id);
        return carcasses[id];
    }

    function carcassIdByCode(string calldata code) external view returns (uint256) {
        return carcassIdByCodeHash[keccak256(bytes(code))];
    }

    function getInspection(uint256 id) external view returns (Inspection memory) {
        return inspections[id];
    }

    function getHalal(uint256 id) external view returns (HalalCert memory) {
        return halalCerts[id];
    }

    function getRecall(uint256 id) external view returns (Recall memory) {
        return recalls[id];
    }

    function getShipment(uint256 id) external view returns (Shipment memory) {
        require(id != 0 && id < _nextShipment, "Shipment does not exist");
        return shipments[id];
    }

    function shipmentCarrier(uint256 id) external view returns (address) {
        return shipments[id].carrier;
    }

    /// Which butcheries got meat from this carcass? Use this to find where to pull stock.
    function shipmentsOfCarcass(uint256 carcassId) external view returns (uint256[] memory) {
        return shipmentsOf[carcassId];
    }

    function carcassesOfFarm(string calldata farm) external view returns (uint256[] memory) {
        return farmCarcasses[keccak256(bytes(farm))];
    }
}
