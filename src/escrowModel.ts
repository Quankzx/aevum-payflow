export interface MilestoneStep {
  id: number;
  label: string;
  bps: number; // basis points out of 10000
  amountUsd8: number;
  released: boolean;
}

export interface SimulatedEscrow {
  invoiceId: number;
  payer: string;
  payee: string;
  arbiter: string;
  memo: string;
  totalUsd8: number;
  releasedUsd8: number;
  status: "Created" | "Funded" | "Partially Released" | "Completed" | "Disputed" | "Refunded";
  milestones: MilestoneStep[];
}

export function buildMilestoneSchedule(
  totalUsd8: number,
  splitsBps: number[] = [4000, 6000]
): MilestoneStep[] {
  const sum = splitsBps.reduce((a, b) => a + b, 0);
  if (sum !== 10000) {
    throw new Error(`Milestone split must sum to 10000 bps (got ${sum})`);
  }
  const labels = [
    "M1 — Architecture & Contract Delivery",
    "M2 — Final Production Sign-Off",
    "M3 — Post-Launch Audit & Handover",
  ];
  return splitsBps.map((bps, idx) => ({
    id: idx + 1,
    label: labels[idx] || `Milestone ${idx + 1}`,
    bps,
    amountUsd8: Math.round((totalUsd8 * bps) / 100) / 100,
    released: false,
  }));
}

export function computeCompletionPct(released: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Math.min(100, Math.round(Number((released * 1000n) / total) / 10));
}

export function applySimulatedFund(inv: SimulatedEscrow): SimulatedEscrow {
  if (inv.status !== "Created") return inv;
  return { ...inv, status: "Funded" };
}

export function applySimulatedMilestone(
  inv: SimulatedEscrow,
  milestoneId: number
): SimulatedEscrow {
  if (inv.status !== "Funded" && inv.status !== "Partially Released") return inv;
  const target = inv.milestones.find((m) => m.id === milestoneId);
  if (!target || target.released) return inv;
  const nextMilestones = inv.milestones.map((m) =>
    m.id === milestoneId ? { ...m, released: true } : m
  );
  const releasedUsd8 = Math.round((inv.releasedUsd8 + target.amountUsd8) * 100) / 100;
  const allDone = nextMilestones.every((m) => m.released) || releasedUsd8 >= inv.totalUsd8;
  return {
    ...inv,
    releasedUsd8: Math.min(inv.totalUsd8, releasedUsd8),
    status: allDone ? "Completed" : "Partially Released",
    milestones: nextMilestones,
  };
}
