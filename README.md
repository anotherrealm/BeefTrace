# BeefTrace

Trace beef from farm to shelf on Ethereum, with Merkle trees.
Poisoning is traced to ONE farm, farmers get a price floor, and shoppers can check halal status.


## Folders
```
contracts/   BeefRegistry (A), BeefProcessing (B), FairMarket + ColdChainLog (C), lib/ and interfaces/ (shared)
merkle/      JavaScript that builds the Merkle trees and proofs (one file per member)
test/        40 automated tests
scripts/     deploy.js, demo.js (full story), remix-inputs.js (values to paste into Remix)
```

## Run it on your computer
1. Install Node.js 22 LTS from nodejs.org
2. In this folder:  `npm install`
3. `npm test`        (expect: 40 passing)
4. `npm run demo`    (prints the whole story)

