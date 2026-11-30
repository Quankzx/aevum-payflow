# AevumFlow — Programmable `tUSD8` Milestone Invoice & Escrow Protocol

> **Aevum Builder Challenge #1 (DoraHacks — QDay Aevum Testnet, Chain ID `44005`)**  
> Track: **Invoice Payments** (+ **Decentralized Payments** & **Confirmation of Payee**)

- **Live Interactive Web3 dApp (GitHub Pages):** https://quankzx.github.io/aevum-payflow/
- **Deployed Smart Contract (`AevumMilestoneEscrow`):** [`0x10925bdbba3e8b6e29f4a3732113a5803db9c3e6`](https://explorer-test.qday.info/address/0x10925bdbba3e8b6e29f4a3732113a5803db9c3e6)
- **Official `tUSD8` Token (6 decimals):** [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483)
- **License:** MIT ([`LICENSE`](LICENSE)) — 100% freshly built after Nov 16, 2026 kickoff.

---

## Problem & Solution

B2B contractors, DAOs, and autonomous AI agent buyers struggle with trust in milestone-based stablecoin payments: paying 100% upfront exposes the buyer to non-delivery, while paying 100% post-delivery exposes the builder to non-payment.

**AevumFlow** delivers a complete, non-custodial, reentrancy-protected **`tUSD8` Milestone Invoice & Escrow** flow running live on **QDay Aevum Testnet (`Chain ID 44005`)**:
1. **Create Invoice (`createInvoice`):** Payer specifies payee (explicit Confirmation of Payee address validation), arbiter, total `tUSD8` amount, deadline, and deliverable reference memo.
2. **Lock Funds (`approve` + `fundInvoice`):** Pulls `tUSD8` into non-custodial escrow with strict checks-effects-interactions and `nonReentrant` guard.
3. **Incremental Milestone Payouts (`releaseMilestone`):** Payer or arbiter releases partial or full `tUSD8` milestones (e.g., 40% prototype, 60% final audit) with cumulative on-chain volume tracking and immutable `MilestoneReleased` events.
4. **Trustless Buyer Protection & Arbiter Resolution (`refundExpired`, `disputeInvoice`, `resolveDispute`):** Expired unreleased balances can be reclaimed by the payer, and disputed invoices can be cleanly split between payee and payer by the designated arbiter.

---

## Verified Live Transactions on QDay Aevum Testnet (`Chain ID 44005`)

All 7 end-to-end lifecycle transactions were executed live on `https://rpc-test.qday.info`:

| # | Lifecycle Step | Verified Explorer Transaction |
|---|---|---|
| 1 | **Deploy `AevumMilestoneEscrow`** | [`0x6897...27e`](https://explorer-test.qday.info/tx/0x6897661d0d15bb4153791bc1d48349ac46c727749c8d42cb180b7292d372e27e) |
| 2 | **Create Invoice #1 (`4.00 tUSD8`)** | [`0x43e5...188`](https://explorer-test.qday.info/tx/0x43e5095e0c20ad4ecaaba19248bb4d9baf111537aafc5dfa2bf2f2d0e8027188) |
| 3 | **Approve `4.50 tUSD8` for Escrow** | [`0x53a5...0c6`](https://explorer-test.qday.info/tx/0x53a551d80fd73c4e37133c8c03664f793a1cbed4a15f59c1abf5285593f280c6) |
| 4 | **Fund Invoice #1 (`4.00 tUSD8`)** | [`0x0c90...69f`](https://explorer-test.qday.info/tx/0x0c9012345b0596a8d56322ff17f097155556f976c4458f8e4270be13f5e6f69f) |
| 5 | **Release Milestone 1 (`1.60 tUSD8` — 40%)** | [`0x9b01...4be`](https://explorer-test.qday.info/tx/0x9b01aeff579d879deb01cc78a8b01a64e672bdf62ebb533519d6ea5422f944be) |
| 6 | **Release Milestone 2 (`2.40 tUSD8` — 60% Final)** | [`0x9cc3...95e`](https://explorer-test.qday.info/tx/0x9cc326bdfd1c8c845978e51ca07ea4898d475c47b15c07e7f4fd0362c3f5595e) |
| 7 | **Create & Fund Active Invoice #2 (`0.50 tUSD8` in Escrow)** | [`0xcca4...6d8`](https://explorer-test.qday.info/tx/0xcca4975be059736060ec2d2c0b047531692ba513c17256a27040e954e1c276d8) |

---

## Architecture

```text
  Payer / Builder Browser (Vite + TypeScript + viem)
       │  • Live read-only RPC polling (https://rpc-test.qday.info, Chain 44005)
       │  • 1-click MetaMask QDay Aevum network switch (0xABE5)
       │  • Interactive zero-wallet escrow simulator for judges
       ▼
  AevumMilestoneEscrow.sol (0x10925bdbba3e8b6e29f4a3732113a5803db9c3e6)
       │  • Non-custodial ERC-20 custody + ReentrancyGuard
       │  • Incremental milestone releases + dispute arbiter + expiry refund
       ▼
  Official tUSD8 Stablecoin (0x456569838f1d43009A91ebA4263147Afd7233483, 6 decimals)
```

---

## Quick Start

```bash
npm install
npm run compile         # Compiles contracts/AevumMilestoneEscrow.sol via solc 0.8.x
npm test                # Vitest unit & ABI verification suite
npm run build           # TypeScript check + Vite production bundle
npm run dev             # Local web3 dApp at http://localhost:5174

# Optional: deploy your own instance to QDay Aevum Testnet
# Put AEVUM_PRIVATE_KEY=0x... in .env (gitignored) after claiming free tQDAY + tUSD8 via QDay Discord /faucet
npm run deploy:testnet
```
