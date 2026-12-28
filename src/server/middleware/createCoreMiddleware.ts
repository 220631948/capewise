/**
 * ============================================================
 * FILE: src/server/middleware/createCoreMiddleware.ts
 * PURPOSE:
 *   Reusable Express core middleware factory extracted from server.ts.
 *   Provides identical security headers, HTTP compression, /api CORS,
 *   JSON/URL-encoded body parsers, and unmatched /api 404 JSON guard
 *   for both production server startup and in-process HTTP tests.
 *
 * RESPONSIBILITIES:
 *   - Disable x-powered-by and attach standard security + CSP headers
 *   - Register gzip/deflate compression while skipping binary/pre-compressed bodies
 *   - Register /api CORS via createApiCorsOptionsDelegate and body parsers
 *   - Register the unmatched /api and /api/* 404 JSON guard before SPA fallback
 *
 * ARCHITECTURE ROLE:
 *   Shared server middleware module under src/server/middleware/ imported by
 *   server.ts and src/server/middleware/createMiddlewareTestApp.ts. Contains
 *   no Firebase Admin, Firestore, or Sentry startup side effects.
 *
 * KEY ELEMENTS:
 *   - shouldCompress: compression filter skipping binary/protobuf/already-encoded bodies
 *   - createCoreMiddleware: returns phased registration helpers matching server.ts boot order
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - express, cors, compression
 *   - ../contentSecurityPolicy
 *   - ../corsConfig
 *
 * DATA FLOW:
 *   Input:  CoreMiddlewareOptions (nodeEnv, port, corsOriginsEnv, contentSecurityPolicy, cspNonce)
 *   Output: Phased Express registration helpers (registerEarlyMiddleware,
 *           registerApiMiddleware, registerApiNotFoundGuard)
 *
 * CHANGE NOTES:
 *   - Extracted from server.ts (L848-L874, L1129-L1135, L8991-L8999) so tests
 *     can exercise the exact production middleware stack in-process.
 * ============================================================
 */

import crypto from 'node:crypto';
import compression from 'compression';
import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { contentSecurityPolicyForMode } from '../contentSecurityPolicy.ts';
import { createApiCorsOptionsDelegate } from '../corsConfig.ts';

export interface CoreMiddlewareOptions {
  /** Pre-computed Content-Security-Policy header value (overrides mode/nonce derivation). */
  contentSecurityPolicy?: string;
  /** Runtime NODE_ENV value (defaults to process.env.NODE_ENV). */
  nodeEnv?: string;
  /** Listening port used for non-production loopback CORS origins (defaults to 3000). */
  port?: number | string;
  /** Optional comma-separated CORS_ORIGINS env value. */
  corsOriginsEnv?: string;
  /** Optional CSP nonce for non-production mode when contentSecurityPolicy is not supplied. */
  cspNonce?: string;
}

export interface CoreMiddlewareBundle {
  /** Resolved Content-Security-Policy header applied by registerEarlyMiddleware. */
  contentSecurityPolicy: string;
  /** Disables x-powered-by, sets security + CSP headers, and installs HTTP compression. */
  registerEarlyMiddleware: (app: Express) => void;
  /** Mounts /api CORS, express.json(), and express.urlencoded({ extended: true, limit: '10mb' }). */
  registerApiMiddleware: (app: Express) => void;
  /** Mounts the unmatched /api and /api/* JSON 404 guard before Vite/SPA fallback. */
  registerApiNotFoundGuard: (app: Express) => void;
}

/**
 * HTTP compression filter that skips already-compressed or binary bodies:
 * MVT vector tiles (application/x-protobuf / .pbf), images, video, audio,
 * woff2 fonts, and any response that already sets Content-Encoding.
 */
export function shouldCompress(req: Request, res: Response): boolean {
  if (res.getHeader('Content-Encoding')) return false;
  const contentType = String(res.getHeader('Content-Type') || '').toLowerCase();
  if (/^(image|video|audio)\//.test(contentType)) return false;
  if (contentType.includes('application/x-protobuf')) return false;
  if (contentType.includes('woff2') || contentType.includes('font')) return false;
  if (/\.pbf(\?|$)/i.test(req.path)) return false;
  if (/\.(png|jpe?g|gif|webp|avif|ico|svgz|mp4|webm|ogg|mp3|woff2?)$/i.test(req.path)) return false;
  return compression.filter(req, res);
}

/**
 * Creates phased core middleware registration helpers matching server.ts's exact
 * middleware stack and boot order, with zero Firebase/Firestore/Sentry side effects.
 */
export function createCoreMiddleware(options: CoreMiddlewareOptions = {}): CoreMiddlewareBundle {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const port = options.port ?? 3000;
  const corsOriginsEnv = options.corsOriginsEnv;

  let contentSecurityPolicy = options.contentSecurityPolicy;
  if (!contentSecurityPolicy) {
    if (nodeEnv === 'production') {
      contentSecurityPolicy = contentSecurityPolicyForMode('production');
    } else {
      const nonce = options.cspNonce || crypto.randomBytes(16).toString('base64');
      contentSecurityPolicy = contentSecurityPolicyForMode(nodeEnv ?? 'development', nonce);
    }
  }

  const registerEarlyMiddleware = (app: Express): void => {
    app.disable('x-powered-by');
    app.use((_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
      res.setHeader('Content-Security-Policy', contentSecurityPolicy);
      next();
    });
    app.use(compression({ filter: shouldCompress }));
  };

  const registerApiMiddleware = (app: Express): void => {
    app.use(
      '/api',
      cors(
        createApiCorsOptionsDelegate({
          nodeEnv,
          port,
          corsOriginsEnv,
        }),
      ),
    );
    app.use(express.json());
    app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  };

  const registerApiNotFoundGuard = (app: Express): void => {
    app.use((req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        return res.status(404).json({
          error: 'not_found',
          detail: `No API route is mounted for ${req.method} ${req.path}`,
        });
      }
      next();
    });
  };

  return {
    contentSecurityPolicy,
    registerEarlyMiddleware,
    registerApiMiddleware,
    registerApiNotFoundGuard,
  };
}
