/**
 * ============================================================
 * FILE: src/server/accessibilityHealthMonitor.ts
 * PURPOSE:
 *   Server-side readiness and timeout telemetry monitor for the
 *   Cape Town pedestrian accessibility routing subsystem.
 *
 * RESPONSIBILITIES:
 *   - Cache ValhallaNetworkProvider.checkHealth() probes with a short TTL
 *   - Deduplicate concurrent health probes to prevent flooding Valhalla
 *   - Track rolling routing timeout counts and emit structured warnings
 *   - Emit throttled Sentry messages when timeouts exceed the degradation threshold
 *   - Report aggregate readiness across Valhalla, LocalAmenityCatalog, and startup config
 *
 * ARCHITECTURE ROLE:
 *   Server-only stateful monitor created by accessibilityServiceFactory.ts and
 *   queried by GET /api/health/ready via a late-bound getter in server.ts.
 *
 * KEY ELEMENTS:
 *   - AccessibilityHealthMonitor
 *   - AccessibilityHealthMonitorOptions
 *   - AccessibilityReadinessSnapshot
 *   - CachedValhallaHealth
 *
 * DEPENDENCIES:
 *   - ./sentry (captureServerMessage)
 *   - ../services/urban/ValhallaNetworkProvider (ValhallaHealthStatus, ValhallaNetworkProvider)
 *   - ../services/urban/LocalAmenityCatalog (LocalAmenityCatalog)
 *   - ../services/urban/AccessibilityScorecardService (RoutingTimeoutEvent)
 *
 * DATA FLOW:
 *   Input: routingProvider, amenityCatalog, startup config errors, timeout events.
 *   Output: AccessibilityReadinessSnapshot consumed by GET /api/health/ready.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 for accessibility readiness monitoring and timeout tracking.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly in src/server/ so AccessibilityScorecardService
 *     and LocalAmenityCatalog remain browser-safe and isomorphic.
 * ============================================================
 */

import { captureServerMessage } from './sentry';
import type { ValhallaHealthStatus, ValhallaNetworkProvider } from '../services/urban/ValhallaNetworkProvider';
import type { LocalAmenityCatalog } from '../services/urban/LocalAmenityCatalog';
import type { RoutingTimeoutEvent } from '../services/urban/AccessibilityScorecardService';

export const DEFAULT_HEALTH_CACHE_TTL_MS = 15_000;
export const DEFAULT_PROBE_TIMEOUT_MS = 1_500;
export const DEFAULT_TIMEOUT_WINDOW_MS = 60_000;
export const DEFAULT_DEGRADED_TIMEOUT_THRESHOLD = 3;
export const DEFAULT_SENTRY_THROTTLE_MS = 60_000;

export type HealthProbeProvider = Pick<ValhallaNetworkProvider, 'checkHealth' | 'getNetworkVersion'>;
export type AmenityCatalogMetrics = Pick<LocalAmenityCatalog, 'getVersion' | 'getRefreshedAt' | 'getSize'>;

export interface AccessibilityHealthMonitorOptions {
  routingProvider: HealthProbeProvider | null;
  amenityCatalog: AmenityCatalogMetrics;
  routingConfigError?: string | null;
  catalogConfigError?: string | null;
  cacheTtlMs?: number;
  probeTimeoutMs?: number;
  timeoutWindowMs?: number;
  degradedTimeoutThreshold?: number;
  sentryThrottleMs?: number;
  now?: () => number;
  captureMessage?: typeof captureServerMessage;
  logger?: Pick<Console, 'warn'>;
}

export interface CachedValhallaHealth {
  configured: boolean;
  healthy: boolean | null;
  cached: boolean;
  networkVersion: string | null;
  engineVersion: string | null;
  latencyMs: number | null;
  checkedAt: string | null;
  reason?: string;
}

export interface AmenityCatalogReadiness {
  healthy: boolean;
  version: string;
  refreshedAt: string;
  size: number;
  reason?: string;
}

export interface AccessibilityTimeoutTelemetry {
  recentCount: number;
  windowMs: number;
  threshold: number;
}

export interface AccessibilityReadinessSnapshot {
  status: 'ok' | 'degraded' | 'unhealthy';
  ready: boolean;
  degraded: boolean;
  valhalla: CachedValhallaHealth;
  amenityCatalog: AmenityCatalogReadiness;
  timeouts: AccessibilityTimeoutTelemetry;
}

interface CacheEntry {
  status: ValhallaHealthStatus;
  checkedAtMs: number;
}

export class AccessibilityHealthMonitor {
  private readonly routingProvider: HealthProbeProvider | null;
  private readonly amenityCatalog: AmenityCatalogMetrics;
  private readonly routingConfigError: string | null;
  private readonly catalogConfigError: string | null;
  private readonly cacheTtlMs: number;
  private readonly probeTimeoutMs: number;
  private readonly timeoutWindowMs: number;
  private readonly degradedTimeoutThreshold: number;
  private readonly sentryThrottleMs: number;
  private readonly now: () => number;
  private readonly captureMessage: typeof captureServerMessage;
  private readonly logger: Pick<Console, 'warn'>;

  private cachedHealth: CacheEntry | null = null;
  private inFlightProbe: Promise<CacheEntry> | null = null;
  private timeoutTimestamps: number[] = [];
  private lastSentryAlertMs: number | null = null;

  public constructor(options: AccessibilityHealthMonitorOptions) {
    this.routingProvider = options.routingProvider;
    this.amenityCatalog = options.amenityCatalog;
    this.routingConfigError = options.routingConfigError ?? null;
    this.catalogConfigError = options.catalogConfigError ?? null;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_HEALTH_CACHE_TTL_MS;
    this.probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    this.timeoutWindowMs = options.timeoutWindowMs ?? DEFAULT_TIMEOUT_WINDOW_MS;
    this.degradedTimeoutThreshold =
      options.degradedTimeoutThreshold ?? DEFAULT_DEGRADED_TIMEOUT_THRESHOLD;
    this.sentryThrottleMs = options.sentryThrottleMs ?? DEFAULT_SENTRY_THROTTLE_MS;
    this.now = options.now ?? (() => Date.now());
    this.captureMessage = options.captureMessage ?? captureServerMessage;
    this.logger = options.logger ?? console;
  }

  public recordTimeout(event?: Partial<RoutingTimeoutEvent>): void {
    const nowMs = this.now();
    this.timeoutTimestamps.push(nowMs);
    this.pruneExpiredTimeouts(nowMs);

    const recentCount = this.timeoutTimestamps.length;
    const degraded = recentCount >= this.degradedTimeoutThreshold;

    this.logger.warn('[ACCESSIBILITY_TIMEOUT]', {
      timeoutMs: event?.timeoutMs ?? null,
      networkVersion: event?.networkVersion ?? this.routingProvider?.getNetworkVersion() ?? null,
      reason: event?.reason ?? 'Network routing timed out.',
      recentCount,
      threshold: this.degradedTimeoutThreshold,
      windowMs: this.timeoutWindowMs,
      degraded,
    });

    if (degraded) {
      const shouldReport =
        this.lastSentryAlertMs === null || nowMs - this.lastSentryAlertMs >= this.sentryThrottleMs;
      if (shouldReport) {
        this.lastSentryAlertMs = nowMs;
        try {
          this.captureMessage('Accessibility routing timeout degradation detected', {
            level: 'warning',
            tags: {
              subsystem: 'accessibility-routing',
            },
            extra: {
              recentCount,
              threshold: this.degradedTimeoutThreshold,
              windowMs: this.timeoutWindowMs,
              timeoutMs: event?.timeoutMs ?? null,
              networkVersion: event?.networkVersion ?? this.routingProvider?.getNetworkVersion() ?? null,
            },
          });
        } catch {
          // Telemetry must never interrupt request handling.
        }
      }
    }
  }

  public getRecentTimeoutCount(): number {
    this.pruneExpiredTimeouts(this.now());
    return this.timeoutTimestamps.length;
  }

  public isDegraded(): boolean {
    return this.getRecentTimeoutCount() >= this.degradedTimeoutThreshold;
  }

  public async getValhallaHealth(): Promise<CachedValhallaHealth> {
    if (this.routingConfigError) {
      return {
        configured: true,
        healthy: false,
        cached: false,
        networkVersion: null,
        engineVersion: null,
        latencyMs: null,
        checkedAt: null,
        reason: this.routingConfigError,
      };
    }

    if (!this.routingProvider) {
      return {
        configured: false,
        healthy: null,
        cached: false,
        networkVersion: null,
        engineVersion: null,
        latencyMs: null,
        checkedAt: null,
      };
    }

    const nowMs = this.now();
    if (this.cachedHealth && nowMs - this.cachedHealth.checkedAtMs < this.cacheTtlMs) {
      return this.formatValhallaHealth(this.cachedHealth, true);
    }

    if (!this.inFlightProbe) {
      const provider = this.routingProvider;
      const startMs = nowMs;
      this.inFlightProbe = Promise.resolve()
        .then(() => provider.checkHealth(this.probeTimeoutMs))
        .catch(
          (err: unknown): ValhallaHealthStatus => ({
            healthy: false,
            networkVersion: provider.getNetworkVersion(),
            engineVersion: null,
            latencyMs: Math.max(0, this.now() - startMs),
            reason: err instanceof Error ? err.message : 'Routing health probe failed.',
          })
        )
        .then((status) => {
          const entry: CacheEntry = { status, checkedAtMs: this.now() };
          this.cachedHealth = entry;
          return entry;
        })
        .finally(() => {
          this.inFlightProbe = null;
        });
    }

    const entry = await this.inFlightProbe;
    return this.formatValhallaHealth(entry, false);
  }

  public async getReadiness(): Promise<AccessibilityReadinessSnapshot> {
    const valhalla = await this.getValhallaHealth();
    const recentCount = this.getRecentTimeoutCount();
    const degraded = recentCount >= this.degradedTimeoutThreshold;

    const amenityCatalog: AmenityCatalogReadiness = {
      healthy: !this.catalogConfigError,
      version: this.amenityCatalog.getVersion(),
      refreshedAt: this.amenityCatalog.getRefreshedAt(),
      size: this.amenityCatalog.getSize(),
      ...(this.catalogConfigError ? { reason: this.catalogConfigError } : {}),
    };

    const valhallaReady = !valhalla.configured || valhalla.healthy === true;
    const ready = valhallaReady && amenityCatalog.healthy;
    const status: AccessibilityReadinessSnapshot['status'] = !ready
      ? 'unhealthy'
      : degraded
        ? 'degraded'
        : 'ok';

    return {
      status,
      ready,
      degraded,
      valhalla,
      amenityCatalog,
      timeouts: {
        recentCount,
        windowMs: this.timeoutWindowMs,
        threshold: this.degradedTimeoutThreshold,
      },
    };
  }

  private pruneExpiredTimeouts(nowMs: number): void {
    const cutoff = nowMs - this.timeoutWindowMs;
    while (this.timeoutTimestamps.length > 0 && this.timeoutTimestamps[0] < cutoff) {
      this.timeoutTimestamps.shift();
    }
  }

  private formatValhallaHealth(entry: CacheEntry, cached: boolean): CachedValhallaHealth {
    return {
      configured: true,
      healthy: entry.status.healthy,
      cached,
      networkVersion: entry.status.networkVersion,
      engineVersion: entry.status.engineVersion,
      latencyMs: entry.status.latencyMs,
      checkedAt: new Date(entry.checkedAtMs).toISOString(),
      ...(entry.status.reason ? { reason: entry.status.reason } : {}),
    };
  }
}
