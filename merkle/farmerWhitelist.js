//  A: Merkle tree of approved farmer wallets.
// The admin publishes tree.root once. Each farmer later proves "I am on the list" with their proof.
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

const TYPES = ["address"]; // must match BeefRegistry._leaf

function buildFarmerTree(addresses) {
  if (addresses.length === 0) throw new Error("Need at least one farmer address");
  return StandardMerkleTree.of(addresses.map((a) => [a]), TYPES);
}

function farmerProof(tree, address) {
  for (const [i, value] of tree.entries()) {
    if (value[0].toLowerCase() === address.toLowerCase()) return tree.getProof(i);
  }
  throw new Error("Address is not in the farmer list: " + address);
}

module.exports = { buildFarmerTree, farmerProof };
