// C tests: fair pricing for farmers
const { expect } = require("chai");
const { withFarmers, ETH } = require("./helpers/setup");

const FLOOR = ETH("0.0005"); // minimum per kg, so a 400 kg animal must fetch at least 0.2 ETH

async function setup() {
  const c = await withFarmers();
  await c.market.connect(c.regulator).setFloorPrice(FLOOR);
  await c.registry.connect(c.farmer1).registerAnimal("M1", "Boran", "Kajiado Farm", 400_000); // id 1
  return c;
}

describe("FairMarket (Test C)", () => {
  it("only a regulator can set the floor price; the minimum scales with weight", async () => {
    const c = await withFarmers();
    await expect(c.market.connect(c.stranger).setFloorPrice(FLOOR)).to.be.revertedWith("Only a regulator can set the floor price");
    await c.market.connect(c.regulator).setFloorPrice(FLOOR);
    await c.registry.connect(c.farmer1).registerAnimal("M0", "B", "F", 400_000);
    expect(await c.market.minPriceFor(1)).to.equal(ETH("0.2"));
  });

  it("refuses a listing below the floor price but accepts one at or above it", async () => {
    const c = await setup();
    await expect(c.market.connect(c.farmer1).listAnimal(1, ETH("0.19"))).to.be.revertedWith("Price is below the floor price");
    await expect(c.market.connect(c.farmer1).listAnimal(1, ETH("0.2"))).to.emit(c.market, "AnimalListed");
  });

  it("only the owner farmer can list", async () => {
    const c = await setup();
    await expect(c.market.connect(c.farmer2).listAnimal(1, ETH("0.3"))).to.be.revertedWith("You do not own this animal");
    await expect(c.market.connect(c.stranger).listAnimal(1, ETH("0.3"))).to.be.revertedWith("Only farmers can sell here");
  });

  it("pays the farmer directly, moves the animal, and refunds any extra money", async () => {
    const c = await setup();
    await c.market.connect(c.farmer1).listAnimal(1, ETH("0.3"));
    const tx = c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.35") }); // sends 0.05 too much
    await expect(tx).to.changeEtherBalances([c.farmer1, c.abattoir], [ETH("0.3"), -ETH("0.3")]);
    expect((await c.registry.getAnimal(1)).owner).to.equal(c.abattoir.address);
    expect((await c.market.listings(1)).active).to.equal(false);
  });

  it("rejects underpayment, non-abattoir buyers and double purchases", async () => {
    const c = await setup();
    await c.market.connect(c.farmer1).listAnimal(1, ETH("0.3"));
    await expect(c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.29") })).to.be.revertedWith("Not enough money sent");
    await expect(c.market.connect(c.butcher1).buyAnimal(1, { value: ETH("0.3") })).to.be.revertedWith("Only abattoirs can buy");
    await c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.3") });
    await expect(c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.3") })).to.be.revertedWith("Not for sale");
  });

  it("a farmer can cancel a listing, and nobody else can", async () => {
    const c = await setup();
    await c.market.connect(c.farmer1).listAnimal(1, ETH("0.3"));
    await expect(c.market.connect(c.farmer2).cancelListing(1)).to.be.revertedWith("Not your listing");
    await c.market.connect(c.farmer1).cancelListing(1);
    await expect(c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.3") })).to.be.revertedWith("Not for sale");
  });

  it("will not sell an animal the seller already gave away elsewhere", async () => {
    const c = await setup();
    await c.market.connect(c.farmer1).listAnimal(1, ETH("0.3"));
    await c.registry.connect(c.farmer1).transferAnimal(1, c.abattoir.address); // sold privately instead
    await expect(c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.3") })).to.be.revertedWith("Seller no longer owns the animal");
  });

  it("keeps a public average price per kg that all farmers can see", async () => {
    const c = await setup();
    await c.registry.connect(c.farmer2).registerAnimal("M2", "Boran", "Narok Farm", 300_000); // id 2
    await c.market.connect(c.farmer1).listAnimal(1, ETH("0.4"));   // 400 kg for 0.40 ETH
    await c.market.connect(c.farmer2).listAnimal(2, ETH("0.36"));  // 300 kg for 0.36 ETH
    expect(await c.market.averagePricePerKgWei()).to.equal(0n);
    await c.market.connect(c.abattoir).buyAnimal(1, { value: ETH("0.4") });
    await c.market.connect(c.abattoir).buyAnimal(2, { value: ETH("0.36") });

    expect(await c.market.salesCount()).to.equal(2n);
    const expected = ((ETH("0.4") + ETH("0.36")) * 1000n) / 700_000n; // total paid / total kg
    expect(await c.market.averagePricePerKgWei()).to.equal(expected);
  });
});
