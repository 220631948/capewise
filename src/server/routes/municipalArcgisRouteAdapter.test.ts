/**
 * ============================================================
 * FILE: src/server/routes/municipalArcgisRouteAdapter.test.ts
 * PURPOSE:
 *   Unit tests for the shared Express municipal ArcGIS route adapter
 *   (municipalArcgisRouteAdapter.ts), covering 401, 400, 502, 504, 500,
 *   and 200 response paths plus GET router registration.
 *
 * RESPONSIBILITIES:
 *   - Verify inline 401 UNAUTHENTICATED guard runs before parseQuery/execute.
 *   - Verify 400 domain input error mapping, 502/504 UPSTREAM_UNAVAILABLE
 *     mapping, 500 unexpected error fallback, and 200 `{ data }` envelope.
 *   - Verify createMunicipalArcgisRouter wires the GET path with auth middleware.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite covering src/server/routes/municipalArcgisRouteAdapter.ts.
 *
 * KEY ELEMENTS:
 *   - handleMunicipalArcgisRequest() test cases
 *   - createMunicipalArcgisRouter() test case
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express
 *   - ./municipalArcgisRouteAdapter.ts
 *
 * DATA FLOW:
 *   Input:  Mocked Express req/res and MunicipalArcgisRequestConfig
 *   Output: Assertions over status codes and JSON response bodies
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside municipalArcgisRouteAdapter.ts extraction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createMunicipalArcgisRouter,
  handleMunicipalArcgisRequest,
} from './municipalArcgisRouteAdapter.ts';

class SampleInputError extends Error {
  public readonly code = 'INVALID_SAMPLE_QUERY' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'SampleInputError';
  }
}

function makeMockRes() {
  const out = {
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
  };
  const res = {
    status(code: number) {
      out.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      out.body = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      out.headers[name.toLowerCase()] = value;
      return this;
    },
  };
  return { out, res: res as unknown as Response };
}

describe('handleMunicipalArcgisRequest', () => {
  it('returns 401 UNAUTHENTICATED when neither req.auth nor req.user is present', async () => {
    const { out, res } = makeMockRes();
    let parseCalled = false;
    let executeCalled = false;

    await handleMunicipalArcgisRequest({ query: {} } as unknown as Request, res, {
      parseQuery: () => {
        parseCalled = true;
        return {};
      },
      execute: async () => {
        executeCalled = true;
        return { evidenceTier: 'TIER_1' };
      },
      isInputError: (err): err is SampleInputError => err instanceof SampleInputError,
      upstreamUnavailableMessage: 'Register unavailable.',
      unexpectedErrorCode: 'SAMPLE_ERROR',
      unexpectedErrorMessage: 'Unexpected failure.',
    });

    assert.equal(out.statusCode, 401);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(out.body, {
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
    assert.equal(parseCalled, false);
    assert.equal(executeCalled, false);
  });

  it('returns 200 { data } when authenticated via req.auth or req.user', async () => {
    const { out, res } = makeMockRes();
    const expectedResult = { evidenceTier: 'TIER_1_OFFICIAL_REGISTER', count: 3 };

    await handleMunicipalArcgisRequest(
      { user: { uid: 'legacy-user' }, query: { lng: '18.42' } } as unknown as Request,
      res,
      {
        parseQuery: (req) => ({ lng: String(req.query?.lng ?? '') }),
        execute: async (query) => {
          assert.equal(query.lng, '18.42');
          return expectedResult;
        },
        isInputError: (err): err is SampleInputError => err instanceof SampleInputError,
        upstreamUnavailableMessage: 'Register unavailable.',
        unexpectedErrorCode: 'SAMPLE_ERROR',
        unexpectedErrorMessage: 'Unexpected failure.',
      },
    );

    assert.equal(out.statusCode, 200);
    assert.deepEqual(out.body, { data: expectedResult });
  });

  it('maps domain input errors to 400 { code, message }', async () => {
    const { out, res } = makeMockRes();

    await handleMunicipalArcgisRequest(
      { auth: { uid: 'u1' }, query: {} } as unknown as Request,
      res,
      {
        parseQuery: () => ({}),
        execute: async () => {
          throw new SampleInputError('Coordinates are invalid.');
        },
        isInputError: (err): err is SampleInputError => err instanceof SampleInputError,
        upstreamUnavailableMessage: 'Register unavailable.',
        unexpectedErrorCode: 'SAMPLE_ERROR',
        unexpectedErrorMessage: 'Unexpected failure.',
      },
    );

    assert.equal(out.statusCode, 400);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(out.body, {
      code: 'INVALID_SAMPLE_QUERY',
      message: 'Coordinates are invalid.',
    });
  });

  it('maps UPSTREAM_UNAVAILABLE with non-timeout reason to 502 UPSTREAM_UNAVAILABLE', async () => {
    const { out, res } = makeMockRes();
    const upstreamResult = {
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      unavailableReason: 'upstream_error',
    };

    await handleMunicipalArcgisRequest(
      { auth: { uid: 'u1' }, query: {} } as unknown as Request,
      res,
      {
        parseQuery: () => ({}),
        execute: async () => upstreamResult,
        isInputError: (err): err is SampleInputError => err instanceof SampleInputError,
        upstreamUnavailableMessage: 'Municipal register is down.',
        unexpectedErrorCode: 'SAMPLE_ERROR',
        unexpectedErrorMessage: 'Unexpected failure.',
      },
    );

    assert.equal(out.statusCode, 502);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(out.body, {
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Municipal register is down.',
      data: upstreamResult,
    });
  });

  it('maps UPSTREAM_UNAVAILABLE with timeout reason to 504 UPSTREAM_TIMEOUT', async () => {
    const { out, res } = makeMockRes();
    const timeoutResult = {
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      unavailableReason: 'timeout',
    };

    await handleMunicipalArcgisRequest(
      { auth: { uid: 'u1' }, query: {} } as unknown as Request,
      res,
      {
        parseQuery: () => ({}),
        execute: async () => timeoutResult,
        isInputError: (err): err is SampleInputError => err instanceof SampleInputError,
        upstreamUnavailableMessage: 'Municipal register timed out.',
        unexpectedErrorCode: 'SAMPLE_ERROR',
        unexpectedErrorMessage: 'Unexpected failure.',
      },
    );

    assert.equal(out.statusCode, 504);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(out.body, {
      code: 'UPSTREAM_TIMEOUT',
      message: 'Municipal register timed out.',
      data: timeoutResult,
    });
  });

  it('maps unexpected errors to 500 with route-specific code, message, no-store, and Sentry capture', async () => {
    const { out, res } = makeMockRes();
    const captured: unknown[] = [];
    const boom = new Error('boom');

    await handleMunicipalArcgisRequest(
      { auth: { uid: 'u1' }, query: {} } as unknown as Request,
      res,
      {
        parseQuery: () => ({}),
        execute: async () => {
          throw boom;
        },
        isInputError: (err): err is SampleInputError => err instanceof SampleInputError,
        upstreamUnavailableMessage: 'Register unavailable.',
        unexpectedErrorCode: 'SAMPLE_ERROR',
        unexpectedErrorMessage: 'Unexpected failure.',
        captureException: (err) => captured.push(err),
      },
    );

    assert.equal(out.statusCode, 500);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(out.body, {
      code: 'SAMPLE_ERROR',
      message: 'Unexpected failure.',
    });
    assert.equal(captured.length, 1);
    assert.equal(captured[0], boom);
  });
});

describe('createMunicipalArcgisRouter', () => {
  it('registers a GET route with auth middleware and delegates to handler', async () => {
    let middlewareInvoked = false;
    let handlerInvoked = false;

    const router = createMunicipalArcgisRouter(
      '/api/test/municipal-layer',
      (_req, _res, next) => {
        middlewareInvoked = true;
        next();
      },
      async (_req, res) => {
        handlerInvoked = true;
        return res.status(200).json({ data: { ok: true } });
      },
    );

    const stack = (router as unknown as {
      stack: Array<{
        route?: {
          path: string;
          methods: Record<string, boolean>;
          stack: Array<{ handle: (req: Request, res: Response, next: () => void) => void }>;
        };
      }>;
    }).stack;

    assert.equal(stack.length, 1);
    const route = stack[0].route;
    assert.ok(route);
    assert.equal(route.path, '/api/test/municipal-layer');
    assert.equal(route.methods.get, true);
    assert.equal(route.stack.length, 2);

    const { out, res } = makeMockRes();
    const req = { auth: { uid: 'u1' } } as unknown as Request;
    route.stack[0].handle(req, res, () => {
      route.stack[1].handle(req, res, () => {});
    });

    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(middlewareInvoked, true);
    assert.equal(handlerInvoked, true);
    assert.equal(out.statusCode, 200);
    assert.deepEqual(out.body, { data: { ok: true } });
  });
});
