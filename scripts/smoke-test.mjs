import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const isWin = process.platform === "win32";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Could not allocate ephemeral port")));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (isWin) {
    spawn(`taskkill /pid ${child.pid} /T /F`, { shell: true, stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    }
  }
}

async function waitForServer(baseUrl, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Retry until ready.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function countOpenApiOps(spec) {
  let count = 0;
  for (const methods of Object.values(spec.paths ?? {})) {
    count += Object.keys(methods).length;
  }
  return count;
}

const tempDir = mkdtempSync(join(tmpdir(), "crew-os-smoke-"));
const storePath = join(tempDir, "crew-os.json");
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;

const child = spawn("pnpm exec tsx src/server/index.ts", {
  shell: true,
  detached: !isWin,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    PORT: String(port),
    CREW_STORE_PATH: storePath,
    AUTH_MODE: "open",
  },
});

let logs = "";
child.stdout?.on("data", (d) => {
  logs += d.toString();
});
child.stderr?.on("data", (d) => {
  logs += d.toString();
});

try {
  await waitForServer(baseUrl);

  // 1. Health
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200, "GET /api/health should return 200");
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.data.service, "crew-os");
  assert.equal(health.data.auditIntegrity, true);

  // 2. Ready
  const readyRes = await fetch(`${baseUrl}/api/ready`);
  assert.equal(readyRes.status, 200, "GET /api/ready should return 200");
  const ready = await readyRes.json();
  assert.equal(ready.data.ready, true);

  // 3. Metrics
  const metricsRes = await fetch(`${baseUrl}/api/metrics`);
  assert.equal(metricsRes.status, 200, "GET /api/metrics should return 200");
  const metrics = await metricsRes.json();
  assert.equal(metrics.data.auditIntegrity, true);
  assert.ok(metrics.data.agentsCount >= 5);

  // 4. Auth session
  const sessionRes = await fetch(`${baseUrl}/api/auth/session`);
  assert.equal(sessionRes.status, 200, "GET /api/auth/session should return 200");
  const session = await sessionRes.json();
  assert.equal(session.data.authMode, "open");
  assert.equal(session.data.role, "admin");

  // 5. OpenAPI spec (24 endpoints)
  const specRes = await fetch(`${baseUrl}/api/openapi.json`);
  assert.equal(specRes.status, 200, "GET /api/openapi.json should return 200");
  const spec = await specRes.json();
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(countOpenApiOps(spec), 24, "OpenAPI spec must list exactly 24 operations");

  // 6. API Docs HTML
  const docsRes = await fetch(`${baseUrl}/api/docs`);
  assert.equal(docsRes.status, 200, "GET /api/docs should return 200");
  assert.ok((docsRes.headers.get("content-type") ?? "").includes("text/html"));
  const docsHtml = await docsRes.text();
  assert.ok(docsHtml.includes("CrewOS API"));

  // 7. System backup
  const backupRes = await fetch(`${baseUrl}/api/system/backup`);
  assert.equal(backupRes.status, 200, "GET /api/system/backup should return 200");
  assert.ok((backupRes.headers.get("content-disposition") ?? "").includes("crew-os-backup.json"));
  const backup = await backupRes.json();
  assert.equal(backup.product, "crew-os");
  assert.equal(backup.auditBundle.verification.valid, true);

  // 8. Simulate prompt-injection attack (CaMeL block)
  const atkRes = await fetch(`${baseUrl}/api/missions/simulate-attack`, { method: "POST" });
  assert.equal(atkRes.status, 201, "POST /api/missions/simulate-attack should return 201");
  const atk = await atkRes.json();
  assert.equal(atk.data.mission.status, "blocked");
  assert.ok(atk.data.mission.blockedReason.includes("CAMEL-EXFIL-001"));

  // 9. Reset demo store
  const resetRes = await fetch(`${baseUrl}/api/system/reset`, { method: "POST" });
  assert.equal(resetRes.status, 200, "POST /api/system/reset should return 200");
  const resetData = await resetRes.json();
  assert.equal(resetData.data.reset, true);
  assert.ok(resetData.data.auditCount >= 1);

  // 10. Audit verify
  const verifyRes = await fetch(`${baseUrl}/api/audit/verify`);
  assert.equal(verifyRes.status, 200, "GET /api/audit/verify should return 200");
  const verify = await verifyRes.json();
  assert.equal(verify.data.valid, true);

  // 11. Static SPA root
  const spaRes = await fetch(`${baseUrl}/`);
  assert.equal(spaRes.status, 200, "GET / should return 200");
  assert.ok((spaRes.headers.get("content-type") ?? "").includes("text/html"));
  const spaHtml = await spaRes.text();
  assert.ok(spaHtml.includes("CrewOS") || spaHtml.includes("id=\"root\""));

  console.log("CREW_OS_STANDALONE_SMOKE_PASSED");
} catch (err) {
  console.error("Smoke test failed:", err);
  if (logs) console.error("Server logs:\n" + logs);
  process.exitCode = 1;
} finally {
  killTree(child);
  await new Promise((r) => setTimeout(r, 250));
  rmSync(tempDir, { recursive: true, force: true });
}
