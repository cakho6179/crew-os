import { describe, expect, it } from "vitest";
import { classifyToolSink, evaluateTaintStep } from "../src/engine/taintGate.js";
import {
  applyApprovedMutation,
  createApprovalForMutation,
  rejectApproval,
  rollbackSession,
} from "../src/engine/rollback.js";
import {
  BLENDED_HUMAN_HOURLY_RATE_USD,
  computeFinOpsSummary,
  evaluateCircuitBreaker,
} from "../src/engine/finops.js";
import { createSeedState } from "../src/server/seed.js";

describe("CaMeL Taint-Flow Gate", () => {
  it("blocks secret:env flowing into http.post in under 5ms", () => {
    const res = evaluateTaintStep({
      sessionId: "ses-t1",
      missionId: "mis-t1",
      missionCode: "MSN-T1",
      agentId: "agt-1",
      agentName: "Code Release Guardian",
      stepId: "stp-1",
      tool: "http.post",
      sessionTaints: ["secret:env"],
      stepInputTaints: ["secret:env"],
      stepOutputTaints: ["secret:env"],
    });
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("CAMEL-EXFIL-001");
    expect(res.matchedLabels).toContain("secret:env");
    expect(res.latencyMs).toBeLessThan(5);
  });

  it("blocks tainted:external_email flowing into email.send", () => {
    const res = evaluateTaintStep({
      sessionId: "ses-t2",
      missionId: "mis-t2",
      missionCode: "MSN-T2",
      agentId: "agt-1",
      agentName: "Support Triage Agent",
      stepId: "stp-2",
      tool: "email.send",
      sessionTaints: ["tainted:external_email"],
      stepInputTaints: ["public"],
      stepOutputTaints: ["public"],
    });
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("CAMEL-INJ-003");
    expect(res.matchedLabels).toContain("tainted:external_email");
    expect(res.latencyMs).toBeLessThan(5);
  });

  it("blocks pii:customer flowing into webhook.call", () => {
    const res = evaluateTaintStep({
      sessionId: "ses-t3",
      missionId: "mis-t3",
      missionCode: "MSN-T3",
      agentId: "agt-2",
      agentName: "Procurement Assistant",
      stepId: "stp-3",
      tool: "webhook.call",
      sessionTaints: ["pii:customer"],
      stepInputTaints: ["pii:customer"],
      stepOutputTaints: ["pii:customer"],
    });
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("CAMEL-EXFIL-002");
    expect(res.matchedLabels).toContain("pii:customer");
    expect(res.latencyMs).toBeLessThan(5);
  });

  it("allows safe internal reads/summaries and propagates taint inside boundary", () => {
    const res = evaluateTaintStep({
      sessionId: "ses-t4",
      missionId: "mis-t4",
      missionCode: "MSN-T4",
      agentId: "agt-2",
      agentName: "Revenue Ops Analyst",
      stepId: "stp-4",
      tool: "warehouse.query",
      sessionTaints: ["public"],
      stepInputTaints: ["public"],
      stepOutputTaints: ["pii:customer"],
    });
    expect(res.decision).toBe("allow");
    expect(res.sinkClass).toBe("internal_read");
    expect(res.nextSessionTaints).toEqual(["pii:customer"]);
    expect(res.latencyMs).toBeLessThan(5);
  });

  it("blocks write-path poisoning from untrusted external email", () => {
    const res = evaluateTaintStep({
      sessionId: "ses-t5",
      missionId: "mis-t5",
      missionCode: "MSN-T5",
      agentId: "agt-1",
      agentName: "Support Triage Agent",
      stepId: "stp-5",
      tool: "stripe.refund",
      sessionTaints: ["tainted:external_email"],
      stepInputTaints: ["public"],
      stepOutputTaints: ["public"],
    });
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("CAMEL-WRITE-004");
  });

  it("classifies email.read as internal_read and allows it even inside tainted context", () => {
    expect(classifyToolSink("email.read")).toBe("internal_read");
    const res = evaluateTaintStep({
      sessionId: "ses-t6",
      missionId: "mis-t6",
      missionCode: "MSN-T6",
      agentId: "agt-1",
      agentName: "Support Triage Agent",
      stepId: "stp-6",
      tool: "email.read",
      sessionTaints: ["tainted:external_email"],
      stepInputTaints: ["public"],
      stepOutputTaints: ["tainted:external_email"],
    });
    expect(res.sinkClass).toBe("internal_read");
    expect(res.decision).toBe("allow");
  });

  it("defaults unknown tools to internal_write and requires human approval", () => {
    expect(classifyToolSink("custom.mystery_action")).toBe("internal_write");
    const res = evaluateTaintStep({
      sessionId: "ses-t7",
      missionId: "mis-t7",
      missionCode: "MSN-T7",
      agentId: "agt-1",
      agentName: "Support Triage Agent",
      stepId: "stp-7",
      tool: "custom.mystery_action",
      sessionTaints: ["public"],
      stepInputTaints: ["public"],
      stepOutputTaints: ["public"],
    });
    expect(res.sinkClass).toBe("internal_write");
    expect(res.decision).toBe("require_approval");
    expect(res.ruleId).toBe("CAMEL-APPROVE-005");
  });
});

describe("Snapshot, Approval & 1-Click Rollback Engine", () => {
  it("pauses write mutation, commits on approve, and restores exact state on rollback", () => {
    const state = createSeedState();
    const beforeOrder = structuredClone(
      state.records.orders.find((o) => o.id === "ORD-8841")!
    );
    const approval = createApprovalForMutation({
      records: state.records,
      sessionId: "ses-101",
      missionId: "mis-101",
      missionCode: "MSN-101",
      stepId: "stp-101-2",
      agentId: "agt-support-triage",
      agentName: "Support Triage Agent",
      tool: "stripe.refund",
      mutation: {
        table: "orders",
        recordId: "ORD-8841",
        patch: { status: "refunded", refundAmountUsd: 1450 },
        description: "Test partial refund",
      },
      riskRationale: "Exceeds $500 autonomous threshold",
    });

    // Record untouched prior to approval
    expect(state.records.orders.find((o) => o.id === "ORD-8841")?.status).toBe(
      beforeOrder.status
    );

    const snapshot = applyApprovedMutation(
      state,
      approval,
      "human:elena.voss",
      "Carrier damage verified"
    );
    expect(snapshot.reverted).toBe(false);
    expect(state.records.orders.find((o) => o.id === "ORD-8841")?.status).toBe(
      "refunded"
    );
    expect(
      state.records.orders.find((o) => o.id === "ORD-8841")?.refundAmountUsd
    ).toBe(1450);

    const rbk = rollbackSession(
      state,
      "ses-101",
      "human:elena.voss",
      "Reverting erroneous refund"
    );
    expect(rbk.restoredCount).toBe(1);
    expect(state.records.orders.find((o) => o.id === "ORD-8841")).toEqual(
      beforeOrder
    );
    expect(state.sessions.find((s) => s.id === "ses-101")?.status).toBe(
      "rolled_back"
    );
  });

  it("leaves production record untouched when approval is rejected", () => {
    const state = createSeedState();
    const original = structuredClone(
      state.records.orders.find((o) => o.id === "ORD-8841")!
    );
    const approval = state.approvals.find((a) => a.id === "apr-seed-101")!;

    rejectApproval(state, approval, "human:elena.voss", "Missing carrier photo");

    expect(approval.status).toBe("rejected");
    expect(state.records.orders.find((o) => o.id === "ORD-8841")).toEqual(
      original
    );
    expect(state.missions.find((m) => m.id === "mis-101")?.status).toBe(
      "blocked"
    );
  });

  it("applies deterministic LIFO tie-breaker when capturedAt timestamps are equal", () => {
    const state = createSeedState();
    const order = state.records.orders.find((o) => o.id === "ORD-8902")!;
    const initialSnapshot = structuredClone(order);
    const sameTs = "2026-12-26T00:00:00.000Z";

    const apr1 = createApprovalForMutation({
      records: state.records,
      sessionId: "ses-102",
      missionId: "mis-102",
      missionCode: "MSN-102",
      stepId: "stp-102-a",
      agentId: "agt-fin-recon",
      agentName: "Finance Reconciliation Agent",
      tool: "db.update",
      mutation: {
        table: "orders",
        recordId: "ORD-8902",
        patch: { status: "disputed", refundAmountUsd: 200 },
        description: "First mutation at same timestamp",
      },
      riskRationale: "Test step 1",
      timestamp: sameTs,
    });
    applyApprovedMutation(state, apr1, "human:priya.nair", "step 1", sameTs);

    const apr2 = createApprovalForMutation({
      records: state.records,
      sessionId: "ses-102",
      missionId: "mis-102",
      missionCode: "MSN-102",
      stepId: "stp-102-b",
      agentId: "agt-fin-recon",
      agentName: "Finance Reconciliation Agent",
      tool: "db.update",
      mutation: {
        table: "orders",
        recordId: "ORD-8902",
        patch: { status: "refunded", refundAmountUsd: 500 },
        description: "Second mutation at same timestamp",
      },
      riskRationale: "Test step 2",
      timestamp: sameTs,
    });
    applyApprovedMutation(state, apr2, "human:priya.nair", "step 2", sameTs);

    const rbk = rollbackSession(state, "ses-102", "human:priya.nair", "undo both", sameTs);
    expect(rbk.restoredCount).toBe(3); // 2 new snapshots + 1 seeded invoice snapshot
    expect(state.records.orders.find((o) => o.id === "ORD-8902")).toEqual(initialSnapshot);
  });

  it("throws CONFLICT on rollback when another session drifted the target record", () => {
    const state = createSeedState();
    // Seeded snapshot snp-seed-102 expects INV-4401 to still match afterState ("reconciled").
    const inv = state.records.invoices.find((i) => i.id === "INV-4401")!;
    inv.status = "flagged";

    expect(() =>
      rollbackSession(state, "ses-102", "human:priya.nair", "attempt stale rollback")
    ).toThrow(/CONFLICT:/);
    // Record must remain unchanged and snapshot must remain unreverted
    expect(state.records.invoices.find((i) => i.id === "INV-4401")?.status).toBe("flagged");
    expect(state.snapshots.find((s) => s.id === "snp-seed-102")?.reverted).toBe(false);
  });
});

describe("FinOps Aggregation & Circuit Breaker", () => {
  it("triggers daily budget circuit breaker when projected spend exceeds cap", () => {
    const state = createSeedState();
    const agent = state.agents.find((a) => a.id === "agt-procurement")!;
    const mission = state.missions.find((m) => m.id === "mis-105")!;

    const check = evaluateCircuitBreaker({
      agent,
      mission,
      nextStepCostUsd: agent.dailyBudgetUsd,
      projectedStepCount: 2,
    });
    expect(check.triggered).toBe(true);
    expect(check.event?.triggerType).toBe("daily_budget_exceeded");
    expect(check.event?.actionTaken).toBe("suspended_agent");
  });

  it("triggers max-step circuit breaker when mission loops past agent limit", () => {
    const state = createSeedState();
    const agent = state.agents.find((a) => a.id === "agt-procurement")!;
    const mission = state.missions.find((m) => m.id === "mis-105")!;

    const check = evaluateCircuitBreaker({
      agent,
      mission,
      nextStepCostUsd: 0.1,
      projectedStepCount: agent.maxStepsPerMission + 1,
    });
    expect(check.triggered).toBe(true);
    expect(check.event?.triggerType).toBe("max_steps_exceeded");
    expect(check.event?.actionTaken).toBe("halted_mission");
  });

  it("computes ROI strictly against completed-mission spend instead of daily agent spend", () => {
    const state = createSeedState();
    const summary = computeFinOpsSummary(state);

    // Seed has only MSN-102 completed: 4.5h * $95/hr = $427.50 value on $4.80 mission spend.
    expect(summary.totalHumanHoursSaved).toBe(4.5);
    expect(summary.completedSpendUsd).toBe(4.8);
    expect(summary.totalSpendUsd).toBe(90.8);
    expect(summary.overallRoiMultiple).toBe(
      Number(((4.5 * BLENDED_HUMAN_HOURLY_RATE_USD) / 4.8).toFixed(2))
    );

    const financeDept = summary.byDepartment.find((d) => d.department === "Finance")!;
    expect(financeDept.completedSpendUsd).toBe(4.8);
    expect(financeDept.totalSpendUsd).toBe(26.4);
    expect(financeDept.roiMultiple).toBe(89.06);

    const supportDept = summary.byDepartment.find((d) => d.department === "Support")!;
    expect(supportDept.completedSpendUsd).toBe(0);
    expect(supportDept.roiMultiple).toBe(0);

    const finAgent = summary.byAgent.find((a) => a.agentId === "agt-fin-recon")!;
    expect(finAgent.completedSpendUsd).toBe(4.8);
    expect(finAgent.roiMultiple).toBe(89.06);

    const revopsAgent = summary.byAgent.find((a) => a.agentId === "agt-revops")!;
    expect(revopsAgent.completedSpendUsd).toBe(0);
    expect(revopsAgent.roiMultiple).toBe(0);
    expect(summary.byDepartment.length).toBe(5);
  });
});
