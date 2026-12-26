import { createHash, randomUUID } from "node:crypto";
import type {
  AuditBundle,
  AuditEntry,
  AuditEntryInput,
  AuditVerificationResult,
  PaginatedAuditResponse,
} from "./types.js";

const GENESIS_HASH = "0".repeat(64);

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

function computeEntryHash(entry: Omit<AuditEntry, "hash">): string {
  const payload = canonicalize({
    index: entry.index,
    id: entry.id,
    timestamp: entry.timestamp,
    actor: entry.actor,
    action: entry.action,
    target: entry.target,
    severity: entry.severity,
    outcome: entry.outcome,
    summary: entry.summary,
    metadata: entry.metadata,
    prevHash: entry.prevHash,
  });
  return createHash("sha256").update(payload).digest("hex");
}

export interface AuditFilterOptions {
  q?: string;
  search?: string;
  outcome?: string;
  severity?: string;
  action?: string;
  limit?: number;
  offset?: number;
}

export function filterAndPaginateAudit(
  entries: readonly AuditEntry[],
  options: AuditFilterOptions = {}
): PaginatedAuditResponse {
  const verification = AuditChain.verify(entries);
  const query = (options.q ?? options.search ?? "").trim().toLowerCase();
  const outcome = options.outcome?.trim().toLowerCase();
  const severity = options.severity?.trim().toLowerCase();
  const action = options.action?.trim().toLowerCase();

  const filtered = entries.filter((entry) => {
    if (outcome && outcome !== "all" && entry.outcome.toLowerCase() !== outcome) {
      return false;
    }
    if (severity && severity !== "all" && entry.severity.toLowerCase() !== severity) {
      return false;
    }
    if (action && action !== "all" && !entry.action.toLowerCase().includes(action)) {
      return false;
    }
    if (query) {
      const haystack = `${entry.actor} ${entry.action} ${entry.target} ${entry.summary} ${entry.outcome} ${entry.severity}`.toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });

  // Newest-first ordering for paginated API inspection
  const newestFirst = [...filtered].reverse().map((entry) => structuredClone(entry));
  const rawLimit = options.limit ?? 50;
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500) : 50;
  const rawOffset = options.offset ?? 0;
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;

  const page = newestFirst.slice(offset, offset + limit);
  const total = newestFirst.length;
  return {
    entries: page,
    total,
    limit,
    offset,
    hasMore: offset + page.length < total,
    verification,
  };
}

export class AuditChain {
  private entries: AuditEntry[];
  private readonly system: string;

  constructor(system: string, initialEntries: AuditEntry[] = []) {
    this.system = system;
    this.entries = initialEntries.map((e) => ({
      ...e,
      metadata: structuredClone(e.metadata),
    }));
  }

  static createEntry(
    existingEntries: readonly AuditEntry[],
    input: AuditEntryInput,
    timestamp = new Date().toISOString(),
    id: string = randomUUID()
  ): AuditEntry {
    const prevHash =
      existingEntries.length > 0
        ? existingEntries[existingEntries.length - 1]!.hash
        : GENESIS_HASH;
    // Normalize metadata through JSON so in-memory hashes match post-disk reloads
    // (strips undefined keys, converts Date via toJSON, turns NaN/Infinity into null).
    const normalizedMetadata = JSON.parse(
      JSON.stringify(input.metadata ?? {})
    ) as Record<string, unknown>;
    const base: Omit<AuditEntry, "hash"> = {
      index: existingEntries.length,
      id,
      timestamp,
      actor: input.actor,
      action: input.action,
      target: input.target,
      severity: input.severity ?? "info",
      outcome: input.outcome,
      summary: input.summary,
      metadata: normalizedMetadata,
      prevHash,
    };
    return {
      ...base,
      hash: computeEntryHash(base),
    };
  }

  append(input: AuditEntryInput, timestamp?: string, id?: string): AuditEntry {
    const entry = AuditChain.createEntry(this.entries, input, timestamp, id);
    this.entries.push(entry);
    return structuredClone(entry);
  }

  list(limit?: number): AuditEntry[] {
    const copy = this.entries.map((e) => structuredClone(e));
    if (limit !== undefined) {
      if (limit <= 0) return [];
      return copy.slice(-limit);
    }
    return copy;
  }

  static verify(entries: readonly AuditEntry[]): AuditVerificationResult {
    let expectedPrev = GENESIS_HASH;
    for (let i = 0; i < entries.length; i++) {
      const current = entries[i]!;
      if (current.index !== i) {
        return {
          valid: false,
          count: entries.length,
          brokenAtIndex: i,
          reason: `Index mismatch at ${i}: got ${current.index}`,
        };
      }
      if (current.prevHash !== expectedPrev) {
        return {
          valid: false,
          count: entries.length,
          brokenAtIndex: i,
          reason: `prevHash mismatch at index ${i}`,
        };
      }
      const { hash, ...rest } = current;
      const recalculated = computeEntryHash(rest);
      if (hash !== recalculated) {
        return {
          valid: false,
          count: entries.length,
          brokenAtIndex: i,
          reason: `Content hash mismatch at index ${i}`,
        };
      }
      expectedPrev = hash;
    }
    return {
      valid: true,
      count: entries.length,
    };
  }

  verifyIntegrity(): AuditVerificationResult {
    return AuditChain.verify(this.entries);
  }

  exportBundle(): AuditBundle {
    return {
      system: this.system,
      exportedAt: new Date().toISOString(),
      verification: this.verifyIntegrity(),
      entries: this.list(),
    };
  }

  getRawEntries(): AuditEntry[] {
    return this.entries.map((e) => structuredClone(e));
  }
}
