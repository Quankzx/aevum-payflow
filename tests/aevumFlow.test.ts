import { describe, expect, it } from "vitest";
import { fmtUsd8, qdayAevumTestnet, shortAddr, TUSD8_ADDRESS } from "../src/chain";
import {
  applySimulatedFund,
  applySimulatedMilestone,
  buildMilestoneSchedule,
  computeCompletionPct,
  type SimulatedEscrow,
} from "../src/escrowModel";
import { ESCROW_ABI } from "../src/generated/escrowAbi";

describe("QDay Aevum Testnet configuration & tUSD8 formatting", () => {
  it("targets official QDay Aevum Chain ID 44005 and 6-decimal tUSD8 token", () => {
    expect(qdayAevumTestnet.id).toBe(44005);
    expect(qdayAevumTestnet.nativeCurrency.symbol).toBe("tQDAY");
    expect(TUSD8_ADDRESS).toBe("0x456569838f1d43009A91ebA4263147Afd7233483");
    expect(fmtUsd8(10_500_000n)).toBe("10.50 tUSD8");
    expect(shortAddr(TUSD8_ADDRESS)).toBe("0x4565...3483");
  });

  it("compiles complete AevumMilestoneEscrow ABI with all payment lifecycle functions", () => {
    const fnNames = ESCROW_ABI.filter((x) => x.type === "function").map((x) => x.name);
    expect(fnNames).toContain("createInvoice");
    expect(fnNames).toContain("fundInvoice");
    expect(fnNames).toContain("releaseMilestone");
    expect(fnNames).toContain("disputeInvoice");
    expect(fnNames).toContain("resolveDispute");
    expect(fnNames).toContain("refundExpired");
  });
});

describe("Milestone schedule & escrow state transitions", () => {
  it("validates basis-point split sum == 10000 and computes partial/full releases", () => {
    const schedule = buildMilestoneSchedule(250, [4000, 6000]);
    expect(schedule).toHaveLength(2);
    expect(schedule[0].amountUsd8).toBe(100);
    expect(schedule[1].amountUsd8).toBe(150);
    expect(() => buildMilestoneSchedule(100, [5000, 4000])).toThrow(/10000 bps/);

    const inv: SimulatedEscrow = {
      invoiceId: 1,
      payer: "0x1",
      payee: "0x2",
      arbiter: "0x3",
      memo: "Test",
      totalUsd8: 250,
      releasedUsd8: 0,
      status: "Created",
      milestones: schedule,
    };

    const funded = applySimulatedFund(inv);
    expect(funded.status).toBe("Funded");

    const m1 = applySimulatedMilestone(funded, 1);
    expect(m1.status).toBe("Partially Released");
    expect(m1.releasedUsd8).toBe(100);

    const m2 = applySimulatedMilestone(m1, 2);
    expect(m2.status).toBe("Completed");
    expect(m2.releasedUsd8).toBe(250);
    expect(computeCompletionPct(4_000_000n, 10_000_000n)).toBe(40);
  });
});
