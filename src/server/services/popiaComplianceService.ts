/**
 * ============================================================
 * FILE: src/server/services/popiaComplianceService.ts
 * PURPOSE:
 *   Tenant-scoped POPIA (Sections 10, 12, 18, 69) consent, retention,
 *   append-only compliance auditing, and DSAR (Data Subject Access,
 *   Rectification, Marketing Opt-Out, and Erasure) service operating
 *   consistently across Firestore and PostgreSQL.
 *
 * RESPONSIBILITIES:
 *   - Validate POPIA s12 source & lawful basis, s18 notice state, and
 *     s69 marketing opt-in/opt-out fields via Zod schemas.
 *   - Compute deterministic, tenant-scoped HMAC subject fingerprints
 *     so audit records link subjects without retaining erased raw PII.
 *   - Write immutable append-only compliance events to Firestore
 *     `popia_consent_audit` and PostgreSQL `popia_consent_events`.
 *   - Execute tenant-scoped DSAR search, export, rectification,
 *     marketing suppression, and cross-store erasure with audit receipts.
 *
 * ARCHITECTURE ROLE:
 *   Core compliance service consumed by propertyLeadsRoutes.ts,
 *   popiaDsarRoutes.ts, importRoutes.ts, db/operations.ts, and
 *   retentionCleanupService.ts.
 *
 * KEY ELEMENTS:
 *   - POPIA_LEAD_SOURCES, POPIA_LAWFUL_BASES, POPIA_S18_STATUSES
 *   - computeSubjectFingerprint(tenantId, identifier)
 *   - computeRetentionExpiryIso(days, fromDate?)
 *   - recordPopiaAuditEvent(event, firestoreDb, sqlOverride?)
 *   - searchTenantDataSubject, exportTenantDataSubject,
 *     rectifyTenantLead, suppressTenantMarketing, eraseTenantDataSubject
 *
 * DEPENDENCIES:
 *   - node:crypto (HMAC-SHA256)
 *   - zod (validation schemas)
 *   - drizzle-orm + ../../db/index.ts + ../../db/schema.ts (PostgreSQL)
 *
 * DATA FLOW:
 *   Input: Verified tenantId, actor identity, contact identifier / lead metadata
 *   Output: Dual-store updates + immutable audit receipts (zero raw PII in audit)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for full POPIA consent & DSAR lifecycle.
 *
 * AI AGENT NOTES:
 *   - Every DSAR operation MUST filter strictly by verified `tenantId`.
 *   - Never write raw clientName, clientContact, or notes into `popia_consent_audit`
 *     or `popia_consent_events` — use `subjectHash` and non-PII metadata only.
 *   - Never pass `undefined` values in Firestore payloads (`no-undefined-firestore-payload`).
 * ============================================================
 */

import crypto from 'node:crypto';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { db as sqlDb, isSqlActive } from '../../db/index.ts';
import * as sqlSchema from '../../db/schema.ts';

export const POPIA_LEAD_SOURCES = [
  'direct_inquiry',
  'agent_referral',
  'public_record',
  'third_party_broker',
  'client_portal',
] as const;

export type PopiaLeadSource = (typeof POPIA_LEAD_SOURCES)[number];

export const POPIA_LAWFUL_BASES = [
  'consent',
  'contract',
  'legal_obligation',
  'legitimate_interest',
  'public_record',
] as const;

export type PopiaLawfulBasis = (typeof POPIA_LAWFUL_BASES)[number];

export const POPIA_S18_STATUSES = [
  'pending',
  'sent',
  'acknowledged',
  'exempt',
] as const;

export type PopiaS18NoticeStatus = (typeof POPIA_S18_STATUSES)[number];

export type PopiaAuditEventType =
  | 'lead_captured'
  | 's18_notice_sent'
  | 's18_notice_acknowledged'
  | 's69_opt_in'
  | 's69_opt_out'
  | 'dsar_export'
  | 'dsar_rectify'
  | 'dsar_erasure'
  | 'csv_import_attested'
  | 'retention_purge';

export const DEFAULT_LEAD_RETENTION_DAYS = 365;
export const UNCONSENTED_LEAD_RETENTION_DAYS = 30;
export const DEFAULT_IMPORT_RETENTION_DAYS = 90;

export const popiaLeadCaptureSchema = z.object({
  source: z.enum(POPIA_LEAD_SOURCES),
  lawfulBasis: z.enum(POPIA_LAWFUL_BASES),
  s18NoticeStatus: z.enum(POPIA_S18_STATUSES),
  s18NoticeConfirmed: z.literal(true),
  s69MarketingOptIn: z.boolean().default(false),
  retentionDays: z.number().int().min(1).max(1825).optional(),
});

export type PopiaLeadCaptureInput = z.infer<typeof popiaLeadCaptureSchema>;

export const popiaLeadConsentUpdateSchema = z.object({
  s18NoticeStatus: z.enum(POPIA_S18_STATUSES).optional(),
  s69MarketingOptIn: z.boolean().optional(),
});

export interface PopiaAuditEventInput {
  tenantId: string;
  leadId?: number | null;
  firestoreLeadId?: string | null;
  subjectHash: string;
  eventType: PopiaAuditEventType;
  lawfulBasis?: string | null;
  source?: string | null;
  actorUid: string;
  actorEmail?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface PopiaAuditReceipt {
  receiptId: string;
  tenantId: string;
  eventType: PopiaAuditEventType;
  subjectHash: string;
  actorUid: string;
  recordedAt: string;
  storesRecorded: {
    firestore: boolean;
    postgresql: boolean;
  };
}

export interface PopiaActor {
  uid: string;
  email: string;
}

export interface PopiaLeadRecord {
  id: string;
  store: 'firestore' | 'postgresql';
  firestoreDocId: string | null;
  sqlId: number | null;
  tenantId: string;
  propertyId: string;
  clientName: string;
  clientContact: string;
  interestLevel: string;
  notes: string;
  budgetZar: number | null;
  source: string;
  lawfulBasis: string;
  s18NoticeStatus: string;
  s18NotifiedAt: string | null;
  s69MarketingOptIn: boolean;
  s69OptOutAt: string | null;
  retentionExpiresAt: string | null;
  erasedAt: string | null;
  subjectHash: string;
  createdAt: string;
}

export interface PopiaImportAuditEntry {
  jobId: string;
  fileName: string | null;
  ownerId: string;
  rowCount: number;
  lawfulBasis: string | null;
  retentionExpiresAt: string | null;
  rowsPurgedAt: string | null;
  createdAt: number;
}

export interface PopiaAuditLogRow {
  id: string;
  tenantId: string;
  eventType: string;
  subjectHash: string;
  lawfulBasis: string | null;
  source: string | null;
  actorUid: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface DsarSearchResult {
  tenantId: string;
  subjectHash: string;
  leads: PopiaLeadRecord[];
  importAudits: PopiaImportAuditEntry[];
  consentEvents: PopiaAuditLogRow[];
}

export interface DsarActionResult {
  receipt: PopiaAuditReceipt;
  affectedFirestoreLeads: number;
  affectedSqlLeads: number;
}

function getPopiaHashKey(): string {
  const configured = (process.env.POPIA_HASH_SALT || process.env.AUDIT_IP_SALT || '').trim();
  if (configured.length > 0) return configured;
  return 'capewise-popia-dev-fingerprint-salt';
}

/**
 * Normalizes a contact identifier (email or phone) for deterministic matching.
 */
export function normalizeContactIdentifier(identifier: string): string {
  const trimmed = identifier.trim().toLowerCase();
  // Normalize SA phone numbers by stripping spaces/dashes/parens if no @ sign
  if (!trimmed.includes('@') && /^[\d+\-\s()]+$/.test(trimmed)) {
    return trimmed.replace(/[\s\-()]/g, '');
  }
  return trimmed;
}

/**
 * Computes a deterministic, tenant-scoped HMAC-SHA256 fingerprint for a contact
 * identifier. Used to link audit entries without retaining raw PII.
 */
export function computeSubjectFingerprint(tenantId: string, identifier: string): string {
  const normalized = normalizeContactIdentifier(identifier);
  return crypto
    .createHmac('sha256', getPopiaHashKey())
    .update(`${tenantId.trim()}|${normalized}`)
    .digest('hex');
}

export function computeRetentionExpiryIso(days: number, fromDate: Date = new Date()): string {
  const ms = fromDate.getTime() + days * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString();
}

export function resolveLeadRetentionDays(
  s18NoticeStatus: PopiaS18NoticeStatus,
  requestedDays?: number,
): number {
  if (typeof requestedDays === 'number' && Number.isFinite(requestedDays) && requestedDays >= 1) {
    return Math.min(Math.round(requestedDays), 1825);
  }
  return s18NoticeStatus === 'pending'
    ? UNCONSENTED_LEAD_RETENTION_DAYS
    : DEFAULT_LEAD_RETENTION_DAYS;
}

function matchesContactIdentifier(
  lead: { clientContact?: string | null; clientName?: string | null; subjectHash?: string | null },
  query: string,
  expectedHash: string,
): boolean {
  if (lead.subjectHash && lead.subjectHash === expectedHash) return true;
  const normQuery = normalizeContactIdentifier(query);
  if (!normQuery) return false;
  const contact = normalizeContactIdentifier(String(lead.clientContact ?? ''));
  if (contact && (contact === normQuery || contact.includes(normQuery))) return true;
  const name = String(lead.clientName ?? '').trim().toLowerCase();
  if (name && name.includes(normQuery)) return true;
  return false;
}

/**
 * Writes an immutable append-only compliance audit event to Firestore
 * `popia_consent_audit` and PostgreSQL `popia_consent_events` (when active).
 * Never persists raw PII.
 */
export async function recordPopiaAuditEvent(
  event: PopiaAuditEventInput,
  firestoreDb: any,
  opts?: { sqlActive?: boolean },
): Promise<PopiaAuditReceipt> {
  const recordedAt = new Date().toISOString();
  let receiptId = `popia-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  let fsOk = false;
  let sqlOk = false;

  const cleanMetadata = event.metadata ?? {};

  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    try {
      const ref = firestoreDb.collection('popia_consent_audit').doc();
      receiptId = ref.id || receiptId;
      await ref.set({
        id: receiptId,
        tenantId: event.tenantId,
        leadId: event.leadId ?? null,
        firestoreLeadId: event.firestoreLeadId ?? null,
        subjectHash: event.subjectHash,
        eventType: event.eventType,
        lawfulBasis: event.lawfulBasis ?? null,
        source: event.source ?? null,
        actorUid: event.actorUid,
        actorEmail: event.actorEmail ?? null,
        metadata: cleanMetadata,
        createdAt: recordedAt,
      });
      fsOk = true;
    } catch (fsErr) {
      console.error('[POPIA-AUDIT] Firestore audit write failed:', fsErr);
    }
  }

  const sqlEnabled = opts?.sqlActive !== undefined ? opts.sqlActive : await isSqlActive();
  if (sqlEnabled && sqlDb) {
    try {
      await sqlDb.insert(sqlSchema.popiaConsentEvents).values({
        tenantId: event.tenantId,
        leadId: event.leadId ?? null,
        firestoreLeadId: event.firestoreLeadId ?? null,
        subjectHash: event.subjectHash,
        eventType: event.eventType,
        lawfulBasis: event.lawfulBasis ?? null,
        source: event.source ?? null,
        actorUid: event.actorUid,
        actorEmail: event.actorEmail ?? null,
        metadataJson: JSON.stringify(cleanMetadata),
      });
      sqlOk = true;
    } catch (sqlErr) {
      console.error('[POPIA-AUDIT] PostgreSQL audit write failed:', sqlErr);
    }
  }

  return {
    receiptId,
    tenantId: event.tenantId,
    eventType: event.eventType,
    subjectHash: event.subjectHash,
    actorUid: event.actorUid,
    recordedAt,
    storesRecorded: {
      firestore: fsOk,
      postgresql: sqlOk,
    },
  };
}

/**
 * Searches all stored records for a data subject strictly within `tenantId`
 * across Firestore and PostgreSQL.
 */
export async function searchTenantDataSubject(
  tenantId: string,
  identifier: string,
  firestoreDb: any,
): Promise<DsarSearchResult> {
  const subjectHash = computeSubjectFingerprint(tenantId, identifier);
  const leads: PopiaLeadRecord[] = [];
  const seenFirestoreIds = new Set<string>();
  const importAudits: PopiaImportAuditEntry[] = [];
  const consentEvents: PopiaAuditLogRow[] = [];

  // 1. Firestore property_leads scoped strictly to tenantId
  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    const snap = await firestoreDb
      .collection('property_leads')
      .where('tenantId', '==', tenantId)
      .get();

    snap.forEach((doc: any) => {
      const data = doc.data() ?? {};
      if (data.erasedAt) return;
      if (!matchesContactIdentifier(data, identifier, subjectHash)) return;
      seenFirestoreIds.add(doc.id);
      leads.push({
        id: doc.id,
        store: 'firestore',
        firestoreDocId: doc.id,
        sqlId: null,
        tenantId,
        propertyId: String(data.propertyId ?? ''),
        clientName: String(data.clientName ?? ''),
        clientContact: String(data.clientContact ?? ''),
        interestLevel: String(data.interestLevel ?? 'cold'),
        notes: String(data.notes ?? ''),
        budgetZar: typeof data.budgetZar === 'number' ? data.budgetZar : null,
        source: String(data.source ?? 'direct_inquiry'),
        lawfulBasis: String(data.lawfulBasis ?? 'consent'),
        s18NoticeStatus: String(data.s18NoticeStatus ?? 'pending'),
        s18NotifiedAt: typeof data.s18NotifiedAt === 'string' ? data.s18NotifiedAt : null,
        s69MarketingOptIn: Boolean(data.s69MarketingOptIn),
        s69OptOutAt: typeof data.s69OptOutAt === 'string' ? data.s69OptOutAt : null,
        retentionExpiresAt: typeof data.retentionExpiresAt === 'string' ? data.retentionExpiresAt : null,
        erasedAt: typeof data.erasedAt === 'string' ? data.erasedAt : null,
        subjectHash: String(data.subjectHash ?? subjectHash),
        createdAt: String(data.createdAt ?? ''),
      });
    });

    // 2. Tenant import_jobs audit metadata (never returns raw PII rows)
    try {
      const importsSnap = await firestoreDb
        .collection('import_jobs')
        .where('tenantId', '==', tenantId)
        .get();
      importsSnap.forEach((doc: any) => {
        const d = doc.data() ?? {};
        const att = d.popiaAttestation as { lawfulBasis?: string } | undefined;
        importAudits.push({
          jobId: String(d.jobId ?? doc.id),
          fileName: typeof d.fileName === 'string' ? d.fileName : null,
          ownerId: String(d.ownerId ?? ''),
          rowCount: typeof d.rowCount === 'number' ? d.rowCount : 0,
          lawfulBasis: typeof att?.lawfulBasis === 'string' ? att.lawfulBasis : null,
          retentionExpiresAt: typeof d.retentionExpiresAt === 'string' ? d.retentionExpiresAt : null,
          rowsPurgedAt: typeof d.rowsPurgedAt === 'string' ? d.rowsPurgedAt : null,
          createdAt: typeof d.createdAt === 'number' ? d.createdAt : 0,
        });
      });
    } catch {
      // Optional collection in mock environments
    }

    // 3. Tenant consent audit events matching subjectHash
    try {
      const auditSnap = await firestoreDb
        .collection('popia_consent_audit')
        .where('tenantId', '==', tenantId)
        .get();
      auditSnap.forEach((doc: any) => {
        const d = doc.data() ?? {};
        if (d.subjectHash !== subjectHash) return;
        consentEvents.push({
          id: doc.id,
          tenantId,
          eventType: String(d.eventType ?? ''),
          subjectHash: String(d.subjectHash ?? ''),
          lawfulBasis: typeof d.lawfulBasis === 'string' ? d.lawfulBasis : null,
          source: typeof d.source === 'string' ? d.source : null,
          actorUid: String(d.actorUid ?? ''),
          metadata: d.metadata && typeof d.metadata === 'object' ? (d.metadata as Record<string, unknown>) : null,
          createdAt: String(d.createdAt ?? ''),
        });
      });
    } catch {
      // Optional collection in mock environments
    }
  }

  // 4. PostgreSQL property_leads scoped strictly to tenantId
  if (await isSqlActive()) {
    try {
      const sqlRows = await sqlDb
        .select()
        .from(sqlSchema.propertyLeads)
        .where(eq(sqlSchema.propertyLeads.tenantId, tenantId))
        .orderBy(desc(sqlSchema.propertyLeads.createdAt));

      for (const row of sqlRows) {
        if (row.erasedAt) continue;
        if (!matchesContactIdentifier(row, identifier, subjectHash)) continue;
        if (row.firestoreDocId && seenFirestoreIds.has(row.firestoreDocId)) {
          // Attach sqlId to already-found Firestore record
          const existing = leads.find((l) => l.firestoreDocId === row.firestoreDocId);
          if (existing) existing.sqlId = row.id;
          continue;
        }
        leads.push({
          id: String(row.id),
          store: 'postgresql',
          firestoreDocId: row.firestoreDocId ?? null,
          sqlId: row.id,
          tenantId,
          propertyId: row.propertyId,
          clientName: row.clientName,
          clientContact: row.clientContact,
          interestLevel: row.interestLevel,
          notes: row.notes ?? '',
          budgetZar: row.budgetZar ?? null,
          source: row.source,
          lawfulBasis: row.lawfulBasis,
          s18NoticeStatus: row.s18NoticeStatus,
          s18NotifiedAt: row.s18NotifiedAt ? row.s18NotifiedAt.toISOString() : null,
          s69MarketingOptIn: row.s69MarketingOptIn,
          s69OptOutAt: row.s69OptOutAt ? row.s69OptOutAt.toISOString() : null,
          retentionExpiresAt: row.retentionExpiresAt ? row.retentionExpiresAt.toISOString() : null,
          erasedAt: row.erasedAt ? row.erasedAt.toISOString() : null,
          subjectHash: row.subjectHash || subjectHash,
          createdAt: row.createdAt ? row.createdAt.toISOString() : '',
        });
      }
    } catch (sqlErr) {
      console.error('[POPIA-DSAR] SQL search failed:', sqlErr);
    }
  }

  consentEvents.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    tenantId,
    subjectHash,
    leads,
    importAudits,
    consentEvents,
  };
}

/**
 * Exports all data-subject records for a verified tenant and records an
 * immutable `dsar_export` audit receipt.
 */
export async function exportTenantDataSubject(
  tenantId: string,
  identifier: string,
  actor: PopiaActor,
  firestoreDb: any,
): Promise<{ exportBundle: DsarSearchResult & { exportedAt: string }; receipt: PopiaAuditReceipt }> {
  const found = await searchTenantDataSubject(tenantId, identifier, firestoreDb);
  const receipt = await recordPopiaAuditEvent(
    {
      tenantId,
      subjectHash: found.subjectHash,
      eventType: 'dsar_export',
      actorUid: actor.uid,
      actorEmail: actor.email,
      metadata: {
        leadsExported: found.leads.length,
        importAuditsExported: found.importAudits.length,
      },
    },
    firestoreDb,
  );

  return {
    exportBundle: {
      ...found,
      exportedAt: receipt.recordedAt,
    },
    receipt,
  };
}

/**
 * Rectifies a tenant-owned lead across Firestore and PostgreSQL and records an
 * immutable `dsar_rectify` audit receipt (without storing raw PII in the audit).
 */
export async function rectifyTenantLead(
  tenantId: string,
  input: {
    leadId: string;
    clientName?: string;
    clientContact?: string;
    notes?: string;
  },
  actor: PopiaActor,
  firestoreDb: any,
): Promise<DsarActionResult> {
  let affectedFirestore = 0;
  let affectedSql = 0;
  let subjectHash = computeSubjectFingerprint(tenantId, input.clientContact || input.leadId);
  const updatedFields: string[] = [];

  if (input.clientName !== undefined) updatedFields.push('clientName');
  if (input.clientContact !== undefined) updatedFields.push('clientContact');
  if (input.notes !== undefined) updatedFields.push('notes');

  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    const docRef = firestoreDb.collection('property_leads').doc(input.leadId);
    const snap = await docRef.get();
    if (snap.exists) {
      const data = snap.data() ?? {};
      if (data.tenantId !== tenantId) {
        throw new Error('FORBIDDEN_CROSS_TENANT');
      }
      const nextContact = input.clientContact ?? String(data.clientContact ?? '');
      subjectHash = computeSubjectFingerprint(tenantId, nextContact || input.leadId);
      const patch: Record<string, unknown> = {
        subjectHash,
        updatedAt: new Date().toISOString(),
      };
      if (input.clientName !== undefined) patch.clientName = input.clientName;
      if (input.clientContact !== undefined) patch.clientContact = input.clientContact;
      if (input.notes !== undefined) patch.notes = input.notes;
      await docRef.update(patch);
      affectedFirestore = 1;
    }
  }

  if (await isSqlActive()) {
    try {
      const numericId = Number(input.leadId);
      const condition = Number.isInteger(numericId)
        ? and(eq(sqlSchema.propertyLeads.tenantId, tenantId), eq(sqlSchema.propertyLeads.id, numericId))
        : and(eq(sqlSchema.propertyLeads.tenantId, tenantId), eq(sqlSchema.propertyLeads.firestoreDocId, input.leadId));

      const sqlPatch: Record<string, unknown> = { subjectHash };
      if (input.clientName !== undefined) sqlPatch.clientName = input.clientName;
      if (input.clientContact !== undefined) sqlPatch.clientContact = input.clientContact;
      if (input.notes !== undefined) sqlPatch.notes = input.notes;

      const updated = await sqlDb
        .update(sqlSchema.propertyLeads)
        .set(sqlPatch)
        .where(condition)
        .returning({ id: sqlSchema.propertyLeads.id });
      affectedSql = updated.length;
    } catch (sqlErr) {
      console.error('[POPIA-DSAR] SQL rectify failed:', sqlErr);
    }
  }

  const receipt = await recordPopiaAuditEvent(
    {
      tenantId,
      firestoreLeadId: input.leadId,
      subjectHash,
      eventType: 'dsar_rectify',
      actorUid: actor.uid,
      actorEmail: actor.email,
      metadata: {
        fieldsRectified: updatedFields.join(','),
        affectedFirestore,
        affectedSql,
      },
    },
    firestoreDb,
  );

  return {
    receipt,
    affectedFirestoreLeads: affectedFirestore,
    affectedSqlLeads: affectedSql,
  };
}

/**
 * Records a POPIA Section 69 direct-marketing opt-out across Firestore and
 * PostgreSQL for all matching leads in the verified tenant.
 */
export async function suppressTenantMarketing(
  tenantId: string,
  identifier: string,
  actor: PopiaActor,
  firestoreDb: any,
): Promise<DsarActionResult> {
  const subjectHash = computeSubjectFingerprint(tenantId, identifier);
  const nowIso = new Date().toISOString();
  let affectedFirestore = 0;
  let affectedSql = 0;

  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    const snap = await firestoreDb
      .collection('property_leads')
      .where('tenantId', '==', tenantId)
      .get();

    for (const doc of snap.docs ?? []) {
      const data = doc.data() ?? {};
      if (data.erasedAt) continue;
      if (!matchesContactIdentifier(data, identifier, subjectHash)) continue;
      await doc.ref.update({
        s69MarketingOptIn: false,
        s69OptOutAt: nowIso,
        updatedAt: nowIso,
      });
      affectedFirestore += 1;
    }
  }

  if (await isSqlActive()) {
    try {
      const rows = await sqlDb
        .select()
        .from(sqlSchema.propertyLeads)
        .where(eq(sqlSchema.propertyLeads.tenantId, tenantId));

      for (const row of rows) {
        if (row.erasedAt) continue;
        if (!matchesContactIdentifier(row, identifier, subjectHash)) continue;
        await sqlDb
          .update(sqlSchema.propertyLeads)
          .set({
            s69MarketingOptIn: false,
            s69OptOutAt: new Date(nowIso),
          })
          .where(and(eq(sqlSchema.propertyLeads.id, row.id), eq(sqlSchema.propertyLeads.tenantId, tenantId)));
        affectedSql += 1;
      }
    } catch (sqlErr) {
      console.error('[POPIA-DSAR] SQL opt-out failed:', sqlErr);
    }
  }

  const receipt = await recordPopiaAuditEvent(
    {
      tenantId,
      subjectHash,
      eventType: 's69_opt_out',
      actorUid: actor.uid,
      actorEmail: actor.email,
      metadata: {
        affectedFirestore,
        affectedSql,
      },
    },
    firestoreDb,
  );

  return {
    receipt,
    affectedFirestoreLeads: affectedFirestore,
    affectedSqlLeads: affectedSql,
  };
}

/**
 * Erases personal data for a data subject across Firestore and PostgreSQL
 * within the verified tenant and writes an immutable `dsar_erasure` audit
 * receipt containing ZERO raw PII.
 */
export async function eraseTenantDataSubject(
  tenantId: string,
  identifier: string,
  actor: PopiaActor,
  firestoreDb: any,
): Promise<DsarActionResult> {
  const subjectHash = computeSubjectFingerprint(tenantId, identifier);
  let affectedFirestore = 0;
  let affectedSql = 0;

  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    const snap = await firestoreDb
      .collection('property_leads')
      .where('tenantId', '==', tenantId)
      .get();

    for (const doc of snap.docs ?? []) {
      const data = doc.data() ?? {};
      if (!matchesContactIdentifier(data, identifier, subjectHash)) continue;
      await doc.ref.delete();
      affectedFirestore += 1;
    }
  }

  if (await isSqlActive()) {
    try {
      const rows = await sqlDb
        .select()
        .from(sqlSchema.propertyLeads)
        .where(eq(sqlSchema.propertyLeads.tenantId, tenantId));

      for (const row of rows) {
        if (!matchesContactIdentifier(row, identifier, subjectHash)) continue;
        await sqlDb
          .delete(sqlSchema.propertyLeads)
          .where(and(eq(sqlSchema.propertyLeads.id, row.id), eq(sqlSchema.propertyLeads.tenantId, tenantId)));
        affectedSql += 1;
      }
    } catch (sqlErr) {
      console.error('[POPIA-DSAR] SQL erasure failed:', sqlErr);
    }
  }

  const receipt = await recordPopiaAuditEvent(
    {
      tenantId,
      subjectHash,
      eventType: 'dsar_erasure',
      actorUid: actor.uid,
      actorEmail: actor.email,
      metadata: {
        erasedFirestoreLeads: affectedFirestore,
        erasedSqlLeads: affectedSql,
      },
    },
    firestoreDb,
  );

  return {
    receipt,
    affectedFirestoreLeads: affectedFirestore,
    affectedSqlLeads: affectedSql,
  };
}

/**
 * Lists recent append-only POPIA compliance audit events for a verified tenant.
 */
export async function listTenantPopiaAuditEvents(
  tenantId: string,
  firestoreDb: any,
  limit = 50,
): Promise<PopiaAuditLogRow[]> {
  const events: PopiaAuditLogRow[] = [];
  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    const snap = await firestoreDb
      .collection('popia_consent_audit')
      .where('tenantId', '==', tenantId)
      .get();

    snap.forEach((doc: any) => {
      const d = doc.data() ?? {};
      events.push({
        id: doc.id,
        tenantId,
        eventType: String(d.eventType ?? ''),
        subjectHash: String(d.subjectHash ?? ''),
        lawfulBasis: typeof d.lawfulBasis === 'string' ? d.lawfulBasis : null,
        source: typeof d.source === 'string' ? d.source : null,
        actorUid: String(d.actorUid ?? ''),
        metadata: d.metadata && typeof d.metadata === 'object' ? (d.metadata as Record<string, unknown>) : null,
        createdAt: String(d.createdAt ?? ''),
      });
    });
  }

  events.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return events.slice(0, Math.min(Math.max(limit, 1), 200));
}
