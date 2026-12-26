# CrewOS — Architecture & HTTP API Reference

## 1. System Architecture

CrewOS is a standalone, single-repo application that separates **probabilistic agent reasoning** from **deterministic governance, state mutation, cost control, and auditability**.

```text
+-----------------------------------------------------------------------+
|  React 19 Control Plane (src/client, :5101 dev)                       |
|  Missions | Trust Gate & Undo | Agent HR | SOP Studio | FinOps | Audit|
|  Top Bar (Docs/Backup/Reset/Auth) + Time-Machine Bar + Trace Rail     |
+---------------------------------+-------------------------------------+
                                  | JSON / REST (/api/*, Bearer optional)
                                  v
+-----------------------------------------------------------------------+
|  Hono API Server (src/server/app.ts, :4101)                           |
|  - Security headers (X-Request-Id, X-Frame-Options, nosniff, etc.)    |
|  - Metrics collector + Body size limit (413) + Rate limiter (429)     |
|  - CORS allowlist (parseCorsOrigins) + Optional RBAC Bearer auth      |
|  - Zod request validation + FK checks (sopIds, boundAgentIds)         |
|  - OpenAPI 3.1.0 (/api/openapi.json) + HTML explorer (/api/docs)      |
|  - Production static SPA serving (dist/, path-traversal guarded)      |
+---------+-----------------------+-----------------------+-------------+
          |                       |                       |
          v                       v                       v
+-----------------+    +--------------------+    +--------------------+
| taintGate.ts    |    | rollback.ts        |    | finops.ts          |
| CaMeL flow rules|    | Pre-state capture, |    | Budget/step circuit|
| <5ms egress &   |    | approval drift 409,|    | breakers + ROI on  |
| write-path gate |    | LIFO rollback 409  |    | completedSpendUsd  |
+-----------------+    +--------------------+    +--------------------+
          |                       |                       |
          +-----------------------+-----------------------+
                                  v
+-----------------------------------------------------------------------+
|  Self-Contained Core Kernel (src/core/)                               |
|  JsonStore (.data/crew-os.json) + SHA-256 AuditChain + Security/RBAC  |
+-----------------------------------------------------------------------+
```

### Core Components

| Module | Path | Responsibility |
| --- | --- | --- |
| HTTP Server & Orchestrator | `src/server/app.ts` | 24 REST routes, middleware stack, Zod validation, FK checks, credential TTL & `[NHI-SCOPE-DENY]` enforcement, idempotent mission runner, OpenAPI spec, static SPA fallback |
| Server Entry | `src/server/index.ts` | Binds Hono app via `@hono/node-server` on `PORT` (default `4101`), handles graceful `SIGINT`/`SIGTERM` shutdown |
| Seed Generator | `src/server/seed.ts` | Meridian Commerce dataset (5 agents, 4 SOPs, 6 missions, 1 pending approval, 1 reversible snapshot, 1 rollback, 1 circuit breaker, 5 audit entries) |
| CaMeL Taint Engine | `src/engine/taintGate.ts` | Classifies tool sinks (`internal_read`, `internal_write`, `external_sink`) and enforces `CAMEL-*` rules; unknown tools default to `internal_write` (`require_approval`) |
| Rollback Engine | `src/engine/rollback.ts` | Captures pre-state snapshots, blocks forbidden keys (`id`, `__proto__`, `constructor`, `prototype`), enforces approval & rollback `409` drift guards, restores in deterministic LIFO order |
| FinOps Engine | `src/engine/finops.ts` | Enforces `daily_budget_exceeded` and `max_steps_exceeded` circuit breakers; computes ROI against `completedSpendUsd` at `$95/hr` |
| Shared Domain Types | `src/shared/types.ts` | TypeScript interfaces for `CrewState`, `DigitalAgent`, `SopDocument`, `Mission`, `ApprovalItem`, `StateSnapshot`, `RollbackRecord`, `FinOpsSummary` |
| Self-Contained Kernel | `src/core/` | `JsonStore`, `AuditChain`, `filterAndPaginateAudit`, `AiAdapter`, `securityHeadersMiddleware`, `bodySizeLimitMiddleware`, `createRateLimiterMiddleware`, `createAuthMiddleware`, `createMetricsCollector`, `buildOpenApiSpec`, `renderApiDocsHtml`, `parseCorsOrigins` |

### Middleware Execution Order

1. `securityHeadersMiddleware()` — sets/echoes `X-Request-Id`, plus `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`.
2. `metrics.middleware()` — increments API request, error (`>=400`), and rate-limited (`429`) counters.
3. `bodySizeLimitMiddleware(maxBodyBytes)` — rejects oversized mutating requests with `413` (default 1 MiB).
4. `cors({ origin: parseCorsOrigins(), allowHeaders: [...] })` — strict origin allowlist.
5. `createRateLimiterMiddleware(rateLimitMax)` — sliding-window per-IP throttle returning `429` + `Retry-After` (default `300/min`).
6. `createAuthMiddleware(...)` — optional Bearer-token RBAC (`viewer` read-only, `operator` operational writes, `admin` required for `POST /api/system/reset` and `POST /api/agents/:id/offboard`). Public GET exemptions: `/api/health`, `/api/ready`, `/api/openapi.json`, `/api/docs`.

### CaMeL Taint Rules (`src/engine/taintGate.ts`)

| Rule ID | Sink Class | Blocked Taints | Decision |
| --- | --- | --- | --- |
| `CAMEL-EXFIL-001` | `external_sink` | `secret:env` | `block` |
| `CAMEL-EXFIL-002` | `external_sink` | `pii:customer` | `block` |
| `CAMEL-INJ-003` | `external_sink` | `tainted:external_email` | `block` |
| `CAMEL-WRITE-004` | `internal_write` | `tainted:external_email`, `secret:env` | `block` |
| `CAMEL-APPROVE-005` | `internal_write` (incl. unknown tools) | — | `require_approval` |
| `CAMEL-SAFE-000` | `internal_read` (incl. `email.read`) | — | `allow` |

---

## 2. Complete HTTP API Reference (24 Endpoints)

Most JSON responses use the standard envelope (exceptions: `/api/audit/export`, `/api/system/backup`, `/api/openapi.json` return raw JSON, and `/api/docs` returns HTML):

```json
{ "ok": true, "data": { ... }, "timestamp": "2026-12-26T05:00:00.000Z" }
{ "ok": false, "error": "Human-readable message", "timestamp": "..." }
```

### Operational Endpoints (7)

| Method | Path | Auth | Success Response | Error Codes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/ready` | Public | `200` `{ ready: true, service, auditEntries, auditIntegrity, timestamp }` | `503` store unreadable or broken chain |
| `GET` | `/api/auth/session` | Auth | `200` `{ authMode, role, authenticated, actor }` | `401` |
| `GET` | `/api/metrics` | Auth | `200` runtime request counters + `auditIntegrity` + fleet KPIs (`agentsCount`, `activeAgentsCount`, `sopsCount`, `missionsCount`, `pendingApprovalsCount`, `blockedTaintEventsCount`) | `401` |
| `GET` | `/api/system/backup` | Auth | `200` downloadable `crew-os-backup.json` (`schemaVersion: "1.0.0"`, `product: "crew-os"`, `exportedAt`, `auditBundle`, `state`) | `401` |
| `POST` | `/api/system/reset` | **Admin** | `200` `{ reset: true, auditCount, state }` (resets to fresh seed + appends `system.reset` entry) | `401`, `403` |
| `GET` | `/api/openapi.json` | Public | `200` OpenAPI `3.1.0` specification listing all 24 endpoints | — |
| `GET` | `/api/docs` | Public | `200` `text/html; charset=utf-8` interactive API explorer | — |

### Domain Endpoints (17)

| Method | Path | Auth | Request Body / Query | Success Response | Error Codes |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | — | `200` `SystemHealth` (`service: "crew-os"`, `version`, `status`, `uptimeSeconds`, `aiMode`, `auditEntries`, `auditIntegrity`) | — |
| `GET` | `/api/state` | Auth | — | `200` complete `CrewState` snapshot | `401` |
| `POST` | `/api/agents` | Operator+ | `{ name, role, department, humanManager, trustTier?, mcpTools[], credentialTtlMinutes?, dailyBudgetUsd, maxStepsPerMission? }` | `201` `DigitalAgent` with fresh credential window | `400`, `401`, `403` |
| `PATCH` | `/api/agents/:id` | Operator+ | Partial agent fields (`name`, `role`, `humanManager`, `status`, `trustTier`, `mcpTools`, `credentialTtlMinutes`, `dailyBudgetUsd`, `maxStepsPerMission`, `boundSopIds`) | `200` updated `DigitalAgent` | `400`, `401`, `403`, `404` |
| `POST` | `/api/agents/:id/offboard` | **Admin** | — | `200` `DigitalAgent` (`offboarded`, credentials revoked, `mcpTools: []`) | `401`, `403`, `404` |
| `POST` | `/api/sops` | Operator+ | `{ code, title, department, content, clauses[], author?, boundAgentIds? }` | `201` `SopDocument` (`v1`) | `400`, `401`, `403` |
| `PATCH` | `/api/sops/:id` | Operator+ | `{ title?, content, clauses[], author?, changeNote, status?, boundAgentIds? }` | `200` `SopDocument` with immutable revision `vN+1` | `400`, `401`, `403`, `404` |
| `POST` | `/api/missions` | Operator+ | `{ title, description, department, agentId, ownerHuman, priority?, estimatedHumanHours?, sopIds?, tags?, steps[] }` | `201` queued `Mission` + `MissionSession` | `400`, `401`, `403`, `404` |
| `POST` | `/api/missions/:id/run` | Operator+ | — | `200` `{ mission, session }` | `400`, `401`, `403`, `404` |
| `POST` | `/api/missions/simulate-attack` | Operator+ | — | `201` `{ mission, session }` (`CAMEL-EXFIL-001` block) | `400`, `401`, `403` |
| `POST` | `/api/missions/simulate-runaway` | Operator+ | — | `201` `{ mission, session, circuitBreaker }` (`daily_budget_exceeded`) | `400`, `401`, `403` |
| `POST` | `/api/approvals/:id/decide` | Operator+ | `{ decision: "approve" \| "reject", reason, decidedBy? }` | `200` `{ approval, snapshot }` | `400`, `401`, `403`, `404`, `409` |
| `POST` | `/api/sessions/:id/rollback` | Operator+ | `{ actor?, reason? }` | `200` `RollbackRecord` (LIFO restore) | `400`, `401`, `403`, `404`, `409` |
| `GET` | `/api/finops` | Auth | — | `200` `FinOpsSummary` (`completedSpendUsd` ROI at `$95/hr`) | `401` |
| `GET` | `/api/audit` | Auth | Query: `q`, `search`, `outcome`, `severity`, `action`, `limit`, `offset` | `200` `{ entries, total, limit, offset, hasMore, verification }` (newest-first) | `401` |
| `GET` | `/api/audit/verify` | Auth | — | `200` `AuditVerificationResult` | `401` |
| `GET` | `/api/audit/export` | Auth | — | `200` downloadable `AuditBundle` JSON | `401` |

### Static SPA Serving (Production Only)

Enabled when `dist/index.html` exists (resolved relative to `import.meta.url` or `process.cwd()`):

- `GET /api` or `/api/*` unmatched → `404` JSON error envelope.
- Malformed percent-encoding → `400 Bad Request`.
- Null bytes or resolved path outside `dist/` (including `%2e%2e` / backslashes) → `403 Forbidden`.
- Existing static files → `200` with explicit `Content-Type` and `X-Content-Type-Options: nosniff`.
- Any other non-`/api/*` `GET` → `200` `index.html` SPA fallback.
