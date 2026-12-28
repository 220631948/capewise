/**
 * ============================================================
 * FILE: packages/privacy-egress/src/auditLog.ts
 * PURPOSE:
 *   Redacted server-side audit logging helper for @capewise/privacy-egress.
 *   Emits structured telemetry when fail-closed allowlist projections strip
 *   unexpected or sensitive fields so engineering teams can detect upstream
 *   schema drift without ever logging field values or PII.
 *
 * RESPONSIBILITIES:
 *   - Emit AuditRedactionEvent with surface, schema, stripped field paths,
 *     optional traceId, and ISO timestamp.
 *   - Guarantee that only field names (never field values) are logged.
 *   - Support injectable custom PrivacyAuditLogger callbacks for testing.
 *
 * ARCHITECTURE ROLE:
 *   Shared audit sink invoked by projectors.ts, llmGateway.ts, and
 *   mcpSerializer.ts whenever strippedFields is non-empty.
 *
 * KEY ELEMENTS:
 *   - setDefaultPrivacyAuditLogger(logger)
 *   - emitPrivacyAuditEvent(params, auditLogger?)
 *
 * DEPENDENCIES:
 *   - ./types.js (AuditRedactionEvent, PrivacyAuditLogger)
 *
 * DATA FLOW:
 *   Input:  { surface, schema, strippedFields, traceId? }
 *   Output: Structured redacted JSON line to console.warn (or injected logger)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial redacted audit emitter for allowlist drift detection.
 *   - 2026-12-28: Access console.warn via globalThis for hermetic ES2022 builds without @types/node.
 *
 * AI AGENT NOTES:
 *   - NEVER include raw values, payloads, user IDs, or PII in audit events.
 * ============================================================
 */

import type { AuditRedactionEvent, PrivacyAuditLogger } from './types.js';

let defaultAuditLogger: PrivacyAuditLogger | null = null;

/**
 * Overrides the process-wide default audit logger (useful for centralized
 * observability wiring or unit tests). Pass null to restore console.warn.
 */
export function setDefaultPrivacyAuditLogger(logger: PrivacyAuditLogger | null): void {
  defaultAuditLogger = logger;
}

/**
 * Emits a redacted audit log when allowlist projection strips unexpected fields.
 * Only field names/paths are recorded — values are never logged.
 */
export function emitPrivacyAuditEvent(
  params: {
    surface: string;
    schema: string;
    strippedFields: string[];
    traceId?: string;
  },
  auditLogger?: PrivacyAuditLogger
): void {
  if (!params.strippedFields || params.strippedFields.length === 0) {
    return;
  }

  const uniqueFields = Array.from(new Set(params.strippedFields)).sort();
  const event: AuditRedactionEvent = {
    event: 'privacy_egress_fields_stripped',
    surface: params.surface,
    schema: params.schema,
    strippedFields: uniqueFields,
    ...(params.traceId ? { traceId: params.traceId } : {}),
    timestamp: new Date().toISOString(),
  };

  const sink = auditLogger ?? defaultAuditLogger;
  if (sink) {
    sink(event);
    return;
  }

  const globalConsole = (
    globalThis as { console?: { warn?: (message?: unknown) => void } }
  ).console;
  if (globalConsole && typeof globalConsole.warn === 'function') {
    globalConsole.warn(JSON.stringify(event));
  }
}
