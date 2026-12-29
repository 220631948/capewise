/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handler for GET /api/health. Extracted from server.ts without
 *   changing URL, method, middleware, auth posture, or log text, and enriched
 *   with startup-cached build metadata (commitSha, builtAt) when available.
 *
 * RESPONSIBILITIES:
 *   - Return a liveness payload with status, timestamp, mode, hasAdmin, and
 *     optional build metadata (commitSha, builtAt) loaded once at startup
 *   - Preserve the existing console log for health checks
 *
 * ARCHITECTURE ROLE:
 *   Low-risk backend route extraction slice (server.ts modularization). Registered
 *   inline in server.ts to preserve middleware/registration order and existing
 *   source-contract tests that assert `app.get('/api/health', ...)` remains present.
 *
 * KEY ELEMENTS:
 *   - readBuildMetadata(buildMetaPath): startup reader for build-meta.json
 *   - createHealthHandler(deps): RequestHandler factory
 *   - registerHealthRoute(app, deps): explicit registration helper (optional)
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *   - express (Express, RequestHandler)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/health (no auth); optional build-meta.json at startup
 *   Output: JSON { status, timestamp, mode, hasAdmin, commitSha?, builtAt? }
 *
 * CHANGE NOTES:
 *   - Response contract is backwards-compatible: { status:'ok', timestamp ISO, mode, hasAdmin }
 *     plus additive commitSha/builtAt when build-meta.json is present.
 *   - Route remains public; do not add requireAuth/adminRequireRole.
 *
 * AI AGENT NOTES:
 *   - Keep registration position in server.ts unchanged.
 *   - hasAdmin reflects current adminApp state via injected getter; never expose secrets.
 *   - Read build-meta.json once at handler initialization so GET /api/health never hits disk per request.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';

export interface BuildMetadata {
  commitSha?: string;
  builtAt?: string;
}

export interface HealthRouteDependencies {
  getAdminApp: () => App | null;
  buildMetaPath?: string;
}

function readBuildMetadata(buildMetaPath?: string): BuildMetadata {
  const resolvedPath = buildMetaPath ?? path.resolve(process.cwd(), 'build-meta.json');
  try {
    const raw = fs.readFileSync(resolvedPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const meta: BuildMetadata = {};
    if (typeof parsed.commitSha === 'string' && parsed.commitSha.trim().length > 0) {
      meta.commitSha = parsed.commitSha.trim();
    }
    if (typeof parsed.builtAt === 'string' && parsed.builtAt.trim().length > 0) {
      meta.builtAt = parsed.builtAt.trim();
    }
    return meta;
  } catch {
    return {};
  }
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  const buildMeta = readBuildMetadata(deps.buildMetaPath);

  return (_req, res) => {
    console.log(`[HEALTH] Check requested. Status: ok`);
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin: !!deps.getAdminApp(),
      ...(buildMeta.commitSha ? { commitSha: buildMeta.commitSha } : {}),
      ...(buildMeta.builtAt ? { builtAt: buildMeta.builtAt } : {}),
    });
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
}
