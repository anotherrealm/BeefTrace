// test files read like the real story.
const { buildPackTree, totalGrams } = require("../../merkle/packManifest");

async function registerAndDeliver(c, farmer, tag, farm, grams = 400_000) {
  await c.registry.connect(farmer).registerAnimal(tag, "Boran", farm, grams);
  const id = await c.registry.animalIdByTag(tag);
  await c.registry.connect(farmer).transferAnimal(id, c.abattoir.address);
  return id;
}

async function slaughter(c, animalId, code, grams = 220_000) {
  await c.processing.connect(c.abattoir).slaughter(animalId, code, grams);
  return c.processing.carcassIdByCode(code);
}

/// animal -> abattoir -> slaughtered -> vet passed -> halal certified. Returns { animalId, carcassId }
async function readyCarcass(c, farmer, tag, farm, code) {
  const animalId = await registerAndDeliver(c, farmer, tag, farm);
  const carcassId = await slaughter(c, animalId, code);
  await c.processing.connect(c.vet).inspectMeat(carcassId, true, "No lesions");
  await c.processing.connect(c.halal).certifyHalal(carcassId, "HALAL-" + code, "Observed");
  return { animalId, carcassId };
}

function samplePacks(prefix) {
  return [
    { code: prefix + "-SIRLOIN-1", cutName: "Sirloin", grams: 5_000 },
    { code: prefix + "-RIBS-1", cutName: "Ribs", grams: 8_000 },
    { code: prefix + "-MINCE-1", cutName: "Mince", grams: 1_000 },
    { code: prefix + "-STEAK-1", cutName: "Steak", grams: 500 },
    { code: prefix + "-STEAK-2", cutName: "Steak", grams: 500 },
  ];
}

/// Creates a shipment of the given packs. Returns { shipmentId, tree, packs }.
async function ship(c, carcassId, to, packs) {
  const tree = buildPackTree(packs);
  await c.processing.connect(c.abattoir).createShipment(carcassId, to.address, c.truck.address, tree.root, packs.length, totalGrams(packs));
  const list = await c.processing.shipmentsOfCarcass(carcassId);
  return { shipmentId: list[list.length - 1], tree, packs };
}

module.exports = { registerAndDeliver, slaughter, readyCarcass, samplePacks, ship };
