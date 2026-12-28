/**
 * ============================================================
 * FILE: src/server/middleware/createMiddlewareTestApp.ts
 * PURPOSE:
 *   Shared Express test harness that mounts CapeWise's production core
 *   middleware stack (security headers, compression, /api CORS, JSON and
 *   URL-encoded body parsers, unmatched /api 404 JSON guard) and global
 *   error handler around test routes without booting server.ts.
 *
 * RESPONSIBILITIES:
 *   - Build a lightweight Express app wired with createCoreMiddleware and
 *     createGlobalErrorHandler
 *   - Provide withMiddlewareTestServer() for ephemeral 127.0.0.1:0 HTTP tests
 *     with guaranteed teardown
 *
 * ARCHITECTURE ROLE:
 *   Shared test-only helper under src/server/middleware/ used by
 *   middlewareContract.test.ts and migrated src/server/routes/*.test.ts suites.
 *   Contains no Firebase Admin, Firestore, or Sentry startup side effects.
 *
 * KEY ELEMENTS:
 *   - MiddlewareTestAppOptions
 *   - createMiddlewareTestApp
 *   - withMiddlewareTestServer
 *
 * DEPENDENCIES:
 *   - node:http
 *   - express
 *   - ./createCoreMiddleware
 *   - ./createGlobalErrorHandler
 *
 * DATA FLOW:
 *   Input:  MiddlewareTestAppOptions + mountRoutes callback
 *   Output: Configured Express app or ephemeral HTTP server context ({ baseUrl, port, app })
 *
 * CHANGE NOTES:
 *   - Created so route and middleware test suites can execute the real shared
 *     middleware and error handler in-process instead of bare express().
 * ============================================================
 */

import http from 'node:http';
import express, { type Express } from 'express';
import {
  createCoreMiddleware,
  type CoreMiddlewareOptions,
} from './createCoreMiddleware.ts';
import { createGlobalErrorHandler } from './createGlobalErrorHandler.ts';

export interface MiddlewareTestAppOptions extends CoreMiddlewareOptions {
  /** Explicit production flag forwarded to createGlobalErrorHandler. */
  isProduction?: boolean;
  /** Callback to mount test routes and optional rate limiters between core middleware and error handlers. */
  mountRoutes?: (app: Express) => void;
  /** When false, skips mounting the unmatched /api 404 JSON guard (defaults to true). */
  includeApiNotFoundGuard?: boolean;
}

export interface MiddlewareTestServerContext {
  app: Express;
  baseUrl: string;
  port: number;
}

/**
 * Builds an Express app configured with the shared core middleware, caller routes,
 * unmatched /api 404 JSON guard, and centralized global error handler.
 */
export function createMiddlewareTestApp(options: MiddlewareTestAppOptions = {}): Express {
  const app = express();
  const core = createCoreMiddleware({
    contentSecurityPolicy: options.contentSecurityPolicy,
    nodeEnv: options.nodeEnv,
    port: options.port,
    corsOriginsEnv: options.corsOriginsEnv,
    cspNonce: options.cspNonce,
  });

  core.registerEarlyMiddleware(app);
  core.registerApiMiddleware(app);

  if (options.mountRoutes) {
    options.mountRoutes(app);
  }

  if (options.includeApiNotFoundGuard !== false) {
    core.registerApiNotFoundGuard(app);
  }

  app.use(
    createGlobalErrorHandler(
      options.isProduction !== undefined ? { isProduction: options.isProduction } : {},
    ),
  );

  return app;
}

/**
 * Starts an ephemeral 127.0.0.1:0 HTTP server wrapping createMiddlewareTestApp(),
 * invokes `run`, and guarantees server shutdown in `finally`.
 */
export async function withMiddlewareTestServer<T>(
  options: MiddlewareTestAppOptions,
  run: (ctx: MiddlewareTestServerContext) => Promise<T>,
): Promise<T> {
  const app = createMiddlewareTestApp(options);
  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error('Failed to resolve ephemeral HTTP server address');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    return await run({ app, baseUrl, port: address.port });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
