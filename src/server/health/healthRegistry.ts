/**
 * ============================================================
 * FILE: src/server/health/healthRegistry.ts
 * PURPOSE:
 *   Unified backend dependency health registry with bounded per-probe
 *   timeouts, short TTL caching, in-flight request coalescing, required
 *   vs. optional failure aggregation, and graceful draining state.
 *
 * RESPONSIBILITIES:
 *   - Register named dependency probes with timeout, TTL, and severity flags
 *   - Enforce strict per-probe timeouts and clean up timers on completion
 *   - Cache probe results within a short TTL window (default 15s) to prevent
 *     Firestore/upstream read spikes under concurrent probe traffic
 *   - Aggregate required vs. optional failures into ok / degraded / unhealthy
 *   - Sanitize public check reasons so secrets or stack details never leak
 *   - Provide shared probe builders for Firebase Admin, Firestore, and
 *     PMTiles cadastre readiness
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for GET /api/ready, GET /api/health, and thin
 *   backwards-compatible adapters (/api/auth/status, /api/tiles/cadastre/health).
 *
 * KEY ELEMENTS:
 *   - HealthRegistry, createHealthRegistry
 *   - probeFirestoreReachability
 *   - createDefaultHealthRegistry
 *
 * DEPENDENCIES:
 *   - firebase-admin/app (App type only)
 *
 * DATA FLOW:
 *   Input: Registered probe functions + lifecycle draining state
 *   Output: Sanitized HealthSummary and per-probe ProbeExecutionReport
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unified health registry implementation.
 *
 * AI AGENT NOTES:
 *   - Keep default TTL between 10s and 30s (currently 15s).
 *   - Never emit raw Error.message, stack traces, or credentials in public
 *     HealthSummary payloads.
 * ============================================================
 */

import type { App } from 'firebase-admin/app';

export const DEFAULT_PROBE_TIMEOUT_MS = 2_500;
export const DEFAULT_PROBE_TTL_MS = 15_000;

export type ProbeStatus = 'ok' | 'unhealthy';
export type AggregateHealthStatus = 'ok' | 'degraded' | 'unhealthy';

export interface ProbeCheckOutput {
  healthy: boolean;
  /** Coarse, safe reason code for public health payloads (no secrets or raw stack traces). */
  reason?: string;
  /** Optional safe metadata for backwards-compatible adapters (e.g. tileType, rootDirectoryLength). */
  meta?: Record<string, unknown>;
  /** Optional internal error for thin adapters (never serialized into public /api/ready or /api/health). */
  internalError?: unknown;
  /** Optional internal machine code for adapter mapping (e.g. 'FIRESTORE_DOWN'). */
  internalCode?: string;
}

export interface ProbeDefinition {
  name: string;
  required: boolean;
  timeoutMs?: number;
  ttlMs?: number;
  check: () => Promise<ProbeCheckOutput> | ProbeCheckOutput;
}

export interface PublicProbeStatus {
  status: ProbeStatus;
  required: boolean;
  latencyMs: number;
  checkedAt: string;
  cached: boolean;
  reason?: string;
}

export interface ProbeExecutionReport {
  name: string;
  required: boolean;
  healthy: boolean;
  status: ProbeStatus;
  latencyMs: number;
  checkedAt: string;
  cached: boolean;
  reason?: string;
  meta?: Record<string, unknown>;
  internalError?: unknown;
  internalCode?: string;
}

export interface HealthSummary {
  status: AggregateHealthStatus;
  ready: boolean;
  draining: boolean;
  timestamp: string;
  mode: string | undefined;
  hasAdmin: boolean;
  checks: Record<string, PublicProbeStatus>;
}

export interface HealthRegistryOptions {
  defaultTimeoutMs?: number;
  defaultTtlMs?: number;
  now?: () => number;
  getMode?: () => string | undefined;
}

interface RegisteredProbe {
  name: string;
  required: boolean;
  timeoutMs: number;
  ttlMs: number;
  check: () => Promise<ProbeCheckOutput> | ProbeCheckOutput;
}

interface CachedProbeEntry {
  expiresAt: number;
  report: ProbeExecutionReport;
}

const SAFE_PUBLIC_REASONS = new Set([
  'timeout',
  'not_initialized',
  'unavailable',
  'probe_failed',
  'draining',
]);

function sanitizePublicReason(reason?: string): string {
  if (!reason) return 'probe_failed';
  if (SAFE_PUBLIC_REASONS.has(reason)) return reason;
  const lower = reason.toLowerCase();
  if (lower.includes('timeout') || lower.includes('timed out')) return 'timeout';
  if (lower.includes('not initialized') || lower.includes('not_initialized')) return 'not_initialized';
  if (lower.includes('unavailable') || lower.includes('down')) return 'unavailable';
  return 'probe_failed';
}

function toPublicProbeStatus(report: ProbeExecutionReport): PublicProbeStatus {
  const pub: PublicProbeStatus = {
    status: report.status,
    required: report.required,
    latencyMs: report.latencyMs,
    checkedAt: report.checkedAt,
    cached: report.cached,
  };
  if (!report.healthy && report.reason) {
    pub.reason = sanitizePublicReason(report.reason);
  }
  return pub;
}

export class HealthRegistry {
  private readonly probes = new Map<string, RegisteredProbe>();
  private readonly cache = new Map<string, CachedProbeEntry>();
  private readonly inFlight = new Map<string, Promise<ProbeExecutionReport>>();
  private readonly defaultTimeoutMs: number;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;
  private readonly getMode: () => string | undefined;
  private draining = false;

  constructor(options: HealthRegistryOptions = {}) {
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_PROBE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.getMode = options.getMode ?? (() => process.env.NODE_ENV);
  }

  public registerProbe(def: ProbeDefinition): void {
    this.probes.set(def.name, {
      name: def.name,
      required: def.required,
      timeoutMs: def.timeoutMs ?? this.defaultTimeoutMs,
      ttlMs: def.ttlMs ?? this.defaultTtlMs,
      check: def.check,
    });
    this.cache.delete(def.name);
  }

  public hasProbe(name: string): boolean {
    return this.probes.has(name);
  }

  public listProbeNames(): string[] {
    return Array.from(this.probes.keys());
  }

  public markDraining(): void {
    this.draining = true;
  }

  public setDraining(value: boolean): void {
    this.draining = value;
  }

  public isDraining(): boolean {
    return this.draining;
  }

  public resetCache(probeName?: string): void {
    if (probeName) {
      this.cache.delete(probeName);
    } else {
      this.cache.clear();
    }
  }

  public async runProbe(
    name: string,
    options: { bypassCache?: boolean } = {},
  ): Promise<ProbeExecutionReport> {
    const probe = this.probes.get(name);
    if (!probe) {
      throw new Error(`Health probe '${name}' is not registered`);
    }

    const currentMs = this.now();
    if (!options.bypassCache && probe.ttlMs > 0) {
      const cached = this.cache.get(name);
      if (cached && currentMs < cached.expiresAt) {
        return {
          ...cached.report,
          cached: true,
        };
      }
    }

    const existingInFlight = this.inFlight.get(name);
    if (existingInFlight && !options.bypassCache) {
      return existingInFlight;
    }

    const executionPromise = this.executeProbe(probe).finally(() => {
      if (this.inFlight.get(name) === executionPromise) {
        this.inFlight.delete(name);
      }
    });

    if (!options.bypassCache) {
      this.inFlight.set(name, executionPromise);
    }

    return executionPromise;
  }

  public async evaluateReadiness(
    options: { bypassCache?: boolean } = {},
  ): Promise<HealthSummary> {
    const probeNames = this.listProbeNames();
    const reports = await Promise.all(
      probeNames.map((name) => this.runProbe(name, options)),
    );

    const checks: Record<string, PublicProbeStatus> = {};
    let anyRequiredFailed = false;
    let anyOptionalFailed = false;

    for (const report of reports) {
      checks[report.name] = toPublicProbeStatus(report);
      if (!report.healthy) {
        if (report.required) {
          anyRequiredFailed = true;
        } else {
          anyOptionalFailed = true;
        }
      }
    }

    const ready = !this.draining && !anyRequiredFailed;
    let status: AggregateHealthStatus;
    if (this.draining || anyRequiredFailed) {
      status = 'unhealthy';
    } else if (anyOptionalFailed) {
      status = 'degraded';
    } else {
      status = 'ok';
    }

    const adminCheck = checks.firebaseAdmin;
    const hasAdmin = adminCheck ? adminCheck.status === 'ok' : false;

    return {
      status,
      ready,
      draining: this.draining,
      timestamp: new Date(this.now()).toISOString(),
      mode: this.getMode(),
      hasAdmin,
      checks,
    };
  }

  private async executeProbe(probe: RegisteredProbe): Promise<ProbeExecutionReport> {
    const startedAt = this.now();
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const timeoutPromise = new Promise<ProbeCheckOutput>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            healthy: false,
            reason: 'timeout',
            internalCode: 'PROBE_TIMEOUT',
            internalError: new Error(`Probe '${probe.name}' timed out after ${probe.timeoutMs}ms`),
          });
        }, probe.timeoutMs);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      });

      const outcome = await Promise.race([
        Promise.resolve().then(() => probe.check()),
        timeoutPromise,
      ]);

      const completedAt = this.now();
      const latencyMs = Math.max(0, completedAt - startedAt);
      const report: ProbeExecutionReport = {
        name: probe.name,
        required: probe.required,
        healthy: outcome.healthy,
        status: outcome.healthy ? 'ok' : 'unhealthy',
        latencyMs,
        checkedAt: new Date(completedAt).toISOString(),
        cached: false,
        reason: outcome.healthy ? undefined : sanitizePublicReason(outcome.reason),
        meta: outcome.meta,
        internalError: outcome.internalError,
        internalCode: outcome.internalCode,
      };

      if (probe.ttlMs > 0) {
        this.cache.set(probe.name, {
          expiresAt: completedAt + probe.ttlMs,
          report,
        });
      }

      return report;
    } catch (err) {
      const completedAt = this.now();
      const latencyMs = Math.max(0, completedAt - startedAt);
      const rawMessage = err instanceof Error ? err.message : String(err);
      const report: ProbeExecutionReport = {
        name: probe.name,
        required: probe.required,
        healthy: false,
        status: 'unhealthy',
        latencyMs,
        checkedAt: new Date(completedAt).toISOString(),
        cached: false,
        reason: sanitizePublicReason(rawMessage),
        internalError: err,
        internalCode: 'PROBE_ERROR',
      };

      if (probe.ttlMs > 0) {
        this.cache.set(probe.name, {
          expiresAt: completedAt + probe.ttlMs,
          report,
        });
      }

      return report;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}

export function createHealthRegistry(options: HealthRegistryOptions = {}): HealthRegistry {
  return new HealthRegistry(options);
}

/**
 * Shared Firestore reachability probe reused by both the health registry and
 * GET /api/auth/status. Performs a bounded limit(1) read against `users`.
 */
export async function probeFirestoreReachability(
  getDb: () => any,
): Promise<ProbeCheckOutput> {
  const db = getDb();
  if (!db) {
    return {
      healthy: false,
      reason: 'unavailable',
      internalCode: 'FIRESTORE_DOWN',
      internalError: new Error('Firestore down'),
    };
  }
  try {
    await db.collection('users').limit(1).get();
    return { healthy: true };
  } catch (err) {
    return {
      healthy: false,
      reason: 'unavailable',
      internalCode: 'FIRESTORE_ERROR',
      internalError: err,
    };
  }
}

export interface DefaultHealthRegistryDeps {
  getAdminApp: () => App | null;
  getDb?: () => any;
  createCadastreService?: () => {
    getHeader: () => Promise<{ tileType: unknown; rootDirectoryLength: unknown }>;
  };
  defaultTimeoutMs?: number;
  defaultTtlMs?: number;
  now?: () => number;
  getMode?: () => string | undefined;
}

export function createDefaultHealthRegistry(
  deps: DefaultHealthRegistryDeps,
): HealthRegistry {
  const registry = createHealthRegistry({
    defaultTimeoutMs: deps.defaultTimeoutMs,
    defaultTtlMs: deps.defaultTtlMs,
    now: deps.now,
    getMode: deps.getMode,
  });

  registry.registerProbe({
    name: 'firebaseAdmin',
    required: true,
    check: () => {
      const initialized = Boolean(deps.getAdminApp());
      return initialized
        ? { healthy: true }
        : {
            healthy: false,
            reason: 'not_initialized',
            internalCode: 'ADMIN_NOT_INITIALIZED',
          };
    },
  });

  if (deps.getDb) {
    const getDb = deps.getDb;
    registry.registerProbe({
      name: 'firestore',
      required: true,
      check: () => probeFirestoreReachability(getDb),
    });
  }

  if (deps.createCadastreService) {
    const createCadastreService = deps.createCadastreService;
    registry.registerProbe({
      name: 'cadastreTiles',
      required: true,
      check: async () => {
        try {
          const service = createCadastreService();
          const header = await service.getHeader();
          return {
            healthy: true,
            meta: {
              tileType: header.tileType,
              rootDirectoryLength: header.rootDirectoryLength,
            },
          };
        } catch (err) {
          return {
            healthy: false,
            reason: 'unavailable',
            internalCode: 'CADASTRE_TILES_ERROR',
            internalError: err,
          };
        }
      },
    });
  }

  return registry;
}
