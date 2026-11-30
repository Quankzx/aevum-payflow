import fs from "node:fs";
import path from "node:path";
import solc from "solc";

const root = process.cwd();
const contractPath = path.join(root, "contracts", "AevumMilestoneEscrow.sol");
const source = fs.readFileSync(contractPath, "utf8");

const input = {
  language: "Solidity",
  sources: {
    "AevumMilestoneEscrow.sol": { content: source },
  },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "paris",
    outputSelection: {
      "*": {
        "*": ["abi", "evm.bytecode.object"],
      },
    },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
if (output.errors) {
  const fatal = output.errors.filter((e) => e.severity === "error");
  for (const e of output.errors) console.error(e.formattedMessage);
  if (fatal.length > 0) process.exit(1);
}

const compiled = output.contracts["AevumMilestoneEscrow.sol"].AevumMilestoneEscrow;
const artifact = {
  contractName: "AevumMilestoneEscrow",
  compiler: solc.version(),
  abi: compiled.abi,
  bytecode: `0x${compiled.evm.bytecode.object}`,
};

fs.mkdirSync(path.join(root, "artifacts"), { recursive: true });
fs.writeFileSync(
  path.join(root, "artifacts", "AevumMilestoneEscrow.json"),
  JSON.stringify(artifact, null, 2)
);

// Export clean ABI module for Vite frontend
fs.mkdirSync(path.join(root, "src", "generated"), { recursive: true });
fs.writeFileSync(
  path.join(root, "src", "generated", "escrowAbi.ts"),
  `export const ESCROW_ABI = ${JSON.stringify(compiled.abi, null, 2)} as const;\n`
);

console.log(
  `Compiled AevumMilestoneEscrow (${solc.version()}) -> bytecode ${compiled.evm.bytecode.object.length / 2} bytes`
);
