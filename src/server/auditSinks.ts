/**
 * ============================================================
 * FILE: src/server/auditSinks.ts
 * PURPOSE:
 *   Server-side external audit sink factory and @sentry/node security
 *   alert sink adapter. Composes configured SIEM webhook and Sentry
 *   alerting sinks behind ResilientAuditSink (bounded retry, strict
 *   timeout, circuit breaker) so downstream outages never block HTTP
 *   responses or suppress Firestore audit writes.
 *
 * RESPONSIBILITIES:
 *   - Forward high-severity security audit events to @sentry/node with
 *     POPIA-redacted metadata and correlation IDs
 *   - Build the configured secondary AuditEventSink from validated boot config
 *
 * ARCHITECTURE ROLE:
 *   Server-only adapter connecting AuditLogService to @sentry/node and
 *   SIEM webhooks. Imported by server.ts.
 *
 * KEY ELEMENTS:
 *   - SentryAuditSink, SentryAuditSinkOptions
 *   - createConfiguredAuditSink
 *
 * DEPENDENCIES:
 *   - @sentry/node
 *   - ../services/audit/AuditLogService.ts (AuditLogEntry, redactAuditMetadata)
 *   - ../services/audit/AuditEventSink.ts (AuditEventSink, WebhookAuditSink,
 *     ResilientAuditSink, CompositeAuditSink)
 *   - ./auditBootConfig.ts (AuditBootConfig)
 *   - ./logger.ts (serverLogger)
 *
 * DATA FLOW:
 *   Input: Redacted AuditLogEntry from AuditLogService
 *   Output: Asynchronous SIEM webhook POST and/or @sentry/node security alert
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created server-side SIEM webhook & Sentry security alert sinks.
 * ============================================================
 */

import * as Sentry from '@sentry/node';
import {
  redactAuditMetadata,
  type AuditLogEntry,
} from '../services/audit/AuditLogService.ts';
import {
  CompositeAuditSink,
  ResilientAuditSink,
  WebhookAuditSink,
  type AuditEventSink,
} from '../services/audit/AuditEventSink.ts';
import type { AuditBootConfig } from './auditBootConfig.ts';
import { serverLogger } from './logger.ts';

const HIGH_SEVERITY_ACTIONS = new Set<string>([
  'auth.rejected',
  'role.change',
  'auth.impersonate_start',
  'dossier.seal',
  'dossier.export',
]);

export interface SentryAuditSinkOptions {
  /** Override Sentry captureMessage for deterministic unit tests. */
  captureMessage?: (
    message: string,
    context: {
      level: 'warning' | 'error' | 'info';
      tags: Record<string, string>;
      extra: Record<string, unknown>;
    }
  ) => void;
  /** Actions eligible for Sentry security alerts. Defaults to high-severity security actions. */
  alertActions?: ReadonlySet<string>;
}

/**
 * Forwards high-severity or denied/errored audit events to @sentry/node as
 * structured security alerts with redacted metadata.
 */
export class SentryAuditSink implements AuditEventSink {
  readonly name = 'sentry-security-alerts';
  private readonly captureMessage: NonNullable<SentryAuditSinkOptions['captureMessage']>;
  private readonly alertActions: ReadonlySet<string>;

  constructor(options: SentryAuditSinkOptions = {}) {
    this.alertActions = options.alertActions ?? HIGH_SEVERITY_ACTIONS;
    this.captureMessage =
      options.captureMessage ??
      ((message, context) => {
        Sentry.withScope((scope) => {
          scope.setLevel(context.level);
          for (const [k, v] of Object.entries(context.tags)) {
            scope.setTag(k, v);
          }
          scope.setExtras(context.extra);
          Sentry.captureMessage(message, context.level);
        });
      });
  }

  async send(entry: AuditLogEntry): Promise<void> {
    if (entry.outcome === 'success' && !this.alertActions.has(entry.action)) {
      return;
    }

    const level: 'warning' | 'error' | 'info' =
      entry.outcome === 'error'
        ? 'error'
        : entry.outcome === 'denied' || entry.action === 'auth.rejected' || entry.action === 'role.change'
          ? 'warning'
          : 'info';

    const tags: Record<string, string> = {
      audit_action: entry.action,
      audit_outcome: entry.outcome,
      audit_scope: entry.scope,
      tenant_id: entry.tenantId,
      ...(entry.correlationId ? { correlation_id: entry.correlationId } : {}),
    };

    const extra = redactAuditMetadata({
      entryId: entry.id,
      actorUid: entry.actor.uid,
      actorRole: entry.actor.role,
      actorIpHash: entry.actor.ipHash,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      timestamp: entry.timestamp,
      metadata: entry.metadata,
    }) as Record<string, unknown>;

    this.captureMessage(`[SECURITY_AUDIT] ${entry.action} (${entry.outcome})`, {
      level,
      tags,
      extra,
    });
  }
}

/**
 * Build the configured secondary AuditEventSink wrapped with bounded retries,
 * strict timeouts, and a circuit breaker. Returns undefined when no external
 * sink is configured.
 */
export function createConfiguredAuditSink(
  config: AuditBootConfig,
  overrides: {
    fetchImpl?: typeof fetch;
    captureMessage?: SentryAuditSinkOptions['captureMessage'];
  } = {}
): AuditEventSink | undefined {
  const sinks: AuditEventSink[] = [];

  if (config.siemWebhook) {
    const webhookSink = new WebhookAuditSink({
      url: config.siemWebhook.url,
      authToken: config.siemWebhook.authToken,
      apiKeyHeader: config.siemWebhook.apiKeyHeader,
      apiKey: config.siemWebhook.apiKey,
      timeoutMs: config.siemWebhook.timeoutMs,
      fetchImpl: overrides.fetchImpl,
    });

    sinks.push(
      new ResilientAuditSink(webhookSink, {
        timeoutMs: config.siemWebhook.timeoutMs,
        maxRetries: config.siemWebhook.maxRetries,
        failureThreshold: config.siemWebhook.circuitBreakerThreshold,
        resetTimeoutMs: config.siemWebhook.circuitBreakerResetMs,
        logger: serverLogger,
      })
    );
  }

  if (config.sentryAlertsEnabled) {
    const sentrySink = new SentryAuditSink({
      captureMessage: overrides.captureMessage,
    });
    sinks.push(
      new ResilientAuditSink(sentrySink, {
        timeoutMs: 2000,
        maxRetries: 0,
        failureThreshold: 5,
        resetTimeoutMs: 60_000,
        logger: serverLogger,
      })
    );
  }

  if (sinks.length === 0) {
    return undefined;
  }
  return sinks.length === 1 ? sinks[0] : new CompositeAuditSink(sinks);
}
