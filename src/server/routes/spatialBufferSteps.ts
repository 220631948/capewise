/**
 * ============================================================
 * FILE: src/server/routes/spatialBufferSteps.ts
 * PURPOSE:
 *   Express middleware enforcing strict integer and [4, 256] bounds
 *   on `req.body.steps` for spatial buffer endpoints so callers cannot
 *   trigger unbounded polygon vertex generation (CWE-400).
 *
 * RESPONSIBILITIES:
 *   - Validate optional `req.body.steps` using `validateBufferSteps`
 *   - Return HTTP 400 with structured error codes (`INVALID_STEPS` /
 *     `STEPS_TOO_LARGE`) when `steps` is non-integer, < 4, or > 256
 *   - Default omitted (`undefined`) `steps` to `DEFAULT_BUFFER_STEPS` (64)
 *     and expose the validated integer on `res.locals.validatedBufferSteps`
 *
 * ARCHITECTURE ROLE:
 *   Mounted after `requireAuth({ structuredErrors: true })` on
 *   `POST /api/spatial/buffer` and `POST /api/spatial/jobs/buffer` in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - validateSpatialBufferStepsMiddleware: Express RequestHandler
 *   - resolveValidatedBufferSteps: reads validated steps from res.locals
 *
 * DEPENDENCIES:
 *   - express (Request, Response, NextFunction)
 *   - ../../services/spatialAnalysisBus.ts (validateBufferSteps, DEFAULT_BUFFER_STEPS)
 *
 * DATA FLOW:
 *   Input:  req.body?.steps (unknown)
 *   Output: HTTP 400 JSON error or res.locals.validatedBufferSteps (integer in [4, 256])
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to cap spatial buffer steps at the HTTP boundary (CWE-400).
 *
 * AI AGENT NOTES:
 *   - Always mount after requireAuth() so unauthenticated requests still fail with 401.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import {
  DEFAULT_BUFFER_STEPS,
  validateBufferSteps,
} from '../../services/spatialAnalysisBus.ts';

export function validateSpatialBufferStepsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const rawSteps = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).steps : undefined;
  const check = validateBufferSteps(rawSteps);
  if (!check.valid || check.steps === undefined) {
    res.status(400).json({ error: check.reason ?? 'invalid steps', code: check.code ?? 'INVALID_STEPS' });
    return;
  }
  res.locals.validatedBufferSteps = check.steps;
  next();
}

export function resolveValidatedBufferSteps(res: Response): number {
  return typeof res.locals.validatedBufferSteps === 'number'
    ? res.locals.validatedBufferSteps
    : DEFAULT_BUFFER_STEPS;
}
