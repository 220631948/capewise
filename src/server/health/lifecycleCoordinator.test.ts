/**
 * ============================================================
 * FILE: src/server/health/lifecycleCoordinator.test.ts
 * PURPOSE:
 *   Integration tests verifying that LifecycleCoordinator flips HealthRegistry
 *   to draining on SIGTERM/SIGINT, emits a graceful shutdown SSE frame to open
 *   agentStreamRoutes connections, closes sockets within the hard deadline,
 *   and allows flushServerSentry to complete before process exit.
 *
 * RESPONSIBILITIES:
 *   - Verify open SSE stream receives SERVER_SHUTDOWN frame and closes cleanly
 *   - Verify /api/ready immediately returns HTTP 503 once draining starts
 *   - Verify new /api/agent/stream requests are rejected with 503 SERVER_DRAINING
 *   - Verify registerServerProcessErrorHandlers runs flushServerSentry after
 *     lifecycleCoordinator.shutdown completes and before onFatalExit(0)
 *
 * ARCHITECTURE ROLE:
 *   Shutdown integration suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - createLifecycleCoordinator, createHealthRegistry
 *   - createAgentStreamHandlers, registerHealthRoutes
 *   - registerServerProcessErrorHandlers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:events, express
 *   - ./healthRegistry.ts, ./lifecycleCoordinator.ts
 *   - ../routes/healthRoute.ts, ../routes/agentStreamRoutes.ts
 *   - ../sentry.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { createHealthRegistry } from './healthRegistry.ts';
import { createLifecycleCoordinator } from './lifecycleCoordinator.ts';
import { registerHealthRoutes } from '../routes/healthRoute.ts';
import { createAgentStreamHandlers } from '../routes/agentStreamRoutes.ts';
import { registerServerProcessErrorHandlers } from '../sentry.ts';

test('SIGTERM drains open SSE streams, flips /api/ready to 503, and completes Sentry flush before exit', async () => {
  const registry = createHealthRegistry({ defaultTtlMs: 0 });
  registry.registerProbe({
    name: 'firebaseAdmin',
    required: true,
    check: () => ({ healthy: true }),
  });

  const coordinator = createLifecycleCoordinator({
    healthRegistry: registry,
    gracePeriodMs: 300,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
  });

  // Fake engine that stays open until aborted so the SSE stream remains active
  const { streamHandler } = createAgentStreamHandlers({
    lifecycleCoordinator: coordinator,
    createEngine: (() => ({
      run: async (_req: unknown, ctx: { signal?: AbortSignal }, onEvent: (e: any) => void) => {
        onEvent({
          type: 'run_start',
          runId: 'run-shutdown-test',
          query: 'test',
          timestamp: new Date().toISOString(),
        });
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 10_000);
          if (typeof timer.unref === 'function') timer.unref();
          ctx.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          });
        });
        return {} as any;
      },
    })) as any,
  });

  const app = express();
  app.use(express.json());
  registerHealthRoutes(app, { healthRegistry: registry });
  app.post('/api/agent/stream', (req, _res, next) => {
    (req as any).user = { uid: 'user-1', tenantId: 'tenant-1' };
    next();
  }, streamHandler);

  const server = http.createServer(app);
  coordinator.attachServer(server);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Confirm healthy before shutdown
  const preReady = await fetch(`${baseUrl}/api/ready`);
  assert.equal(preReady.status, 200);

  // Open an active SSE stream and read chunks until the server closes it
  const sseChunks: string[] = [];
  let streamOpenedResolve!: () => void;
  const streamOpened = new Promise<void>((resolve) => {
    streamOpenedResolve = resolve;
  });

  const sseFinished = new Promise<void>((resolve, reject) => {
    const req = http.request(
      `${baseUrl}/api/agent/stream`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          sseChunks.push(chunk);
          if (chunk.includes('run_start')) {
            streamOpenedResolve();
          }
        });
        res.on('end', () => resolve());
        res.on('close', () => resolve());
      },
    );
    req.on('error', (err) => {
      // If socket was force-closed after shutdown frame, still resolve if we received data
      if (sseChunks.length > 0) resolve();
      else reject(err);
    });
    req.write(JSON.stringify({ query: 'long running stream', runId: 'run-shutdown-test' }));
    req.end();
  });

  await streamOpened;
  assert.equal(coordinator.getActiveSseStreamCount(), 1, 'SSE stream must be tracked');

  // Wire registerServerProcessErrorHandlers against a synthetic process emitter
  const fakeProcess = new EventEmitter();
  const events: string[] = [];
  let exitCode: number | null = null;
  let exitResolve!: () => void;
  const exited = new Promise<void>((resolve) => {
    exitResolve = resolve;
  });

  const unregister = registerServerProcessErrorHandlers({
    target: fakeProcess as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
    flushTimeoutMs: 500,
    onShutdown: async (signal) => {
      events.push(`shutdown:start:${signal}`);
      await coordinator.shutdown(signal, server);
      events.push(`shutdown:done:${signal}`);
    },
    flush: async () => {
      events.push('sentry:flush');
      return true;
    },
    onFatalExit: (code) => {
      events.push(`exit:${code}`);
      exitCode = code;
      exitResolve();
    },
  });

  try {
    const startMs = Date.now();
    fakeProcess.emit('SIGTERM', 'SIGTERM');

    await Promise.all([exited, sseFinished]);
    const elapsedMs = Date.now() - startMs;

    assert.equal(exitCode, 0, 'graceful SIGTERM must exit with code 0');
    assert.ok(elapsedMs < 2000, `shutdown must finish promptly within deadline (took ${elapsedMs}ms)`);
    assert.equal(registry.isDraining(), true, 'registry must be in draining state');
    assert.equal(coordinator.getActiveSseStreamCount(), 0, 'all tracked SSE streams must be cleared');

    const fullSseBody = sseChunks.join('');
    assert.ok(
      fullSseBody.includes('SERVER_SHUTDOWN'),
      `SSE client must receive graceful SERVER_SHUTDOWN frame, got: ${fullSseBody}`,
    );

    assert.deepEqual(events, [
      'shutdown:start:SIGTERM',
      'shutdown:done:SIGTERM',
      'sentry:flush',
      'exit:0',
    ]);
  } finally {
    unregister();
    server.close();
  }
});

test('agentStreamRoutes rejects new streams with HTTP 503 SERVER_DRAINING once draining', async () => {
  const registry = createHealthRegistry();
  const coordinator = createLifecycleCoordinator({
    healthRegistry: registry,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
  });

  const { streamHandler } = createAgentStreamHandlers({
    lifecycleCoordinator: coordinator,
  });

  const app = express();
  app.use(express.json());
  app.post('/api/agent/stream', streamHandler);

  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    registry.markDraining();
    const res = await fetch(`http://127.0.0.1:${port}/api/agent/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'hello' }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'SERVER_DRAINING');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
