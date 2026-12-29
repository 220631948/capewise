/**
 * ============================================================
 * FILE: src/services/ops/OperationalAlertService.ts
 * PURPOSE:
 *   Structured operational alerting service for silent failure conditions
 *   such as failed prior-mandate cancellations and commercial recovery email
 *   fallbacks. Emits structured error logs, non-blocking audit log entries,
 *   and optional webhook alerts with bounded timeouts.
 *
 * RESPONSIBILITIES:
 *   - Emit sanitized structured error logs for operational failures
 *   - Write audit log events via AuditLogService without disrupting caller HTTP contracts
 *   - POST sanitized alert payloads to OPS_ALERT_WEBHOOK_URL with AbortSignal.timeout(10000)
 *   - Strip sensitive token/URL fields before logging or transmitting alert payloads
 *
 * ARCHITECTURE ROLE:
 *   Server-side operational telemetry helper invoked by billing webhook and
 *   commercial recovery routes in server.ts.
 *
 * KEY ELEMENTS:
 *   - OperationalAlertEvent, OperationalAlertResult
 *   - OperationalAlertService
 *
 * DEPENDENCIES:
 *   - ../audit/AuditLogService.ts (AuditLogService)
 *
 * DATA FLOW:
 *   Input: Operational failure event metadata
 *   Output: Structured error log + audit log record + optional alert webhook HTTP POST
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for billing reconciliation and recovery email alerting.
 * ============================================================
 */

import type { AuditLogService } from '../audit/AuditLogService.ts';

export const DEFAULT_OPS_ALERT_TIMEOUT_MS = 10_000;

const SENSITIVE_FIELD_RE = /(?:token|downloadurl|secret|password|authorization|apikey|credential)/i;

export interface OperationalAlertEvent {
  alertType:
    | 'billing.prior_mandate_cancel_failed'
    | 'commercial.recovery_email_failed';
  severity: 'error' | 'warning';
  summary: string;
  tenantId?: string | null;
  resourceType: string;
  resourceId: string;
  auditAction: string;
  rawIp?: string | null;
  metadata?: Record<string, unknown>;
}

export interface OperationalAlertResult {
  logged: boolean;
  auditLogged: boolean;
  webhookDispatched: boolean;
  webhookError: string | null;
}

export interface OperationalAlertServiceDeps {
  getAuditLogService?: () => AuditLogService;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
  timeoutMs?: number;
}

function sanitizeString(value: string): string {
  return value
    .replace(/([?&]token=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

export function sanitizeAlertMetadata(
  input: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!input) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_FIELD_RE.test(key)) {
      continue;
    }
    if (typeof val === 'string') {
      clean[key] = sanitizeString(val);
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      clean[key] = val;
    } else if (val !== undefined) {
      clean[key] = sanitizeString(String(val));
    }
  }
  return clean;
}

export class OperationalAlertService {
  private readonly getAuditLogService?: () => AuditLogService;
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;
  private readonly timeoutMs: number;

  constructor(deps: OperationalAlertServiceDeps = {}) {
    this.getAuditLogService = deps.getAuditLogService;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
    this.timeoutMs =
      typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
        ? deps.timeoutMs
        : DEFAULT_OPS_ALERT_TIMEOUT_MS;
  }

  public async emit(event: OperationalAlertEvent): Promise<OperationalAlertResult> {
    const timestamp = new Date().toISOString();
    const safeMetadata = sanitizeAlertMetadata(event.metadata);
    const safeResourceId = sanitizeString(event.resourceId);
    const safeTenantId = event.tenantId ? sanitizeString(event.tenantId) : null;
    const safeSummary = sanitizeString(event.summary);

    const payload = {
      alertType: event.alertType,
      severity: event.severity,
      summary: safeSummary,
      tenantId: safeTenantId,
      resourceType: event.resourceType,
      resourceId: safeResourceId,
      metadata: safeMetadata,
      timestamp,
    };

    // 1. Always emit a structured error log
    this.logger.error('[OPS_ALERT]', JSON.stringify(payload));

    // 2. Write an audit log event (non-blocking if AuditLogService or salt is unavailable)
    let auditLogged = false;
    if (this.getAuditLogService) {
      try {
        const auditService = this.getAuditLogService();
        await auditService.logEvent(
          {
            tenantId: safeTenantId ?? 'platform',
            action: event.auditAction,
            outcome: 'error',
            actor: {
              uid: 'system',
              role: 'system',
              rawIp: event.rawIp ?? null,
            },
            resourceType: event.resourceType,
            resourceId: safeResourceId,
            metadata: {
              alertType: event.alertType,
              summary: safeSummary,
              ...safeMetadata,
            },
            timestamp,
          },
          { strict: false }
        );
        auditLogged = true;
      } catch (auditErr: unknown) {
        const msg = auditErr instanceof Error ? sanitizeString(auditErr.message) : sanitizeString(String(auditErr));
        this.logger.warn(`[OPS_ALERT] Failed to record audit event for ${event.alertType}: ${msg}`);
      }
    }

    // 3. Optionally dispatch to OPS_ALERT_WEBHOOK_URL with bounded timeout
    const webhookUrl = (
      this.env.OPS_ALERT_WEBHOOK_URL ||
      this.env.ALERT_WEBHOOK_URL ||
      ''
    ).trim();

    let webhookDispatched = false;
    let webhookError: string | null = null;

    if (webhookUrl) {
      try {
        const response = await this.fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (response.ok) {
          webhookDispatched = true;
        } else {
          webhookError = `Alert webhook returned HTTP ${response.status}`;
          this.logger.error(
            `[OPS_ALERT] Webhook delivery failed for ${event.alertType}: HTTP ${response.status}`
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? sanitizeString(err.message) : sanitizeString(String(err));
        webhookError = msg;
        this.logger.error(`[OPS_ALERT] Webhook delivery threw for ${event.alertType}: ${msg}`);
      }
    }

    return {
      logged: true,
      auditLogged,
      webhookDispatched,
      webhookError,
    };
  }
}
