import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { errResponse, type AuthRole, type AuthSession } from "./types.js";

const AUTH_SESSION_KEY = "authSession";
const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

export interface AuthConfig {
  mode?: "open" | "token";
  adminToken?: string;
  operatorToken?: string;
  viewerToken?: string;
}

export interface AuthMiddlewareOptions extends AuthConfig {
  adminPaths?: Array<{ method: string; pattern: RegExp }>;
  exemptPaths?: Set<string>;
}

const DEFAULT_EXEMPT_GET_PATHS = new Set([
  "/api/health",
  "/api/ready",
  "/api/openapi.json",
  "/api/docs",
]);

function safeEqualToken(provided: string, expected: string): boolean {
  const hashA = createHash("sha256").update(provided).digest();
  const hashB = createHash("sha256").update(expected).digest();
  return timingSafeEqual(hashA, hashB);
}

export function resolveAuthConfig(override?: AuthConfig): {
  mode: "open" | "token";
  adminToken: string;
  operatorToken: string;
  viewerToken: string;
} {
  const adminToken = (
    override?.adminToken ??
    process.env.ADMIN_API_TOKEN ??
    process.env.API_AUTH_TOKEN ??
    ""
  ).trim();
  const operatorToken = (override?.operatorToken ?? process.env.OPERATOR_API_TOKEN ?? "").trim();
  const viewerToken = (override?.viewerToken ?? process.env.VIEWER_API_TOKEN ?? "").trim();
  const envMode = (override?.mode ?? process.env.AUTH_MODE ?? "").trim().toLowerCase();
  const hasAnyToken = Boolean(adminToken || operatorToken || viewerToken);
  const mode: "open" | "token" = envMode === "token" || hasAnyToken ? "token" : "open";
  return { mode, adminToken, operatorToken, viewerToken };
}

export function getAuthSession(c: Context): AuthSession {
  const existing = c.get(AUTH_SESSION_KEY as never) as AuthSession | undefined;
  if (existing) return existing;
  return {
    authMode: "open",
    role: "admin",
    authenticated: true,
    actor: "local-admin",
  };
}

export function securityHeadersMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const incomingId = c.req.header("x-request-id")?.trim();
    const requestId = incomingId && REQUEST_ID_RE.test(incomingId) ? incomingId : randomUUID();
    c.header("X-Request-Id", requestId);
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    c.header("X-Request-Id", requestId);
  };
}

export function bodySizeLimitMiddleware(maxBytes = 1_048_576): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "POST" || method === "PUT" || method === "PATCH") {
      const clHeader = c.req.header("content-length");
      if (clHeader !== undefined) {
        const parsed = Number.parseInt(clHeader, 10);
        if (Number.isFinite(parsed) && parsed > maxBytes) {
          return c.json(
            errResponse(`Payload too large (${parsed} bytes exceeds ${maxBytes}-byte limit).`),
            413
          );
        }
      }
    }
    await next();
  };
}

export function createRateLimiterMiddleware(maxPerMinute?: number): MiddlewareHandler {
  const resolvedEnv = Number.parseInt(process.env.RATE_LIMIT_MAX ?? "300", 10);
  const limit = maxPerMinute ?? (Number.isFinite(resolvedEnv) ? resolvedEnv : 300);
  const windowMs = 60_000;
  const hits = new Map<string, number[]>();

  return async (c, next) => {
    if (limit <= 0 || !c.req.path.startsWith("/api/")) {
      await next();
      return;
    }

    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    const key = forwarded && forwarded.length > 0 ? forwarded : "local";
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= limit) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      c.header("X-RateLimit-Limit", String(limit));
      c.header("X-RateLimit-Remaining", "0");
      c.header("Retry-After", String(retryAfterSec));
      return c.json(
        errResponse(`Rate limit exceeded (${limit} requests/min). Retry in ${retryAfterSec}s.`),
        429
      );
    }

    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 1000) {
      for (const [entryKey, timestamps] of hits) {
        const alive = timestamps.filter((ts) => ts > cutoff);
        if (alive.length === 0) hits.delete(entryKey);
        else hits.set(entryKey, alive);
      }
    }

    c.header("X-RateLimit-Limit", String(limit));
    c.header("X-RateLimit-Remaining", String(Math.max(0, limit - recent.length)));
    await next();
  };
}

export function createAuthMiddleware(options?: AuthMiddlewareOptions): MiddlewareHandler {
  const config = resolveAuthConfig(options);
  const exemptPaths = options?.exemptPaths ?? DEFAULT_EXEMPT_GET_PATHS;
  const adminPaths = options?.adminPaths ?? [];

  return async (c, next) => {
    const path = c.req.path;
    const method = c.req.method.toUpperCase();

    if (!path.startsWith("/api/")) {
      await next();
      return;
    }

    if (config.mode === "open") {
      const session: AuthSession = {
        authMode: "open",
        role: "admin",
        authenticated: true,
        actor: "local-admin",
      };
      c.set(AUTH_SESSION_KEY as never, session as never);
      await next();
      return;
    }

    if (method === "GET" && exemptPaths.has(path)) {
      const session: AuthSession = {
        authMode: "token",
        role: "viewer",
        authenticated: false,
        actor: "public-health",
      };
      c.set(AUTH_SESSION_KEY as never, session as never);
      await next();
      return;
    }

    if (method === "OPTIONS") {
      await next();
      return;
    }

    const authHeader = c.req.header("authorization") ?? "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim() ?? "";
    if (!token) {
      return c.json(errResponse("Authentication required: provide Authorization: Bearer <token>."), 401);
    }

    let role: AuthRole | null = null;
    if (config.adminToken && safeEqualToken(token, config.adminToken)) {
      role = "admin";
    } else if (config.operatorToken && safeEqualToken(token, config.operatorToken)) {
      role = "operator";
    } else if (config.viewerToken && safeEqualToken(token, config.viewerToken)) {
      role = "viewer";
    }

    if (!role) {
      return c.json(errResponse("Invalid API bearer token."), 401);
    }

    const session: AuthSession = {
      authMode: "token",
      role,
      authenticated: true,
      actor: `token:${role}`,
    };
    c.set(AUTH_SESSION_KEY as never, session as never);

    if (role === "viewer" && method !== "GET" && method !== "HEAD") {
      return c.json(errResponse("Forbidden: viewer role has read-only access."), 403);
    }

    const requiresAdmin = adminPaths.some(
      (rule) => rule.method.toUpperCase() === method && rule.pattern.test(path)
    );
    if (requiresAdmin && role !== "admin") {
      return c.json(errResponse(`Forbidden: ${method} ${path} requires admin role.`), 403);
    }

    await next();
  };
}

export interface MetricsCollector {
  middleware: () => MiddlewareHandler;
  snapshot: () => {
    startedAt: string;
    uptimeSeconds: number;
    requestsTotal: number;
    errorResponses: number;
    rateLimited: number;
  };
}

export function createMetricsCollector(): MetricsCollector {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let requestsTotal = 0;
  let errorResponses = 0;
  let rateLimited = 0;

  return {
    middleware: () => async (c, next) => {
      if (c.req.path.startsWith("/api/")) {
        requestsTotal += 1;
      }
      await next();
      if (c.req.path.startsWith("/api/")) {
        const status = c.res.status;
        if (status === 429) rateLimited += 1;
        if (status >= 400) errorResponses += 1;
      }
    },
    snapshot: () => ({
      startedAt,
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)),
      requestsTotal,
      errorResponses,
      rateLimited,
    }),
  };
}
