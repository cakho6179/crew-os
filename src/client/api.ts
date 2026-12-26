import type {
  ApiResponse,
  AuditVerificationResult,
  AuthSession,
  PaginatedAuditResponse,
  SystemHealth,
} from "../core/index.js";
import type {
  ApprovalItem,
  CircuitBreakerEvent,
  CrewState,
  Department,
  DigitalAgent,
  FinOpsSummary,
  Mission,
  MissionSession,
  MissionStepKind,
  RollbackRecord,
  SopDocument,
  StateSnapshot,
  TaintLabel,
  TrustTier,
} from "../shared/types.js";

const TOKEN_STORAGE_KEY = "crew_os_api_token";

export interface MetricsSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  requestsTotal: number;
  errorResponses: number;
  rateLimited: number;
  service: string;
  auditEntries: number;
  auditIntegrity: boolean;
  agentsCount: number;
  activeAgentsCount: number;
  sopsCount: number;
  missionsCount: number;
  pendingApprovalsCount: number;
  blockedTaintEventsCount: number;
}

export function getStoredToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setStoredToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

function buildHeaders(extra?: HeadersInit, includeJson = true): Headers {
  const headers = new Headers(extra);
  if (includeJson && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const token = getStoredToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: buildHeaders(init?.headers, true),
  });
  const raw = await res.text();
  let payload: ApiResponse<T>;
  try {
    payload = JSON.parse(raw) as ApiResponse<T>;
  } catch {
    throw new Error(`Invalid JSON response (${res.status})`);
  }
  if (!res.ok || !payload.ok || payload.data === undefined) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload.data;
}

export const crewApi = {
  health: () => requestJson<SystemHealth>("/api/health"),
  getSession: () => requestJson<AuthSession>("/api/auth/session"),
  getMetrics: () => requestJson<MetricsSnapshot>("/api/metrics"),
  state: () => requestJson<CrewState>("/api/state"),
  finops: () => requestJson<FinOpsSummary>("/api/finops"),
  audit: (
    q = "",
    outcome = "all",
    options?: { severity?: string; action?: string; limit?: number; offset?: number }
  ) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (outcome && outcome !== "all") params.set("outcome", outcome);
    if (options?.severity && options.severity !== "all") {
      params.set("severity", options.severity);
    }
    if (options?.action && options.action !== "all") {
      params.set("action", options.action);
    }
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.offset !== undefined) params.set("offset", String(options.offset));
    return requestJson<PaginatedAuditResponse>(`/api/audit?${params.toString()}`);
  },
  verifyAudit: () => requestJson<AuditVerificationResult>("/api/audit/verify"),

  downloadBackup: async (): Promise<void> => {
    const res = await fetch("/api/system/backup", {
      method: "GET",
      headers: buildHeaders(undefined, false),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => "");
      throw new Error(msg || `Backup download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `crew-os-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  resetSystem: () =>
    requestJson<{ reset: boolean; auditCount: number; state: CrewState }>(
      "/api/system/reset",
      { method: "POST" }
    ),

  createAgent: (input: {
    name: string;
    role: string;
    department: Department;
    humanManager: string;
    trustTier: TrustTier;
    mcpTools: string[];
    credentialTtlMinutes: number;
    dailyBudgetUsd: number;
    maxStepsPerMission: number;
  }) =>
    requestJson<DigitalAgent>("/api/agents", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  patchAgent: (
    id: string,
    input: Partial<
      Pick<
        DigitalAgent,
        | "name"
        | "role"
        | "humanManager"
        | "status"
        | "trustTier"
        | "mcpTools"
        | "credentialTtlMinutes"
        | "dailyBudgetUsd"
        | "maxStepsPerMission"
        | "boundSopIds"
      >
    >
  ) =>
    requestJson<DigitalAgent>(`/api/agents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  offboardAgent: (id: string) =>
    requestJson<DigitalAgent>(`/api/agents/${encodeURIComponent(id)}/offboard`, {
      method: "POST",
    }),

  createSop: (input: {
    code: string;
    title: string;
    department: Department;
    content: string;
    clauses: string[];
    author: string;
    boundAgentIds: string[];
  }) =>
    requestJson<SopDocument>("/api/sops", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  publishSopVersion: (
    id: string,
    input: {
      title?: string;
      content: string;
      clauses: string[];
      author: string;
      changeNote: string;
      boundAgentIds?: string[];
    }
  ) =>
    requestJson<SopDocument>(`/api/sops/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  createMission: (input: {
    title: string;
    description: string;
    department: Department;
    agentId: string;
    ownerHuman: string;
    priority: "normal" | "high" | "critical";
    estimatedHumanHours: number;
    sopIds: string[];
    tags: string[];
    steps: Array<{
      label: string;
      kind: MissionStepKind;
      tool: string;
      inputTaints: TaintLabel[];
      outputTaints: TaintLabel[];
      estimatedCostUsd: number;
      targetSummary: string;
    }>;
  }) =>
    requestJson<Mission>("/api/missions", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  runMission: (id: string) =>
    requestJson<{ mission: Mission; session: MissionSession }>(
      `/api/missions/${encodeURIComponent(id)}/run`,
      { method: "POST" }
    ),

  simulateAttack: () =>
    requestJson<{ mission: Mission; session: MissionSession }>(
      "/api/missions/simulate-attack",
      { method: "POST" }
    ),

  simulateRunaway: () =>
    requestJson<{
      mission: Mission;
      session: MissionSession;
      circuitBreaker?: CircuitBreakerEvent;
    }>("/api/missions/simulate-runaway", { method: "POST" }),

  decideApproval: (
    id: string,
    input: { decision: "approve" | "reject"; reason: string; decidedBy: string }
  ) =>
    requestJson<{ approval: ApprovalItem; snapshot: StateSnapshot | null }>(
      `/api/approvals/${encodeURIComponent(id)}/decide`,
      { method: "POST", body: JSON.stringify(input) }
    ),

  rollbackSession: (id: string, actor = "human:executive", reason?: string) =>
    requestJson<RollbackRecord>(
      `/api/sessions/${encodeURIComponent(id)}/rollback`,
      {
        method: "POST",
        body: JSON.stringify({
          actor,
          reason:
            reason ?? "1-click Time-Machine rollback triggered from control plane",
        }),
      }
    ),
};
