/**
 * ============================================================
 * FILE: src/server/routes/adminSourceHealthRoute.test.ts
 * PURPOSE:
 *   Unit tests for GET /api/admin/source-health (createAdminSourceHealthHandler)
 *   and server.ts wiring for /api/admin/source-health and POST /api/recompute-tiles.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  createAdminSourceHealthHandler,
  type SourceHealthPayload,
  type SourceProbeDefinition,
} from './adminSourceHealthRoute.ts';

function invokeHandler(
  handler: ReturnType<typeof createAdminSourceHealthHandler>
): Promise<{ status: number; body: SourceHealthPayload }> {
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const req = {} as Request;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: SourceHealthPayload) {
        resolve({ status: statusCode, body: payload });
        return this;
      },
    } as unknown as Response;

    Promise.resolve(handler(req, res, (err?: unknown) => reject(err))).catch(reject);
  });
}

describe('adminSourceHealthRoute (GET /api/admin/source-health)', () => {
  it('reports healthy, degraded, failed, and unprobed states honestly from live fetch responses', async () => {
    const probes: SourceProbeDefinition[] = [
      { id: 'fast_ok', name: 'Fast Live', type: 'live', probeUrl: 'https://example.test/fast' },
      { id: 'slow_ok', name: 'Slow Live', type: 'live', probeUrl: 'https://example.test/slow' },
      { id: 'http_err', name: 'HTTP 503', type: 'live', probeUrl: 'https://example.test/err' },
      { id: 'net_err', name: 'Network Fail', type: 'live', probeUrl: 'https://example.test/net' },
      { id: 'pending_meta', name: 'Pending Feed', type: 'metadata-only', pendingReason: 'Integration pending — not probed.' },
    ];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/fast')) {
        return new Response('ok', { status: 200 });
      }
      if (url.endsWith('/slow')) {
        await new Promise((r) => setTimeout(r, 120));
        return new Response('slow', { status: 200 });
      }
      if (url.endsWith('/err')) {
        return new Response('down', { status: 503 });
      }
      throw new Error('ECONNREFUSED');
    };

    const handler = createAdminSourceHealthHandler({
      fetchImpl: mockFetch,
      probes,
      degradedThresholdMs: 80,
    });

    const { status, body } = await invokeHandler(handler);
    assert.equal(status, 200);
    assert.equal(body.sources.length, 5);

    const byId = Object.fromEntries(body.sources.map((s) => [s.id, s]));
    assert.equal(byId.fast_ok.status, 'healthy');
    assert.equal(byId.fast_ok.httpStatus, 200);
    assert.equal(byId.slow_ok.status, 'degraded');
    assert.equal(byId.http_err.status, 'failed');
    assert.equal(byId.http_err.httpStatus, 503);
    assert.equal(byId.net_err.status, 'failed');
    assert.ok(byId.net_err.message.includes('ECONNREFUSED'));
    assert.equal(byId.pending_meta.status, 'unprobed');
    assert.equal(byId.pending_meta.lastValidation, null);
  });

  it('registers /api/admin/source-health and /api/recompute-tiles with adminRequireRole and HTTP 501 in server.ts', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /app\.get\(\s*'\/api\/admin\/source-health',\s*adminRequireRole\(\['tenant_admin', 'super_admin'\]\)/,
      'GET /api/admin/source-health must be guarded by adminRequireRole'
    );
    const recomputeIdx = serverSrc.indexOf("app.post('/api/recompute-tiles'");
    assert.ok(recomputeIdx !== -1, 'POST /api/recompute-tiles must exist in server.ts');
    const recomputeBlock = serverSrc.slice(recomputeIdx, recomputeIdx + 1200);
    assert.ok(
      recomputeBlock.includes("adminRequireRole(['tenant_admin', 'super_admin'])"),
      'POST /api/recompute-tiles must enforce adminRequireRole'
    );
    assert.ok(
      recomputeBlock.includes('res.status(501)'),
      'POST /api/recompute-tiles must return HTTP 501 Not Implemented'
    );
    assert.ok(
      !recomputeBlock.includes('setTimeout'),
      'POST /api/recompute-tiles must not simulate tile recomputation via setTimeout'
    );
  });
});
