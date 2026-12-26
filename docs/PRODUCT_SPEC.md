# CrewOS — Product Specification (v1.0.0)

> **CrewOS** is a standalone, self-contained Hybrid Human + AI Workforce Operating System for governing non-human identities (NHI), enforcing deterministic taint-flow egress security, pausing/undoing write-path actions, capping runaway token spend, and exporting tamper-evident compliance audit chains.

---

## 1. Product Pillars & Six Integrated Modules

| # | Module | Key Capabilities | Primary Persona |
| --- | --- | --- | --- |
| 01 | **Mission Workspace** | Kanban/list mission orchestration, step-level execution traces, one-click Prompt-Injection & Runaway Loop simulations | VP Operations / AI Ops Lead |
| 02 | **Trust Gate & Undo** | Approval Inbox with before/after field diffs, `409 CONFLICT` drift protection, persistent Time-Machine Bar, deterministic LIFO 1-click session rollback | Ops Manager / On-Call Lead |
| 03 | **Agent HR / IAM** | Digital teammate directory, short-lived credential TTL (`5–480m`), least-privilege `mcpTools` scoping (`[NHI-SCOPE-DENY]`), instant offboarding & token revocation | CISO / IAM Admin |
| 04 | **SOP Studio** | Living company memory with immutable version history (`v1`, `v2`, …), clause tracking, and bidirectional agent bindings | Compliance / Policy Owner |
| 05 | **FinOps & ROI Ledger** | Per-department/agent/mission spend tracking, daily budget & max-step circuit breakers, Outcome ROI computed strictly against `completedSpendUsd` (`$95/hr` blended benchmark) | CFO / FinOps Lead |
| 06 | **Audit Vault** | SHA-256 hash-chained immutable log, server-side search/filter/pagination, live genesis-to-tip integrity verification, downloadable JSON `AuditBundle` | Auditor / DPO / Legal |

## 2. Security & Reliability Guarantees

- **Zero-LLM Policy Plane:** CaMeL information-flow tracking (`CAMEL-EXFIL-001/002`, `CAMEL-INJ-003`, `CAMEL-WRITE-004`, `CAMEL-APPROVE-005`, `CAMEL-SAFE-000`) executes deterministically in `<5ms` on CPU.
- **Least-Privilege Runtime Gate:** Every mission step checks active agent status, unexpired `credentialExpiresAt`, and explicit membership of `step.tool` inside `agent.mcpTools` before incurring spend.
- **Idempotent Execution & Atomic Rollback:** Re-running `awaiting_approval` steps never duplicates approvals or double-bills spend. Approval commits and cross-session LIFO rollbacks abort atomically with `409 CONFLICT` if target records drift.
- **Production HTTP Hardening:** Security headers (`X-Request-Id`, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`), payload size limiting (`413`), sliding-window IP rate limiting (`429`), strict CORS origin allowlisting, and optional Bearer-token RBAC (`viewer` / `operator` / `admin`).

## 3. Standalone Operator Controls

- **API Docs** (`/api/docs` & `/api/openapi.json`): Self-hosted interactive OpenAPI 3.1.0 explorer documenting all 24 endpoints (17 domain + 7 operational).
- **Backup** (`GET /api/system/backup`): Downloads a timestamped `crew-os-backup.json` containing full state and a verified `AuditBundle`.
- **Reset Demo** (`POST /api/system/reset`, Admin-only in token mode): Two-step confirmed reset back to a fresh Meridian Commerce seed with a recorded `system.reset` audit entry.
- **Auth / RBAC Pill** (`GET /api/auth/session`): Displays `AUTH: OPEN` or `AUTH: TOKEN (<role>)` and toggles an inline `sessionStorage`-backed Bearer token dialog.

## 4. Seeded Workspace (Meridian Commerce)

- **5 Digital Teammates** across Support, Revenue Ops, Finance, Engineering, and Procurement.
- **4 Active SOPs** (`SOP-SUP-014`, `SOP-SEC-008`, `SOP-FIN-021`, `SOP-ENG-003`).
- **6 Seeded Missions** covering `awaiting_approval`, `completed` (reversible), `queued`, `running`, `blocked` (`CAMEL-INJ-003`), and `rolled_back` states.
- **4 Production Record Tables:** `customers`, `orders`, `invoices`, `repoState`.

## 5. Non-Goals (v1.0.0)

- External IdP (SAML/SCIM) federation and multi-tenant PostgreSQL storage are planned for Enterprise v1.1+.
- Outbound irreversible SaaS mutations remain hard-paused behind human approval rather than claiming automatic undo.
