import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AuditChain } from "../src/core/index.js";
import { createCrewApp } from "../src/server/app.js";
import type {
  CrewState,
  DigitalAgent,
  FinOpsSummary,
  Mission,
  RollbackRecord,
  SopDocument,
} from "../src/shared/types.js";

describe("CrewOS Hono HTTP API", () => {
  it("GET /api/health and GET /api/state return valid enterprise seed", async () => {
    const app = createCrewApp(":memory:");
    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      data: { service: string; auditIntegrity: boolean; status: string };
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.data.service).toBe("crew-os");
    expect(healthJson.data.auditIntegrity).toBe(true);

    const stateRes = await app.request("/api/state");
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as { ok: boolean; data: CrewState };
    expect(stateJson.data.agents.length).toBeGreaterThanOrEqual(5);
    expect(stateJson.data.sops.length).toBeGreaterThanOrEqual(4);
    expect(stateJson.data.missions.length).toBeGreaterThanOrEqual(6);
  });

  it("onboards and offboards an agent, revoking ephemeral credentials and tools", async () => {
    const app = createCrewApp(":memory:");
    const createRes = await app.request("/api/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Security Audit Bot",
        role: "SOC2 evidence collector",
        department: "Engineering",
        humanManager: "Tomasz Nowak",
        trustTier: "T1_supervised",
        mcpTools: ["git.read", "audit.read"],
        credentialTtlMinutes: 20,
        dailyBudgetUsd: 25,
        maxStepsPerMission: 8,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { ok: boolean; data: DigitalAgent };
    expect(created.data.credentialActive).toBe(true);
    expect(created.data.mcpTools).toEqual(["git.read", "audit.read"]);

    const offboardRes = await app.request(
      `/api/agents/${created.data.id}/offboard`,
      { method: "POST" }
    );
    expect(offboardRes.status).toBe(200);
    const offboarded = (await offboardRes.json()) as {
      ok: boolean;
      data: DigitalAgent;
    };
    expect(offboarded.data.status).toBe("offboarded");
    expect(offboarded.data.credentialActive).toBe(false);
    expect(offboarded.data.credentialExpiresAt).toBeNull();
    expect(offboarded.data.mcpTools).toEqual([]);
  });

  it("bumps immutable SOP version history on PATCH /api/sops/:id", async () => {
    const app = createCrewApp(":memory:");
    const res = await app.request("/api/sops/sop-finance", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "Tightened freight tolerance to ±1.0% with mandatory CFO review over $12,000.",
        clauses: ["Tolerance ±1.0%", "CFO approval > $12,000"],
        author: "Priya Nair",
        changeNote: "Updated Q1 controller policy",
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; data: SopDocument };
    expect(json.data.currentVersion).toBe(2);
    expect(json.data.versions.length).toBe(2);
    expect(json.data.versions[0]?.version).toBe(1);
    expect(json.data.versions[1]?.version).toBe(2);
  });

  it("POST /api/missions/simulate-attack deterministically blocks exfiltration via taint gate", async () => {
    const app = createCrewApp(":memory:");
    const res = await app.request("/api/missions/simulate-attack", {
      method: "POST",
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      ok: boolean;
      data: { mission: Mission; session: { taintLabels: string[]; status: string } };
    };
    expect(json.data.mission.status).toBe("blocked");
    expect(json.data.session.status).toBe("blocked");
    expect(json.data.mission.blockedReason).toContain("CAMEL-EXFIL-001");
    expect(json.data.session.taintLabels).toContain("secret:env");
  });

  it("POST /api/missions/simulate-runaway trips the FinOps circuit breaker", async () => {
    const app = createCrewApp(":memory:");
    const res = await app.request("/api/missions/simulate-runaway", {
      method: "POST",
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      ok: boolean;
      data: {
        mission: Mission;
        circuitBreaker?: { triggerType: string; actionTaken: string };
      };
    };
    expect(json.data.mission.status).toBe("blocked");
    expect(json.data.circuitBreaker?.triggerType).toBe("daily_budget_exceeded");
    expect(json.data.circuitBreaker?.actionTaken).toBe("suspended_agent");
  });

  it("approves pending refund mutation and then rolls it back via API", async () => {
    const app = createCrewApp(":memory:");
    const decideRes = await app.request("/api/approvals/apr-seed-101/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision: "approve",
        reason: "Verified freight damage claim",
        decidedBy: "human:elena.voss",
      }),
    });
    expect(decideRes.status).toBe(200);

    const afterApprove = (await (await app.request("/api/state")).json()) as {
      data: CrewState;
    };
    expect(
      afterApprove.data.records.orders.find((o) => o.id === "ORD-8841")?.status
    ).toBe("refunded");

    const rbkRes = await app.request("/api/sessions/ses-101/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actor: "human:elena.voss",
        reason: "Customer asked for replacement instead of refund",
      }),
    });
    expect(rbkRes.status).toBe(200);
    const rbkJson = (await rbkRes.json()) as { ok: boolean; data: RollbackRecord };
    expect(rbkJson.data.restoredCount).toBe(1);

    const afterRollback = (await (await app.request("/api/state")).json()) as {
      data: CrewState;
    };
    expect(
      afterRollback.data.records.orders.find((o) => o.id === "ORD-8841")?.status
    ).toBe("refund_pending");
    expect(
      afterRollback.data.records.orders.find((o) => o.id === "ORD-8841")
        ?.refundAmountUsd
    ).toBe(0);
  });

  it("verifies and exports the tamper-evident AuditChain bundle and returns FinOps summary", async () => {
    const app = createCrewApp(":memory:");
    const finopsRes = await app.request("/api/finops");
    expect(finopsRes.status).toBe(200);
    const finopsJson = (await finopsRes.json()) as {
      ok: boolean;
      data: FinOpsSummary;
    };
    expect(finopsJson.data.byDepartment.length).toBeGreaterThanOrEqual(5);

    const verifyRes = await app.request("/api/audit/verify");
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      ok: boolean;
      data: { valid: boolean; count: number };
    };
    expect(verifyJson.data.valid).toBe(true);

    const exportRes = await app.request("/api/audit/export");
    expect(exportRes.status).toBe(200);
    const bundle = (await exportRes.json()) as {
      system: string;
      entries: Parameters<typeof AuditChain.verify>[0];
      verification: { valid: boolean };
    };
    expect(bundle.system).toBe("crew-os");
    expect(bundle.verification.valid).toBe(true);
    expect(AuditChain.verify(bundle.entries).valid).toBe(true);
  });

  it("returns clean 400 on invalid Zod payloads and 404 on missing IDs", async () => {
    const app = createCrewApp(":memory:");

    const badAgent = await app.request("/api/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "X", dailyBudgetUsd: -10 }),
    });
    expect(badAgent.status).toBe(400);

    const badDecision = await app.request("/api/approvals/apr-seed-101/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "maybe", reason: "" }),
    });
    expect(badDecision.status).toBe(400);

    const missingAgent = await app.request("/api/agents/does-not-exist/offboard", {
      method: "POST",
    });
    expect(missingAgent.status).toBe(404);

    const missingSop = await app.request("/api/sops/missing-sop", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "New policy content",
        clauses: ["Rule 1"],
        author: "Admin",
        changeNote: "Update",
      }),
    });
    expect(missingSop.status).toBe(404);

    const missingRollback = await app.request("/api/sessions/no-such-session/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor: "admin", reason: "test" }),
    });
    expect(missingRollback.status).toBe(404);
  });

  it("rejects forbidden id/__proto__ keys and negative numbers in mission mutation patch", async () => {
    const app = createCrewApp(":memory:");
    const res = await app.request("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Unsafe patch test",
        description: "Attempt to overwrite record id and inject negative amount",
        department: "Finance",
        agentId: "agt-finance",
        ownerHuman: "CFO",
        steps: [
          {
            label: "Overwrite order",
            kind: "write",
            tool: "db.update",
            estimatedCostUsd: 0.2,
            mutation: {
              table: "orders",
              recordId: "ord-1001",
              patch: { id: "hijacked", amountUsd: -50 },
              description: "Malicious patch",
            },
          },
        ],
      }),
    });
    expect(res.status).toBe(400);
  });

  it("is idempotent when re-running a mission paused on awaiting_approval (no duplicate approvals or double spend)", async () => {
    const app = createCrewApp(":memory:");
    const before = ((await (await app.request("/api/state")).json()) as { data: CrewState }).data;
    const beforeApprovals = before.approvals.length;
    const beforeMissionCost = before.missions.find((m) => m.id === "mis-101")!.totalCostUsd;
    const beforeAgentSpend = before.agents.find((a) => a.id === "agt-support-triage")!.dailySpendUsd;

    const runRes = await app.request("/api/missions/mis-101/run", { method: "POST" });
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as { data: { mission: Mission; session: { status: string } } };
    expect(runJson.data.mission.status).toBe("awaiting_approval");
    expect(runJson.data.session.status).toBe("awaiting_approval");

    const after = ((await (await app.request("/api/state")).json()) as { data: CrewState }).data;
    expect(after.approvals.length).toBe(beforeApprovals);
    expect(after.missions.find((m) => m.id === "mis-101")!.totalCostUsd).toBe(beforeMissionCost);
    expect(after.agents.find((a) => a.id === "agt-support-triage")!.dailySpendUsd).toBe(beforeAgentSpend);
  });

  it("blocks execution when an agent has an expired credentialExpiresAt timestamp", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "crew-os-exp-"));
    const storePath = join(tmpDir, "state.json");
    try {
      const app1 = createCrewApp(storePath);
      await app1.request("/api/health");
      const raw = JSON.parse(readFileSync(storePath, "utf8")) as CrewState;
      const agent = raw.agents.find((a) => a.id === "agt-release-guard")!;
      agent.credentialExpiresAt = "2020-01-01T00:00:00.000Z";
      writeFileSync(storePath, JSON.stringify(raw, null, 2));

      const app2 = createCrewApp(storePath);
      const runRes = await app2.request("/api/missions/mis-103/run", { method: "POST" });
      expect(runRes.status).toBe(200);
      const json = (await runRes.json()) as { data: { mission: Mission } };
      expect(json.data.mission.status).toBe("blocked");
      expect(json.data.mission.blockedReason).toContain("expired short-lived credential");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks with [NHI-SCOPE-DENY] when agent mcpTools lacks the step tool", async () => {
    const app = createCrewApp(":memory:");
    const createRes = await app.request("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Unauthorized tool invocation test",
        description: "Agent lacks stripe.refund in mcpTools",
        department: "Procurement",
        agentId: "agt-procurement",
        ownerHuman: "Hannah Lindqvist",
        priority: "high",
        estimatedHumanHours: 1,
        sopIds: ["sop-finance"],
        steps: [
          {
            label: "Attempt unauthorized refund",
            kind: "write",
            tool: "stripe.refund",
            estimatedCostUsd: 0.5,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { data: Mission }).data;

    const runRes = await app.request(`/api/missions/${created.id}/run`, { method: "POST" });
    expect(runRes.status).toBe(200);
    const json = (await runRes.json()) as { data: { mission: Mission } };
    expect(json.data.mission.status).toBe("blocked");
    expect(json.data.mission.blockedReason).toContain("[NHI-SCOPE-DENY]");
  });

  it("returns 409 when approval preSnapshot drifts before decision", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "crew-os-apr-drift-"));
    const storePath = join(tmpDir, "state.json");
    try {
      const app1 = createCrewApp(storePath);
      await app1.request("/api/health");
      const raw = JSON.parse(readFileSync(storePath, "utf8")) as CrewState;
      const ord = raw.records.orders.find((o) => o.id === "ORD-8841")!;
      ord.amountUsd = 9999; // external drift after snapshot
      writeFileSync(storePath, JSON.stringify(raw, null, 2));

      const app2 = createCrewApp(storePath);
      const res = await app2.request("/api/approvals/apr-seed-101/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "approve",
          reason: "Attempt approve after external drift",
          decidedBy: "human:elena.voss",
        }),
      });
      expect(res.status).toBe(409);
      const json = (await res.json()) as { ok: boolean; error: string };
      expect(json.ok).toBe(false);
      expect(json.error).toContain("CONFLICT:");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("returns 409 on cross-session rollback drift", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "crew-os-rbk-drift-"));
    const storePath = join(tmpDir, "state.json");
    try {
      const app1 = createCrewApp(storePath);
      await app1.request("/api/health");
      const raw = JSON.parse(readFileSync(storePath, "utf8")) as CrewState;
      const inv = raw.records.invoices.find((i) => i.id === "INV-4401")!;
      inv.amountUsd = 20000; // another session modified INV-4401 after commit
      writeFileSync(storePath, JSON.stringify(raw, null, 2));

      const app2 = createCrewApp(storePath);
      const res = await app2.request("/api/sessions/ses-102/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor: "human:priya.nair",
          reason: "Attempt rollback over drifted record",
        }),
      });
      expect(res.status).toBe(409);
      const json = (await res.json()) as { ok: boolean; error: string };
      expect(json.ok).toBe(false);
      expect(json.error).toContain("CONFLICT:");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validates foreign keys (sopIds and boundAgentIds) and returns 400 on unknown IDs", async () => {
    const app = createCrewApp(":memory:");

    const badMission = await app.request("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Unknown SOP FK test",
        description: "Should fail FK validation",
        department: "Support",
        agentId: "agt-support-triage",
        ownerHuman: "Elena Voss",
        sopIds: ["sop-does-not-exist"],
        steps: [{ label: "Read CRM", kind: "read", tool: "crm.read" }],
      }),
    });
    expect(badMission.status).toBe(400);
    expect(((await badMission.json()) as { error: string }).error).toContain("sop-does-not-exist");

    const badSopCreate = await app.request("/api/sops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "SOP-BAD-001",
        title: "Invalid Agent Binding",
        department: "Support",
        content: "Testing FK validation on create.",
        clauses: ["Rule 1"],
        boundAgentIds: ["agt-missing-999"],
      }),
    });
    expect(badSopCreate.status).toBe(400);
    expect(((await badSopCreate.json()) as { error: string }).error).toContain("agt-missing-999");

    const badSopPatch = await app.request("/api/sops/sop-finance", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "Testing FK validation on patch.",
        clauses: ["Rule 1"],
        author: "Priya Nair",
        changeNote: "Bad FK test",
        boundAgentIds: ["agt-ghost-404"],
      }),
    });
    expect(badSopPatch.status).toBe(400);
    expect(((await badSopPatch.json()) as { error: string }).error).toContain("agt-ghost-404");
  });

  it("returns clean 400 when agents list is empty in simulate-attack and simulate-runaway", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "crew-os-empty-"));
    const storePath = join(tmpDir, "state.json");
    try {
      const app1 = createCrewApp(storePath);
      await app1.request("/api/health");
      const raw = JSON.parse(readFileSync(storePath, "utf8")) as CrewState;
      raw.agents = [];
      writeFileSync(storePath, JSON.stringify(raw, null, 2));

      const app2 = createCrewApp(storePath);
      const atkRes = await app2.request("/api/missions/simulate-attack", { method: "POST" });
      expect(atkRes.status).toBe(400);
      const loopRes = await app2.request("/api/missions/simulate-runaway", { method: "POST" });
      expect(loopRes.status).toBe(400);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("persists mutations across disk restart and maintains AuditChain.verify() integrity", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "crew-os-persist-"));
    const storePath = join(tmpDir, "crew-os.json");
    try {
      const app1 = createCrewApp(storePath);
      const createRes = await app1.request("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Persistence Check Bot",
          role: "Disk reload verifier",
          department: "Finance",
          humanManager: "Priya Nair",
          trustTier: "T1_supervised",
          mcpTools: ["erp.read"],
          credentialTtlMinutes: 30,
          dailyBudgetUsd: 15,
          maxStepsPerMission: 5,
        }),
      });
      expect(createRes.status).toBe(201);
      const createdId = ((await createRes.json()) as { data: DigitalAgent }).data.id;

      // Simulate process restart with a fresh app instance reading the same disk store.
      const app2 = createCrewApp(storePath);
      const stateJson = (await (await app2.request("/api/state")).json()) as { data: CrewState };
      expect(stateJson.data.agents.some((a) => a.id === createdId)).toBe(true);

      const verifyRes = await app2.request("/api/audit/verify");
      const verifyJson = (await verifyRes.json()) as { data: { valid: boolean; count: number } };
      expect(verifyJson.data.valid).toBe(true);
      expect(AuditChain.verify(stateJson.data.auditEntries).valid).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("serves static SPA assets safely, falls back to index.html, and rejects path traversal", async () => {
    const distDir = mkdtempSync(join(tmpdir(), "crew-os-dist-"));
    try {
      writeFileSync(join(distDir, "index.html"), "<!doctype html><div id='root'>CrewOS SPA</div>");
      writeFileSync(join(distDir, "app.js"), "console.log('crew');");
      writeFileSync(join(distDir, "style.css"), "body{margin:0}");

      const app = createCrewApp(":memory:", { distDir });

      const jsRes = await app.request("/app.js");
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get("Content-Type")).toContain("text/javascript");

      const cssRes = await app.request("/style.css");
      expect(cssRes.status).toBe(200);
      expect(cssRes.headers.get("Content-Type")).toContain("text/css");

      const spaRes = await app.request("/missions/MSN-101");
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain("CrewOS SPA");

      const missingApiRes = await app.request("/api/does-not-exist");
      expect(missingApiRes.status).toBe(404);

      const traversalRes = await app.request("/..%2fpackage.json");
      expect(traversalRes.status).toBe(403);

      const backslashTraversalRes = await app.request("/..%5cpackage.json");
      expect(backslashTraversalRes.status).toBe(403);
    } finally {
      rmSync(distDir, { recursive: true, force: true });
    }
  });

  it("exposes operational endpoints (/api/ready, /api/auth/session, /api/metrics, /api/system/backup, /api/system/reset)", async () => {
    const app = createCrewApp(":memory:");

    const readyRes = await app.request("/api/ready");
    expect(readyRes.status).toBe(200);
    const readyJson = (await readyRes.json()) as {
      ok: boolean;
      data: { ready: boolean; service: string; auditIntegrity: boolean };
    };
    expect(readyJson.ok).toBe(true);
    expect(readyJson.data.ready).toBe(true);
    expect(readyJson.data.auditIntegrity).toBe(true);

    const sessionRes = await app.request("/api/auth/session");
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as {
      ok: boolean;
      data: { authMode: string; role: string; authenticated: boolean; actor: string };
    };
    expect(sessionJson.data.authMode).toBe("open");
    expect(sessionJson.data.role).toBe("admin");
    expect(sessionJson.data.authenticated).toBe(true);

    // Trigger an attack so blockedTaintEventsCount and requestsTotal are non-zero
    await app.request("/api/missions/simulate-attack", { method: "POST" });

    const metricsRes = await app.request("/api/metrics");
    expect(metricsRes.status).toBe(200);
    const metricsJson = (await metricsRes.json()) as {
      ok: boolean;
      data: {
        requestsTotal: number;
        auditIntegrity: boolean;
        agentsCount: number;
        activeAgentsCount: number;
        sopsCount: number;
        missionsCount: number;
        pendingApprovalsCount: number;
        blockedTaintEventsCount: number;
      };
    };
    expect(metricsJson.data.requestsTotal).toBeGreaterThanOrEqual(4);
    expect(metricsJson.data.auditIntegrity).toBe(true);
    expect(metricsJson.data.agentsCount).toBeGreaterThanOrEqual(5);
    expect(metricsJson.data.activeAgentsCount).toBeGreaterThanOrEqual(1);
    expect(metricsJson.data.sopsCount).toBeGreaterThanOrEqual(4);
    expect(metricsJson.data.missionsCount).toBeGreaterThanOrEqual(7);
    expect(metricsJson.data.pendingApprovalsCount).toBeGreaterThanOrEqual(1);
    expect(metricsJson.data.blockedTaintEventsCount).toBeGreaterThanOrEqual(1);

    const backupRes = await app.request("/api/system/backup");
    expect(backupRes.status).toBe(200);
    expect(backupRes.headers.get("Content-Disposition")).toContain("crew-os-backup.json");
    const backup = (await backupRes.json()) as {
      schemaVersion: string;
      product: string;
      exportedAt: string;
      auditBundle: { system: string; verification: { valid: boolean } };
      state: CrewState;
    };
    expect(backup.schemaVersion).toBe("1.0.0");
    expect(backup.product).toBe("crew-os");
    expect(backup.auditBundle.system).toBe("crew-os");
    expect(backup.auditBundle.verification.valid).toBe(true);
    expect(backup.state.missions.length).toBeGreaterThanOrEqual(7);

    const resetRes = await app.request("/api/system/reset", { method: "POST" });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as {
      ok: boolean;
      data: { reset: boolean; auditCount: number; state: CrewState };
    };
    expect(resetJson.data.reset).toBe(true);
    expect(resetJson.data.state.missions.length).toBe(6);
    expect(
      resetJson.data.state.auditEntries.some((e) => e.action === "system.reset")
    ).toBe(true);
    expect(AuditChain.verify(resetJson.data.state.auditEntries).valid).toBe(true);
  });

  it("returns 503 on GET /api/ready when the persisted audit chain is tampered", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "crew-os-ready-bad-"));
    const storePath = join(tmpDir, "crew-os.json");
    try {
      const app1 = createCrewApp(storePath);
      await app1.request("/api/health");
      const raw = JSON.parse(readFileSync(storePath, "utf8")) as CrewState;
      raw.auditEntries[0]!.summary = "TAMPERED SUMMARY";
      writeFileSync(storePath, JSON.stringify(raw, null, 2));

      const app2 = createCrewApp(storePath);
      const readyRes = await app2.request("/api/ready");
      expect(readyRes.status).toBe(503);
      const readyJson = (await readyRes.json()) as { ok: boolean; error: string };
      expect(readyJson.ok).toBe(false);
      expect(readyJson.error).toContain("Not ready");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("serves OpenAPI 3.1.0 spec with exactly 24 routes and HTML docs page", async () => {
    const app = createCrewApp(":memory:");
    const specRes = await app.request("/api/openapi.json");
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, Record<string, unknown>>;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toBe("CrewOS API");
    expect(spec.info.version).toBe("1.0.0");

    const opCount = Object.values(spec.paths).reduce(
      (sum, methods) => sum + Object.keys(methods).length,
      0
    );
    expect(opCount).toBe(24);
    expect(spec.paths["/api/ready"]?.get).toBeDefined();
    expect(spec.paths["/api/system/reset"]?.post).toBeDefined();
    expect(spec.paths["/api/agents/{id}/offboard"]?.post).toBeDefined();

    const docsRes = await app.request("/api/docs");
    expect(docsRes.status).toBe(200);
    expect(docsRes.headers.get("Content-Type")).toContain("text/html");
    const html = await docsRes.text();
    expect(html).toContain("CrewOS API");
    expect(html).toContain("/api/openapi.json");
  });

  it("supports paginated and multi-field filtered GET /api/audit", async () => {
    const app = createCrewApp(":memory:");
    await app.request("/api/missions/simulate-attack", { method: "POST" });
    await app.request("/api/missions/simulate-runaway", { method: "POST" });

    const page1Res = await app.request("/api/audit?limit=2&offset=0");
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      ok: boolean;
      data: {
        entries: Array<{ action: string; outcome: string; severity: string }>;
        total: number;
        limit: number;
        offset: number;
        hasMore: boolean;
        verification: { valid: boolean; count: number };
      };
    };
    expect(page1.data.entries.length).toBe(2);
    expect(page1.data.limit).toBe(2);
    expect(page1.data.offset).toBe(0);
    expect(page1.data.hasMore).toBe(true);
    expect(page1.data.verification.valid).toBe(true);

    const blockedRes = await app.request("/api/audit?outcome=blocked&severity=critical");
    expect(blockedRes.status).toBe(200);
    const blocked = (await blockedRes.json()) as {
      data: { entries: Array<{ outcome: string; severity: string }>; total: number };
    };
    expect(blocked.data.total).toBeGreaterThanOrEqual(2);
    expect(
      blocked.data.entries.every((e) => e.outcome === "blocked" && e.severity === "critical")
    ).toBe(true);

    const actionRes = await app.request("/api/audit?action=finops.circuit_breaker&search=spend");
    expect(actionRes.status).toBe(200);
    const actionJson = (await actionRes.json()) as {
      data: { entries: Array<{ action: string }>; total: number };
    };
    expect(actionJson.data.total).toBeGreaterThanOrEqual(1);
    expect(actionJson.data.entries.every((e) => e.action.includes("finops.circuit_breaker"))).toBe(
      true
    );
  });

  it("emits security headers, enforces body size limits (413), and rate limits (429)", async () => {
    const app = createCrewApp(":memory:", {
      maxBodyBytes: 64,
      rateLimitMax: 3,
    });

    const res1 = await app.request("/api/health", {
      headers: { "X-Request-Id": "req-crew-123" },
    });
    expect(res1.status).toBe(200);
    expect(res1.headers.get("X-Request-Id")).toBe("req-crew-123");
    expect(res1.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res1.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res1.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(res1.headers.get("Permissions-Policy")).toContain("camera=()");

    const res2 = await app.request("/api/agents", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": "512",
      },
      body: JSON.stringify({ name: "Oversized" }),
    });
    expect(res2.status).toBe(413);

    const res3 = await app.request("/api/ready");
    expect(res3.status).toBe(200);

    const res4 = await app.request("/api/health");
    expect(res4.status).toBe(200);

    const res5 = await app.request("/api/health");
    expect(res5.status).toBe(429);
    expect(res5.headers.get("Retry-After")).toBeTruthy();
  });

  it("enforces RBAC token auth (401/403/200) across viewer, operator, and admin roles", async () => {
    const app = createCrewApp(":memory:", {
      authConfig: {
        mode: "token",
        viewerToken: "v-secret-token",
        operatorToken: "o-secret-token",
        adminToken: "a-secret-token",
      },
    });

    // Public endpoints stay exempt
    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/api/ready")).status).toBe(200);
    expect((await app.request("/api/openapi.json")).status).toBe(200);
    expect((await app.request("/api/docs")).status).toBe(200);

    // Missing or invalid token -> 401
    expect((await app.request("/api/state")).status).toBe(401);
    expect(
      (
        await app.request("/api/state", {
          headers: { Authorization: "Bearer wrong-token" },
        })
      ).status
    ).toBe(401);

    // Viewer: read allowed, write forbidden
    const viewerSession = await app.request("/api/auth/session", {
      headers: { Authorization: "Bearer v-secret-token" },
    });
    expect(viewerSession.status).toBe(200);
    expect(
      ((await viewerSession.json()) as { data: { role: string } }).data.role
    ).toBe("viewer");
    expect(
      (
        await app.request("/api/state", {
          headers: { Authorization: "Bearer v-secret-token" },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await app.request("/api/missions/simulate-attack", {
          method: "POST",
          headers: { Authorization: "Bearer v-secret-token" },
        })
      ).status
    ).toBe(403);

    // Operator: non-admin writes allowed, admin-only offboard & reset forbidden
    expect(
      (
        await app.request("/api/missions/simulate-attack", {
          method: "POST",
          headers: { Authorization: "Bearer o-secret-token" },
        })
      ).status
    ).toBe(201);
    expect(
      (
        await app.request("/api/agents/agt-procurement/offboard", {
          method: "POST",
          headers: { Authorization: "Bearer o-secret-token" },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await app.request("/api/system/reset", {
          method: "POST",
          headers: { Authorization: "Bearer o-secret-token" },
        })
      ).status
    ).toBe(403);

    // Admin: offboard & reset allowed
    expect(
      (
        await app.request("/api/agents/agt-procurement/offboard", {
          method: "POST",
          headers: { Authorization: "Bearer a-secret-token" },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await app.request("/api/system/reset", {
          method: "POST",
          headers: { Authorization: "Bearer a-secret-token" },
        })
      ).status
    ).toBe(200);
  });
});
