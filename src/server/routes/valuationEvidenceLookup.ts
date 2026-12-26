/**
 * ============================================================
 * FILE: src/server/routes/valuationEvidenceLookup.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/appeal/evidence-lookup,
 *   hydrating verified GV2022/GV2025 roll history and Deeds Office
 *   comparable sales via a configured licensed data provider with
 *   server-side TTL caching and tenant-scoped quota enforcement.
 *
 * RESPONSIBILITIES:
 *   - Enforce verified req.auth.identity.tenantId (403 TENANT_REQUIRED)
 *   - Reject Null-Island [0,0] coordinates (400 NULL_ISLAND)
 *   - Validate erfNumber and sanitize string inputs
 *   - Delegate lookup, caching, and SubscriptionStore quota tracking to ValuationEvidenceService
 *   - Return 429 EVIDENCE_QUOTA_EXCEEDED with allowManualEntry: true when quota is exhausted
 *
 * ARCHITECTURE ROLE:
 *   Express route module mounted in server.ts behind planningLimiter and requireAuth().
 *
 * KEY ELEMENTS:
 *   - ValuationEvidenceLookupDependencies
 *   - createValuationEvidenceLookupHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/billing/SubscriptionStore.ts
 *   - ../../services/valuation/valuationEvidenceProvider.ts
 *   - ../../services/valuation/valuationEvidenceService.ts
 *
 * DATA FLOW:
 *   Input: authenticated JSON body ({ erfNumber, suburb?, sg21Code?, zoningCode?, extentM2?, coordinates? })
 *   Output: ValuationEvidenceLookupResponse JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Deeds Office & Lightstone valuation feed integration.
 *
 * AI AGENT NOTES:
 *   - Do not add middleware inside this factory; planningLimiter + requireAuth() stay inline in server.ts.
 *   - Keep NULL_ISLAND and TENANT_REQUIRED error contracts consistent with valuationAppealPacket.ts.
 * ============================================================
 */

import type { Request, RequestHandler, Response } from 'express';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import {
  createValuationEvidenceProviderFromEnv,
  type ValuationEvidenceProvider,
} from '../../services/valuation/valuationEvidenceProvider.ts';
import {
  FirestoreEvidenceCacheStore,
  InMemoryEvidenceCacheStore,
  ValuationEvidenceService,
  type ValuationEvidenceCacheStore,
} from '../../services/valuation/valuationEvidenceService.ts';

type AuthenticatedRequest = Request & {
  auth?: { identity?: { tenantId?: unknown } };
};

type EvidenceLookupDb = ConstructorParameters<typeof SubscriptionStore>[0]['db'];

export interface ValuationEvidenceLookupDependencies {
  getDb: () => EvidenceLookupDb | null | undefined;
  sanitizeAgentText: (value: string, max?: number) => string;
  planningError: (res: Response, err: unknown) => void;
  provider?: ValuationEvidenceProvider;
  cacheStore?: ValuationEvidenceCacheStore;
}

export function createValuationEvidenceLookupHandler(
  deps: ValuationEvidenceLookupDependencies
): RequestHandler {
  const { getDb, sanitizeAgentText, planningError } = deps;
  const sharedMemoryCache = deps.cacheStore ?? new InMemoryEvidenceCacheStore();

  return async (req, res) => {
    try {
      const rawTenantId = (req as AuthenticatedRequest).auth?.identity?.tenantId;
      const tenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
      if (!tenantId) {
        return res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
      }

      const raw = req.body || {};
      const erfNumber = sanitizeAgentText(String(raw.erfNumber || ''), 40)
        .replace(/^erf\s*/i, '')
        .trim();
      if (!erfNumber) {
        return res.status(400).json({
          success: false,
          error: 'A valid erfNumber is required for valuation evidence lookup.',
          code: 'INVALID_ERF',
        });
      }

      let coordinates: [number, number] | undefined;
      if (Array.isArray(raw.coordinates) && raw.coordinates.length === 2) {
        const lng = Number(raw.coordinates[0]);
        const lat = Number(raw.coordinates[1]);
        if (lng === 0 && lat === 0) {
          return res.status(400).json({
            success: false,
            error: 'Spatial operations cannot be anchored on Null Island [0,0]',
            code: 'NULL_ISLAND',
          });
        }
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          coordinates = [lng, lat];
        }
      }

      const suburb = raw.suburb ? sanitizeAgentText(String(raw.suburb), 80) : undefined;
      const sg21Code = raw.sg21Code ? sanitizeAgentText(String(raw.sg21Code), 40) : undefined;
      const zoningCode = raw.zoningCode ? sanitizeAgentText(String(raw.zoningCode), 32) : undefined;
      const extentM2 =
        typeof raw.extentM2 === 'number' && Number.isFinite(raw.extentM2) && raw.extentM2 > 0
          ? Math.round(raw.extentM2)
          : undefined;
      const radiusMeters =
        typeof raw.radiusMeters === 'number' && Number.isFinite(raw.radiusMeters) && raw.radiusMeters > 0
          ? Math.min(5000, Math.max(100, Math.round(raw.radiusMeters)))
          : 1000;
      const maxAgeDays =
        typeof raw.maxAgeDays === 'number' && Number.isFinite(raw.maxAgeDays) && raw.maxAgeDays > 0
          ? Math.min(730, Math.max(30, Math.round(raw.maxAgeDays)))
          : 365;

      const db = getDb();
      const provider = deps.provider ?? createValuationEvidenceProviderFromEnv();
      const cacheStore =
        deps.cacheStore ?? (db ? new FirestoreEvidenceCacheStore(db) : sharedMemoryCache);
      const subscriptionStore = db ? new SubscriptionStore({ db }) : null;

      const service = new ValuationEvidenceService({
        provider,
        cacheStore,
        subscriptionStore,
      });

      const result = await service.lookupEvidence(tenantId, {
        erfNumber,
        suburb,
        sg21Code,
        zoningCode,
        extentM2,
        coordinates,
        radiusMeters,
        maxAgeDays,
      });

      if (result.status === 'quota_exceeded') {
        return res.status(429).json(result);
      }

      return res.json(result);
    } catch (err: unknown) {
      planningError(res, err);
    }
  };
}
