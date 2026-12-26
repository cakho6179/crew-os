import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import {
  AuditChain,
  filterAndPaginateAudit,
  JsonStore,
  AiAdapter,
  okResponse,
  errResponse,
  parseCorsOrigins,
  DEFAULT_CORS_ORIGINS,
  securityHeadersMiddleware,
  bodySizeLimitMiddleware,
  createRateLimiterMiddleware,
  createAuthMiddleware,
  getAuthSession,
  buildOpenApiSpec,
  renderApiDocsHtml,
} from "../src/core/index.js";

describe("Standalone core kernel", () => {
  it("builds and verifies SHA-256 hash-chained audit logs", () => {
    const chain = new AuditChain("standalone-os");
    chain.append({
      actor: "agent-01",
      action: "db.read",
      target: "customers",
      outcome: "allowed",
      summary: "Read active customer metadata",
    });
    chain.append({
      actor: "agent-01",
      action: "http.post",
      target: "external-endpoint",
      severity: "critical",
      outcome: "blocked",
      summary: "Blocked exfiltration attempt",
      metadata: { b: 2, a: 1 },
    });

    const result = chain.verifyIntegrity();
    expect(result.valid).toBe(true);
    expect(result.count).toBe(2);

    const bundle = chain.exportBundle();
    expect(bundle.system).toBe("standalone-os");
    expect(bundle.verification.valid).toBe(true);
    expect(bundle.entries[1]?.prevHash).toBe(bundle.entries[0]?.hash);
  });

  it("detects tampering inside an audit chain", () => {
    const chain = new AuditChain("standalone-os");
    chain.append({
      actor: "eng-lead",
      action: "eco.approve",
      target: "ECO-101",
      outcome: "approved",
      summary: "Approved alternate supplier",
    });
    chain.append({
      actor: "broker",
      action: "export.pack",
      target: "SHIP-2026-01",
      outcome: "recorded",
      summary: "Exported broker pack",
    });

    const tampered = chain.getRawEntries();
    tampered[0]!.summary = "Tampered approval record";
    const check = AuditChain.verify(tampered);
    expect(check.valid).toBe(false);
    expect(check.brokenAtIndex).toBe(0);
  });

  it("persists state atomically on disk and isolates mutations", () => {
    const dir = mkdtempSync(join(tmpdir(), "core-store-"));
    const filePath = join(dir, "state.json");
    try {
      const store = new JsonStore(filePath, { count: 1, items: ["a"] });
      const snapshot = store.getState();
      snapshot.items.push("mutated-outside");
      expect(store.getState().items).toEqual(["a"]);

      const next = store.update((draft) => {
        draft.count += 4;
        draft.items.push("b");
        return draft.count;
      });
      expect(next).toBe(5);

      const reloaded = new JsonStore(filePath, { count: 0, items: [] as string[] });
      expect(reloaded.getState()).toEqual({ count: 5, items: ["a", "b"] });

      reloaded.reset({ count: 0, items: [] });
      expect(reloaded.getState().count).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports :memory: mode without touching disk", () => {
    const store = new JsonStore(":memory:", { ok: true, values: [1] });
    store.update((d) => d.values.push(2));
    expect(store.getState().values).toEqual([1, 2]);
  });

  it("runs AiAdapter deterministic fallback when API keys are absent", async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;

    try {
      const ai = new AiAdapter();
      expect(ai.getMode()).toBe("deterministic-fallback");
      const res = await ai.analyzeStructured({
        systemPrompt: "sys",
        userPrompt: "usr",
        fallback: () => ({ score: 91, verdict: "pass" }),
      });
      expect(res.mode).toBe("deterministic-fallback");
      expect(res.provider).toBe("local-engine");
      expect(res.output).toEqual({ score: 91, verdict: "pass" });
    } finally {
      if (prevGemini) process.env.GEMINI_API_KEY = prevGemini;
      if (prevOpenai) process.env.OPENAI_API_KEY = prevOpenai;
    }
  });

  it("wraps API responses consistently", () => {
    const ok = okResponse({ hello: "world" });
    expect(ok.ok).toBe(true);
    expect(ok.data).toEqual({ hello: "world" });

    const err = errResponse("bad request");
    expect(err.ok).toBe(false);
    expect(err.error).toBe("bad request");
  });

  it("keeps AuditChain integrity across JSON disk round-trip with undefined/Date metadata", () => {
    const dir = mkdtempSync(join(tmpdir(), "core-audit-"));
    const filePath = join(dir, "audit.json");
    try {
      const chain = new AuditChain("standalone-os");
      chain.append({
        actor: "rollback",
        action: "session.rollback",
        target: "ses-1",
        outcome: "rolled_back",
        summary: "Restored record with newly added key",
        metadata: {
          before: undefined,
          when: new Date("2026-12-26T00:00:00.000Z"),
          ratio: Number.NaN,
        },
      });
      const store = new JsonStore(filePath, { entries: chain.getRawEntries() });
      const reloaded = new JsonStore(filePath, { entries: [] });
      const check = AuditChain.verify(reloaded.getState().entries);
      expect(check.valid).toBe(true);
      expect(store.getState().entries.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns empty array for AuditChain.list(0) and negative limits", () => {
    const chain = new AuditChain("standalone-os");
    chain.append({
      actor: "gate",
      action: "pr.verify",
      target: "PR-1",
      outcome: "allowed",
      summary: "Verified cleanly",
    });
    expect(chain.list(0)).toEqual([]);
    expect(chain.list(-5)).toEqual([]);
    expect(chain.list(1)).toHaveLength(1);
  });

  it("throws a contextual error when loading a corrupted JsonStore file", () => {
    const dir = mkdtempSync(join(tmpdir(), "core-corrupt-"));
    const filePath = join(dir, "broken.json");
    try {
      writeFileSync(filePath, "{ not valid json", "utf-8");
      expect(() => new JsonStore(filePath, { ok: true })).toThrow(/Corrupted JsonStore file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses CORS origins with safe localhost defaults and CSV deduplication", () => {
    expect(parseCorsOrigins(undefined)).toEqual([...DEFAULT_CORS_ORIGINS]);
    expect(parseCorsOrigins("   ")).toEqual([...DEFAULT_CORS_ORIGINS]);
    expect(parseCorsOrigins("*,  ")).toEqual([...DEFAULT_CORS_ORIGINS]);
    expect(
      parseCorsOrigins(" https://app.example.com , https://api.example.com, https://app.example.com , * ")
    ).toEqual(["https://app.example.com", "https://api.example.com"]);
  });

  it("treats whitespace-only AI API keys as deterministic-fallback mode", async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    process.env.GEMINI_API_KEY = "   \t  ";
    process.env.OPENAI_API_KEY = "  ";
    try {
      const ai = new AiAdapter();
      expect(ai.getMode()).toBe("deterministic-fallback");
      const res = await ai.analyzeStructured({
        systemPrompt: "sys",
        userPrompt: "usr",
        fallback: () => ({ ok: true }),
      });
      expect(res.mode).toBe("deterministic-fallback");
      expect(res.provider).toBe("local-engine");
      expect(res.output).toEqual({ ok: true });
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevOpenai === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenai;
    }
  });

  it("falls back deterministically when live AI JSON fails validate hook", async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.OPENAI_API_KEY;

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ wrongField: 123 }) }] } }],
      }),
    });
    vi.stubGlobal("fetch", mockFetch);

    try {
      const ai = new AiAdapter();
      const res = await ai.analyzeStructured({
        systemPrompt: "sys",
        userPrompt: "usr",
        validate: (raw) => {
          if (!raw || typeof raw !== "object" || typeof (raw as { score?: unknown }).score !== "number") {
            throw new Error("Invalid AI schema: score required");
          }
          return raw as { score: number };
        },
        fallback: () => ({ score: 42 }),
      });
      expect(res.mode).toBe("deterministic-fallback");
      expect(res.provider).toBe("local-engine");
      expect(res.output).toEqual({ score: 42 });
      expect(res.note).toMatch(/Invalid AI schema/);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevOpenai === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenai;
    }
  });

  it("filters and paginates audit entries with integrity verification", () => {
    const chain = new AuditChain("standalone-os");
    chain.append({ actor: "a1", action: "read", target: "customers", severity: "info", outcome: "allowed", summary: "ok read" });
    chain.append({ actor: "a2", action: "exfil", target: "webhook", severity: "critical", outcome: "blocked", summary: "blocked leak" });
    chain.append({ actor: "a3", action: "exfil", target: "email", severity: "critical", outcome: "blocked", summary: "blocked mail" });
    chain.append({ actor: "a4", action: "reset", target: "store", severity: "high", outcome: "recorded", summary: "reset store" });

    const page1 = filterAndPaginateAudit(chain.getRawEntries(), {
      outcome: "blocked",
      severity: "critical",
      limit: 1,
      offset: 0,
    });
    expect(page1.total).toBe(2);
    expect(page1.entries).toHaveLength(1);
    expect(page1.entries[0]?.target).toBe("email");
    expect(page1.hasMore).toBe(true);
    expect(page1.verification.valid).toBe(true);

    const byQuery = filterAndPaginateAudit(chain.getRawEntries(), { q: "webhook" });
    expect(byQuery.total).toBe(1);
    expect(byQuery.hasMore).toBe(false);
  });

  it("applies security headers including X-Request-Id, X-Frame-Options, and nosniff", async () => {
    const app = new Hono();
    app.use("*", securityHeadersMiddleware());
    app.get("/api/ping", (c) => c.json(okResponse({ pong: true })));

    const res = await app.request("/api/ping");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("x-request-id")).toBeTruthy();

    const custom = await app.request("/api/ping", {
      headers: { "x-request-id": "req-custom-42" },
    });
    expect(custom.headers.get("x-request-id")).toBe("req-custom-42");
  });

  it("rejects oversized request bodies with 413 Payload Too Large", async () => {
    const app = new Hono();
    app.use("*", bodySizeLimitMiddleware(100));
    app.post("/api/items", (c) => c.json(okResponse({ created: true })));

    const big = await app.request("/api/items", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "250" },
      body: JSON.stringify({ text: "x".repeat(220) }),
    });
    expect(big.status).toBe(413);

    const small = await app.request("/api/items", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "20" },
      body: JSON.stringify({ ok: true }),
    });
    expect(small.status).toBe(200);
  });

  it("enforces sliding-window rate limiting with 429 and Retry-After", async () => {
    const app = new Hono();
    app.use("/api/*", createRateLimiterMiddleware(2));
    app.get("/api/data", (c) => c.json(okResponse({ ok: true })));

    const r1 = await app.request("/api/data");
    const r2 = await app.request("/api/data");
    const r3 = await app.request("/api/data");
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(r3.headers.get("x-ratelimit-remaining")).toBe("0");
  });

  it("allows unauthenticated requests in open auth mode", async () => {
    const prevMode = process.env.AUTH_MODE;
    const prevAdmin = process.env.ADMIN_API_TOKEN;
    const prevApi = process.env.API_AUTH_TOKEN;
    delete process.env.AUTH_MODE;
    delete process.env.ADMIN_API_TOKEN;
    delete process.env.API_AUTH_TOKEN;

    try {
      const app = new Hono();
      app.use("/api/*", createAuthMiddleware({ mode: "open" }));
      app.get("/api/auth/session", (c) => c.json(okResponse(getAuthSession(c))));

      const res = await app.request("/api/auth/session");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { authMode: string; role: string; authenticated: boolean } };
      expect(body.data.authMode).toBe("open");
      expect(body.data.role).toBe("admin");
      expect(body.data.authenticated).toBe(true);
    } finally {
      if (prevMode !== undefined) process.env.AUTH_MODE = prevMode;
      if (prevAdmin !== undefined) process.env.ADMIN_API_TOKEN = prevAdmin;
      if (prevApi !== undefined) process.env.API_AUTH_TOKEN = prevApi;
    }
  });

  it("rejects missing and wrong bearer tokens with 401 in token mode", async () => {
    const app = new Hono();
    app.use(
      "/api/*",
      createAuthMiddleware({
        mode: "token",
        adminToken: "secret-admin",
      })
    );
    app.get("/api/health", (c) => c.json(okResponse({ ok: true })));
    app.get("/api/state", (c) => c.json(okResponse({ ok: true })));

    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/api/state")).status).toBe(401);
    expect(
      (
        await app.request("/api/state", {
          headers: { authorization: "Bearer wrong-token" },
        })
      ).status
    ).toBe(401);
  });

  it("enforces viewer, operator, and admin RBAC permissions", async () => {
    const app = new Hono();
    app.use(
      "/api/*",
      createAuthMiddleware({
        mode: "token",
        viewerToken: "tok-view",
        operatorToken: "tok-op",
        adminToken: "tok-admin",
        adminPaths: [{ method: "POST", pattern: /^\/api\/system\/reset$/ }],
      })
    );
    app.get("/api/state", (c) => c.json(okResponse({ role: getAuthSession(c).role })));
    app.post("/api/items", (c) => c.json(okResponse({ created: true })));
    app.post("/api/system/reset", (c) => c.json(okResponse({ reset: true })));

    // Viewer: read allowed, writes blocked
    expect((await app.request("/api/state", { headers: { authorization: "Bearer tok-view" } })).status).toBe(200);
    expect((await app.request("/api/items", { method: "POST", headers: { authorization: "Bearer tok-view" } })).status).toBe(403);
    expect((await app.request("/api/system/reset", { method: "POST", headers: { authorization: "Bearer tok-view" } })).status).toBe(403);

    // Operator: normal writes allowed, admin route blocked
    expect((await app.request("/api/items", { method: "POST", headers: { authorization: "Bearer tok-op" } })).status).toBe(200);
    expect((await app.request("/api/system/reset", { method: "POST", headers: { authorization: "Bearer tok-op" } })).status).toBe(403);

    // Admin: all allowed
    expect((await app.request("/api/system/reset", { method: "POST", headers: { authorization: "Bearer tok-admin" } })).status).toBe(200);
  });

  it("builds valid OpenAPI 3.1 spec and renders safe self-contained HTML API docs", () => {
    const spec = buildOpenApiSpec({
      title: "Demo OS API",
      version: "1.0.0",
      description: "Test spec",
      serverUrl: "http://127.0.0.1:4101",
      endpoints: [
        { method: "get", path: "/api/health", tag: "System", summary: "Health check", statusCodes: [200], publicAccess: true },
        { method: "post", path: "/api/system/reset", tag: "System", summary: "Reset store", statusCodes: [200, 403], adminOnly: true },
      ],
    });
    expect(spec.openapi).toBe("3.1.0");
    expect(Object.keys(spec.paths)).toEqual(["/api/health", "/api/system/reset"]);

    const html = renderApiDocsHtml(spec);
    expect(html).toContain("Demo OS API");
    expect(html).toContain('id="openapi-data"');
    expect(html).not.toContain("innerHTML");
    expect(html).not.toMatch(/<script\s+src=/i);
  });
});
