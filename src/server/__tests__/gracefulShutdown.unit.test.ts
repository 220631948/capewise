/**
 * ============================================================
 * FILE: src/server/__tests__/gracefulShutdown.unit.test.ts
 * PURPOSE:
 *   Automated shutdown tests verifying that createGracefulShutdownHandler
 *   flips readiness state, drains active SSE streams, enforces a bounded
 *   close timeout with closeAllConnections() when an open text/event-stream
 *   connection exists, and allows Sentry flush to complete before exit.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { describe, test } from 'node:test';
import express from 'express';
import { createGracefulShutdownHandler } from '../gracefulShutdown.ts';
import { registerServerProcessErrorHandlers } from '../sentry.ts';
import { registerHealthRoute } from '../routes/healthRoute.ts';

describe('createGracefulShutdownHandler', () => {
  test('resolves within configured timeout when an open text/event-stream connection exists and flushes Sentry before exit', async () => {
    const app = express();
    let shuttingDown = false;

    registerHealthRoute(app, {
      getAdminApp: () => ({ name: 'test-app', options: {} } as never),
      isShuttingDown: () => shuttingDown,
    });

    // Simulate an open SSE stream that never ends on its own
    app.get('/api/test-sse', (_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;

    // Confirm /api/ready is 200 before shutdown
    const readyBefore = await fetch(`http://127.0.0.1:${port}/api/ready`);
    assert.strictEqual(readyBefore.status, 200);

    // Open a lingering SSE connection
    const sseConnected = new Promise<http.ClientRequest>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}/api/test-sse`, (res) => {
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.headers['content-type'], 'text/event-stream');
        res.once('data', () => resolve(req));
      });
      req.on('error', reject);
    });
    const sseReq = await sseConnected;
    // Ignore socket close error once server forces connections closed
    sseReq.on('error', () => {});

    const events: string[] = [];
    const emitter = new EventEmitter();
    let drainedCalled = false;

    const onShutdown = createGracefulShutdownHandler({
      getServer: () => server,
      markShuttingDown: () => {
        shuttingDown = true;
        events.push('mark_shutting_down');
      },
      drainStreams: () => {
        drainedCalled = true;
        events.push('drain_streams');
      },
      timeoutMs: 120,
      logger: { log: () => {}, warn: () => {} },
    });

    let exitResolve!: (code: number) => void;
    const exitPromise = new Promise<number>((resolve) => {
      exitResolve = resolve;
    });

    const unregister = registerServerProcessErrorHandlers({
      target: emitter as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
      onShutdown: async (signal) => {
        events.push(`shutdown_start:${signal}`);
        await onShutdown(signal);
        events.push('shutdown_done');
      },
      flush: async () => {
        events.push('sentry_flush');
        return true;
      },
      onFatalExit: (code) => {
        events.push(`exit:${code}`);
        exitResolve(code);
      },
    });

    try {
      const start = Date.now();
      emitter.emit('SIGTERM', 'SIGTERM');
      const exitCode = await exitPromise;
      const elapsedMs = Date.now() - start;

      assert.strictEqual(exitCode, 0);
      assert.strictEqual(shuttingDown, true);
      assert.strictEqual(drainedCalled, true);
      assert.ok(elapsedMs < 2000, `Expected bounded shutdown within timeout, took ${elapsedMs}ms`);
      assert.deepStrictEqual(events, [
        'shutdown_start:SIGTERM',
        'mark_shutting_down',
        'drain_streams',
        'shutdown_done',
        'sentry_flush',
        'exit:0',
      ]);
    } finally {
      unregister();
      sseReq.destroy();
      server.closeAllConnections?.();
      server.close();
    }
  });

  test('drains tracked SSE streams immediately without waiting for timeout', async () => {
    const app = express();
    const activeResponses = new Set<http.ServerResponse>();

    app.get('/api/tracked-sse', (_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      activeResponses.add(res);
      res.once('close', () => activeResponses.delete(res));
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;

    const sseReq = await new Promise<http.ClientRequest>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}/api/tracked-sse`, (res) => {
        res.once('data', () => resolve(req));
      });
      req.on('error', reject);
    });
    sseReq.on('error', () => {});

    const onShutdown = createGracefulShutdownHandler({
      getServer: () => server,
      markShuttingDown: () => {},
      drainStreams: () => {
        for (const res of activeResponses) {
          res.end();
        }
        activeResponses.clear();
      },
      timeoutMs: 3000,
      logger: { log: () => {}, warn: () => {} },
    });

    const start = Date.now();
    await onShutdown('SIGINT');
    const elapsedMs = Date.now() - start;

    sseReq.destroy();
    assert.ok(
      elapsedMs < 1500,
      `Expected fast shutdown after draining SSE streams, took ${elapsedMs}ms`
    );
  });
});
