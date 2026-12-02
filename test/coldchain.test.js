// test C tests: cold chain log with Merkle proofs
const { expect } = require("chai");
const { withFarmers } = require("./helpers/setup");
const { readyCarcass, ship } = require("./helpers/flow");
const { packProof } = require("../merkle/packManifest");
const { buildReadingTree, readingProof, summarize, makeReadings } = require("../merkle/coldChain");

async function shipmentReady() {
  const c = await withFarmers();
  const { carcassId } = await readyCarcass(c, c.farmer1, "CC1", "Kajiado Farm", "CCC1");
  const s = await ship(c, carcassId, c.butcher1, [{ code: "CC-A", cutName: "Ribs", grams: 1000 }]);
  return { c, ...s };
}

// One reading every 5 minutes for 24 hours = 288 readings. Only ONE root goes on-chain.
const dayOfReadings = (spikeAt = -1) => makeReadings({ startTs: 1_800_000_000, count: 288, spikeAt });

describe("ColdChainLog (Test C)", () => {
  it("only the shipment's carrier can commit readings, and only once", async () => {
    const { c, shipmentId } = await shipmentReady();
    const readings = dayOfReadings();
    const tree = buildReadingTree(readings);
    const { readingCount, maxTempX10 } = summarize(readings);

    await expect(c.coldChain.connect(c.stranger).commitReadings(shipmentId, tree.root, readingCount, maxTempX10))
      .to.be.revertedWith("Only the shipment carrier can commit");
    await expect(c.coldChain.connect(c.truck).commitReadings(shipmentId, tree.root, readingCount, maxTempX10))
      .to.emit(c.coldChain, "ReadingsCommitted");
    await expect(c.coldChain.connect(c.truck).commitReadings(shipmentId, tree.root, readingCount, maxTempX10))
      .to.be.revertedWith("Already committed");
  });

  it("proves a single reading out of 288 using only a short proof", async () => {
    const { c, shipmentId } = await shipmentReady();
    const readings = dayOfReadings();
    const tree = buildReadingTree(readings);
    const { readingCount, maxTempX10 } = summarize(readings);
    await c.coldChain.connect(c.truck).commitReadings(shipmentId, tree.root, readingCount, maxTempX10);

    const r = readings[100];
    const proof = readingProof(tree, r.timestamp);
    expect(proof.length).to.be.lessThan(10); // about 9 hashes cover 288 readings
    expect(await c.coldChain.verifyReading(shipmentId, r.timestamp, r.tempX10, proof)).to.equal(true);
  });

  it("detects a reading that was edited after the trip", async () => {
    const { c, shipmentId } = await shipmentReady();
    const readings = dayOfReadings(100); // reading 100 spiked to 8.2 C
    const tree = buildReadingTree(readings);
    const { readingCount, maxTempX10 } = summarize(readings);
    await c.coldChain.connect(c.truck).commitReadings(shipmentId, tree.root, readingCount, maxTempX10);

    const bad = readings[100];
    const proof = readingProof(tree, bad.timestamp);
    expect(await c.coldChain.verifyReading(shipmentId, bad.timestamp, bad.tempX10, proof)).to.equal(true);
    // someone later claims "it was only 3.5 C"
    expect(await c.coldChain.verifyReading(shipmentId, bad.timestamp, 35, proof)).to.equal(false);
    // and a shipment with no commit proves nothing
    expect(await c.coldChain.verifyReading(777, bad.timestamp, bad.tempX10, proof)).to.equal(false);
  });

  it("status and shopper report show clean, breached and not-logged shipments", async () => {
    const { c, shipmentId, tree, packs } = await shipmentReady();
    const p = packs[0];
    const report = () => c.processing.packReport(shipmentId, p.code, p.cutName, p.grams, packProof(tree, p.code));

    let r = await report();
    expect(r.coldChainLogged).to.equal(false);

    const readings = dayOfReadings(50);
    const ctree = buildReadingTree(readings);
    const { readingCount, maxTempX10 } = summarize(readings);
    expect(maxTempX10).to.equal(82);
    await c.coldChain.connect(c.truck).commitReadings(shipmentId, ctree.root, readingCount, maxTempX10);

    r = await report();
    expect(r.coldChainLogged).to.equal(true);
    expect(r.coldChainBroken).to.equal(true);
  });

  it("a trip that stays cold is not flagged", async () => {
    const { c, shipmentId } = await shipmentReady();
    const readings = dayOfReadings();
    const ctree = buildReadingTree(readings);
    const { readingCount, maxTempX10 } = summarize(readings);
    await c.coldChain.connect(c.truck).commitReadings(shipmentId, ctree.root, readingCount, maxTempX10);
    const [logged, breached] = await c.coldChain.status(shipmentId);
    expect(logged).to.equal(true);
    expect(breached).to.equal(false);
  });
});
