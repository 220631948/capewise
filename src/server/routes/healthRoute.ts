/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handlers for GET /api/health (liveness) and GET /api/health/ready (readiness).
 *   Liveness remains lightweight; readiness probes downstream dependencies.
 *
 * RESPONSIBILITIES:
 *   - /api/health: Return a liveness payload with status, timestamp, mode, and admin readiness
 *   - /api/health/ready: Probe Firestore, PostgreSQL (Drizzle), and Azure Blob; return dependency status
 *
 * ARCHITECTURE ROLE:
 *   Low-risk backend route extraction slice (server.ts modularization). Registered
 *   inline in server.ts to preserve middleware/registration order and existing
 *   source-contract tests that assert `app.get('/api/health', ...)` remains present.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler(getAdminApp): RequestHandler factory for liveness
 *   - createReadyHandler(deps): RequestHandler factory for readiness
 *   - registerHealthRoute(app, deps): explicit registration helper
 *
 * DEPENDENCIES:
 *   - express (Express, RequestHandler)
 *   - firebase-admin (Firestore)
 *   - drizzle-orm (PostgreSQL)
 *   - @azure/storage-blob (Azure Blob)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/health (no auth) or GET /api/health/ready (no auth)
 *   Output: Liveness JSON { status, timestamp, mode, hasAdmin }
 *           Readiness JSON { status, timestamp, dependencies: { firestore, postgres, blob } }
 *
 * CHANGE NOTES:
 *   - Liveness response contract is stable: { status:'ok', timestamp ISO, mode, hasAdmin }.
 *   - Readiness returns 503 if any dependency is unhealthy; 200 if all healthy.
 *   - Route remains public; do not add requireAuth/adminRequireRole.
 *   - 2026-11-13: Added readiness endpoint probing Firestore, PostgreSQL (Drizzle), and Azure Blob
 *
 * AI AGENT NOTES:
 *   - Keep registration position in server.ts unchanged.
 *   - hasAdmin reflects current adminApp state via injected getter; never expose secrets.
 *   - Readiness probes must be fast (<2s) and non-destructive.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import { sql } from 'drizzle-orm';
import type { App } from 'firebase-admin/app';
import { safeErrorMessage } from '../http/sendSafeError.ts';

export interface HealthRouteDependencies {
  getAdminApp: () => App | undefined;
  getDb: () => any;
  getDrizzle: () => any;
  getBlobClient: () => any;
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  return (_req, res) => {
    console.log(`[HEALTH] Check requested. Status: ok`);
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin: !!deps.getAdminApp(),
    });
  };
}

export function createReadyHandler(deps: HealthRouteDependencies): RequestHandler {
  return async (_req, res) => {
    const started = Date.now();
    const dependencies: Record<string, { status: 'healthy' | 'unhealthy'; latencyMs: number; error?: string }> = {};

    // Probe Firestore
    const firestoreStart = Date.now();
    try {
      const adminApp = deps.getAdminApp();
      if (adminApp) {
        const { getFirestore } = await import('firebase-admin/firestore');
        const db = getFirestore(adminApp as App);
        await db.collection('__health_probe__').doc('probe').get();
        dependencies.firestore = { status: 'healthy', latencyMs: Date.now() - firestoreStart };
      } else {
        dependencies.firestore = { status: 'unhealthy', latencyMs: Date.now() - firestoreStart, error: 'Admin SDK not initialized' };
      }
    } catch (err: any) {
      dependencies.firestore = { status: 'unhealthy', latencyMs: Date.now() - firestoreStart, error: safeErrorMessage(err, { message: 'probe failed' }) };
    }

    // Probe PostgreSQL (Drizzle)
    const pgStart = Date.now();
    try {
      const drizzle = deps.getDrizzle();
      if (drizzle) {
        await drizzle.execute(sql`SELECT 1`);
        dependencies.postgres = { status: 'healthy', latencyMs: Date.now() - pgStart };
      } else {
        dependencies.postgres = { status: 'unhealthy', latencyMs: Date.now() - pgStart, error: 'Drizzle not initialized' };
      }
    } catch (err: any) {
      dependencies.postgres = { status: 'unhealthy', latencyMs: Date.now() - pgStart, error: safeErrorMessage(err, { message: 'probe failed' }) };
    }

    // Probe Azure Blob
    const blobStart = Date.now();
    try {
      const blobClient = deps.getBlobClient();
      if (blobClient) {
        await blobClient.getAccountInfo();
        dependencies.blob = { status: 'healthy', latencyMs: Date.now() - blobStart };
      } else {
        dependencies.blob = { status: 'unhealthy', latencyMs: Date.now() - blobStart, error: 'Blob client not initialized' };
      }
    } catch (err: any) {
      dependencies.blob = { status: 'unhealthy', latencyMs: Date.now() - blobStart, error: safeErrorMessage(err, { message: 'probe failed' }) };
    }

    const allHealthy = Object.values(dependencies).every(d => d.status === 'healthy');
    const totalLatency = Date.now() - started;

    res.status(allHealthy ? 200 : 503).json({
      status: allHealthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      totalLatencyMs: totalLatency,
      dependencies,
    });
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
  app.get('/api/health/ready', createReadyHandler(deps));
}
