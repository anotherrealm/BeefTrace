// Runs the whole story and prints it.   npm run demo
const hre = require("hardhat");
const { deployAll } = require("./deploy");
const { farmerProof } = require("../merkle/farmerWhitelist");
const { buildPackTree, packProof, packLabels, totalGrams } = require("../merkle/packManifest");
const { buildReadingTree, readingProof, summarize, makeReadings } = require("../merkle/coldChain");

const HALAL = ["NOT CERTIFIED", "HALAL CERTIFIED", "HALAL CERTIFICATE REVOKED"];
const title = (t) => console.log("\n=== " + t + " ===");

async function main() {
  const { ethers } = hre;
  const eth = ethers.formatEther;
  const c = await deployAll();

  title("1. FARMERS JOIN (Merkle whitelist)");
  console.log("Admin published ONE root for 3 approved farmers:", c.farmerTree.root.slice(0, 18) + "...");
  for (const f of [c.farmer1, c.farmer2]) {
    await c.registry.connect(f).claimFarmerRole(farmerProof(c.farmerTree, f.address));
    console.log("Farmer joined with a proof:", f.address);
  }
  const wrong = await c.registry.canClaim(c.stranger.address, farmerProof(c.farmerTree, c.farmer1.address));
  console.log("Can a stranger use a farmer's proof?", wrong);

  title("2. FAIR PRICES");
  await c.market.connect(c.regulator).setFloorPrice(ethers.parseEther("0.0005"));
  console.log("Floor price: 0.0005 ETH per kg");
  await c.registry.connect(c.farmer1).registerAnimal("KAJ-001", "Boran", "Kajiado Farm", 400_000);
  await c.registry.connect(c.farmer2).registerAnimal("NAR-001", "Boran", "Narok Farm", 380_000);
  try {
    await c.market.connect(c.farmer1).listAnimal(1, ethers.parseEther("0.1"));
  } catch (e) { console.log("Farmer tries to list 400 kg for 0.1 ETH ->", "REFUSED (below floor of", eth(await c.market.minPriceFor(1)), "ETH)"); }
  await c.market.connect(c.farmer1).listAnimal(1, ethers.parseEther("0.3"));
  await c.market.connect(c.farmer2).listAnimal(2, ethers.parseEther("0.3"));
  await c.market.connect(c.abattoir).buyAnimal(1, { value: ethers.parseEther("0.3") });
  await c.market.connect(c.abattoir).buyAnimal(2, { value: ethers.parseEther("0.3") });
  console.log("Both animals sold. Public average price:", eth(await c.market.averagePricePerKgWei()), "ETH per kg");

  title("3. ABATTOIR: SLAUGHTER, VET, HALAL");
  const carcass = {};
  for (const [animalId, code] of [[1, "CARC-KAJ"], [2, "CARC-NAR"]]) {
    await c.processing.connect(c.abattoir).slaughter(animalId, code, 220_000);
    const id = await c.processing.carcassIdByCode(code);
    await c.processing.connect(c.vet).inspectMeat(id, true, "No lesions");
    await c.processing.connect(c.halal).certifyHalal(id, "HALAL-" + code, "Slaughter observed");
    carcass[code] = id;
    console.log(code, "slaughtered, vet PASSED, halal certified");
  }

  title("4. SHIPMENTS (Merkle pack manifest)");
  const ship = async (carcassId, to, packs) => {
    const tree = buildPackTree(packs);
    await c.processing.connect(c.abattoir).createShipment(carcassId, to.address, c.truck.address, tree.root, packs.length, totalGrams(packs));
    const ids = await c.processing.shipmentsOfCarcass(carcassId);
    const id = ids[ids.length - 1];
    console.log(`Shipment ${id}: ${packs.length} packs described by ONE root on-chain (${tree.root.slice(0, 18)}...)`);
    return { id, tree, packs };
  };
  const kajB1 = await ship(carcass["CARC-KAJ"], c.butcher1, [
    { code: "KAJ-B1-SIRLOIN", cutName: "Sirloin", grams: 2000 },
    { code: "KAJ-B1-RIBS", cutName: "Ribs", grams: 3000 },
    { code: "KAJ-B1-MINCE", cutName: "Mince", grams: 1000 },
  ]);
  const kajB2 = await ship(carcass["CARC-KAJ"], c.butcher2, [
    { code: "KAJ-B2-STEAK", cutName: "Steak", grams: 500 },
    { code: "KAJ-B2-RIBS", cutName: "Ribs", grams: 3000 },
  ]);
  const narB2 = await ship(carcass["CARC-NAR"], c.butcher2, [
    { code: "NAR-B2-STEAK", cutName: "Steak", grams: 500 },
    { code: "NAR-B2-SIRLOIN", cutName: "Sirloin", grams: 2000 },
  ]);

  title("5. COLD CHAIN (Merkle temperature log)");
  const logs = {};
  for (const [name, s, spike] of [["Kajiado -> butcher 1", kajB1, -1], ["Kajiado -> butcher 2", kajB2, 120], ["Narok -> butcher 2", narB2, -1]]) {
    const readings = makeReadings({ startTs: 1_800_000_000, count: 288, spikeAt: spike });
    const tree = buildReadingTree(readings);
    const sum = summarize(readings);
    await c.coldChain.connect(c.truck).commitReadings(s.id, tree.root, sum.readingCount, sum.maxTempX10);
    logs[s.id] = { readings, tree };
    console.log(`${name}: ${sum.readingCount} readings stored as 1 root. Highest: ${sum.maxTempX10 / 10} C`);
  }
  const r120 = logs[kajB2.id].readings[120];
  const ok = await c.coldChain.verifyReading(kajB2.id, r120.timestamp, r120.tempX10, readingProof(logs[kajB2.id].tree, r120.timestamp));
  const lie = await c.coldChain.verifyReading(kajB2.id, r120.timestamp, 35, readingProof(logs[kajB2.id].tree, r120.timestamp));
  console.log(`Reading #120 was ${r120.tempX10 / 10} C. Proof accepts the truth: ${ok}. Proof accepts "3.5 C": ${lie}`);

  const scan = async (s, code, label) => {
    const p = s.packs.find((x) => x.code === code);
    const r = await c.processing.packReport(s.id, p.code, p.cutName, p.grams, packProof(s.tree, p.code));
    console.log(`\n--- Shopper scans ${code} ${label || ""}---`);
    if (!r.packValid) return console.log("FAKE LABEL. Do not buy.");
    console.log(`Pack: ${p.cutName} ${p.grams} g | Farm: ${r.farm} (ear tag ${r.animalTag}) | Butchery: ${r.retailer}`);
    console.log(`Halal: ${HALAL[Number(r.halal)]} ${r.halalCertRef ? "(" + r.halalCertRef + ")" : ""}`);
    console.log(`Vet: ${r.inspectionPassed ? "passed" : "NOT passed"} | Cold chain: ${!r.coldChainLogged ? "no log" : r.coldChainBroken ? "TOO WARM at some point" : "ok"}`);
    console.log(`Recall: ${r.recalled ? "YES - " + r.recallReason : "none"}`);
  };

  title("6. A SHOPPER SCANS A LABEL");
  await scan(narB2, "NAR-B2-STEAK");
  await scan(kajB2, "KAJ-B2-STEAK");
  // someone prints a fake label by changing the weight
  const fake = kajB2.packs[0];
  const fakeReport = await c.processing.packReport(kajB2.id, fake.code, fake.cutName, 9999, packProof(kajB2.tree, fake.code));
  console.log("\nFake label (weight changed to 9999 g): valid =", fakeReport.packValid);

  title("7. FOOD POISONING: TRACE TO ONE FARM");
  console.log("Lab result: bacteria traced to Kajiado Farm.");
  const n = await c.processing.connect(c.regulator).recallFarm.staticCall("Kajiado Farm", "E. coli outbreak traced to this farm");
  await c.processing.connect(c.regulator).recallFarm("Kajiado Farm", "E. coli outbreak traced to this farm");
  console.log(`Carcasses recalled: ${n}. Narok Farm and every other farm: untouched.`);
  const ids = await c.processing.shipmentsOfCarcass(carcass["CARC-KAJ"]);
  console.log("Butcheries that must pull Kajiado meat:");
  for (const id of ids) {
    const s = await c.processing.getShipment(id);
    console.log(`  - shipment ${id} -> ${s.to} (${s.packCount} packs)`);
  }
  await scan(kajB1, "KAJ-B1-RIBS", "(Kajiado) ");
  await scan(narB2, "NAR-B2-STEAK", "(Narok, same butchery as a recalled pack) ");

  title("EXTRA: the label that goes in the QR code");
  console.log(JSON.stringify(packLabels(narB2.tree, narB2.id)[0], null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
