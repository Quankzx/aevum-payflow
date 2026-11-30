import {
  createPublicClient,
  createWalletClient,
  custom,
  formatUnits,
  http,
  isAddress,
  parseUnits,
  type Address,
} from "viem";
import {
  ERC20_ABI,
  EXPLORER_URL,
  FAUCET_URL,
  fmtUsd8,
  qdayAevumTestnet,
  shortAddr,
  STATUS_LABELS,
  TUSD8_ADDRESS,
} from "./chain";
import {
  applySimulatedFund,
  applySimulatedMilestone,
  buildMilestoneSchedule,
  computeCompletionPct,
  type SimulatedEscrow,
} from "./escrowModel";
import deployment from "./generated/deployment.json";
import { ESCROW_ABI } from "./generated/escrowAbi";

interface DeploymentInfo {
  network: string;
  chainId: number;
  rpcUrl: string;
  explorerUrl: string;
  tUsd8Address: string;
  escrowAddress: string;
  deployer: string;
  deployedAt: string;
  verifiedTxs: { step: string; hash: string }[];
}

const DEPLOY = deployment as DeploymentInfo;

const publicClient = createPublicClient({
  chain: qdayAevumTestnet,
  transport: http(),
});

let connectedAccount: Address | null = null;
let liveBlockNumber: bigint | null = null;
let escrowAddress: Address | null = isAddress(DEPLOY.escrowAddress)
  ? (DEPLOY.escrowAddress as Address)
  : null;

interface OnChainInvoice {
  id: bigint;
  payer: Address;
  payee: Address;
  arbiter: Address;
  totalAmount: bigint;
  releasedAmount: bigint;
  createdAt: bigint;
  deadline: bigint;
  status: number;
  referenceMemo: string;
}

let onChainInvoices: OnChainInvoice[] = [];
let totalVolumeSettled: bigint = 0n;
let txLog: string[] = [];

// Interactive simulator state for judges without MetaMask installed
let simInvoice: SimulatedEscrow = {
  invoiceId: 101,
  payer: "0x71C...9A21 (Client DAO)",
  payee: "0x3F8...44B0 (AI Builder)",
  arbiter: "0x90A...11F4 (Arbiter)",
  memo: "INV-SIM-001: Programmable tUSD8 Settlement Flow",
  totalUsd8: 250,
  releasedUsd8: 0,
  status: "Created",
  milestones: buildMilestoneSchedule(250, [4000, 6000]),
};

function logLine(msg: string) {
  const ts = new Date().toLocaleTimeString([], { hour12: false });
  txLog = [`[${ts}] ${msg}`, ...txLog].slice(0, 12);
  const el = document.getElementById("tx-log");
  if (el) el.textContent = txLog.join("\n");
}

async function refreshChainData() {
  try {
    const blk = await publicClient.getBlockNumber();
    liveBlockNumber = blk;
    const netEl = document.getElementById("net-pill");
    if (netEl) {
      netEl.textContent = `QDAY AEVUM 44005 · BLOCK #${blk.toLocaleString()}`;
      netEl.className = "pill live";
    }
  } catch (err) {
    logLine(`RPC error: ${(err as Error).message}`);
  }

  if (escrowAddress) {
    try {
      const [count, vol] = await Promise.all([
        publicClient.readContract({
          address: escrowAddress,
          abi: ESCROW_ABI,
          functionName: "invoiceCount",
        }),
        publicClient.readContract({
          address: escrowAddress,
          abi: ESCROW_ABI,
          functionName: "totalVolumeSettled",
        }),
      ]);
      totalVolumeSettled = vol;
      const fetched: OnChainInvoice[] = [];
      const maxRead = count > 10n ? 10n : count;
      for (let i = count; i > count - maxRead && i >= 1n; i--) {
        const inv = await publicClient.readContract({
          address: escrowAddress,
          abi: ESCROW_ABI,
          functionName: "getInvoice",
          args: [i],
        });
        fetched.push(inv as unknown as OnChainInvoice);
      }
      onChainInvoices = fetched;
      renderOnChainSection();
    } catch (err) {
      logLine(`Contract read note: ${(err as Error).message.slice(0, 80)}`);
    }
  }

  if (connectedAccount) {
    await refreshWalletBalances();
  }
}

async function refreshWalletBalances() {
  if (!connectedAccount) return;
  try {
    const [qday, usd8] = await Promise.all([
      publicClient.getBalance({ address: connectedAccount }),
      publicClient.readContract({
        address: TUSD8_ADDRESS,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [connectedAccount],
      }),
    ]);
    const el = document.getElementById("wallet-bal");
    if (el) {
      el.textContent = `${shortAddr(connectedAccount)} · ${Number(formatUnits(qday, 18)).toFixed(4)} tQDAY · ${fmtUsd8(usd8)}`;
    }
  } catch (err) {
    logLine(`Balance check error: ${(err as Error).message}`);
  }
}

async function connectWallet() {
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) {
    logLine("No MetaMask/EVM wallet detected — use the Live Read-Only Explorer & Interactive Simulator below.");
    return;
  }
  try {
    const accounts = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
    connectedAccount = accounts[0];
    try {
      await eth.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0xABE5" }],
      });
    } catch {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0xABE5",
            chainName: "QDay Aevum Testnet",
            nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
            rpcUrls: ["https://rpc-test.qday.info"],
            blockExplorerUrls: [EXPLORER_URL],
          },
        ],
      });
    }
    logLine(`Connected ${connectedAccount} on QDay Aevum Testnet (Chain 44005).`);
    await refreshWalletBalances();
  } catch (err) {
    logLine(`Wallet connect cancelled: ${(err as Error).message}`);
  }
}

async function createAndFundOnChain() {
  const eth = (window as unknown as { ethereum?: unknown }).ethereum;
  if (!eth || !connectedAccount) {
    logLine("Connect MetaMask first to execute live on-chain tUSD8 transactions.");
    return;
  }
  if (!escrowAddress) {
    logLine("Escrow contract address not configured.");
    return;
  }
  const payeeIn = (document.getElementById("in-payee") as HTMLInputElement).value.trim();
  const amtIn = (document.getElementById("in-amount") as HTMLInputElement).value.trim();
  const memoIn = (document.getElementById("in-memo") as HTMLInputElement).value.trim() || "tUSD8 Milestone Invoice";

  if (!isAddress(payeeIn)) {
    logLine("Invalid payee EVM address.");
    return;
  }
  const amount = parseUnits(amtIn || "10", 6);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 14 * 86400);

  const walletClient = createWalletClient({
    account: connectedAccount,
    chain: qdayAevumTestnet,
    transport: custom(eth as Parameters<typeof custom>[0]),
  });

  try {
    logLine(`Submitting createInvoice (${amtIn} tUSD8) to ${shortAddr(escrowAddress)}...`);
    const createHash = await walletClient.writeContract({
      address: escrowAddress,
      abi: ESCROW_ABI,
      functionName: "createInvoice",
      args: [payeeIn as Address, connectedAccount, amount, deadline, memoIn],
    });
    logLine(`createInvoice tx: ${createHash}`);
    await publicClient.waitForTransactionReceipt({ hash: createHash });

    const newId = await publicClient.readContract({
      address: escrowAddress,
      abi: ESCROW_ABI,
      functionName: "invoiceCount",
    });

    logLine(`Approving ${amtIn} tUSD8 for escrow...`);
    const appHash = await walletClient.writeContract({
      address: TUSD8_ADDRESS,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [escrowAddress, amount],
    });
    await publicClient.waitForTransactionReceipt({ hash: appHash });

    logLine(`Funding Invoice #${newId} in tUSD8 escrow...`);
    const fundHash = await walletClient.writeContract({
      address: escrowAddress,
      abi: ESCROW_ABI,
      functionName: "fundInvoice",
      args: [newId],
    });
    await publicClient.waitForTransactionReceipt({ hash: fundHash });
    logLine(`Invoice #${newId} FUNDED on Aevum Testnet! tx=${fundHash}`);
    await refreshChainData();
  } catch (err) {
    logLine(`Tx error: ${(err as Error).message.slice(0, 120)}`);
  }
}

function renderOnChainSection() {
  const kpiVol = document.getElementById("kpi-vol");
  const kpiCount = document.getElementById("kpi-count");
  if (kpiVol) kpiVol.textContent = fmtUsd8(totalVolumeSettled);
  if (kpiCount) kpiCount.textContent = String(onChainInvoices.length);

  const tbody = document.getElementById("onchain-body");
  if (!tbody) return;
  if (!onChainInvoices.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--muted);">No invoices read yet — connect wallet or inspect verified deployment transactions below.</td></tr>`;
    return;
  }
  tbody.innerHTML = onChainInvoices
    .map((inv) => {
      const pct = computeCompletionPct(inv.releasedAmount, inv.totalAmount);
      const st = STATUS_LABELS[inv.status] || "Unknown";
      return `
        <tr>
          <td class="mono">#${inv.id.toString()}</td>
          <td><strong>${inv.referenceMemo}</strong><br/><span class="muted mono">${shortAddr(inv.payer)} → ${shortAddr(inv.payee)}</span></td>
          <td class="mono">${fmtUsd8(inv.releasedAmount)} / ${fmtUsd8(inv.totalAmount)}</td>
          <td><span class="badge ${inv.status === 3 ? "good" : "info"}">${st} (${pct}%)</span></td>
          <td><a class="link" href="${EXPLORER_URL}/address/${escrowAddress}" target="_blank" rel="noopener">Explorer ↗</a></td>
        </tr>
      `;
    })
    .join("");
}

function renderSimulator() {
  const box = document.getElementById("sim-box");
  if (!box) return;
  const pct = Math.round((simInvoice.releasedUsd8 / simInvoice.totalUsd8) * 100);
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <div>
        <strong>${simInvoice.memo}</strong>
        <div class="muted" style="font-size:11.5px;">${simInvoice.payer} → ${simInvoice.payee}</div>
      </div>
      <span class="badge ${simInvoice.status === "Completed" ? "good" : "info"}">${simInvoice.status} (${pct}%)</span>
    </div>
    <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>
    <div class="mono" style="font-size:12px;margin:8px 0;color:#67e8f9;">
      Settled: ${simInvoice.releasedUsd8.toFixed(2)} / ${simInvoice.totalUsd8.toFixed(2)} tUSD8
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn primary" id="sim-fund" ${simInvoice.status !== "Created" ? "disabled" : ""}>1. Fund 250 tUSD8 Escrow</button>
      ${simInvoice.milestones
        .map(
          (m) => `<button class="btn" data-sim-m="${m.id}" ${simInvoice.status === "Created" || m.released ? "disabled" : ""}>Release M${m.id} (${m.amountUsd8} tUSD8)</button>`
        )
        .join("")}
      <button class="btn" id="sim-reset">Reset</button>
    </div>
  `;

  document.getElementById("sim-fund")?.addEventListener("click", () => {
    simInvoice = applySimulatedFund(simInvoice);
    logLine("Simulator: transferFrom(payer -> AevumMilestoneEscrow, 250 tUSD8) -> Funded");
    renderSimulator();
  });
  box.querySelectorAll("[data-sim-m]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.getAttribute("data-sim-m"));
      simInvoice = applySimulatedMilestone(simInvoice, id);
      logLine(`Simulator: releaseMilestone(M${id}) -> ${simInvoice.releasedUsd8}/${simInvoice.totalUsd8} tUSD8 (${simInvoice.status})`);
      renderSimulator();
    });
  });
  document.getElementById("sim-reset")?.addEventListener("click", () => {
    simInvoice = {
      ...simInvoice,
      releasedUsd8: 0,
      status: "Created",
      milestones: buildMilestoneSchedule(250, [4000, 6000]),
    };
    renderSimulator();
  });
}

function mount() {
  const root = document.getElementById("app")!;
  const txRows = DEPLOY.verifiedTxs.length
    ? DEPLOY.verifiedTxs
        .map(
          (t) =>
            `<li><span>${t.step}</span> <a class="link mono" href="${EXPLORER_URL}/tx/${t.hash}" target="_blank" rel="noopener">${shortAddr(t.hash)} ↗</a></li>`
        )
        .join("")
    : `<li class="muted">Run <code>npm run deploy:testnet</code> after dripping tQDAY + tUSD8 to record live deployment hashes.</li>`;

  root.innerHTML = `
    <style>
      :root { --bg:#060c14; --panel:#0d1726; --panel2:#122036; --border:#1e3554; --cyan:#06b6d4; --green:#22c55e; --text:#e6f1ff; --muted:#8da4c4; }
      * { box-sizing:border-box; }
      body { margin:0; background:radial-gradient(circle at top left,#0b253a 0%,var(--bg) 52%); color:var(--text); font-family:"Inter","Segoe UI",system-ui,sans-serif; min-height:100vh; }
      .shell { max-width:1240px; margin:0 auto; padding:18px 20px 40px; }
      .top { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; padding:15px 18px; background:linear-gradient(135deg,rgba(6,182,212,0.16),rgba(13,23,38,0.96)); border:1px solid var(--border); border-radius:14px; margin-bottom:14px; }
      .top h1 { margin:0; font-size:19px; }
      .top p { margin:3px 0 0; font-size:12px; color:var(--muted); }
      .pill { font-family:Consolas,monospace; font-size:11px; padding:5px 10px; border-radius:999px; border:1px solid var(--border); background:var(--panel2); }
      .pill.live { color:#86efac; border-color:rgba(34,197,94,0.5); background:rgba(34,197,94,0.12); }
      .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:10px; margin-bottom:14px; }
      .kpi { background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:12px 14px; }
      .kpi label { font-size:10.5px; text-transform:uppercase; color:var(--muted); font-weight:700; }
      .kpi .v { font-family:Consolas,monospace; font-size:20px; font-weight:700; margin:4px 0 2px; color:#67e8f9; }
      .kpi .s { font-size:11.5px; color:var(--muted); }
      .grid { display:grid; grid-template-columns:1.15fr 0.85fr; gap:14px; }
      @media (max-width:900px) { .grid { grid-template-columns:1fr; } }
      .card { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:15px 16px; margin-bottom:14px; }
      .card h2 { margin:0 0 10px; font-size:14.5px; }
      .btn { background:var(--panel2); color:var(--text); border:1px solid var(--border); border-radius:8px; padding:7px 12px; font-size:12px; font-weight:600; cursor:pointer; }
      .btn:hover:not(:disabled) { border-color:var(--cyan); }
      .btn:disabled { opacity:0.45; cursor:not-allowed; }
      .btn.primary { background:linear-gradient(135deg,#06b6d4,#0284c7); color:#04121f; border-color:transparent; }
      .form-row { display:grid; grid-template-columns:1fr 120px; gap:8px; margin-bottom:8px; }
      input { background:#08101c; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:8px 10px; font-size:12.5px; width:100%; }
      table { width:100%; border-collapse:collapse; font-size:12px; }
      th { text-align:left; color:var(--muted); font-size:10.5px; text-transform:uppercase; padding:7px 6px; border-bottom:1px solid var(--border); }
      td { padding:8px 6px; border-bottom:1px solid rgba(30,53,84,0.5); }
      .mono { font-family:Consolas,monospace; }
      .muted { color:var(--muted); }
      .link { color:#67e8f9; text-decoration:none; }
      .link:hover { text-decoration:underline; }
      .badge { font-family:Consolas,monospace; font-size:10.5px; padding:2px 8px; border-radius:999px; border:1px solid var(--border); }
      .badge.good { color:#86efac; border-color:rgba(34,197,94,0.5); background:rgba(34,197,94,0.12); }
      .badge.info { color:#7dd3fc; border-color:rgba(6,182,212,0.5); background:rgba(6,182,212,0.12); }
      .bar { height:9px; background:#070e18; border-radius:999px; border:1px solid var(--border); overflow:hidden; }
      .bar-fill { height:100%; background:linear-gradient(90deg,#06b6d4,#22c55e); transition:width 0.25s; }
      .tx-list { list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:6px; font-size:12px; }
      .tx-list li { display:flex; justify-content:space-between; align-items:center; padding:6px 10px; background:var(--panel2); border-radius:8px; }
      #tx-log { margin:0; background:#060c14; border:1px solid var(--border); border-radius:8px; padding:10px; font-size:11px; line-height:1.45; color:#86efac; min-height:108px; white-space:pre-wrap; }
    </style>
    <div class="shell">
      <header class="top">
        <div>
          <h1>AevumFlow — Programmable tUSD8 Milestone Escrow</h1>
          <p>End-to-End Stablecoin Payment, Milestone Release &amp; Arbiter Settlement on QDay Aevum Testnet (Chain ID 44005)</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <span id="net-pill" class="pill">CONNECTING TO RPC...</span>
          <a class="btn" href="${FAUCET_URL}" target="_blank" rel="noopener">Get Free tQDAY / tUSD8 ↗</a>
          <button class="btn primary" id="btn-connect">Connect MetaMask</button>
        </div>
      </header>

      <section class="kpis">
        <div class="kpi">
          <label>Escrow Contract (Chain 44005)</label>
          <div class="v" style="font-size:14px;">${escrowAddress ? `<a class="link" href="${EXPLORER_URL}/address/${escrowAddress}" target="_blank" rel="noopener">${shortAddr(escrowAddress)} ↗</a>` : "Pending Deploy"}</div>
          <div class="s">tUSD8 Token: ${shortAddr(TUSD8_ADDRESS)} (6 dec)</div>
        </div>
        <div class="kpi">
          <label>On-Chain Volume Settled</label>
          <div class="v" id="kpi-vol">0.00 tUSD8</div>
          <div class="s">Live read from AevumMilestoneEscrow</div>
        </div>
        <div class="kpi">
          <label>Live Invoices Indexed</label>
          <div class="v" id="kpi-count">0</div>
          <div class="s">Non-custodial ERC-20 milestone escrow</div>
        </div>
        <div class="kpi">
          <label>Connected Wallet</label>
          <div class="v" style="font-size:13px;" id="wallet-bal">Read-Only Mode</div>
          <div class="s">1-click QDay Aevum network switch</div>
        </div>
      </section>

      <div class="grid">
        <div>
          <section class="card">
            <h2>Live On-Chain tUSD8 Invoices (Read from https://rpc-test.qday.info)</h2>
            <div style="overflow-x:auto;">
              <table>
                <thead><tr><th>ID</th><th>Invoice &amp; Parties</th><th>Released / Total</th><th>Status</th><th>Proof</th></tr></thead>
                <tbody id="onchain-body"></tbody>
              </table>
            </div>
          </section>

          <section class="card">
            <h2>Interactive tUSD8 Escrow Simulator (Zero-Wallet Judge Preview)</h2>
            <div id="sim-box"></div>
          </section>
        </div>

        <div>
          <section class="card">
            <h2>Create &amp; Fund Live tUSD8 Invoice (MetaMask)</h2>
            <div class="form-row">
              <input id="in-payee" placeholder="Payee 0x... address" value="0x000000000000000000000000000000000000dEaD" />
              <input id="in-amount" type="number" min="1" step="1" value="10" placeholder="tUSD8" />
            </div>
            <input id="in-memo" placeholder="Invoice reference / milestone deliverable" value="INV-2026-002: Smart Contract Milestone" style="margin-bottom:10px;" />
            <button class="btn primary" id="btn-create" style="width:100%;">Create + Approve + Fund tUSD8 Escrow</button>
          </section>

          <section class="card">
            <h2>Verified QDay Aevum Testnet Transactions</h2>
            <ul class="tx-list">${txRows}</ul>
          </section>

          <section class="card">
            <h2>RPC &amp; Transaction Activity Log</h2>
            <pre id="tx-log" class="mono">Booting AevumFlow client...</pre>
          </section>
        </div>
      </div>
    </div>
  `;

  document.getElementById("btn-connect")?.addEventListener("click", connectWallet);
  document.getElementById("btn-create")?.addEventListener("click", createAndFundOnChain);
  renderOnChainSection();
  renderSimulator();
  refreshChainData();
}

mount();
