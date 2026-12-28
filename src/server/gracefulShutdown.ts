/**
 * ============================================================
 * FILE: src/server/gracefulShutdown.ts
 * PURPOSE:
 *   Bounded graceful shutdown coordinator for the Express HTTP server.
 *   Flips readiness state to shutting down, drains active SSE streams,
 *   and enforces a fixed close timeout before calling closeAllConnections()
 *   so Sentry flush always runs within the platform termination budget.
 *
 * RESPONSIBILITIES:
 *   - Flip server readiness flag immediately upon SIGTERM/SIGINT
 *   - Invoke registered SSE stream drain hook safely
 *   - Race http.Server.close() against a bounded timeout and force-close
 *     lingering sockets via closeAllConnections() if the drain window expires
 *
 * ARCHITECTURE ROLE:
 *   Wired into server.ts's registerServerProcessErrorHandlers({ onShutdown }).
 *   Extracted for deterministic automated shutdown testing with open SSE streams.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_SHUTDOWN_TIMEOUT_MS
 *   - GracefulShutdownDeps
 *   - createGracefulShutdownHandler
 *
 * DEPENDENCIES:
 *   - node:http (Server type)
 *
 * DATA FLOW:
 *   Input: NodeJS.Signals ('SIGTERM' | 'SIGINT')
 *   Output: Promise<void> resolving within timeoutMs so Sentry flush can execute
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial implementation for bounded SSE shutdown before Sentry flush.
 *
 * AI AGENT NOTES:
 *   - Keep DEFAULT_SHUTDOWN_TIMEOUT_MS well inside platform termination windows
 *     so flushServerSentry (2000ms timeout) always has budget to complete.
 * ============================================================
 */

import type http from 'node:http';

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5000;

export interface GracefulShutdownDeps {
  getServer: () => http.Server | null;
  markShuttingDown: () => void;
  drainStreams?: () => void | number | Promise<void | number>;
  timeoutMs?: number;
  logger?: Pick<Console, 'log' | 'warn'>;
}

export function createGracefulShutdownHandler(
  deps: GracefulShutdownDeps
): (signal: NodeJS.Signals) => Promise<void> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const logger = deps.logger ?? console;

  return async (signal: NodeJS.Signals): Promise<void> => {
    logger.log(`[SERVER] Received ${signal}, shutting down gracefully...`);
    deps.markShuttingDown();

    try {
      await deps.drainStreams?.();
    } catch (err) {
      logger.warn('[SERVER] Error draining active streams during shutdown:', err);
    }

    const server = deps.getServer();
    if (!server) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(() => {
        logger.warn(
          `[SERVER] Graceful shutdown timed out after ${timeoutMs}ms; forcing open connections closed.`
        );
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
        finish();
      }, timeoutMs);

      if (typeof timer.unref === 'function') {
        timer.unref();
      }

      server.close(() => {
        finish();
      });
    });
  };
}
