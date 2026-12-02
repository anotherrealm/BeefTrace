// All three test parts working together: the full story.
const { expect } = require("chai");
const { fresh, ETH } = require("./helpers/setup");
const { farmerProof } = require("../merkle/farmerWhitelist");
const { buildPackTree, packProof, totalGrams } = require("../merkle/packManifest");
const { buildReadingTree, summarize, makeReadings } = require("../merkle/coldChain");

describe("End to end: farm to shelf, then a poisoning case", () => {
  it("traces a bad carcass to ONE farm and leaves the other farm's meat alone", async () => {
    const c = await fresh();

    // A: farmers join using Merkle proofs, one root set by the admin
    for (const f of [c.farmer1, c.farmer2]) {
      await c.registry.connect(f).claimFarmerRole(farmerProof(c.farmerTree, f.address));
    }

    // C: regulator sets a floor price; farmers list; abattoir buys
    await c.market.connect(c.regulator).setFloorPrice(ETH("0.0005"));
    await c.registry.connect(c.farmer1).registerAnimal("KAJ-001", "Boran", "Kajiado Farm", 400_000);
    await c.registry.connect(c.farmer2).registerAnimal("NAR-001", "Boran", "Narok Farm", 380_000);
    await c.market.connect(c.farmer1).listAnimal(1, ETH("0.3"));
    await c.market.connect(c.farmer2).listAnimal(2, ETH("0.3"));
    await c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.3") });
    await c.market.connect(c.abattoir).buyAnimal(2, { value: ETH("0.3") });

    // B: slaughter, vet check, halal for both
    const carcasses = {};
    for (const [animal, code] of [[1, "CARC-KAJ"], [2, "CARC-NAR"]]) {
      await c.processing.connect(c.abattoir).slaughter(animal, code, 220_000);
      const id = await c.processing.carcassIdByCode(code);
      await c.processing.connect(c.vet).inspectMeat(id, true, "ok");
      await c.processing.connect(c.halal).certifyHalal(id, "HALAL-" + code, "observed");
      carcasses[code] = id;
    }

    // B: ship. Kajiado meat goes to BOTH butcheries, Narok meat only to butcher 2
    const send = async (carcass, to, packs) => {
      const tree = buildPackTree(packs);
      await c.processing.connect(c.abattoir).createShipment(carcass, to.address, c.truck.address, tree.root, packs.length, totalGrams(packs));
      const ids = await c.processing.shipmentsOfCarcass(carcass);
      return { id: ids[ids.length - 1], tree, packs };
    };
    const kajToB1 = await send(carcasses["CARC-KAJ"], c.butcher1, [{ code: "KAJ-B1-1", cutName: "Sirloin", grams: 2000 }]);
    const kajToB2 = await send(carcasses["CARC-KAJ"], c.butcher2, [{ code: "KAJ-B2-1", cutName: "Ribs", grams: 3000 }]);
    const narToB2 = await send(carcasses["CARC-NAR"], c.butcher2, [{ code: "NAR-B2-1", cutName: "Steak", grams: 500 }]);

    // C: the truck commits temperature logs (Kajiado to butcher 2 had a warm spell)
    const warm = makeReadings({ startTs: 1_800_000_000, count: 100, spikeAt: 40 });
    const cool = makeReadings({ startTs: 1_800_000_000, count: 100 });
    for (const [s, readings] of [[kajToB1, cool], [kajToB2, warm], [narToB2, cool]]) {
      const t = buildReadingTree(readings);
      const sum = summarize(readings);
      await c.coldChain.connect(c.truck).commitReadings(s.id, t.root, sum.readingCount, sum.maxTempX10);
    }

    const report = (s) => c.processing.packReport(s.id, s.packs[0].code, s.packs[0].cutName, s.packs[0].grams, packProof(s.tree, s.packs[0].code));

    // Everything looks clean before the incident
    let r = await report(narToB2);
    expect(r.packValid && r.inspectionPassed && !r.recalled && !r.coldChainBroken).to.equal(true);
    expect(r.halal).to.equal(1n);

    // POISONING: the lab traces the problem to Kajiado Farm
    await c.processing.connect(c.regulator).recallFarm("Kajiado Farm", "E. coli outbreak traced to this farm");

    // Both Kajiado packs are recalled, in BOTH butcheries
    for (const s of [kajToB1, kajToB2]) {
      r = await report(s);
      expect(r.recalled).to.equal(true);
      expect(r.farm).to.equal("Kajiado Farm");
    }
    // Narok meat is untouched, even though it sits in the same butchery
    r = await report(narToB2);
    expect(r.recalled).to.equal(false);
    expect(r.farm).to.equal("Narok Farm");

    // Where to pull stock: the butcheries that got Kajiado meat
    const ids = await c.processing.shipmentsOfCarcass(carcasses["CARC-KAJ"]);
    const buyers = await Promise.all(ids.map(async (id) => (await c.processing.getShipment(id)).to));
    expect(buyers).to.have.members([c.butcher1.address, c.butcher2.address]);

    // The warm shipment is flagged for cold chain too
    expect((await report(kajToB2)).coldChainBroken).to.equal(true);
    expect((await report(kajToB1)).coldChainBroken).to.equal(false);
  });
});
