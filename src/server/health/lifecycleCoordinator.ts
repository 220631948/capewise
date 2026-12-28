/**
 * ============================================================
 * FILE: src/server/health/lifecycleCoordinator.ts
 * PURPOSE:
 *   Coordinates graceful server shutdown across the HealthRegistry, active
 *   SSE streams (e.g. POST /api/agent/stream), and the Node.js HTTP server
 *   so SIGTERM/SIGINT exits never hang before Sentry flushes.
 *
 * RESPONSIBILITIES:
 *   - Track open SSE stream handles and provide clean unregister callbacks
 *   - Track open HTTP sockets on the attached http.Server
 *   - Flip the HealthRegistry to draining immediately when shutdown starts
 *   - Emit graceful shutdown frames to all active SSE streams and close them
 *   - Enforce a hard socket-close grace deadline before resolving shutdown
 *     so flushServerSentry always runs within the container stop budget
 *
 * ARCHITECTURE ROLE:
 *   Shared lifecycle coordinator wired into server.ts (registerServerProcessErrorHandlers)
 *   and src/server/routes/agentStreamRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - LifecycleCoordinator, createLifecycleCoordinator
 *   - TrackedSseStream interface
 *
 * DEPENDENCIES:
 *   - node:http (Server type), node:net (Socket type)
 *   - ./healthRegistry.ts (HealthRegistry)
 *
 * DATA FLOW:
 *   Input: Tracked SSE streams, attached http.Server, OS shutdown signal
 *   Output: Bounded shutdown Promise resolving after streams and sockets close
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial lifecycle coordinator implementation.
 *
 * AI AGENT NOTES:
 *   - Keep shutdown idempotent so repeated SIGTERM/SIGINT signals share one
 *     in-flight shutdown promise.
 *   - Always clear and unref deadline timers so tests and CLI runs exit cleanly.
 * ============================================================
 */

import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import type { HealthRegistry } from './healthRegistry.ts';

export const DEFAULT_SHUTDOWN_GRACE_PERIOD_MS = 5_000;

export interface TrackedSseStream {
  /** Send a final shutdown SSE frame to the connected client. */
  sendShutdownFrame: (signal: string) => void;
  /** End the SSE response and clean up keep-alive intervals. */
  close: () => void;
}

export interface LifecycleCoordinatorOptions {
  healthRegistry?: HealthRegistry;
  gracePeriodMs?: number;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export class LifecycleCoordinator {
  private readonly healthRegistry?: HealthRegistry;
  private readonly gracePeriodMs: number;
  private readonly logger: Pick<Console, 'log' | 'warn' | 'error'>;
  private readonly sseStreams = new Set<TrackedSseStream>();
  private readonly openSockets = new Set<Socket>();
  private attachedServer: Server | null = null;
  private draining = false;
  private shutdownPromise: Promise<void> | null = null;

  constructor(options: LifecycleCoordinatorOptions = {}) {
    this.healthRegistry = options.healthRegistry;
    this.gracePeriodMs = options.gracePeriodMs ?? DEFAULT_SHUTDOWN_GRACE_PERIOD_MS;
    this.logger = options.logger ?? console;
  }

  public isDraining(): boolean {
    return this.draining || Boolean(this.healthRegistry?.isDraining());
  }

  public getActiveSseStreamCount(): number {
    return this.sseStreams.size;
  }

  public getOpenSocketCount(): number {
    return this.openSockets.size;
  }

  public attachServer(server: Server): void {
    this.attachedServer = server;
    server.on('connection', (socket: Socket) => {
      this.openSockets.add(socket);
      socket.once('close', () => {
        this.openSockets.delete(socket);
      });
    });
  }

  public trackSseStream(stream: TrackedSseStream): () => void {
    this.sseStreams.add(stream);
    return () => {
      this.sseStreams.delete(stream);
    };
  }

  public shutdown(signal: string, server?: Server | null): Promise<void> {
    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }

    this.shutdownPromise = this.runShutdown(signal, server ?? this.attachedServer);
    return this.shutdownPromise;
  }

  private async runShutdown(signal: string, server: Server | null): Promise<void> {
    this.draining = true;
    this.healthRegistry?.markDraining();

    this.logger.log(
      `[LIFECYCLE] Received ${signal}; entering draining state (active SSE streams: ${this.sseStreams.size})`,
    );

    // 1. Emit graceful shutdown frame and close all active SSE streams.
    const activeStreams = Array.from(this.sseStreams);
    this.sseStreams.clear();
    for (const stream of activeStreams) {
      try {
        stream.sendShutdownFrame(signal);
      } catch {
        // Ignore broken pipe / already-closed client socket.
      }
      try {
        stream.close();
      } catch {
        // Ignore already-ended response.
      }
    }

    if (!server) {
      return;
    }

    // 2. Stop accepting new connections and close idle keep-alive sockets.
    const closePromise = new Promise<void>((resolve) => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
    });

    if (typeof (server as Server & { closeIdleConnections?: () => void }).closeIdleConnections === 'function') {
      try {
        (server as Server & { closeIdleConnections: () => void }).closeIdleConnections();
      } catch {
        // Best-effort idle socket cleanup.
      }
    }

    // 3. Enforce a hard socket-close deadline so Sentry flush is never starved.
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    const deadlinePromise = new Promise<void>((resolve) => {
      deadlineTimer = setTimeout(() => {
        timedOut = true;
        this.logger.warn(
          `[LIFECYCLE] Shutdown grace period (${this.gracePeriodMs}ms) expired; force-closing remaining connections.`,
        );
        if (typeof (server as Server & { closeAllConnections?: () => void }).closeAllConnections === 'function') {
          try {
            (server as Server & { closeAllConnections: () => void }).closeAllConnections();
          } catch {
            // Fall through to tracked socket destruction.
          }
        }
        for (const socket of Array.from(this.openSockets)) {
          try {
            socket.destroy();
          } catch {
            // Socket already destroyed.
          }
        }
        this.openSockets.clear();
        resolve();
      }, this.gracePeriodMs);
      if (typeof deadlineTimer.unref === 'function') {
        deadlineTimer.unref();
      }
    });

    try {
      await Promise.race([closePromise, deadlinePromise]);
      if (timedOut) {
        // Give the server close callback one tick after sockets are destroyed.
        await Promise.race([
          closePromise,
          new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 50);
            if (typeof t.unref === 'function') t.unref();
          }),
        ]);
      }
    } finally {
      if (deadlineTimer !== undefined) {
        clearTimeout(deadlineTimer);
      }
    }
  }
}

export function createLifecycleCoordinator(
  options: LifecycleCoordinatorOptions = {},
): LifecycleCoordinator {
  return new LifecycleCoordinator(options);
}
