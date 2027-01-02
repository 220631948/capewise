/**
 * ============================================================
 * FILE: src/server/routes/municipalArcgisRouteAdapter.ts
 * PURPOSE:
 *   Shared Express route adapter for authenticated municipal ArcGIS
 *   register endpoints, consolidating the inline 401 authentication guard,
 *   504/502 UPSTREAM_UNAVAILABLE envelope mapping, 400 domain input error
 *   mapping, 500 fallback handling, 200 `{ data }` response, and GET router setup.
 *
 * RESPONSIBILITIES:
 *   - Enforce inline 401 UNAUTHENTICATED check before parsing request parameters.
 *   - Map `UPSTREAM_UNAVAILABLE` results to 504 UPSTREAM_TIMEOUT or 502 UPSTREAM_UNAVAILABLE.
 *   - Map domain input errors to 400 `{ code, message }` and unexpected errors to 500.
 *   - Return 200 `{ data }` on successful municipal service resolution.
 *   - Wire authenticated GET routes on an Express Router.
 *
 * ARCHITECTURE ROLE:
 *   Thin shared HTTP boundary helper consumed by gridCapacityRoutes.ts and
 *   developmentPipelineRoutes.ts while keeping query parsing, paths, and copy local.
 *
 * KEY ELEMENTS:
 *   - handleMunicipalArcgisRequest()
 *   - createMunicipalArcgisRouter()
 *   - MunicipalArcgisRequestConfig
 *
 * DEPENDENCIES:
 *   - express, ../authGuard.ts
 *
 * DATA FLOW:
 *   Input:  Express req/res + route-specific parseQuery, execute, error classifier & copy
 *   Output: Express JSON Response (200, 400, 401, 500, 502, or 504)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from gridCapacityRoutes.ts and developmentPipelineRoutes.ts.
 *   - 2027-01-02: Added Cache-Control: no-store on 4xx/5xx responses and structured
 *     console.error + captureServerException telemetry on unexpected 500 failures.
 *
 * AI AGENT NOTES:
 *   - Keep inline 401 check strictly before parseQuery(req).
 *   - Keep route-specific coordinate/parameter parsing and error copy in caller modules.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { captureServerException } from '../sentry.ts';

export type AuthMiddleware = (req: Request, res: Response, next: () => void) => unknown;

export interface MunicipalArcgisResultBase {
  evidenceTier: string;
  unavailableReason?: string;
}

export interface MunicipalArcgisInputErrorLike {
  code: string;
  message: string;
}

export interface MunicipalArcgisRequestConfig<
  TQuery,
  TResult extends MunicipalArcgisResultBase,
> {
  parseQuery: (req: Request) => TQuery;
  execute: (query: TQuery) => Promise<TResult>;
  isInputError: (error: unknown) => error is MunicipalArcgisInputErrorLike;
  upstreamUnavailableMessage: string;
  unexpectedErrorCode: string;
  unexpectedErrorMessage: string;
  captureException?: (err: unknown) => unknown;
}

function setNoStoreHeader(res: Response): void {
  if (typeof res.setHeader === 'function') {
    res.setHeader('Cache-Control', 'no-store');
  }
}

export async function handleMunicipalArcgisRequest<
  TQuery,
  TResult extends MunicipalArcgisResultBase,
>(
  req: Request,
  res: Response,
  config: MunicipalArcgisRequestConfig<TQuery, TResult>,
): Promise<Response> {
  const authed = req as AuthedRequest;
  if (!authed.auth && !(req as Request & { user?: unknown }).user) {
    setNoStoreHeader(res);
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  try {
    const query = config.parseQuery(req);
    const result = await config.execute(query);

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      setNoStoreHeader(res);
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: config.upstreamUnavailableMessage,
        data: result,
      });
    }

    return res.status(200).json({ data: result });
  } catch (error) {
    setNoStoreHeader(res);
    if (config.isInputError(error)) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    const detail = error instanceof Error ? error.message : String(error);
    console.error('[MUNICIPAL_ARCGIS_ERROR]', {
      status: 500,
      code: config.unexpectedErrorCode,
      detail,
    });
    const reportException = config.captureException ?? captureServerException;
    try {
      reportException(error);
    } catch {
      // Telemetry must never break the response path.
    }
    return res.status(500).json({
      code: config.unexpectedErrorCode,
      message: config.unexpectedErrorMessage,
    });
  }
}

export function createMunicipalArcgisRouter(
  path: string,
  requireAuthMiddleware: AuthMiddleware,
  handler: (req: Request, res: Response) => Promise<Response>,
): Router {
  const router = Router();
  router.get(path, requireAuthMiddleware, (req, res) => {
    void handler(req, res);
  });
  return router;
}
