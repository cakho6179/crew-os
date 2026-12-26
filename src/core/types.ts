export type Severity = "info" | "low" | "medium" | "high" | "critical";

export type AuthRole = "viewer" | "operator" | "admin";

export interface AuthSession {
  authMode: "open" | "token";
  role: AuthRole;
  authenticated: boolean;
  actor: string;
}

export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
  timestamp: string;
}

export interface SystemHealth {
  service: string;
  version: string;
  status: "healthy" | "degraded";
  uptimeSeconds: number;
  aiMode: "live" | "deterministic-fallback";
  auditEntries: number;
  auditIntegrity: boolean;
  timestamp: string;
}

export interface AuditEntryInput {
  actor: string;
  action: string;
  target: string;
  severity?: Severity;
  outcome: "allowed" | "blocked" | "approved" | "rejected" | "rolled_back" | "recorded";
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface AuditEntry {
  index: number;
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  severity: Severity;
  outcome: "allowed" | "blocked" | "approved" | "rejected" | "rolled_back" | "recorded";
  summary: string;
  metadata: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface AuditVerificationResult {
  valid: boolean;
  count: number;
  brokenAtIndex?: number;
  reason?: string;
}

export interface PaginatedAuditResponse {
  entries: AuditEntry[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  verification: AuditVerificationResult;
}

export interface AuditBundle {
  system: string;
  exportedAt: string;
  verification: AuditVerificationResult;
  entries: AuditEntry[];
}

export interface DomainEvent {
  id: string;
  type: string;
  source: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export function okResponse<T>(data: T): ApiResponse<T> {
  return {
    ok: true,
    data,
    timestamp: new Date().toISOString(),
  };
}

export function errResponse(error: string): ApiResponse<never> {
  return {
    ok: false,
    error,
    timestamp: new Date().toISOString(),
  };
}

export const DEFAULT_CORS_ORIGINS = [
  "http://localhost:5101",
  "http://127.0.0.1:5101",
  "http://localhost:4101",
  "http://127.0.0.1:4101",
] as const;

export function parseCorsOrigins(envValue: string | undefined = process.env.CORS_ORIGINS): string[] {
  if (!envValue || !envValue.trim()) {
    return [...DEFAULT_CORS_ORIGINS];
  }
  const parsed = envValue
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== "*");
  return parsed.length > 0 ? Array.from(new Set(parsed)) : [...DEFAULT_CORS_ORIGINS];
}
