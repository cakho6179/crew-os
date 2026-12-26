# CrewOS — Deployment & Operations Guide

## 1. Local Standalone Development

Prerequisites: Node.js `>= 22` (Node 24 recommended in Docker/CI) and `pnpm@10`.

```bash
# Install dependencies (from this directory)
pnpm install

# Launch API (:4101) and Vite Web Console (:5101) together with prefixed logs
pnpm dev
```

Or run them separately:

```bash
pnpm dev:api   # Hono API on http://127.0.0.1:4101
pnpm dev:web   # Vite dev server on http://127.0.0.1:5101 (proxies /api -> :4101)
```

## 2. Production Single-Process Build

When `dist/index.html` exists, the Hono server automatically serves static SPA assets (with path-traversal protection and `nosniff` headers) and falls back non-`/api/*` `GET` routes to `index.html`:

```bash
pnpm build     # Builds dist/ and runs tsc --noEmit
pnpm start     # Serves API + SPA on http://127.0.0.1:4101
```

Graceful shutdown hooks handle `SIGINT` and `SIGTERM`, draining open HTTP connections before exiting.

## 3. Environment Configuration

Copy `.env.example` to `.env` (or inject via container/orchestrator secrets):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4101` | HTTP listen port |
| `CREW_STORE_PATH` | `.data/crew-os.json` | Persistent atomic JSON store file path |
| `PUBLIC_API_URL` | `http://127.0.0.1:4101` | Server URL advertised in `/api/openapi.json` |
| `CORS_ORIGINS` | `localhost`/`127.0.0.1` ports `5101` & `4101` | Comma-separated origin allowlist (`*` stripped) |
| `RATE_LIMIT_MAX` | `300` | Sliding-window requests/min per IP (`0` disables) |
| `AUTH_MODE` | `open` | `open` (local dev admin) or `token` (enforces Bearer RBAC) |
| `ADMIN_API_TOKEN` | _(empty)_ | Bearer token granting `admin` role (incl. offboard & reset) |
| `OPERATOR_API_TOKEN` | _(empty)_ | Bearer token granting `operator` role (read + operational writes) |
| `VIEWER_API_TOKEN` | _(empty)_ | Bearer token granting read-only `viewer` role |
| `GEMINI_API_KEY` | _(empty)_ | Optional live AI key (falls back to `deterministic-fallback`) |

> Note: Providing any token env var (`ADMIN_API_TOKEN`, `OPERATOR_API_TOKEN`, or `VIEWER_API_TOKEN`) automatically enables `token` mode even if `AUTH_MODE` is unset.

## 4. Docker & Docker Compose

```bash
# Build and start detached with persistent named volume crew_os_data
docker compose up --build -d

# Check container health
docker compose ps
curl -fsS http://127.0.0.1:4101/api/ready
```

The `Dockerfile` uses a multi-stage `node:24-alpine` build, runs as the non-root `node` user, stores persistent data in `/app/.data`, and configures an automatic `HEALTHCHECK` against `GET /api/health`.

## 5. Verification, Backup & Recovery

```bash
pnpm typecheck   # Strict TypeScript check
pnpm test        # Vitest unit, engine, API, and RBAC suite
pnpm build       # Vite production bundle + tsc
pnpm smoke       # Isolated temp-store live HTTP smoke test
```

### Operational Endpoints

- **Liveness:** `GET /api/health` (public)
- **Readiness:** `GET /api/ready` (public; returns `503` if store unreadable or audit chain broken)
- **Metrics:** `GET /api/metrics` (request totals, error/429 counts, audit integrity, fleet KPIs)
- **OpenAPI Spec:** `GET /api/openapi.json` (public, OpenAPI 3.1.0, 24 endpoints)
- **API Docs UI:** `GET /api/docs` (public, searchable HTML explorer)
- **Full Backup:** `GET /api/system/backup` (downloads `crew-os-backup.json` with verified `auditBundle`)
- **Demo Reset:** `POST /api/system/reset` (`admin` role required in `token` mode)

### Restoring from Backup

1. Stop the CrewOS server process.
2. Replace `$CREW_STORE_PATH` (or `/app/.data/crew-os.json` in Docker) with the `state` object from your saved `crew-os-backup.json`.
3. Restart the server and verify `GET /api/ready` returns `200` and `GET /api/audit/verify` returns `valid: true`.
