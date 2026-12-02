// C: Merkle tree of temperature readings from one trip.
// A reading is { timestamp (unix seconds), tempX10 } where tempX10 is tenths of a degree C (38 = 3.8 C).
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

const TYPES = ["uint64", "int16"]; // must match ColdChainLog.verifyReading

function buildReadingTree(readings) {
  if (readings.length === 0) throw new Error("Need at least one reading");
  return StandardMerkleTree.of(readings.map((r) => [r.timestamp, r.tempX10]), TYPES);
}

function readingProof(tree, timestamp) {
  for (const [i, v] of tree.entries()) if (Number(v[0]) === Number(timestamp)) return tree.getProof(i);
  throw new Error("No reading at that timestamp: " + timestamp);
}

function summarize(readings) {
  return { readingCount: readings.length, maxTempX10: Math.max(...readings.map((r) => r.tempX10)) };
}

/// Fake sensor data for demos and tests. spikeAt = index of a reading that jumps above 5.0 C.
function makeReadings({ startTs, count, everySeconds = 300, baseX10 = 35, spikeAt = -1, spikeX10 = 82 }) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const wobble = (i % 5) - 2; // small ups and downs
    out.push({ timestamp: startTs + i * everySeconds, tempX10: i === spikeAt ? spikeX10 : baseX10 + wobble });
  }
  return out;
}

module.exports = { buildReadingTree, readingProof, summarize, makeReadings };
