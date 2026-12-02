// Deploys all four contracts, connects them, and gives roles to the test accounts.
// Used by the tests, by demo.js, and directly:  npx hardhat run scripts/deploy.js --network localhost
const hre = require("hardhat");
const { buildFarmerTree } = require("../merkle/farmerWhitelist");

async function deployAll() {
  const { ethers } = hre;
  const [admin, farmer1, farmer2, farmer3, vet, abattoir, halal, truck, butcher1, butcher2, regulator, stranger] =
    await ethers.getSigners();

  const deploy = async (name, ...args) => {
    const c = await (await ethers.getContractFactory(name)).deploy(...args);
    await c.waitForDeployment();
    return c;
  };

  // 1. Deploy (order matters: later contracts need earlier addresses)
  const registry = await deploy("BeefRegistry", admin.address);
  const registryAddress = await registry.getAddress();
  const processing = await deploy("BeefProcessing", registryAddress);
  const market = await deploy("FairMarket", registryAddress);
  const coldChain = await deploy("ColdChainLog", await processing.getAddress());

  // 2. Connect them
  await (await registry.grantRole(await registry.PROCESSING_CONTRACT_ROLE(), await processing.getAddress())).wait();
  await (await registry.grantRole(await registry.MARKET_CONTRACT_ROLE(), await market.getAddress())).wait();
  await (await processing.setColdChainLog(await coldChain.getAddress())).wait();

  // 3. Give roles to people (farmers get theirs by Merkle proof instead, see the demo and tests)
  const grants = [
    ["VET_ROLE", vet], ["ABATTOIR_ROLE", abattoir], ["HALAL_CERTIFIER_ROLE", halal],
    ["TRANSPORTER_ROLE", truck], ["RETAILER_ROLE", butcher1], ["RETAILER_ROLE", butcher2],
    ["REGULATOR_ROLE", regulator],
  ];
  for (const [role, who] of grants) await (await registry.grantRole(await registry[role](), who.address)).wait();

  // 4. Publish the Merkle root of approved farmers
  const farmerTree = buildFarmerTree([farmer1.address, farmer2.address, farmer3.address]);
  await (await registry.setFarmerRoot(farmerTree.root)).wait();

  return {
    registry, processing, market, coldChain, farmerTree,
    admin, farmer1, farmer2, farmer3, vet, abattoir, halal, truck, butcher1, butcher2, regulator, stranger,
  };
}

module.exports = { deployAll };

if (require.main === module) {
  deployAll()
    .then(async (c) => {
      console.log("BeefRegistry  ", await c.registry.getAddress());
      console.log("BeefProcessing", await c.processing.getAddress());
      console.log("FairMarket    ", await c.market.getAddress());
      console.log("ColdChainLog  ", await c.coldChain.getAddress());
    })
    .catch((e) => { console.error(e); process.exit(1); });
}
