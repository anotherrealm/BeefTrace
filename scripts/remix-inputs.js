// Prints values you can paste straight into Remix boxes.   npm run remix:inputs
// Optional: add up to a few wallet addresses (copy them from Remix) to build the farmer list:
//   npm run remix:inputs -- 0xAddr1 0xAddr2 0xAddr3
const { buildFarmerTree, farmerProof } = require("../merkle/farmerWhitelist");
const { buildPackTree, packProof, totalGrams } = require("../merkle/packManifest");
const { buildReadingTree, readingProof, summarize, makeReadings } = require("../merkle/coldChain");

const addresses = process.argv.slice(2);
const J = (x) => JSON.stringify(x);
const h = (t) => console.log("\n==================== " + t + " ====================");

h("A) FARMER WHITELIST (BeefRegistry)");
if (addresses.length === 0) {
  console.log("No addresses given. Re-run with your Remix account addresses, for example:");
  console.log("  npm run remix:inputs -- 0xAb8483F64d9C6d1EcF9b849Ae677dD3315835cb2 0x4B20993Bc481177ec7E8f571ceCaE8A9e22C02db");
} else {
  const tree = buildFarmerTree(addresses);
  console.log("setFarmerRoot(root)          root =", tree.root);
  for (const a of addresses) {
    console.log("\nFarmer", a);
    console.log("  claimFarmerRole(proof)     proof =", J(farmerProof(tree, a)));
  }
}

h("B) SHIPMENT PACK LIST (BeefProcessing)");
const packs = [
  { code: "KAJ-SIRLOIN-1", cutName: "Sirloin", grams: 2000 },
  { code: "KAJ-RIBS-1", cutName: "Ribs", grams: 3000 },
  { code: "KAJ-MINCE-1", cutName: "Mince", grams: 1000 },
];
const ptree = buildPackTree(packs);
console.log("createShipment(...)");
console.log("  packRoot   =", ptree.root);
console.log("  packCount  =", packs.length);
console.log("  totalGrams =", totalGrams(packs));
const p = packs[1];
console.log("\nA real label (shipmentId 1 if it is your first shipment):");
console.log("  verifyPack / packReport(shipmentId, code, cutName, grams, proof)");
console.log(`  shipmentId = 1, code = ${p.code}, cutName = ${p.cutName}, grams = ${p.grams}`);
console.log("  proof =", J(packProof(ptree, p.code)));
console.log("Try changing grams to 2999 and see packValid / the result turn false.");

h("C) COLD CHAIN LOG (ColdChainLog)");
const readings = makeReadings({ startTs: 1_800_000_000, count: 288, spikeAt: 120 });
const rtree = buildReadingTree(readings);
const sum = summarize(readings);
console.log("commitReadings(shipmentId, root, readingCount, maxTempX10)");
console.log("  root         =", rtree.root);
console.log("  readingCount =", sum.readingCount);
console.log("  maxTempX10   =", sum.maxTempX10, "(that is", sum.maxTempX10 / 10, "C, above the 5.0 C limit)");
const r = readings[120];
console.log("\nverifyReading(shipmentId, timestamp, tempX10, proof)");
console.log(`  timestamp = ${r.timestamp}, tempX10 = ${r.tempX10}`);
console.log("  proof =", J(readingProof(rtree, r.timestamp)));
console.log("Try tempX10 = 35 with the same proof: it returns false.");
