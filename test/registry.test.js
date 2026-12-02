// A tests: farmer whitelist (Merkle) and animals
const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { fresh, withFarmers, DAY } = require("./helpers/setup");
const { buildFarmerTree, farmerProof } = require("../merkle/farmerWhitelist");

const NO_ROLE = "AccessControlUnauthorizedAccount";

describe("BeefRegistry (Test A)", () => {
  describe("Merkle farmer whitelist", () => {
    it("a listed farmer claims the FARMER role with their proof", async () => {
      const c = await fresh();
      const proof = farmerProof(c.farmerTree, c.farmer1.address);
      expect(await c.registry.canClaim(c.farmer1.address, proof)).to.equal(true);
      await expect(c.registry.connect(c.farmer1).claimFarmerRole(proof))
        .to.emit(c.registry, "FarmerClaimed").withArgs(c.farmer1.address);
      expect(await c.registry.hasRole(await c.registry.FARMER_ROLE(), c.farmer1.address)).to.equal(true);
    });

    it("someone not on the list cannot claim, even with another farmer's proof", async () => {
      const c = await fresh();
      const stolenProof = farmerProof(c.farmerTree, c.farmer1.address);
      expect(await c.registry.canClaim(c.stranger.address, stolenProof)).to.equal(false);
      await expect(c.registry.connect(c.stranger).claimFarmerRole(stolenProof))
        .to.be.revertedWith("Not on the approved farmer list");
    });

    it("cannot claim twice", async () => {
      const c = await withFarmers();
      const proof = farmerProof(c.farmerTree, c.farmer1.address);
      await expect(c.registry.connect(c.farmer1).claimFarmerRole(proof)).to.be.revertedWith("Already a farmer");
    });

    it("the admin can publish a new list, and a new farmer can then join", async () => {
      const c = await fresh();
      const newTree = buildFarmerTree([c.stranger.address, c.farmer1.address]);
      await c.registry.setFarmerRoot(newTree.root);
      await c.registry.connect(c.stranger).claimFarmerRole(farmerProof(newTree, c.stranger.address));
      expect(await c.registry.hasRole(await c.registry.FARMER_ROLE(), c.stranger.address)).to.equal(true);
      // farmer2 was only in the OLD list, so the old proof no longer works
      await expect(c.registry.connect(c.farmer2).claimFarmerRole(farmerProof(c.farmerTree, c.farmer2.address)))
        .to.be.revertedWith("Not on the approved farmer list");
    });

    it("only the admin can publish the root", async () => {
      const c = await fresh();
      await expect(c.registry.connect(c.stranger).setFarmerRoot(c.farmerTree.root))
        .to.be.revertedWithCustomError(c.registry, NO_ROLE);
    });
  });

  describe("animals", () => {
    it("a farmer registers an animal and owns it", async () => {
      const c = await withFarmers();
      await expect(c.registry.connect(c.farmer1).registerAnimal("KE-1", "Boran", "Kajiado Farm", 400_000))
        .to.emit(c.registry, "AnimalRegistered");
      const a = await c.registry.getAnimal(1);
      expect(a.tag).to.equal("KE-1");
      expect(a.farmer).to.equal(c.farmer1.address);
      expect(a.owner).to.equal(c.farmer1.address);
      expect(a.origin).to.equal("Kajiado Farm");
      expect(a.slaughtered).to.equal(false);
    });

    it("rejects non-farmers, duplicate tags and zero weight", async () => {
      const c = await withFarmers();
      await expect(c.registry.connect(c.stranger).registerAnimal("X", "B", "F", 1000))
        .to.be.revertedWithCustomError(c.registry, NO_ROLE);
      await c.registry.connect(c.farmer1).registerAnimal("DUP", "B", "F", 1000);
      await expect(c.registry.connect(c.farmer2).registerAnimal("DUP", "B", "F", 1000)).to.be.revertedWith("Tag already used");
      await expect(c.registry.connect(c.farmer1).registerAnimal("Z", "B", "F", 0)).to.be.revertedWith("Weight must be above 0");
    });

    it("vet treatments set a withdrawal date and the longest one wins", async () => {
      const c = await withFarmers();
      await c.registry.connect(c.farmer1).registerAnimal("T1", "B", "F", 300_000);
      await c.registry.connect(c.vet).recordTreatment(1, "Antibiotic", 28);
      await c.registry.connect(c.vet).recordTreatment(1, "Dewormer", 7);
      const a = await c.registry.getAnimal(1);
      const now = BigInt(await time.latest());
      expect(a.withdrawalEnd).to.be.closeTo(now + BigInt(28 * DAY), 10n);
      expect((await c.registry.getTreatments(1)).length).to.equal(2);
      await expect(c.registry.connect(c.stranger).recordTreatment(1, "X", 1))
        .to.be.revertedWithCustomError(c.registry, NO_ROLE);
    });

    it("an owner can hand an animal only to an abattoir", async () => {
      const c = await withFarmers();
      await c.registry.connect(c.farmer1).registerAnimal("T2", "B", "F", 300_000);
      await expect(c.registry.connect(c.farmer2).transferAnimal(1, c.abattoir.address)).to.be.revertedWith("Not the owner");
      await expect(c.registry.connect(c.farmer1).transferAnimal(1, c.butcher1.address))
        .to.be.revertedWith("Live animals can only go to an abattoir");
      await c.registry.connect(c.farmer1).transferAnimal(1, c.abattoir.address);
      expect((await c.registry.getAnimal(1)).owner).to.equal(c.abattoir.address);
    });

    it("only our own contracts can call marketTransfer and markSlaughtered", async () => {
      const c = await withFarmers();
      await c.registry.connect(c.farmer1).registerAnimal("T3", "B", "F", 300_000);
      await expect(c.registry.connect(c.stranger).marketTransfer(1, c.abattoir.address))
        .to.be.revertedWithCustomError(c.registry, NO_ROLE);
      await expect(c.registry.connect(c.farmer1).markSlaughtered(1))
        .to.be.revertedWithCustomError(c.registry, NO_ROLE);
    });
  });
});
