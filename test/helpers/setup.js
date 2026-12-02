const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { ethers } = require("hardhat");
const { deployAll } = require("../../scripts/deploy");
const { farmerProof } = require("../../merkle/farmerWhitelist");

const ETH = ethers.parseEther;
const DAY = 24 * 60 * 60;

/// Fresh system, nobody has claimed the farmer role yet.
async function baseFixture() {
  return deployAll();
}

/// Fresh system where farmer1 and farmer2 have already claimed their roles by Merkle proof.
async function farmersFixture() {
  const c = await deployAll();
  for (const f of [c.farmer1, c.farmer2]) {
    await c.registry.connect(f).claimFarmerRole(farmerProof(c.farmerTree, f.address));
  }
  return c;
}

const fresh = () => loadFixture(baseFixture);
const withFarmers = () => loadFixture(farmersFixture);

module.exports = { fresh, withFarmers, ETH, DAY };
