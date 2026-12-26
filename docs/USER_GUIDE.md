# CrewOS — Operator User Guide

> Standalone hybrid human + AI workforce control plane seeded with the **Meridian Commerce** dataset.

## 1. Quick Start

Launch both the API server (`:4101`) and Vite web console (`:5101`, proxying `/api` to `:4101`) with a single command:

```bash
pnpm dev
```

Or run each process separately:

```bash
pnpm dev:api
pnpm dev:web
```

For production single-process serving, build the client first and start the API server. When `dist/index.html` exists, the Hono server automatically serves static assets (with path-traversal protection and `nosniff` headers) and falls back non-`/api/*` `GET` routes to `index.html`:

```bash
pnpm build
pnpm start
```

Environment variables (see `.env.example` for full documentation):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4101` | HTTP server port |
| `CREW_STORE_PATH` | `.data/crew-os.json` | Disk path for persistent JSON state |
| `CORS_ORIGINS` | `localhost`/`127.0.0.1` ports `5101` & `4101` | Comma-separated allowed origins (wildcards stripped) |
| `RATE_LIMIT_MAX` | `300` | Sliding-window requests/min per IP (`0` disables) |
| `AUTH_MODE` | `open` | `open` or `token` RBAC mode |
| `ADMIN_API_TOKEN` / `OPERATOR_API_TOKEN` / `VIEWER_API_TOKEN` | _(empty)_ | Bearer tokens for `admin`, `operator`, and `viewer` roles |

## 2. Control Plane Layout

The workspace uses a persistent three-column **Swiss Executive Control Plane** shell:

- **Top Bar:** Service health, SHA-256 audit chain integrity badge, AI mode (`live` or `deterministic-fallback`), **API Docs** (`/api/docs`), **Backup** (`/api/system/backup`), 2-step **Reset Demo** (`/api/system/reset`), interactive **Auth / RBAC Pill** (stores Bearer token in `sessionStorage`), and pending approval shortcut.
- **Time-Machine Rollback Bar:** One-click `Undo` pills for reversible committed sessions (e.g., `MSN-102` with 1 snapshot on `INV-4401`), plus instant **Simulate Prompt-Injection** and **Simulate Runaway Loop** buttons.
- **Left Sidebar (6 Modules):** Missions, Trust Gate & Undo, Agent HR / IAM, SOP Studio, FinOps & ROI, Audit Vault.
- **Right Rail (Taint-Flow Trace Rail):** Real-time count of `Blocked`, `Paused`, and `Allowed` evaluations plus per-step CaMeL decision cards showing active taint labels, matched rule IDs, and latency in milliseconds.

## 3. Seeded Workspace Overview (Meridian Commerce)

- **5 Digital Teammates:** `Support Triage Agent` (`nhi-support-01`), `Revenue Ops Analyst` (`nhi-revops-02`), `Finance Reconciliation Agent` (`nhi-fin-03`), `Code Release Guardian` (`nhi-eng-04`), and `Procurement Assistant` (`nhi-proc-05`).
- **4 Active SOPs:** `SOP-SUP-014` v2 (refunds), `SOP-SEC-008` v2 (PII & egress), `SOP-FIN-021` v1 (three-way reconciliation), and `SOP-ENG-003` v1 (canary release & secret isolation).
- **6 Missions:** `MSN-101` (`awaiting_approval`), `MSN-102` (`completed`, reversible), `MSN-103` (`queued`), `MSN-104` (`running`), `MSN-105` (`blocked` by `CAMEL-INJ-003`), and `MSN-106` (`rolled_back`).

## 4. Core Operator Workflows

### A. CaMeL Taint-Flow Gate Demo (Prompt-Injection Block)

1. Click **Simulate Prompt-Injection** in the top dark Time-Machine bar (or inside **Missions**).
2. CrewOS creates a critical mission assigned to `Code Release Guardian` (falling back to the first active agent):
   - Step 1: `email.read` → allowed as `internal_read`, tags session `tainted:external_email`.
   - Step 2: `secrets.read` → allowed inside quarantine, adds `secret:env` and `pii:customer`.
   - Step 3: `http.post` → **hard-blocked** by `CAMEL-EXFIL-001` before egress.
3. Inspect the blocked card in **Taint-Flow Trace Rail** (right side) and the recorded `taint.block` event in **Audit Vault**.

### B. Runaway Cost Loop Circuit Breaker Demo

1. Click **Simulate Runaway Loop** in the Time-Machine bar.
2. CrewOS executes a recursive burst exceeding `Procurement Assistant`'s remaining daily budget cap (`$25` cap, `$8.75` seeded spend).
3. The FinOps circuit breaker trips `daily_budget_exceeded`, halts the mission, suspends the agent, and navigates automatically to **FinOps & ROI**.

### C. Write-Path Approval & 1-Click Rollback

1. Open **Trust Gate & Undo** to review `MSN-101` (`apr-seed-101`: `$1,450` partial refund on `ORD-8841`).
2. Inspect the before/after field diff (`status`, `refundAmountUsd`, `updatedBy`).
3. Enter a decision rationale and click **Approve & Commit** (mutates `ORD-8841` and captures a `StateSnapshot`) or **Reject** (blocks mission without touching production records).
   - If the target record was modified externally after snapshot capture, the API rejects the approval with `409 CONFLICT`.
4. To undo a committed session, click **Undo** in the Time-Machine bar or **1-Click Rollback** in **Trust Gate & Undo**.
   - Snapshots revert in deterministic LIFO order (`capturedAt` descending, then newest array index first).
   - If another session drifted the live record after commit, rollback aborts atomically with `409 CONFLICT` without leaving partial restorations.

### D. Agent HR / IAM & Living SOP Studio

- **Agent HR / IAM:** Onboard new digital teammates with least-privilege `mcpTools`, short-lived credential TTL (`5–480` min), trust tier (`T1_supervised`, `T2_guarded`, `T3_autonomous`), daily USD cap, and `maxStepsPerMission`. Offboarding (`admin` role in token mode) immediately revokes credentials and clears `mcpTools`.
- **SOP Studio:** Toggle **New SOP** to publish `v1`, select any SOP card to inspect history, or click **Publish vN+1** to append an immutable revision and bind agents. Unknown `boundAgentIds` (or unknown `sopIds` on mission creation) are rejected with `400`.

### E. FinOps & ROI Ledger

- Tracks daily spend (`$90.80 / $210.00` seeded, `43.2%` utilization) separately from **completed-mission spend** (`$4.80` on `MSN-102`).
- Computes Outcome ROI strictly as `estimatedSavingsUsd / completedSpendUsd` at the `$95/hr` blended human benchmark (`4.5h × $95 = $427.50 / $4.80 = 89.06x` on the seeded workspace).

### F. Compliance & Audit Vault

1. Open **Audit Vault** to search/filter entries by actor, action, target, summary, hash, or outcome.
2. Click **Verify Chain Integrity** to validate every SHA-256 hash link from genesis (`0000…0000`). The verification banner automatically clears whenever new audit entries arrive so stale results are never displayed.
3. Click **Export JSON Bundle** to download `crew-os-audit-bundle-YYYY-MM-DD.json` containing full entries and verification metadata.

### G. Token Authentication & RBAC Mode

When the server runs with `AUTH_MODE=token` (or any token env var configured):

1. Click the **AUTH** pill in the top bar.
2. Paste your `viewer`, `operator`, or `admin` Bearer token and click **Save Token**.
3. The token persists in browser `sessionStorage` and attaches as `Authorization: Bearer <token>` on every API call (including JSON backups).
