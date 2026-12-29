/**
 * ============================================================
 * FILE: src/server/routes/propertyLeadsRoutes.ts
 * PURPOSE:
 *   Extracted CRM-lead handlers for /api/db/property-leads. Moved verbatim out of
 *   the startServer() closure so the lead read/write path is testable without
 *   booting the whole server. Behaviour, URLs, guard order and error contracts are
 *   unchanged by design.
 * RESPONSIBILITIES:
 *   - GET  /api/db/property-leads/:propertyId — list leads, scoped to the caller
 *   - POST /api/db/property-leads/:propertyId — create a lead attributed to the
 *     verified token
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts, which owns registration and the
 *   requireAuth() guard. Consumers: server.ts, propertyLeadsRoutes.test.ts.
 * KEY ELEMENTS:
 *   - PropertyLeadsRouteDependencies
 *   - createListPropertyLeadsHandler
 *   - createSavePropertyLeadHandler
 * DEPENDENCIES:
 *   - express RequestHandler (types only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../../db/operations.ts getPropertyLeads, savePropertyLead (types only)
 *   - injected at registration: getDb, getAdminApp, getPropertyLeads,
 *     savePropertyLead
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request; propertyId path param; lead fields in the
 *   body for save.
 *   Output: lead rows, or { success: true, lead }; 500 JSON errors.
 *
 * CHANGE NOTES:
 *   - The admin/db guard runs BEFORE reading params on both handlers, and getDb()
 *     is called first with both accessors required truthy — preserved exactly, so
 *     a misconfigured server never reaches a query or a write.
 *   - Read scoping is delegated to getPropertyLeads via { uid, isSuperAdmin }.
 *     Unlike property-notes, the service signature REQUIRES a scope argument, so
 *     there is no unscoped call path to guard against here.
 *   - Save keeps the original's two different propertyId coercions: the GET
 *     destructures req.params and stringifies at the call site, while the POST
 *     stringifies up front. Both end up identical; the shapes were not normalised.
 *   - req.body is destructured OUTSIDE the try on POST, exactly as the original
 *     did. That is not an oversight: a bodyless POST therefore throws before the
 *     try block and surfaces as Express's default 500 rather than the JSON error
 *     contract. Preserved because changing it would change the API contract.
 *   - budgetZar uses a truthiness test, not a nullish one: 0 and '' become
 *     undefined, and a non-numeric string becomes NaN and is forwarded as-is.
 *     Characterised by tests rather than fixed.
 *   - userEmail falls back to '' when the verified token carries no email.
 *
 * AI AGENT NOTES:
 *   - Do not drop requireAuth() from the registration site in server.ts — the
 *     parity test and the fail-closed contract both depend on it staying there.
 *   - Never take uid or email from req.body. Identity comes only from the verified
 *     token resolved upstream.
 *   - Do not "tidy" the falsy-budgetZar or bodyless-POST behaviors in a refactor
 *     slice; either is a contract change and needs its own authorized task.
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import type { App } from 'firebase-admin/app';
import type {
  getPropertyLeads as GetPropertyLeads,
  savePropertyLead as SavePropertyLead,
} from '../../db/operations.ts';
import {
  isValidPopiaLawfulBasis,
  isValidPopiaLeadSource,
  parseOptionalIsoTimestamp,
} from '../../utils/popiaCompliance.ts';

export interface PropertyLeadsRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  getPropertyLeads: typeof GetPropertyLeads;
  savePropertyLead: typeof SavePropertyLead;
}

/** GET /api/db/property-leads/:propertyId — list, scoped to the caller. */
export function createListPropertyLeadsHandler(
  deps: PropertyLeadsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return res.status(500).json({ error: 'Firebase Admin not initialized' });

    const { propertyId } = req.params;

    try {
      // Bearer verify handled by requireAuth (Phase 2); ownership scoping via
      // RequesterScope (Phase C): super_admin sees all, others only own rows.
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const leads = await deps.getPropertyLeads(String(propertyId), db, { uid: decodedToken.uid, isSuperAdmin: identity.isSuperAdmin });
      res.json(leads);
    } catch (err: any) {
      console.error('[API] Loading leads failed:', err);
      sendSafeError(res, err, { message: 'Failed to fetch property leads.' });
    }
  };
}

/** POST /api/db/property-leads/:propertyId — create a lead for property intake. */
export function createSavePropertyLeadHandler(
  deps: PropertyLeadsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return res.status(500).json({ error: 'Firebase Admin not initialized' });
    const propertyId = String(req.params.propertyId);
    // No `?? {}` here on purpose: the original inline handler destructured req.body
    // outside the try, so a bodyless POST threw before the try block.
    const {
      clientName,
      clientContact,
      interestLevel,
      notes,
      budgetZar,
      source,
      lawfulBasis,
      noticeSentAt,
      marketingOptIn,
      marketingOptOutAt,
    } = req.body;

    if (!isValidPopiaLeadSource(source)) {
      return res.status(400).json({
        error: 'A valid POPIA s12 lead source is required before recording a lead.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (!isValidPopiaLawfulBasis(lawfulBasis)) {
      return res.status(400).json({
        error: 'A valid POPIA s11/s12 lawful basis is required before recording a lead.',
        code: 'VALIDATION_ERROR',
      });
    }

    const parsedNoticeSentAt = parseOptionalIsoTimestamp(noticeSentAt);
    if (parsedNoticeSentAt === undefined) {
      return res.status(400).json({
        error: 'Invalid POPIA s18 noticeSentAt timestamp; expected an ISO-8601 date string.',
        code: 'VALIDATION_ERROR',
      });
    }

    const normalizedMarketingOptIn = Boolean(marketingOptIn);
    const parsedMarketingOptOutAt = parseOptionalIsoTimestamp(marketingOptOutAt);
    if (parsedMarketingOptOutAt === undefined) {
      return res.status(400).json({
        error: 'Invalid POPIA s69 marketingOptOutAt timestamp; expected an ISO-8601 date string.',
        code: 'VALIDATION_ERROR',
      });
    }

    // Bearer verify handled by requireAuth (Phase 2).
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';
      const tenantId = identity?.tenantId || uid;

      const savedLead = await deps.savePropertyLead(propertyId, {
        userUid: uid,
        userEmail: email,
        clientName: clientName || '',
        clientContact: clientContact || '',
        interestLevel: interestLevel || 'cold',
        notes: notes || '',
        budgetZar: budgetZar ? Number(budgetZar) : undefined,
        source: source.trim(),
        lawfulBasis: lawfulBasis.trim(),
        noticeSentAt: parsedNoticeSentAt,
        marketingOptIn: normalizedMarketingOptIn,
        marketingOptOutAt: normalizedMarketingOptIn ? null : parsedMarketingOptOutAt,
      }, db, tenantId);

      res.json({ success: true, lead: savedLead });
    } catch (err: any) {
      console.error('[API] Registering lead failed:', err);
      sendSafeError(res, err, { message: 'Failed to record lead.' });
    }
  };
}
