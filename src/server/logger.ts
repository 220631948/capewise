/**
 * ============================================================
 * FILE: src/server/logger.ts
 * PURPOSE:
 *   Server-side structured JSON logging entrypoint for CapeWise backend
 *   modules (`server.ts`, `src/server/*`, `src/db/*`). Delegates to the
 *   shared zero-dependency structured logger in `src/utils/structuredLogger.ts`.
 *
 * RESPONSIBILITIES:
 *   - Provide `createServerLogger(component, options)` for Express routes,
 *     proxy handlers, admin handlers, and database operations
 *   - Re-export structured logger types and sanitization helpers
 *
 * ARCHITECTURE ROLE:
 *   Server observability module under `src/server/` alongside `sentry.ts`.
 *
 * KEY ELEMENTS:
 *   - createServerLogger (exported)
 *   - LogLevel, StructuredLogRecord, StructuredLogger, StructuredLoggerOptions
 *
 * DEPENDENCIES:
 *   - ../utils/structuredLogger
 *
 * DATA FLOW:
 *   Input:
 *     Component name, static event message, and optional structured context
 *   Output:
 *     Single-line JSON log record written via console.*
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as the canonical backend structured logger entrypoint.
 *
 * AI AGENT NOTES:
 *   - Always pass a static event message as the first argument and place all
 *     request-derived or dynamic fields inside the `context` object.
 * ============================================================
 */

import {
  createStructuredLogger,
  sanitizeLogString,
  sanitizeLogValue,
  serializeLogRecord,
  type LogLevel,
  type StructuredLogger,
  type StructuredLoggerOptions,
  type StructuredLogRecord,
} from '../utils/structuredLogger';

export type {
  LogLevel,
  StructuredLogger,
  StructuredLoggerOptions,
  StructuredLogRecord,
};

export { sanitizeLogString, sanitizeLogValue, serializeLogRecord };

/**
 * Create a structured JSON logger for a backend server component.
 */
export function createServerLogger(
  component: string,
  options: StructuredLoggerOptions = {}
): StructuredLogger {
  return createStructuredLogger(component, options);
}
