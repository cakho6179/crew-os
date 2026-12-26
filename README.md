# CrewOS v1.0.0

> **The standalone Hybrid Human + AI Workforce Operating System.**
> Issue short-lived non-human identities (NHI), enforce deterministic `<5ms` CaMeL taint-flow egress security, pause and 1-click undo write-path actions, cap runaway token loops, and export tamper-evident SHA-256 audit bundles.

## Highlights

- **6 Integrated Control-Plane Modules:** Missions, Trust Gate & Undo, Agent HR / IAM, Living SOP Studio, FinOps & ROI Ledger, and Compliance Audit Vault.
- **Persistent Differentiators:** Time-Machine Rollback Bar + Live CaMeL Taint-Flow Trace Rail (`CAMEL-EXFIL-001/002`, `CAMEL-INJ-003`, `CAMEL-WRITE-004`, `CAMEL-APPROVE-005`, `CAMEL-SAFE-000`).
- **24 Hardened HTTP Endpoints:** 17 domain routes + 7 operational routes (`/api/ready`, `/api/auth/session`, `/api/metrics`, `/api/system/backup`, `/api/system/reset`, `/api/openapi.json`, `/api/docs`).
- **Production Middleware Stack:** Security headers (`X-Request-Id`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`), body size limits (`413`), sliding-window rate limiting (`429`), strict CORS allowlist, and optional Bearer-token RBAC (`viewer` / `operator` / `admin`).
- **Zero External Core Dependencies:** Self-contained kernel inside `src/core/` with atomic `JsonStore`, SHA-256 `AuditChain`, pagination, RBAC middleware, metrics collector, and OpenAPI 3.1.0 generator.
- **Verified Quality:** `58` passing Vitest tests (`24` API/RBAC + `20` core + `14` engine), clean TypeScript strict check, Vite production bundle, and isolated live HTTP smoke test.

## Quick Start

```bash
pnpm install        # First-time setup
pnpm dev            # Starts API (:4101) + Vite Web (:5101) with prefixed logs
```

Open `http://127.0.0.1:5101` for the control plane, or `http://127.0.0.1:4101/api/docs` for the interactive OpenAPI 3.1.0 API explorer.

### Production Build (Single-Process)

```bash
pnpm build          # Builds dist/ and runs tsc --noEmit
pnpm start          # Serves both /api/* and compiled SPA on http://127.0.0.1:4101
```

### Verification Commands

```bash
pnpm typecheck      # Strict TypeScript check
pnpm test           # 58 unit, engine, API, operational, and RBAC tests
pnpm build          # Vite production build + tsc
pnpm smoke          # Isolated temp-store live HTTP smoke test
```

### Docker Compose

```bash
docker compose up --build -d
curl -fsS http://127.0.0.1:4101/api/ready
```

## Configuration

Copy `.env.example` to `.env` to customize:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4101` | HTTP server port |
| `CREW_STORE_PATH` | `.data/crew-os.json` | Persistent JSON store path |
| `CORS_ORIGINS` | `localhost`/`127.0.0.1` ports `5101`, `4101` | Allowed browser origins (`*` stripped) |
| `RATE_LIMIT_MAX` | `300` | Requests/min per IP (`0` disables) |
| `AUTH_MODE` | `open` | `open` (local admin) or `token` (enforces Bearer RBAC) |
| `ADMIN_API_TOKEN` | _(empty)_ | Full admin token (incl. offboard & reset) |
| `OPERATOR_API_TOKEN` | _(empty)_ | Read + operational write token |
| `VIEWER_API_TOKEN` | _(empty)_ | Read-only viewer token |
| `GEMINI_API_KEY` | _(empty)_ | Optional live AI provider key |

## Documentation

- [`docs/PRODUCT_SPEC.md`](./docs/PRODUCT_SPEC.md) — Product specification, guarantees, and module overview
- [`docs/USER_GUIDE.md`](./docs/USER_GUIDE.md) — Operator workflows, demo scenarios, and RBAC sign-in
- [`docs/ARCHITECTURE_AND_API.md`](./docs/ARCHITECTURE_AND_API.md) — System architecture, middleware order, and all 24 endpoints
- [`docs/DEPLOYMENT_AND_OPS.md`](./docs/DEPLOYMENT_AND_OPS.md) — Production deployment, Docker, backup, and recovery
- [`docs/STARTUP_BLUEPRINT.md`](./docs/STARTUP_BLUEPRINT.md) — Startup canvas, market sizing, positioning, and pitch outline
- [`docs/PITCH_DECK.html`](./docs/PITCH_DECK.html) — Interactive 10-slide presentation deck
- [`CHANGELOG.md`](./CHANGELOG.md) — Release history

## License

MIT — see [`LICENSE`](./LICENSE). Security disclosures: [`SECURITY.md`](./SECURITY.md).
