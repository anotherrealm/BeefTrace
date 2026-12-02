// B tests: slaughter, vet, halal, shipments (Merkle pack manifest), recalls
const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { withFarmers, DAY } = require("./helpers/setup");
const { registerAndDeliver, slaughter, readyCarcass, samplePacks, ship } = require("./helpers/flow");
const { buildPackTree, packProof, totalGrams } = require("../merkle/packManifest");

const HALAL = { NotCertified: 0n, Certified: 1n, Revoked: 2n };

describe("BeefProcessing (Test B)", () => {
  describe("slaughter, vet and halal", () => {
    it("the abattoir slaughters an animal it owns and gets a carcass", async () => {
      const c = await withFarmers();
      const animalId = await registerAndDeliver(c, c.farmer1, "A1", "Kajiado Farm");
      const carcassId = await slaughter(c, animalId, "C1");
      const carcass = await c.processing.getCarcass(carcassId);
      expect(carcass.animalId).to.equal(animalId);
      expect(carcass.weightGrams).to.equal(220_000n);
      expect((await c.registry.getAnimal(animalId)).slaughtered).to.equal(true);
      expect(await c.processing.carcassOfAnimal(animalId)).to.equal(carcassId);
    });

    it("refuses when the abattoir does not own the animal, or the code is reused", async () => {
      const c = await withFarmers();
      await c.registry.connect(c.farmer1).registerAnimal("A2", "B", "F", 300_000);
      await expect(c.processing.connect(c.abattoir).slaughter(1, "C2", 1000)).to.be.revertedWith("You do not own this animal");
      await c.registry.connect(c.farmer1).transferAnimal(1, c.abattoir.address);
      await slaughter(c, 1, "C2");
      const other = await registerAndDeliver(c, c.farmer1, "A3", "F");
      await expect(c.processing.connect(c.abattoir).slaughter(other, "C2", 1000)).to.be.revertedWith("Code already used");
    });

    it("only an abattoir can slaughter, and an animal only once", async () => {
      const c = await withFarmers();
      const id = await registerAndDeliver(c, c.farmer1, "A4", "F");
      await expect(c.processing.connect(c.stranger).slaughter(id, "C4", 1000)).to.be.revertedWith("Missing role");
      await slaughter(c, id, "C4");
      await expect(c.processing.connect(c.abattoir).slaughter(id, "C4b", 1000)).to.be.revertedWith("Already slaughtered");
    });

    it("blocks slaughter until the drug withdrawal period is over", async () => {
      const c = await withFarmers();
      await c.registry.connect(c.farmer1).registerAnimal("A5", "B", "F", 300_000);
      await c.registry.connect(c.vet).recordTreatment(1, "Oxytetracycline", 28);
      await c.registry.connect(c.farmer1).transferAnimal(1, c.abattoir.address);
      await expect(c.processing.connect(c.abattoir).slaughter(1, "C5", 1000)).to.be.revertedWith("Drug withdrawal period not over");
      await time.increase(28 * DAY + 5);
      await expect(c.processing.connect(c.abattoir).slaughter(1, "C5", 1000)).to.not.be.reverted;
    });

    it("vet inspects once, only a vet can; halal certifier certifies and can revoke", async () => {
      const c = await withFarmers();
      const id = await slaughter(c, await registerAndDeliver(c, c.farmer1, "A6", "F"), "C6");
      await expect(c.processing.connect(c.stranger).inspectMeat(id, true, "x")).to.be.revertedWith("Missing role");
      await c.processing.connect(c.vet).inspectMeat(id, true, "ok");
      await expect(c.processing.connect(c.vet).inspectMeat(id, false, "again")).to.be.revertedWith("Already inspected");

      expect((await c.processing.getHalal(id)).state).to.equal(HALAL.NotCertified);
      await expect(c.processing.connect(c.vet).certifyHalal(id, "R", "n")).to.be.revertedWith("Missing role");
      await c.processing.connect(c.halal).certifyHalal(id, "HALAL-1", "observed");
      expect((await c.processing.getHalal(id)).state).to.equal(HALAL.Certified);
      await c.processing.connect(c.halal).revokeHalal(id, "Audit failed");
      expect((await c.processing.getHalal(id)).state).to.equal(HALAL.Revoked);
    });
  });

  describe("shipments and the Merkle pack manifest", () => {
    it("creates a shipment that stores only the Merkle root", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "B1", "Kajiado Farm", "CB1");
      const { shipmentId, tree } = await ship(c, carcassId, c.butcher1, samplePacks("K"));
      const s = await c.processing.getShipment(shipmentId);
      expect(s.packRoot).to.equal(tree.root);
      expect(s.packCount).to.equal(5n);
      expect(s.to).to.equal(c.butcher1.address);
      expect((await c.processing.getCarcass(carcassId)).shippedGrams).to.equal(BigInt(totalGrams(samplePacks("K"))));
    });

    it("verifyPack accepts real packs and rejects tampered or foreign ones", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "B2", "Kajiado Farm", "CB2");
      const { shipmentId, tree, packs } = await ship(c, carcassId, c.butcher1, samplePacks("K"));
      const p = packs[1];
      const proof = packProof(tree, p.code);

      expect(await c.processing.verifyPack(shipmentId, p.code, p.cutName, p.grams, proof)).to.equal(true);
      // the seller lies about the weight
      expect(await c.processing.verifyPack(shipmentId, p.code, p.cutName, p.grams + 1, proof)).to.equal(false);
      // a made-up pack with a real pack's proof
      expect(await c.processing.verifyPack(shipmentId, "FAKE-1", p.cutName, p.grams, proof)).to.equal(false);
      // right pack, wrong shipment number
      expect(await c.processing.verifyPack(99, p.code, p.cutName, p.grams, proof)).to.equal(false);
    });

    it("a pack from one shipment does not verify in another shipment", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "B3", "Kajiado Farm", "CB3");
      const first = await ship(c, carcassId, c.butcher1, [{ code: "S1-A", cutName: "Ribs", grams: 1000 }]);
      const second = await ship(c, carcassId, c.butcher2, [{ code: "S2-A", cutName: "Ribs", grams: 1000 }]);
      const p = first.packs[0];
      expect(await c.processing.verifyPack(first.shipmentId, p.code, p.cutName, p.grams, packProof(first.tree, p.code))).to.equal(true);
      expect(await c.processing.verifyPack(second.shipmentId, p.code, p.cutName, p.grams, packProof(first.tree, p.code))).to.equal(false);
    });

    it("packReport gives the shopper the whole story in one call", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "B4", "Kajiado Farm", "CB4");
      const { shipmentId, tree, packs } = await ship(c, carcassId, c.butcher1, samplePacks("K"));
      const p = packs[3];
      const r = await c.processing.packReport(shipmentId, p.code, p.cutName, p.grams, packProof(tree, p.code));
      expect(r.packValid).to.equal(true);
      expect(r.farm).to.equal("Kajiado Farm");
      expect(r.animalTag).to.equal("B4");
      expect(r.carcassCode).to.equal("CB4");
      expect(r.retailer).to.equal(c.butcher1.address);
      expect(r.inspected && r.inspectionPassed).to.equal(true);
      expect(r.halal).to.equal(HALAL.Certified);
      expect(r.halalCertRef).to.equal("HALAL-CB4");
      expect(r.recalled).to.equal(false);
      expect(r.coldChainLogged).to.equal(false);
    });

    it("packReport says packValid=false for a fake label and shows nothing else", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "B5", "Kajiado Farm", "CB5");
      const { shipmentId, tree, packs } = await ship(c, carcassId, c.butcher1, samplePacks("K"));
      const r = await c.processing.packReport(shipmentId, "FAKE", "Sirloin", 5000, packProof(tree, packs[0].code));
      expect(r.packValid).to.equal(false);
      expect(r.farm).to.equal("");
    });

    it("enforces the shipping rules", async () => {
      const c = await withFarmers();
      const animalId = await registerAndDeliver(c, c.farmer1, "B6", "F");
      const carcassId = await slaughter(c, animalId, "CB6");
      const tree = buildPackTree(samplePacks("R"));
      const send = (to = c.butcher1.address, carrier = c.truck.address, root = tree.root, grams = 15_000, count = 5) =>
        c.processing.connect(c.abattoir).createShipment(carcassId, to, carrier, root, count, grams);

      await expect(send()).to.be.revertedWith("Carcass not cleared by vet");
      await c.processing.connect(c.vet).inspectMeat(carcassId, false, "Cysts");
      await expect(send()).to.be.revertedWith("Carcass not cleared by vet");
    });

    it("rejects bad receivers, carriers, empty roots and too much meat", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "B7", "F", "CB7");
      const tree = buildPackTree(samplePacks("R"));
      const send = (to = c.butcher1.address, carrier = c.truck.address, root = tree.root, grams = 15_000, count = 5) =>
        c.processing.connect(c.abattoir).createShipment(carcassId, to, carrier, root, count, grams);

      await expect(send(c.stranger.address)).to.be.revertedWith("Receiver is not a butchery");
      await expect(send(c.butcher1.address, c.stranger.address)).to.be.revertedWith("Carrier must be a transporter or you");
      await expect(send(c.butcher1.address, c.truck.address, "0x" + "00".repeat(32))).to.be.revertedWith("Empty shipment");
      await expect(send(c.butcher1.address, c.truck.address, tree.root, 220_001)).to.be.revertedWith("More meat than the carcass has");
      await expect(c.processing.connect(c.stranger).createShipment(carcassId, c.butcher1.address, c.truck.address, tree.root, 5, 1000))
        .to.be.revertedWith("Missing role");
    });
  });

  describe("recalls (food poisoning)", () => {
    it("recalling a carcass shows on every pack and blocks new shipments", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "D1", "Kajiado Farm", "CD1");
      const a = await ship(c, carcassId, c.butcher1, [{ code: "D1-A", cutName: "Ribs", grams: 1000 }]);
      const b = await ship(c, carcassId, c.butcher2, [{ code: "D1-B", cutName: "Ribs", grams: 1000 }]);

      await c.processing.connect(c.regulator).recallCarcass(carcassId, "Salmonella");
      for (const s of [a, b]) {
        const p = s.packs[0];
        const r = await c.processing.packReport(s.shipmentId, p.code, p.cutName, p.grams, packProof(s.tree, p.code));
        expect(r.recalled).to.equal(true);
        expect(r.recallReason).to.equal("Salmonella");
      }
      const tree = buildPackTree([{ code: "D1-C", cutName: "Ribs", grams: 1000 }]);
      await expect(c.processing.connect(c.abattoir).createShipment(carcassId, c.butcher1.address, c.truck.address, tree.root, 1, 1000))
        .to.be.revertedWith("Carcass is recalled");
    });

    it("tells you exactly which butcheries received meat from the carcass", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "D2", "Kajiado Farm", "CD2");
      await ship(c, carcassId, c.butcher1, [{ code: "D2-A", cutName: "Ribs", grams: 1000 }]);
      await ship(c, carcassId, c.butcher2, [{ code: "D2-B", cutName: "Ribs", grams: 1000 }]);
      const ids = await c.processing.shipmentsOfCarcass(carcassId);
      const buyers = [];
      for (const id of ids) buyers.push((await c.processing.getShipment(id)).to);
      expect(buyers).to.deep.equal([c.butcher1.address, c.butcher2.address]);
    });

    it("a farm recall touches only that farm's carcasses, other farmers are left alone", async () => {
      const c = await withFarmers();
      const kajiado1 = (await readyCarcass(c, c.farmer1, "F1", "Kajiado Farm", "CF1")).carcassId;
      const kajiado2 = (await readyCarcass(c, c.farmer1, "F2", "Kajiado Farm", "CF2")).carcassId;
      const narok = (await readyCarcass(c, c.farmer2, "F3", "Narok Farm", "CF3")).carcassId;

      await c.processing.connect(c.regulator).recallFarm("Kajiado Farm", "Anthrax suspected");
      expect((await c.processing.getRecall(kajiado1)).active).to.equal(true);
      expect((await c.processing.getRecall(kajiado2)).active).to.equal(true);
      expect((await c.processing.getRecall(narok)).active).to.equal(false);
    });

    it("only regulators and vets recall, only regulators lift or recall a whole farm", async () => {
      const c = await withFarmers();
      const { carcassId } = await readyCarcass(c, c.farmer1, "D3", "Kajiado Farm", "CD3");
      await expect(c.processing.connect(c.stranger).recallCarcass(carcassId, "x")).to.be.revertedWith("Not allowed to recall");
      await expect(c.processing.connect(c.vet).recallFarm("Kajiado Farm", "x")).to.be.revertedWith("Missing role");
      await c.processing.connect(c.vet).recallCarcass(carcassId, "Vet found lesions");
      await expect(c.processing.connect(c.vet).liftRecall(carcassId)).to.be.revertedWith("Missing role");
      await c.processing.connect(c.regulator).liftRecall(carcassId);
      expect((await c.processing.getRecall(carcassId)).active).to.equal(false);
    });
  });
});
