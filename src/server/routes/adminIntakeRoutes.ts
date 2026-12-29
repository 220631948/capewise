/**
 * ============================================================
 * FILE: src/server/routes/adminIntakeRoutes.ts
 * PURPOSE:
 *   Dependency-injected Express handlers for Super Admin intake triage:
 *   listing, filtering, and updating status on pilot_interest leads and
 *   support_tickets with updatedAt and updatedByUid audit metadata.
 *
 * RESPONSIBILITIES:
 *   - GET /api/admin/intake/leads — list and filter pilot_interest documents
 *   - PATCH /api/admin/intake/leads/:id — validate and persist lead status update
 *   - GET /api/admin/intake/tickets — list and filter support_tickets documents
 *   - PATCH /api/admin/intake/tickets/:id — validate and persist ticket status update
 *   - Normalize Firestore Timestamp values to ISO strings for consistent UI display
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts behind impersonateLimiter + adminRequireRole(['super_admin']).
 *   Pure dependency injection allows unit tests to verify RBAC, filtering,
 *   validation, and audit updates without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - AdminIntakeRoutesDeps
 *   - createAdminIntakeListLeadsHandler
 *   - createAdminIntakeUpdateLeadStatusHandler
 *   - createAdminIntakeListTicketsHandler
 *   - createAdminIntakeUpdateTicketStatusHandler
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler type imports)
 *   - ../authGuard (AuthedRequest)
 *   - ../http/sendSafeError (sendSafeError)
 *   - ../../lib/intake (status allowlists, guards, DTO types)
 *
 * DATA FLOW:
 *   Input: Super-admin authenticated Express requests with optional query filters
 *          or JSON { status } body
 *   Output: JSON lists with summary counts, or updated record with audit fields
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to expose pilot_interest and support_tickets for
 *     Super Admin triage.
 *
 * AI AGENT NOTES:
 *   - Keep adminRequireRole(['super_admin']) adjacent to each route registration
 *     in server.ts so route-auth-parity tests can verify the guard statically.
 *   - Never log buyer emails, lead notes, or ticket message bodies.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  INTAKE_LEAD_STATUSES,
  INTAKE_TICKET_STATUSES,
  isIntakeLeadStatus,
  isIntakeNotificationStatus,
  isIntakeTicketStatus,
  isPrioritySupportCategory,
  type AdminIntakeLead,
  type AdminIntakeTicket,
  type IntakeLeadStatus,
  type IntakeTicketStatus,
} from '../../lib/intake.ts';

export interface IntakeFirestoreDocSnapLike {
  id: string;
  exists?: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface IntakeFirestoreQuerySnapLike {
  docs: IntakeFirestoreDocSnapLike[];
}

export interface IntakeFirestoreDocRefLike {
  get: () => Promise<IntakeFirestoreDocSnapLike>;
  set: (
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => Promise<unknown>;
}

export interface IntakeFirestoreQueryLike {
  orderBy?: (field: string, direction?: 'asc' | 'desc') => IntakeFirestoreQueryLike;
  limit?: (n: number) => IntakeFirestoreQueryLike;
  get: () => Promise<IntakeFirestoreQuerySnapLike>;
}

export interface IntakeFirestoreCollectionLike extends IntakeFirestoreQueryLike {
  doc: (id: string) => IntakeFirestoreDocRefLike;
}

export interface IntakeFirestoreLike {
  collection: (name: string) => IntakeFirestoreCollectionLike;
}

export interface AdminIntakeRoutesDeps {
  getDb: () => IntakeFirestoreLike | null;
  now?: () => Date;
}

const SAFE_DOC_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

function serializeTimestamp(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const record = value as {
      toDate?: () => Date;
      _seconds?: number;
      seconds?: number;
    };
    if (typeof record.toDate === 'function') {
      try {
        return record.toDate().toISOString();
      } catch {
        return null;
      }
    }
    const sec =
      typeof record._seconds === 'number'
        ? record._seconds
        : typeof record.seconds === 'number'
          ? record.seconds
          : null;
    if (sec !== null) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return null;
}

function parseLimit(raw: unknown, fallback = 100): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), 200);
}

function sortByCreatedAtDesc<T extends { createdAt: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

function mapLeadDoc(doc: IntakeFirestoreDocSnapLike): AdminIntakeLead {
  const data = doc.data() ?? {};
  const status: IntakeLeadStatus = isIntakeLeadStatus(data.status)
    ? data.status
    : 'new';
  return {
    id: doc.id,
    email: typeof data.email === 'string' ? data.email : '',
    intent: typeof data.intent === 'string' ? data.intent : 'general',
    source: typeof data.source === 'string' ? data.source : 'pricing',
    erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : null,
    suburb: typeof data.suburb === 'string' ? data.suburb : null,
    note: typeof data.note === 'string' ? data.note : null,
    status,
    notificationStatus: isIntakeNotificationStatus(data.notificationStatus)
      ? data.notificationStatus
      : null,
    notifiedAt: serializeTimestamp(data.notifiedAt),
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
    updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : null,
  };
}

function mapTicketDoc(doc: IntakeFirestoreDocSnapLike): AdminIntakeTicket {
  const data = doc.data() ?? {};
  const status: IntakeTicketStatus = isIntakeTicketStatus(data.status)
    ? data.status
    : 'open';
  return {
    id: doc.id,
    referenceId:
      typeof data.referenceId === 'string' && data.referenceId.length > 0
        ? data.referenceId
        : doc.id,
    email: typeof data.email === 'string' ? data.email : '',
    category:
      typeof data.category === 'string' ? data.category : 'general_question',
    message: typeof data.message === 'string' ? data.message : '',
    erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : null,
    suburb: typeof data.suburb === 'string' ? data.suburb : null,
    source: typeof data.source === 'string' ? data.source : 'support_page',
    uid: typeof data.uid === 'string' ? data.uid : null,
    status,
    notificationStatus: isIntakeNotificationStatus(data.notificationStatus)
      ? data.notificationStatus
      : null,
    notifiedAt: serializeTimestamp(data.notifiedAt),
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
    updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : null,
  };
}

async function fetchCollectionDocs(
  collectionRef: IntakeFirestoreCollectionLike,
  maxDocs: number,
): Promise<IntakeFirestoreDocSnapLike[]> {
  try {
    let queryRef: IntakeFirestoreQueryLike = collectionRef;
    if (typeof queryRef.orderBy === 'function') {
      queryRef = queryRef.orderBy('createdAt', 'desc');
    }
    if (typeof queryRef.limit === 'function') {
      queryRef = queryRef.limit(maxDocs);
    }
    const snap = await queryRef.get();
    return snap.docs;
  } catch {
    // Fallback if a collection contains legacy records lacking createdAt index entries.
    const snap = await collectionRef.get();
    return snap.docs;
  }
}

export function createAdminIntakeListLeadsHandler(
  deps: AdminIntakeRoutesDeps,
): RequestHandler {
  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({
        success: false,
        error: 'Intake store is temporarily unavailable.',
        code: 'INTAKE_STORE_UNAVAILABLE',
      });
    }

    try {
      const statusFilter =
        typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const intentFilter =
        typeof req.query.intent === 'string' ? req.query.intent.trim() : '';
      const limit = parseLimit(req.query.limit, 100);

      if (statusFilter && statusFilter !== 'all' && !isIntakeLeadStatus(statusFilter)) {
        return res.status(400).json({
          success: false,
          error: `Invalid lead status filter. Allowed values: ${INTAKE_LEAD_STATUSES.join(', ')}.`,
          code: 'INVALID_LEAD_STATUS_FILTER',
        });
      }

      const docs = await fetchCollectionDocs(db.collection('pilot_interest'), 250);
      const allLeads = sortByCreatedAtDesc(docs.map(mapLeadDoc));

      const counts = {
        total: allLeads.length,
        new: allLeads.filter((l) => l.status === 'new').length,
        contacted: allLeads.filter((l) => l.status === 'contacted').length,
        qualified: allLeads.filter((l) => l.status === 'qualified').length,
        closed: allLeads.filter((l) => l.status === 'closed').length,
      };

      let filtered = allLeads;
      if (statusFilter && statusFilter !== 'all') {
        filtered = filtered.filter((l) => l.status === statusFilter);
      }
      if (intentFilter && intentFilter !== 'all') {
        filtered = filtered.filter((l) => l.intent === intentFilter);
      }

      return res.json({
        success: true,
        leads: filtered.slice(0, limit),
        counts,
      });
    } catch (err) {
      return sendSafeError(res, err);
    }
  };
}

export function createAdminIntakeUpdateLeadStatusHandler(
  deps: AdminIntakeRoutesDeps,
): RequestHandler {
  const nowFn = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({
        success: false,
        error: 'Intake store is temporarily unavailable.',
        code: 'INTAKE_STORE_UNAVAILABLE',
      });
    }

    const leadId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!SAFE_DOC_ID_REGEX.test(leadId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid lead identifier.',
        code: 'INVALID_LEAD_ID',
      });
    }

    const nextStatus = req.body?.status;
    if (!isIntakeLeadStatus(nextStatus)) {
      return res.status(400).json({
        success: false,
        error: `Invalid lead status. Allowed values: ${INTAKE_LEAD_STATUSES.join(', ')}.`,
        code: 'INVALID_LEAD_STATUS',
      });
    }

    try {
      const docRef = db.collection('pilot_interest').doc(leadId);
      const snap = await docRef.get();
      const exists = snap.exists !== undefined ? snap.exists : snap.data() !== undefined;
      if (!exists) {
        return res.status(404).json({
          success: false,
          error: 'Lead not found.',
          code: 'LEAD_NOT_FOUND',
        });
      }

      const updatedAt = nowFn().toISOString();
      const updatedByUid = (req as AuthedRequest).auth?.decodedToken?.uid || null;

      await docRef.set(
        {
          status: nextStatus,
          updatedAt,
          updatedByUid,
        },
        { merge: true },
      );

      console.log(`[ADMIN_INTAKE] lead updated id=${leadId} status=${nextStatus}`);

      return res.json({
        success: true,
        lead: {
          id: leadId,
          status: nextStatus,
          updatedAt,
          updatedByUid,
        },
      });
    } catch (err) {
      return sendSafeError(res, err);
    }
  };
}

export function createAdminIntakeListTicketsHandler(
  deps: AdminIntakeRoutesDeps,
): RequestHandler {
  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({
        success: false,
        error: 'Intake store is temporarily unavailable.',
        code: 'INTAKE_STORE_UNAVAILABLE',
      });
    }

    try {
      const statusFilter =
        typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const categoryFilter =
        typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const limit = parseLimit(req.query.limit, 100);

      if (statusFilter && statusFilter !== 'all' && !isIntakeTicketStatus(statusFilter)) {
        return res.status(400).json({
          success: false,
          error: `Invalid ticket status filter. Allowed values: ${INTAKE_TICKET_STATUSES.join(', ')}.`,
          code: 'INVALID_TICKET_STATUS_FILTER',
        });
      }

      const docs = await fetchCollectionDocs(db.collection('support_tickets'), 250);
      const allTickets = sortByCreatedAtDesc(docs.map(mapTicketDoc));

      const counts = {
        total: allTickets.length,
        open: allTickets.filter((t) => t.status === 'open').length,
        in_progress: allTickets.filter((t) => t.status === 'in_progress').length,
        resolved: allTickets.filter((t) => t.status === 'resolved').length,
        closed: allTickets.filter((t) => t.status === 'closed').length,
        priorityOpen: allTickets.filter(
          (t) =>
            (t.status === 'open' || t.status === 'in_progress') &&
            isPrioritySupportCategory(t.category),
        ).length,
      };

      let filtered = allTickets;
      if (statusFilter && statusFilter !== 'all') {
        filtered = filtered.filter((t) => t.status === statusFilter);
      }
      if (categoryFilter && categoryFilter !== 'all') {
        filtered = filtered.filter((t) => t.category === categoryFilter);
      }

      return res.json({
        success: true,
        tickets: filtered.slice(0, limit),
        counts,
      });
    } catch (err) {
      return sendSafeError(res, err);
    }
  };
}

export function createAdminIntakeUpdateTicketStatusHandler(
  deps: AdminIntakeRoutesDeps,
): RequestHandler {
  const nowFn = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({
        success: false,
        error: 'Intake store is temporarily unavailable.',
        code: 'INTAKE_STORE_UNAVAILABLE',
      });
    }

    const ticketId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!SAFE_DOC_ID_REGEX.test(ticketId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid ticket identifier.',
        code: 'INVALID_TICKET_ID',
      });
    }

    const nextStatus = req.body?.status;
    if (!isIntakeTicketStatus(nextStatus)) {
      return res.status(400).json({
        success: false,
        error: `Invalid ticket status. Allowed values: ${INTAKE_TICKET_STATUSES.join(', ')}.`,
        code: 'INVALID_TICKET_STATUS',
      });
    }

    try {
      const docRef = db.collection('support_tickets').doc(ticketId);
      const snap = await docRef.get();
      const exists = snap.exists !== undefined ? snap.exists : snap.data() !== undefined;
      if (!exists) {
        return res.status(404).json({
          success: false,
          error: 'Support ticket not found.',
          code: 'TICKET_NOT_FOUND',
        });
      }

      const updatedAt = nowFn().toISOString();
      const updatedByUid = (req as AuthedRequest).auth?.decodedToken?.uid || null;

      await docRef.set(
        {
          status: nextStatus,
          updatedAt,
          updatedByUid,
        },
        { merge: true },
      );

      console.log(`[ADMIN_INTAKE] ticket updated id=${ticketId} status=${nextStatus}`);

      return res.json({
        success: true,
        ticket: {
          id: ticketId,
          status: nextStatus,
          updatedAt,
          updatedByUid,
        },
      });
    } catch (err) {
      return sendSafeError(res, err);
    }
  };
}
