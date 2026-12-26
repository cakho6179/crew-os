# Changelog

All notable changes to CrewOS are documented in this file.

## [1.0.0] - 2026-12-26

### Added
- Standalone self-contained repository with zero external workspace dependencies (`src/core/{types,audit,store,ai,security,openapi,index}.ts`).
- Production middleware stack in `src/server/app.ts`: `securityHeadersMiddleware()`, `metrics.middleware()`, `bodySizeLimitMiddleware()`, `cors()`, `createRateLimiterMiddleware()`, and `createAuthMiddleware()` with RBAC (`viewer` / `operator` / `admin`) and admin-only guards on `POST /api/system/reset` and `POST /api/agents/:id/offboard`.
- 7 standard operational HTTP endpoints bringing the total API surface to **24 endpoints**:
  - `GET /api/ready`
  - `GET /api/auth/session`
  - `GET /api/metrics`
  - `GET /api/system/backup`
  - `POST /api/system/reset`
  - `GET /api/openapi.json` (OpenAPI 3.1.0)
  - `GET /api/docs` (interactive HTML explorer)
- Paginated and multi-field filtered `GET /api/audit` (`?q=&search=&outcome=&severity=&action=&limit=&offset=`) returning `{ entries, total, limit, offset, hasMore, verification }`.
- Graceful `SIGINT`/`SIGTERM` shutdown handling in `src/server/index.ts`.
- Operator header controls in `src/client/App.tsx`: **API Docs** link, **Backup** downloader, 2-step **Reset Demo** action, and inline **Auth / RBAC** Bearer token popover (`sessionStorage`-backed).
- One-command dev runner (`scripts/dev.mjs`), isolated live HTTP smoke test (`scripts/smoke-test.mjs`), multi-stage non-root `Dockerfile`, `docker-compose.yml`, `.env.example`, and GitHub Actions CI workflow (`.github/workflows/ci.yml`).
- Expanded test suite to **58 passing tests** (`24` API/RBAC/operational + `20` core + `14` engine).
- Standalone product and operations documentation (`README.md`, `CHANGELOG.md`, `docs/PRODUCT_SPEC.md`, `docs/DEPLOYMENT_AND_OPS.md`) and updated `docs/USER_GUIDE.md`, `docs/ARCHITECTURE_AND_API.md`, `docs/STARTUP_BLUEPRINT.md`, and `docs/PITCH_DECK.html`.

### Changed
- Decoupled all `src/**` and `tests/**` imports to local relative paths (`../core/index.js`, `../../core/index.js`, `../src/core/index.js`).
- Removed legacy fallback static asset lookup paths from `resolveDistDir()`.
