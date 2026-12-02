// B: Merkle tree of every pack inside one shipment.
// A pack is { code, cutName, grams }. The abattoir stores only the root on-chain.
// Each pack's label (QR code) carries the pack details plus its proof.
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

const TYPES = ["string", "string", "uint32"]; // must match BeefProcessing._verifyPack

function buildPackTree(packs) {
  if (packs.length === 0) throw new Error("A shipment needs at least one pack");
  const codes = new Set(packs.map((p) => p.code));
  if (codes.size !== packs.length) throw new Error("Pack codes must be unique");
  return StandardMerkleTree.of(packs.map((p) => [p.code, p.cutName, p.grams]), TYPES);
}

function packProof(tree, code) {
  for (const [i, v] of tree.entries()) if (v[0] === code) return tree.getProof(i);
  throw new Error("Pack not in this shipment: " + code);
}

/// What gets printed on each label / stored in each QR code.
function packLabels(tree, shipmentId) {
  const labels = [];
  for (const [i, v] of tree.entries()) {
    labels.push({ shipmentId: Number(shipmentId), code: v[0], cutName: v[1], grams: Number(v[2]), proof: tree.getProof(i) });
  }
  return labels;
}

function totalGrams(packs) {
  return packs.reduce((sum, p) => sum + p.grams, 0);
}

module.exports = { buildPackTree, packProof, packLabels, totalGrams };
