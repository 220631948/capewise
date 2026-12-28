/**
 * ============================================================
 * FILE: src/server/routes/publicShareRoutes.ts
 * PURPOSE:
 *   Express request handler factories for public parcel scorecards,
 *   immutable shared comparison snapshots, and SSR OpenGraph HTML delivery.
 *
 * RESPONSIBILITIES:
 *   - GET /api/public/parcel/:sg26: return redacted PublicParcelTeaser JSON
 *   - GET /api/public/compare/:token: return immutable redacted compare snapshot
 *   - POST /api/public/compare/snapshots: persist immutable compare snapshot
 *     (authenticated callers only, mounted behind publicShareLimiter + requireAuth)
 *   - Render OpenGraph & Twitter meta tags into index.html for /p/:sg26 and
 *     /share/compare/:token
 *
 * ARCHITECTURE ROLE:
 *   Extracted route handler module mounted directly in server.ts so
 *   route-auth-parity.test.ts can verify public/auth middleware chains while
 *   unit tests can exercise handlers without booting Firebase/Firestore.
 *
 * KEY ELEMENTS:
 *   - createPublicParcelTeaserHandler
 *   - createPublicCompareSnapshotGetHandler
 *   - createPublicCompareSnapshotPostHandler
 *   - createPublicParcelSocialHtmlHandler
 *   - createPublicCompareSocialHtmlHandler
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - ../commercial/coctErfLookupService (CoctCadastreUnavailableError)
 *   - ../publicShare/parcelTeaserService
 *   - ../publicShare/compareSnapshotStore
 *   - ../publicShare/socialMetaHtml
 *
 * DATA FLOW:
 *   Input: HTTP requests with :sg26, :token, or compare snapshot payload
 *   Output: POPIA/commercial-clearance redacted JSON or SSR meta HTML
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { CoctCadastreUnavailableError } from '../commercial/coctErfLookupService.js';
import {
  getPublicParcelTeaser,
  type PublicParcelTeaserOptions,
} from '../publicShare/parcelTeaserService.js';
import type { CompareSnapshotStore } from '../publicShare/compareSnapshotStore.js';
import {
  buildCompareSnapshotSocialMeta,
  buildParcelSocialMeta,
  injectSocialMetaIntoHtml,
} from '../publicShare/socialMetaHtml.js';

const VALID_SG26_PARAM_RE = /^[A-Za-z0-9_-]{1,40}$/;
const VALID_TOKEN_PARAM_RE = /^[A-Za-z0-9_-]{12,64}$/;

export interface PublicParcelHandlerDeps {
  getTeaser?: typeof getPublicParcelTeaser;
  teaserOptions?: PublicParcelTeaserOptions;
}

export function createPublicParcelTeaserHandler(deps?: PublicParcelHandlerDeps): RequestHandler {
  const resolveTeaser = deps?.getTeaser ?? getPublicParcelTeaser;

  return async (req: Request, res: Response) => {
    const sg26 = String(req.params.sg26 || '').trim();
    if (!sg26 || !VALID_SG26_PARAM_RE.test(sg26)) {
      return res.status(400).json({
        error: 'Invalid parcel identifier format.',
        code: 'INVALID_PARCEL_ID',
      });
    }

    try {
      const result = await resolveTeaser(sg26, deps?.teaserOptions);
      if (result.status !== 'found') {
        return res.status(404).json({
          error: 'Parcel not found in public City of Cape Town cadastre records.',
          code: 'PARCEL_NOT_FOUND',
        });
      }

      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(200).json(result.teaser);
    } catch (err) {
      if (err instanceof CoctCadastreUnavailableError) {
        return res.status(503).json({
          error: 'City of Cape Town cadastre service is temporarily unavailable. Please try again shortly.',
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'Unable to load public parcel scorecard right now.',
        code: 'PUBLIC_PARCEL_LOAD_ERROR',
      });
    }
  };
}

export function createPublicCompareSnapshotGetHandler(store: CompareSnapshotStore): RequestHandler {
  return async (req: Request, res: Response) => {
    const token = String(req.params.token || '').trim();
    if (!token || !VALID_TOKEN_PARAM_RE.test(token)) {
      return res.status(400).json({
        error: 'Invalid comparison snapshot token.',
        code: 'INVALID_SNAPSHOT_TOKEN',
      });
    }

    try {
      const snapshot = await store.getSnapshot(token);
      if (!snapshot) {
        return res.status(404).json({
          error: 'Comparison snapshot not found or expired.',
          code: 'SNAPSHOT_NOT_FOUND',
        });
      }
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(200).json(snapshot);
    } catch {
      return res.status(500).json({
        error: 'Unable to load comparison snapshot right now.',
        code: 'SNAPSHOT_LOAD_ERROR',
      });
    }
  };
}

export function createPublicCompareSnapshotPostHandler(store: CompareSnapshotStore): RequestHandler {
  return async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const snapshot = await store.createSnapshot({
        title: body.title,
        weights: body.weights,
        items: body.items,
        scores: body.scores,
      });

      return res.status(201).json({
        token: snapshot.token,
        sharePath: `/share/compare/${encodeURIComponent(snapshot.token)}`,
        createdAt: snapshot.createdAt,
        expiresAt: snapshot.expiresAt,
        itemCount: snapshot.items.length,
        compliance: snapshot.compliance,
      });
    } catch (err) {
      const message =
        err instanceof Error && err.message.includes('At least one')
          ? err.message
          : 'Unable to create comparison snapshot.';
      return res.status(400).json({
        error: message,
        code: 'INVALID_SNAPSHOT_PAYLOAD',
      });
    }
  };
}

export interface SocialHtmlHandlerDeps {
  getBaseHtml: (req: Request) => Promise<string | null>;
  canonicalOrigin?: string;
  getTeaser?: typeof getPublicParcelTeaser;
  store?: CompareSnapshotStore;
}

export function createPublicParcelSocialHtmlHandler(deps: SocialHtmlHandlerDeps): RequestHandler {
  const resolveTeaser = deps.getTeaser ?? getPublicParcelTeaser;

  return async (req: Request, res: Response) => {
    const baseHtml = await deps.getBaseHtml(req);
    if (!baseHtml) {
      return res.status(404).send('Not Found');
    }

    const sg26 = String(req.params.sg26 || '').trim();
    let teaser = null;
    if (sg26 && VALID_SG26_PARAM_RE.test(sg26)) {
      try {
        const result = await resolveTeaser(sg26, { timeoutMs: 2500 });
        if (result.status === 'found') {
          teaser = result.teaser;
        }
      } catch {
        // Degrade gracefully to safe SG26 OpenGraph metadata if upstream is slow/offline
      }
    }

    const meta = buildParcelSocialMeta(sg26 || 'parcel', teaser, deps.canonicalOrigin);
    const html = injectSocialMetaIntoHtml(baseHtml, meta);
    return res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(html);
  };
}

export function createPublicCompareSocialHtmlHandler(deps: SocialHtmlHandlerDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    const baseHtml = await deps.getBaseHtml(req);
    if (!baseHtml) {
      return res.status(404).send('Not Found');
    }

    const token = String(req.params.token || '').trim();
    let snapshot = null;
    if (token && VALID_TOKEN_PARAM_RE.test(token) && deps.store) {
      try {
        snapshot = await deps.store.getSnapshot(token);
      } catch {
        // Degrade gracefully to safe generic compare OpenGraph metadata
      }
    }

    const meta = buildCompareSnapshotSocialMeta(token || 'snapshot', snapshot, deps.canonicalOrigin);
    const html = injectSocialMetaIntoHtml(baseHtml, meta);
    return res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(html);
  };
}

export function registerPublicSocialMetaRoutes(
  app: { get: (path: string, ...handlers: RequestHandler[]) => unknown },
  deps: SocialHtmlHandlerDeps & { limiter: RequestHandler },
): void {
  app.get('/p/:sg26', deps.limiter, createPublicParcelSocialHtmlHandler(deps));
  app.get('/share/compare/:token', deps.limiter, createPublicCompareSocialHtmlHandler(deps));
}
