const { ethers } = require("hardhat");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

function hashPair(a, b) {
  const [first, second] = a.toLowerCase() <= b.toLowerCase() ? [a, b] : [b, a];
  return ethers.keccak256(ethers.solidityPacked(["bytes32", "bytes32"], [first, second]));
}

function traceProof(label, tree, candidateValues, proof) {
  const candidateLeaf = tree.leafHash(candidateValues);
  let currentHash = candidateLeaf;

  console.log(`\n=== ${label} ===`);
  console.log("1. Input values:       ", JSON.stringify(candidateValues));
  console.log("2. Candidate leaf:     ", candidateLeaf);
  console.log("3. Stored Merkle root: ", tree.root);

  proof.forEach((siblingHash, idx) => {
    const nextHash = hashPair(currentHash, siblingHash);
    console.log(`   Step ${idx + 1} (${currentHash.slice(0, 10)}... + sibling ${siblingHash.slice(0, 10)}...) -> ${nextHash}`);
    currentHash = nextHash;
  });

  const matchesRoot = currentHash.toLowerCase() === tree.root.toLowerCase();
  console.log("4. Reconstructed root: ", currentHash);
  console.log("5. Final result:       ", matchesRoot, matchesRoot ? "(reconstructed root equals stored root)" : "(reconstructed root != stored root)");
}

async function main() {
  const [admin, farmerA, stranger] = await ethers.getSigners();

  const packTree = StandardMerkleTree.of(
    [
      ["KAJ-B2-STEAK", "Steak", 500],
      ["KAJ-B1-RIBS", "Ribs", 750],
      ["KAJ-B2-CHUCK", "Chuck", 600],
    ],
    ["string", "string", "uint32"]
  );
  const packProof = packTree.getProof(0);

  traceProof("Real Pack (500g)", packTree, ["KAJ-B2-STEAK", "Steak", 500], packProof);
  traceProof("Tampered Pack (9999g)", packTree, ["KAJ-B2-STEAK", "Steak", 9999], packProof);

  const farmerTree = StandardMerkleTree.of(
    [[farmerA.address], [admin.address]],
    ["address"]
  );
  const farmerProof = farmerTree.getProof(0);

  traceProof("Approved Farmer A", farmerTree, [farmerA.address], farmerProof);
  traceProof("Stranger Wallet", farmerTree, [stranger.address], farmerProof);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});