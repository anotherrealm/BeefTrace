# BeefTrace: Project Overview

Trace beef from the farm to the butchery shelf on Ethereum, using smart contracts and Merkle trees.

## The problem

- **Food poisoning:** it is hard to tell which farm the meat came from, so officials may have to warn every beef farmer in the area, even those whose meat was fine.
- **Farmers:** they often have little say over the price they are paid.
- **Halal:** Muslim families have to trust a label.

## What we built, at a glance

- **4 smart contracts** that call each other
- **3 Merkle trees** (approved farmers, shipment packs, temperature readings)
- **8 roles** (admin, farmer, vet, abattoir, halal certifier, transporter, butchery, regulator)
- **40 automated tests** and a **7-scene demo**

## Project structure

```
beefchain/
├── contracts/
│   ├── BeefRegistry.sol        Member A  roles, approved farmers, live animals
│   ├── BeefProcessing.sol      Member B  slaughter, vet, halal, shipments, recalls
│   ├── FairMarket.sol          Member C  price floor, sales, payment
│   ├── ColdChainLog.sol        Member C  truck temperature log
│   ├── lib/Roles.sol           shared role names
│   └── interfaces/             how the contracts talk to each other
├── merkle/                     JavaScript that builds the trees and proofs
│   ├── farmerWhitelist.js      Member A
│   ├── packManifest.js         Member B
│   └── coldChain.js            Member C
├── test/                       40 tests (one file per member, plus end to end)
├── scripts/
│   ├── deploy.js               deploys and connects the four contracts
│   ├── demo.js                 the full story (has a SETTINGS block to change it)
│   └── remix-inputs.js         values to paste into Remix
├── README.md  TEAM.md  REMIX.md  PRESENTATION.md  PROJECT_OVERVIEW.md
├── hardhat.config.js
└── package.json
```

## The four contracts

| Contract | Owner | Job |
|---|---|---|
| `BeefRegistry` | A | The ID office. Holds every role, the approved-farmer Merkle root, and every live animal. |
| `FairMarket` | C | The auction board. Enforces a minimum price per kg, pays the farmer directly, keeps a public average price. |
| `BeefProcessing` | B | The abattoir's paperwork and recall desk. Slaughter, vet check, halal, shipments, shopper report, recalls. |
| `ColdChainLog` | C | The truck's black box. Stores one fingerprint of all temperature readings per trip. |

## The three Merkle trees

| Tree | Built in | One root on the blockchain replaces |
|---|---|---|
| Approved farmers | `merkle/farmerWhitelist.js` | one transaction per farmer |
| Shipment packs | `merkle/packManifest.js` | one stored entry per pack |
| Temperature readings | `merkle/coldChain.js` | one stored entry per reading (288 a day) |

A Merkle tree turns a long list into one short fingerprint (the root). To prove one item is in the list, you show the item plus a few hashes. If anyone changes the item, the proof fails.

## The storyline: one cow, seven scenes

Our cow is **KAJ-001**, 400 kg, from Kajiado Farm. A second cow, **NAR-001**, comes from Narok Farm.

1. **Farmers join.** The admin publishes one fingerprint for the approved farmers. Each farmer proves they are on it and gets the farmer role. A stranger using a farmer's proof is refused.
2. **Fair prices.** The regulator sets a minimum price per kg. A farmer lists the 400 kg cow for 0.1 ETH and is refused, because the minimum is 0.2 ETH. At 0.3 ETH the abattoir buys it, the farmer is paid directly, and a public average price appears.
3. **The abattoir.** Both animals are slaughtered. A vet passes each carcass and a halal certifier certifies each one.
4. **Shipments.** Kajiado meat goes to both butcheries and Narok meat goes to one. Each shipment stores one root for all its packs.
5. **Cold chain.** Each truck trip logs 288 temperature readings, stored as one root. One trip had a warm spell of 8.2 C. A proof accepts the true reading and rejects a changed one.
6. **The shopper scans a label.** The report shows farm, halal status, vet result, cold chain and recall status in one call. A label with a changed weight is rejected as fake.
7. **Food poisoning.** The lab blames Kajiado Farm. One call recalls only that farm's meat, the system lists exactly which butcheries must pull stock, and the Narok pack on the same shelf stays clean.

## Run it

```
npm install
npm test          # expect: 40 passing
npm run demo      # runs the seven scenes
```

