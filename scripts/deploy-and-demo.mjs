import fs from "node:fs";
import path from "node:path";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  formatUnits,
  http,
  parseAbi,
  parseUnits,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const qdayAevumTestnet = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: {
    default: { name: "QDay Explorer", url: "https://explorer-test.qday.info" },
  },
  testnet: true,
});

const TUSD8_ADDRESS = "0x456569838f1d43009A91ebA4263147Afd7233483";
const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);

function loadEnv(envFile) {
  if (!fs.existsSync(envFile)) return {};
  const out = {};
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const root = process.cwd();
const env = loadEnv(path.join(root, ".env"));
const pk = process.env.AEVUM_PRIVATE_KEY || env.AEVUM_PRIVATE_KEY;
if (!pk || !pk.startsWith("0x")) {
  console.error("Missing AEVUM_PRIVATE_KEY in .env");
  process.exit(1);
}

const account = privateKeyToAccount(pk);
const publicClient = createPublicClient({ chain: qdayAevumTestnet, transport: http() });
const walletClient = createWalletClient({ account, chain: qdayAevumTestnet, transport: http() });

const nativeBal = await publicClient.getBalance({ address: account.address });
const tusd8Bal = await publicClient.readContract({
  address: TUSD8_ADDRESS,
  abi: ERC20_ABI,
  functionName: "balanceOf",
  args: [account.address],
});

console.log(`Deployer: ${account.address}`);
console.log(`tQDAY balance: ${formatUnits(nativeBal, 18)} tQDAY`);
console.log(`tUSD8 balance: ${formatUnits(tusd8Bal, 6)} tUSD8`);

if (nativeBal === 0n) {
  console.error("ERROR: 0 tQDAY balance. Drip free tQDAY + tUSD8 at https://faucet.qday.info/en first.");
  process.exit(2);
}

const artifact = JSON.parse(
  fs.readFileSync(path.join(root, "artifacts", "AevumMilestoneEscrow.json"), "utf8")
);

console.log("\n1) Deploying AevumMilestoneEscrow on QDay Aevum Testnet (Chain 44005)...");
const deployHash = await walletClient.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode,
  args: [TUSD8_ADDRESS],
});
const deployReceipt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
const contractAddress = deployReceipt.contractAddress;
console.log(`Deployed at: ${contractAddress} (tx: ${deployHash})`);

const txs = [{ step: "Deploy AevumMilestoneEscrow", hash: deployHash }];

// Execute a live end-to-end tUSD8 invoice + fund + 2-milestone release if wallet holds >= 4.5 tUSD8
const demoPayee = "0x000000000000000000000000000000000000dEaD";
if (tusd8Bal >= parseUnits("4.5", 6)) {
  const totalAmt = parseUnits("4", 6); // 4.00 tUSD8
  const m1Amt = parseUnits("1.6", 6); // 40%
  const m2Amt = parseUnits("2.4", 6); // 60%
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 14 * 86400);

  console.log("2) Creating Invoice #1 (4.00 tUSD8)...");
  const createHash = await walletClient.writeContract({
    address: contractAddress,
    abi: artifact.abi,
    functionName: "createInvoice",
    args: [demoPayee, account.address, totalAmt, deadline, "INV-2026-001: AI Agent API Integration"],
  });
  await publicClient.waitForTransactionReceipt({ hash: createHash });
  txs.push({ step: "Create Invoice #1 (4.00 tUSD8)", hash: createHash });

  console.log("3) Approving 4.50 tUSD8 for escrow...");
  const approveHash = await walletClient.writeContract({
    address: TUSD8_ADDRESS,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [contractAddress, parseUnits("4.5", 6)],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });
  txs.push({ step: "Approve 4.50 tUSD8 for Escrow", hash: approveHash });

  console.log("4) Funding Invoice #1 in tUSD8 escrow...");
  const fundHash = await walletClient.writeContract({
    address: contractAddress,
    abi: artifact.abi,
    functionName: "fundInvoice",
    args: [1n],
  });
  await publicClient.waitForTransactionReceipt({ hash: fundHash });
  txs.push({ step: "Fund Invoice #1 (4.00 tUSD8)", hash: fundHash });

  console.log("5) Releasing Milestone 1 (1.60 tUSD8 — 40%)...");
  const rel1Hash = await walletClient.writeContract({
    address: contractAddress,
    abi: artifact.abi,
    functionName: "releaseMilestone",
    args: [1n, m1Amt, "M1: Smart Contract & Testnet Delivery (40%)"],
  });
  await publicClient.waitForTransactionReceipt({ hash: rel1Hash });
  txs.push({ step: "Release Milestone 1 (1.60 tUSD8)", hash: rel1Hash });

  console.log("6) Releasing Milestone 2 (2.40 tUSD8 — 60% Final)...");
  const rel2Hash = await walletClient.writeContract({
    address: contractAddress,
    abi: artifact.abi,
    functionName: "releaseMilestone",
    args: [1n, m2Amt, "M2: Live UI & Final Audit Sign-Off (60%)"],
  });
  await publicClient.waitForTransactionReceipt({ hash: rel2Hash });
  txs.push({ step: "Release Milestone 2 (2.40 tUSD8 Final)", hash: rel2Hash });

  console.log("7) Creating & Funding Active Invoice #2 (0.50 tUSD8 in escrow)...");
  const inv2Amt = parseUnits("0.5", 6);
  const c2Hash = await walletClient.writeContract({
    address: contractAddress,
    abi: artifact.abi,
    functionName: "createInvoice",
    args: [demoPayee, account.address, inv2Amt, deadline, "INV-2026-002: Post-Quantum Audit Retainer"],
  });
  await publicClient.waitForTransactionReceipt({ hash: c2Hash });
  const f2Hash = await walletClient.writeContract({
    address: contractAddress,
    abi: artifact.abi,
    functionName: "fundInvoice",
    args: [2n],
  });
  await publicClient.waitForTransactionReceipt({ hash: f2Hash });
  txs.push({ step: "Create & Fund Active Invoice #2 (0.50 tUSD8)", hash: f2Hash });
} else {
  console.log("Skipping live tUSD8 transfer demo (tUSD8 balance < 4.5); contract deployed cleanly.");
}

const deployment = {
  network: "QDay Aevum Testnet",
  chainId: 44005,
  rpcUrl: "https://rpc-test.qday.info",
  explorerUrl: "https://explorer-test.qday.info",
  tUsd8Address: TUSD8_ADDRESS,
  escrowAddress: contractAddress,
  deployer: account.address,
  deployedAt: new Date().toISOString(),
  verifiedTxs: txs,
};

fs.mkdirSync(path.join(root, "src", "generated"), { recursive: true });
fs.writeFileSync(
  path.join(root, "src", "generated", "deployment.json"),
  JSON.stringify(deployment, null, 2)
);
console.log("\nSaved deployment -> src/generated/deployment.json");
console.log(JSON.stringify(deployment, null, 2));
