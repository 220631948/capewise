/**
 * ============================================================
 * FILE: src/db/operations.ts
 * PURPOSE:
 *   SQL-backed data operations that mirror or supplement Firestore
 *   records: user synchronization, property notes, field observations
 *   and CRM property-lead intake. Guards all queries behind an
 *   isSqlActive() flag so the app works without Postgres configured.
 *
 * RESPONSIBILITIES:
 *   - Sync a Firebase user into the users table
 *   - CRUD for property notes and field observations (SQL + Firestore)
 *   - CRM/property-lead record creation and queries
 *   - Graceful no-op fallback when SQL is not active
 *   - Read-side ownership scoping via RequesterScope/applyRequesterScope
 *     (Phase C): getters take a verified scope and filter rows by owner
 *     uid unless the requester is super_admin
 *
 * ARCHITECTURE ROLE:
 *   Data-access layer binding Drizzle ORM to feature workflows.
 *
 * KEY ELEMENTS:
 *   - isSqlActive(), syncUser, getPropertyNotes
 *   - Field observation + property-lead helpers (Firestore mirror)
 *   - RequesterScope, applyRequesterScope (ownership filter)
 *
 * DEPENDENCIES:
 *   - ./index (sqlDb), ./schema (sqlSchema)
 *   - drizzle-orm (eq, desc), @/lib/firebase (db)
 *
 * DATA FLOW:
 *   Input:
 *     firestoreDb: any, user/property/lead payloads
 *   Output:
 *     Firestore writes + SQL upserts depending on isSqlActive()
 *
 * CHANGE NOTES:
 *   - SQL gated by process.env.SQL_HOST.
 *   - Phase C (Task 1): getPropertyNotes/getFieldObservations/getPropertyLeads
 *     take a required RequesterScope third arg and filter SQL + Firestore
 *     return paths by owner uid (super_admin bypass); catch->[] unchanged.
 *
 * AI AGENT NOTES:
 *   - Keep fallback paths in sync with SQL behavior.
 * ============================================================
 */
import { db as sqlDb } from './index.ts';
import * as sqlSchema from './schema.ts';
import { eq, desc, sql } from 'drizzle-orm';
import {
  computeSubjectFingerprint,
  computeRetentionExpiryIso,
  resolveLeadRetentionDays,
  recordPopiaAuditEvent,
} from '../server/services/popiaComplianceService.ts';

// Health-check cache for isSqlActive() — avoids hammering PostgreSQL on every
// operation. Cached result is valid for 30 seconds.
let sqlHealthCache: { active: boolean; checkedAt: number } | null = null;
const SQL_HEALTH_TTL_MS = 30_000;

// Helper to determine if custom Cloud SQL connection is configured and active.
// Performs a lightweight SELECT 1 health check (cached) so the app fails fast
// when SQL_HOST is set but PostgreSQL isn't reachable, rather than on the first
// query. Returns false when SQL_HOST is unset (Firestore-only mode).
export const isSqlActive = async (): Promise<boolean> => {
  if (!process.env.SQL_HOST) return false;

  const now = Date.now();
  if (sqlHealthCache && now - sqlHealthCache.checkedAt < SQL_HEALTH_TTL_MS) {
    return sqlHealthCache.active;
  }

  try {
    await sqlDb.execute(sql`SELECT 1`);
    sqlHealthCache = { active: true, checkedAt: now };
    return true;
  } catch {
    sqlHealthCache = { active: false, checkedAt: now };
    return false;
  }
};

// Phase C (Task 1): verified requester scope for read-side ownership.
// super_admin sees all rows; everyone else sees only rows stamped with
// their own uid (and matching tenantId when tenant-scoped).
// Deny-by-default: rows with an empty userUid never match.
export interface RequesterScope {
  uid: string;
  isSuperAdmin: boolean;
  tenantId?: string;
}

export function applyRequesterScope<T extends { userUid?: string | null; tenantId?: string | null }>(
  rows: T[],
  scope: RequesterScope
): T[] {
  if (scope.isSuperAdmin) return rows;
  return rows.filter((row) => {
    const ownerMatches = (row.userUid || '') === scope.uid;
    if (!ownerMatches) return false;
    if (scope.tenantId && row.tenantId && row.tenantId !== scope.tenantId) {
      return false;
    }
    return true;
  });
}

// 1. Sync Firebase UID and email user to SQL DB
export async function syncUser(uid: string, email: string, firestoreDb: any) {
  
  // A. Always sync to Firestore first for backup
  try {
    const userRef = firestoreDb.collection('users').doc(uid);
    await userRef.set({
      uid,
      email,
      lastLoginAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }, { merge: true });
  } catch (err) {
    console.warn('[DB-WARN] Failed to write user sync to Firestore:', err);
  }

  // B. Sync to Cloud SQL PostgreSQL if active
  if (await isSqlActive()) {
    try {
      const result = await sqlDb.insert(sqlSchema.users)
        .values({ uid, email })
        .onConflictDoUpdate({
          target: sqlSchema.users.uid,
          set: { email }
        })
        .returning();
      return result[0];
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to sync user to SQL:', sqlErr);
    }
  }
  
  return null;
}

// 2. Fetch Property Notes (Keep-like notes)
export async function getPropertyNotes(propertyId: string, firestoreDb: any, scope: RequesterScope) {
  
  if (await isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.propertyNotes.id,
        propertyId: sqlSchema.propertyNotes.propertyId,
        title: sqlSchema.propertyNotes.title,
        content: sqlSchema.propertyNotes.content,
        color: sqlSchema.propertyNotes.color,
        isArchived: sqlSchema.propertyNotes.isArchived,
        isPinned: sqlSchema.propertyNotes.isPinned,
        createdAt: sqlSchema.propertyNotes.createdAt,
        updatedAt: sqlSchema.propertyNotes.updatedAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid
      })
      .from(sqlSchema.propertyNotes)
      .innerJoin(sqlSchema.users, eq(sqlSchema.propertyNotes.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.propertyNotes.propertyId, propertyId))
      .orderBy(desc(sqlSchema.propertyNotes.isPinned), desc(sqlSchema.propertyNotes.createdAt));
       
      return applyRequesterScope(results, scope);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to load notes from SQL, falling back to Firestore:', sqlErr);
    }
  }

  // Firestore Fallback
  try {
    const snapshot = await firestoreDb.collection('property_notes')
      .where('propertyId', '==', propertyId)
      .get();
    
    const notes: any[] = [];
    snapshot.forEach((doc: any) => {
      const data = doc.data();
      notes.push({
        id: doc.id, // String ID for firestore
        propertyId: data.propertyId,
        title: data.title,
        content: data.content,
        color: data.color || 'white',
        isArchived: data.isArchived || false,
        isPinned: data.isPinned || false,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        userEmail: data.userEmail || '',
        userUid: data.userUid || ''
      });
    });
    
    // Sort pinned first, then by date desc
    notes.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return applyRequesterScope(notes, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for loading notes:', fsErr);
    return [];
  }
}

// 3. Save / Add a Property Note
export async function savePropertyNote(
  propertyId: string, 
  item: { 
    userUid: string; 
    userEmail: string; 
    title: string; 
    content: string; 
    color?: string; 
    isPinned?: boolean; 
  }, 
  firestoreDb: any,
  tenantId?: string
) {
  const now = new Date().toISOString();

  // A. Always save to Firestore first as durable fallback
  let docId = '';
  try {
    const collectionRef = firestoreDb.collection('property_notes');
    const newDoc = collectionRef.doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      propertyId,
      title: item.title,
      content: item.content,
      color: item.color || 'white',
      isArchived: false,
      isPinned: item.isPinned || false,
      createdAt: now,
      updatedAt: now,
      // firestore.rules gates create on
      //   isRequestTenantMatch() || isRequestOwnerMatch()
      // = resource.tenantId == auth.tenantId, or resource.ownerUid == auth.uid.
      // Writing neither field made every non-super-admin create fail the rule;
      // the catch below only logged it, so the API still returned success and
      // the note was silently absent from Firestore.
      ...(tenantId ? { tenantId, ownerUid: item.userUid } : { ownerUid: item.userUid }),
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Failed to save note to Firestore:', fsErr);
  }

  // B. Save to SQL if active
  if (await isSqlActive()) {
    try {
      // Find SQL user ID
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        // Create user inline in SQL if missing
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail, tenantId: tenantId || null })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.propertyNotes)
        .values({
          userId: sqlUserId,
          tenantId: tenantId || '',
          propertyId,
          title: item.title,
          content: item.content,
          color: item.color || 'white',
          isArchived: false,
          isPinned: item.isPinned || false
        })
        .returning();

      return { 
        id: result[0]?.id, 
        firestoreId: docId, 
        ...result[0] 
      };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save note to Cloud SQL:', sqlErr);
    }
  }

  return { id: docId, firestoreId: docId };
}

// 4. Archive, Delete, or Update a Note
export async function deletePropertyNote(noteId: string | number, firestoreDb: any) {
  
  // Standard Firestore delete (if ID is string)
  if (typeof noteId === 'string') {
    try {
      await firestoreDb.collection('property_notes').doc(noteId).delete();
    } catch (fsErr) {
      console.error('[DB-FS-ERROR] Firestore delete failed:', fsErr);
    }
  }

  // Cloud SQL Delete (if active and ID can be numeric or fallback to match string)
  if (await isSqlActive()) {
    try {
      const numericId = typeof noteId === 'number' ? noteId : parseInt(noteId, 10);
      if (!isNaN(numericId)) {
        await sqlDb.delete(sqlSchema.propertyNotes)
          .where(eq(sqlSchema.propertyNotes.id, numericId));
      }
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to delete note from SQL:', sqlErr);
    }
  }

  return { success: true };
}

// 5. Fetch Field Observations
export async function getFieldObservations(propertyId: string, firestoreDb: any, scope: RequesterScope) {

  if (await isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.fieldObservations.id,
        propertyId: sqlSchema.fieldObservations.propertyId,
        observationText: sqlSchema.fieldObservations.observationText,
        riskRating: sqlSchema.fieldObservations.riskRating,
        lat: sqlSchema.fieldObservations.lat,
        lng: sqlSchema.fieldObservations.lng,
        createdAt: sqlSchema.fieldObservations.createdAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid
      })
      .from(sqlSchema.fieldObservations)
      .innerJoin(sqlSchema.users, eq(sqlSchema.fieldObservations.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.fieldObservations.propertyId, propertyId))
      .orderBy(desc(sqlSchema.fieldObservations.createdAt));

      return applyRequesterScope(results, scope);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed loading observations from SQL, using Firestore fallback:', sqlErr);
    }
  }

  // Firestore fallback
  try {
    const snapshot = await firestoreDb.collection('field_observations')
      .where('propertyId', '==', propertyId)
      .get();

    const results: any[] = [];
    snapshot.forEach((doc: any) => {
      const data = doc.data();
      results.push({
        id: doc.id,
        propertyId: data.propertyId,
        observationText: data.observationText,
        riskRating: data.riskRating,
        lat: data.lat || '',
        lng: data.lng || '',
        createdAt: data.createdAt,
        userUid: data.userUid || '',
        userEmail: data.userEmail || ''
      });
    });

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return applyRequesterScope(results, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for observations:', fsErr);
    return [];
  }
}

// 6. Save Field Observation
export async function saveFieldObservation(
  propertyId: string,
  item: {
    userUid: string;
    userEmail: string;
    observationText: string;
    riskRating: string;
    lat?: string;
    lng?: string;
  },
  firestoreDb: any,
  tenantId?: string
) {
  const now = new Date().toISOString();

  // Firestore first
  let docId = '';
  try {
    const newDoc = firestoreDb.collection('field_observations').doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      propertyId,
      observationText: item.observationText,
      riskRating: item.riskRating,
      lat: item.lat || '',
      lng: item.lng || '',
      createdAt: now,
      // Same contract as savePropertyNote above: the create rule matches on
      // resource.tenantId == auth token tenantId, or resource.ownerUid == uid.
      ...(tenantId ? { tenantId, ownerUid: item.userUid } : { ownerUid: item.userUid }),
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Observation failed in Firestore:', fsErr);
  }

  // SQL if active
  if (await isSqlActive()) {
    try {
      // Find SQL user ID
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail, tenantId: tenantId || null })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.fieldObservations)
        .values({
          userId: sqlUserId,
          tenantId: tenantId || '',
          propertyId,
          observationText: item.observationText,
          riskRating: item.riskRating,
          lat: item.lat || null,
          lng: item.lng || null
        })
        .returning();

      return { id: result[0]?.id, firestoreId: docId };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save observation to SQL:', sqlErr);
    }
  }

  return { id: docId, firestoreId: docId };
}

// 7. Fetch Property CRM Leads
export async function getPropertyLeads(
  propertyId: string,
  firestoreDb: any,
  scope: RequesterScope & { tenantId?: string; isTenantAdmin?: boolean },
) {

  if (await isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.propertyLeads.id,
        firestoreDocId: sqlSchema.propertyLeads.firestoreDocId,
        tenantId: sqlSchema.propertyLeads.tenantId,
        propertyId: sqlSchema.propertyLeads.propertyId,
        clientName: sqlSchema.propertyLeads.clientName,
        clientContact: sqlSchema.propertyLeads.clientContact,
        interestLevel: sqlSchema.propertyLeads.interestLevel,
        notes: sqlSchema.propertyLeads.notes,
        budgetZar: sqlSchema.propertyLeads.budgetZar,
        source: sqlSchema.propertyLeads.source,
        lawfulBasis: sqlSchema.propertyLeads.lawfulBasis,
        s18NoticeStatus: sqlSchema.propertyLeads.s18NoticeStatus,
        s18NotifiedAt: sqlSchema.propertyLeads.s18NotifiedAt,
        s69MarketingOptIn: sqlSchema.propertyLeads.s69MarketingOptIn,
        s69OptOutAt: sqlSchema.propertyLeads.s69OptOutAt,
        retentionExpiresAt: sqlSchema.propertyLeads.retentionExpiresAt,
        erasedAt: sqlSchema.propertyLeads.erasedAt,
        createdAt: sqlSchema.propertyLeads.createdAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid,
      })
      .from(sqlSchema.propertyLeads)
      .innerJoin(sqlSchema.users, eq(sqlSchema.propertyLeads.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.propertyLeads.propertyId, propertyId))
      .orderBy(desc(sqlSchema.propertyLeads.createdAt));

      const filtered = results.filter((row) => {
        if (row.erasedAt) return false;
        if (!scope.isSuperAdmin && scope.tenantId && row.tenantId && row.tenantId !== scope.tenantId) {
          return false;
        }
        return true;
      });
      return scope.isTenantAdmin ? filtered : applyRequesterScope(filtered, scope);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed fetching leads from SQL, using Firestore:', sqlErr);
    }
  }

  // Firestore fallback
  try {
    const snapshot = await firestoreDb.collection('property_leads')
      .where('propertyId', '==', propertyId)
      .get();

    const results: any[] = [];
    snapshot.forEach((doc: any) => {
      const data = doc.data();
      if (data.erasedAt) return;
      if (!scope.isSuperAdmin && scope.tenantId && data.tenantId && data.tenantId !== scope.tenantId) {
        return;
      }
      results.push({
        id: doc.id,
        tenantId: data.tenantId || '',
        propertyId: data.propertyId,
        clientName: data.clientName,
        clientContact: data.clientContact,
        interestLevel: data.interestLevel,
        notes: data.notes || '',
        budgetZar: data.budgetZar || 0,
        source: data.source || 'direct_inquiry',
        lawfulBasis: data.lawfulBasis || 'consent',
        s18NoticeStatus: data.s18NoticeStatus || 'pending',
        s18NotifiedAt: data.s18NotifiedAt || null,
        s69MarketingOptIn: Boolean(data.s69MarketingOptIn),
        s69OptOutAt: data.s69OptOutAt || null,
        retentionExpiresAt: data.retentionExpiresAt || null,
        createdAt: data.createdAt,
        userUid: data.userUid || '',
        userEmail: data.userEmail || '',
      });
    });

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return scope.isTenantAdmin ? results : applyRequesterScope(results, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for leads:', fsErr);
    return [];
  }
}

// 8. Save Property Lead Link with POPIA s12/s18/s69 metadata & immutable consent audit
export async function savePropertyLead(
  propertyId: string,
  item: {
    userUid: string;
    userEmail: string;
    clientName: string;
    clientContact: string;
    interestLevel: string;
    notes?: string;
    budgetZar?: number;
    source?: string;
    lawfulBasis?: string;
    s18NoticeStatus?: string;
    s18NotifiedAt?: string | null;
    s69MarketingOptIn?: boolean;
    retentionExpiresAt?: string;
  },
  firestoreDb: any,
  tenantId?: string
) {
  const now = new Date().toISOString();
  const effectiveTenantId = (tenantId || item.userUid || '').trim();
  const source = item.source || 'direct_inquiry';
  const lawfulBasis = item.lawfulBasis || 'consent';
  const s18NoticeStatus = item.s18NoticeStatus || 'pending';
  const s18NotifiedAt =
    item.s18NotifiedAt !== undefined
      ? item.s18NotifiedAt
      : s18NoticeStatus === 'sent' || s18NoticeStatus === 'acknowledged'
        ? now
        : null;
  const s69MarketingOptIn = Boolean(item.s69MarketingOptIn);
  const retentionDays = resolveLeadRetentionDays(s18NoticeStatus as any);
  const retentionExpiresAt = item.retentionExpiresAt || computeRetentionExpiryIso(retentionDays);
  const subjectHash = computeSubjectFingerprint(effectiveTenantId, item.clientContact || item.clientName);

  // Firestore saving
  let docId = '';
  try {
    const newDoc = firestoreDb.collection('property_leads').doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      tenantId: effectiveTenantId,
      propertyId,
      subjectHash,
      clientName: item.clientName,
      clientContact: item.clientContact,
      interestLevel: item.interestLevel,
      notes: item.notes || '',
      budgetZar: item.budgetZar || 0,
      source,
      lawfulBasis,
      s18NoticeStatus,
      s18NotifiedAt,
      s69MarketingOptIn,
      s69OptOutAt: null,
      retentionExpiresAt,
      erasedAt: null,
      createdAt: now,
      userUid: item.userUid,
      ownerId: item.userUid,
      userEmail: item.userEmail,
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] CRM Lead saving failed in Firestore:', fsErr);
  }

  // SQL connection mapping
  let sqlLeadId: number | null = null;
  const sqlActive = await isSqlActive();
  if (sqlActive) {
    try {
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail, tenantId: effectiveTenantId || null })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.propertyLeads)
        .values({
          userId: sqlUserId,
          tenantId: effectiveTenantId,
          propertyId,
          firestoreDocId: docId || null,
          subjectHash,
          clientName: item.clientName,
          clientContact: item.clientContact,
          interestLevel: item.interestLevel,
          notes: item.notes || null,
          budgetZar: item.budgetZar || null,
          source,
          lawfulBasis,
          s18NoticeStatus,
          s18NotifiedAt: s18NotifiedAt ? new Date(s18NotifiedAt) : null,
          s69MarketingOptIn,
          s69OptOutAt: null,
          retentionExpiresAt: new Date(retentionExpiresAt),
          erasedAt: null,
        })
        .returning();

      sqlLeadId = result[0]?.id ?? null;
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save CRM Lead to SQL:', sqlErr);
    }
  }

  // Write immutable append-only consent audit entry to both Firestore and PostgreSQL
  const auditReceipt = await recordPopiaAuditEvent(
    {
      tenantId: effectiveTenantId,
      leadId: sqlLeadId,
      firestoreLeadId: docId || null,
      subjectHash,
      eventType: 'lead_captured',
      lawfulBasis,
      source,
      actorUid: item.userUid,
      actorEmail: item.userEmail,
      metadata: {
        propertyId,
        s18NoticeStatus,
        s69MarketingOptIn,
        retentionExpiresAt,
      },
    },
    firestoreDb,
    { sqlActive },
  );

  return {
    id: sqlLeadId ?? docId,
    firestoreId: docId,
    tenantId: effectiveTenantId,
    source,
    lawfulBasis,
    s18NoticeStatus,
    s18NotifiedAt,
    s69MarketingOptIn,
    retentionExpiresAt,
    auditReceiptId: auditReceipt.receiptId,
  };
}

// 9. Update POPIA s18 notice or s69 marketing consent status on an existing lead
export async function updatePropertyLeadConsent(
  leadId: string,
  tenantId: string,
  patch: {
    s18NoticeStatus?: 'pending' | 'sent' | 'acknowledged' | 'exempt';
    s69MarketingOptIn?: boolean;
  },
  actor: { uid: string; email: string },
  firestoreDb: any,
) {
  const nowIso = new Date().toISOString();
  let subjectHash = computeSubjectFingerprint(tenantId, leadId);
  let eventType: 's18_notice_sent' | 's18_notice_acknowledged' | 's69_opt_in' | 's69_opt_out' = 's18_notice_sent';

  if (patch.s69MarketingOptIn !== undefined) {
    eventType = patch.s69MarketingOptIn ? 's69_opt_in' : 's69_opt_out';
  } else if (patch.s18NoticeStatus === 'acknowledged') {
    eventType = 's18_notice_acknowledged';
  }

  const fsPatch: Record<string, unknown> = { updatedAt: nowIso };
  const sqlPatch: Record<string, unknown> = {};

  if (patch.s18NoticeStatus !== undefined) {
    fsPatch.s18NoticeStatus = patch.s18NoticeStatus;
    sqlPatch.s18NoticeStatus = patch.s18NoticeStatus;
    if (patch.s18NoticeStatus === 'sent' || patch.s18NoticeStatus === 'acknowledged') {
      fsPatch.s18NotifiedAt = nowIso;
      sqlPatch.s18NotifiedAt = new Date(nowIso);
      const nextRetention = computeRetentionExpiryIso(resolveLeadRetentionDays(patch.s18NoticeStatus));
      fsPatch.retentionExpiresAt = nextRetention;
      sqlPatch.retentionExpiresAt = new Date(nextRetention);
    }
  }

  if (patch.s69MarketingOptIn !== undefined) {
    fsPatch.s69MarketingOptIn = patch.s69MarketingOptIn;
    sqlPatch.s69MarketingOptIn = patch.s69MarketingOptIn;
    fsPatch.s69OptOutAt = patch.s69MarketingOptIn ? null : nowIso;
    sqlPatch.s69OptOutAt = patch.s69MarketingOptIn ? null : new Date(nowIso);
  }

  if (firestoreDb && typeof firestoreDb.collection === 'function') {
    const docRef = firestoreDb.collection('property_leads').doc(leadId);
    const snap = await docRef.get();
    if (!snap.exists) {
      throw new Error('LEAD_NOT_FOUND');
    }
    const existing = snap.data() ?? {};
    if (existing.tenantId && existing.tenantId !== tenantId) {
      throw new Error('FORBIDDEN_CROSS_TENANT');
    }
    if (typeof existing.subjectHash === 'string' && existing.subjectHash) {
      subjectHash = existing.subjectHash;
    } else if (typeof existing.clientContact === 'string' && existing.clientContact) {
      subjectHash = computeSubjectFingerprint(tenantId, existing.clientContact);
    }
    await docRef.update(fsPatch);
  }

  const sqlActive = await isSqlActive();
  if (sqlActive) {
    try {
      const numericId = Number(leadId);
      const whereClause = Number.isInteger(numericId)
        ? eq(sqlSchema.propertyLeads.id, numericId)
        : eq(sqlSchema.propertyLeads.firestoreDocId, leadId);
      await sqlDb
        .update(sqlSchema.propertyLeads)
        .set(sqlPatch)
        .where(whereClause);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed updating lead consent in SQL:', sqlErr);
    }
  }

  const receipt = await recordPopiaAuditEvent(
    {
      tenantId,
      firestoreLeadId: leadId,
      subjectHash,
      eventType,
      actorUid: actor.uid,
      actorEmail: actor.email,
      metadata: {
        s18NoticeStatus: patch.s18NoticeStatus ?? null,
        s69MarketingOptIn: patch.s69MarketingOptIn ?? null,
      },
    },
    firestoreDb,
    { sqlActive },
  );

  return {
    leadId,
    updatedAt: nowIso,
    receipt,
  };
}

// ============================================================
// 9. Lexical + Spatial Workspace Search (SQL + Firestore fallback)
// ============================================================

export type WorkspaceRecordType = 'property_note' | 'field_observation' | 'field_inspection';

export interface WorkspaceSearchParams {
  query: string;
  propertyId?: string;
  center?: [number, number]; // EPSG:4326 [lng, lat]
  radiusMeters?: number;
  limit?: number;
}

export interface WorkspaceRecordHit {
  id: string;
  recordType: WorkspaceRecordType;
  propertyId: string;
  tenantId: string;
  userUid: string;
  title: string;
  excerpt: string;
  riskRating?: string | null;
  observedLandUse?: string | null;
  buildingCondition?: string | null;
  lat?: number | null;
  lng?: number | null;
  distanceMeters?: number | null;
  score: number;
  createdAt?: string | null;
  [extraKey: string]: unknown;
}

function tokenizeForLexical(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

function buildTrigrams(text: string): Set<string> {
  const norm = `  ${(text || '').toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const grams = new Set<string>();
  for (let i = 0; i <= norm.length - 3; i += 1) {
    grams.add(norm.slice(i, i + 3));
  }
  return grams;
}

function trigramSimilarity(a: string, b: string): number {
  const ga = buildTrigrams(a);
  const gb = buildTrigrams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let intersection = 0;
  for (const gram of ga) {
    if (gb.has(gram)) intersection += 1;
  }
  const union = ga.size + gb.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function scoreFirestoreRecord(
  query: string,
  haystack: string,
  propertyId: string,
  targetPropertyId?: string
): number {
  const tokens = tokenizeForLexical(query);
  const lowerHaystack = haystack.toLowerCase();
  let tokenMatches = 0;
  for (const token of tokens) {
    if (lowerHaystack.includes(token)) {
      tokenMatches += 1;
    }
  }
  const tokenScore = tokens.length > 0 ? tokenMatches / tokens.length : 0;
  const trgmScore = query.trim().length >= 3 ? trigramSimilarity(query, haystack.slice(0, 400)) : 0;
  const exactPropertyBoost =
    targetPropertyId && propertyId && propertyId.toLowerCase() === targetPropertyId.toLowerCase()
      ? 0.5
      : 0;
  return Number((tokenScore * 0.7 + trgmScore * 0.3 + exactPropertyBoost).toFixed(4));
}

function parseOptionalCoord(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Searches tenant-scoped workspace records (`property_notes`,
 * `field_observations`, `field_inspections`) using PostgreSQL `tsvector` +
 * `pg_trgm` + optional PostGIS `ST_DWithin` when SQL is active, and degrades
 * cleanly to Firestore keyword + trigram + Haversine matching when SQL is
 * inactive. Enforces strict `tenantId` isolation and `RequesterScope` on
 * every returned row.
 */
export async function searchWorkspaceRecords(
  params: WorkspaceSearchParams,
  firestoreDb: any,
  scope: RequesterScope
): Promise<{ records: WorkspaceRecordHit[]; backend: 'postgres' | 'firestore-fallback' }> {
  const safeLimit = Math.min(Math.max(1, Math.floor(params.limit ?? 8)), 25);
  const queryText = (params.query || '').trim().slice(0, 500);
  const targetPropertyId = params.propertyId?.trim() || undefined;
  const tenantId = scope.tenantId?.trim() || '';

  // Deny-by-default: non-super-admin without a verified uid cannot search.
  if (!scope.isSuperAdmin && !scope.uid) {
    return { records: [], backend: 'firestore-fallback' };
  }

  const hasCenter =
    Array.isArray(params.center) &&
    params.center.length === 2 &&
    Number.isFinite(params.center[0]) &&
    Number.isFinite(params.center[1]) &&
    !(Math.abs(params.center[0]) < 0.001 && Math.abs(params.center[1]) < 0.001);
  const radiusMeters =
    hasCenter && typeof params.radiusMeters === 'number' && params.radiusMeters > 0
      ? Math.min(params.radiusMeters, 50_000)
      : undefined;

  if (await isSqlActive()) {
    try {
      const hits = await sqlDb.transaction(async (tx) => {
        // Defense-in-depth RLS session binding
        if (tenantId) {
          await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
        }

        const results: WorkspaceRecordHit[] = [];

        // 1. property_notes (lexical tsvector)
        const noteRows = await tx.execute(sql`
          SELECT
            pn.id::text AS id,
            pn.property_id AS "propertyId",
            pn.tenant_id AS "tenantId",
            u.uid AS "userUid",
            pn.title AS title,
            pn.content AS excerpt,
            pn.created_at AS "createdAt",
            (
              CASE
                WHEN ${queryText} <> '' THEN
                  coalesce(ts_rank_cd(
                    setweight(to_tsvector('english', coalesce(pn.title, '')), 'A') ||
                    setweight(to_tsvector('english', coalesce(pn.property_id, '')), 'B') ||
                    setweight(to_tsvector('english', coalesce(pn.content, '')), 'C'),
                    websearch_to_tsquery('english', ${queryText})
                  ), 0)
                ELSE 0
              END
              + CASE WHEN ${targetPropertyId ?? ''} <> '' AND lower(pn.property_id) = lower(${targetPropertyId ?? ''}) THEN 0.5 ELSE 0 END
            )::double precision AS score
          FROM public.property_notes pn
          INNER JOIN public.users u ON u.id = pn.user_id
          WHERE pn.is_archived = false
            AND (${scope.isSuperAdmin} OR pn.tenant_id = ${tenantId})
            AND (${targetPropertyId ?? ''} = '' OR lower(pn.property_id) = lower(${targetPropertyId ?? ''}))
            AND (
              ${queryText} = ''
              OR (
                setweight(to_tsvector('english', coalesce(pn.title, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(pn.property_id, '')), 'B') ||
                setweight(to_tsvector('english', coalesce(pn.content, '')), 'C')
              ) @@ websearch_to_tsquery('english', ${queryText})
              OR (${targetPropertyId ?? ''} <> '' AND lower(pn.property_id) = lower(${targetPropertyId ?? ''}))
            )
          ORDER BY score DESC, pn.created_at DESC
          LIMIT ${safeLimit}
        `);

        for (const row of (noteRows.rows ?? []) as Array<Record<string, unknown>>) {
          results.push({
            id: String(row.id ?? ''),
            recordType: 'property_note',
            propertyId: String(row.propertyId ?? ''),
            tenantId: String(row.tenantId ?? ''),
            userUid: String(row.userUid ?? ''),
            title: String(row.title ?? 'Parcel Note'),
            excerpt: String(row.excerpt ?? ''),
            score: Number(row.score ?? 0),
            createdAt: row.createdAt ? String(row.createdAt) : null,
          });
        }

        // 2. field_observations (lexical + optional PostGIS ST_DWithin)
        const obsRows = await tx.execute(sql`
          SELECT
            fo.id::text AS id,
            fo.property_id AS "propertyId",
            fo.tenant_id AS "tenantId",
            u.uid AS "userUid",
            fo.observation_text AS excerpt,
            fo.risk_rating AS "riskRating",
            fo.lat AS lat,
            fo.lng AS lng,
            fo.created_at AS "createdAt",
            (
              CASE
                WHEN ${queryText} <> '' THEN
                  coalesce(ts_rank_cd(
                    setweight(to_tsvector('english', coalesce(fo.property_id, '') || ' ' || coalesce(fo.risk_rating, '')), 'A') ||
                    setweight(to_tsvector('english', coalesce(fo.observation_text, '')), 'B'),
                    websearch_to_tsquery('english', ${queryText})
                  ), 0)
                ELSE 0
              END
              + CASE WHEN ${targetPropertyId ?? ''} <> '' AND lower(fo.property_id) = lower(${targetPropertyId ?? ''}) THEN 0.5 ELSE 0 END
            )::double precision AS score,
            CASE
              WHEN ${hasCenter} AND fo.lat ~ '^-?[0-9]+(\\.[0-9]+)?$' AND fo.lng ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN
                ST_Distance(
                  ST_SetSRID(ST_MakePoint(fo.lng::double precision, fo.lat::double precision), 4326)::geography,
                  ST_SetSRID(ST_MakePoint(${hasCenter ? params.center![0] : 0}, ${hasCenter ? params.center![1] : 0}), 4326)::geography
                )
              ELSE NULL
            END AS "distanceMeters"
          FROM public.field_observations fo
          INNER JOIN public.users u ON u.id = fo.user_id
          WHERE (${scope.isSuperAdmin} OR fo.tenant_id = ${tenantId})
            AND (${targetPropertyId ?? ''} = '' OR lower(fo.property_id) = lower(${targetPropertyId ?? ''}))
            AND (
              NOT ${Boolean(hasCenter && radiusMeters)}
              OR (
                fo.lat ~ '^-?[0-9]+(\\.[0-9]+)?$'
                AND fo.lng ~ '^-?[0-9]+(\\.[0-9]+)?$'
                AND ST_DWithin(
                  ST_SetSRID(ST_MakePoint(fo.lng::double precision, fo.lat::double precision), 4326)::geography,
                  ST_SetSRID(ST_MakePoint(${hasCenter ? params.center![0] : 0}, ${hasCenter ? params.center![1] : 0}), 4326)::geography,
                  ${radiusMeters ?? 0}
                )
              )
            )
            AND (
              ${queryText} = ''
              OR (
                setweight(to_tsvector('english', coalesce(fo.property_id, '') || ' ' || coalesce(fo.risk_rating, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(fo.observation_text, '')), 'B')
              ) @@ websearch_to_tsquery('english', ${queryText})
              OR (${targetPropertyId ?? ''} <> '' AND lower(fo.property_id) = lower(${targetPropertyId ?? ''}))
              OR ${Boolean(hasCenter && radiusMeters)}
            )
          ORDER BY score DESC, fo.created_at DESC
          LIMIT ${safeLimit}
        `);

        for (const row of (obsRows.rows ?? []) as Array<Record<string, unknown>>) {
          results.push({
            id: String(row.id ?? ''),
            recordType: 'field_observation',
            propertyId: String(row.propertyId ?? ''),
            tenantId: String(row.tenantId ?? ''),
            userUid: String(row.userUid ?? ''),
            title: `Field Observation (Risk: ${String(row.riskRating ?? 'unspecified')})`,
            excerpt: String(row.excerpt ?? ''),
            riskRating: row.riskRating ? String(row.riskRating) : null,
            lat: parseOptionalCoord(row.lat),
            lng: parseOptionalCoord(row.lng),
            distanceMeters: row.distanceMeters != null ? Number(row.distanceMeters) : null,
            score: Number(row.score ?? 0),
            createdAt: row.createdAt ? String(row.createdAt) : null,
          });
        }

        // 3. field_inspections (lexical + optional PostGIS ST_DWithin)
        const inspRows = await tx.execute(sql`
          SELECT
            fi.id AS id,
            fi.parcel_id AS "propertyId",
            fi.tenant_id AS "tenantId",
            fi.surveyor_user_id AS "userUid",
            fi.observed_land_use AS "observedLandUse",
            fi.building_condition AS "buildingCondition",
            coalesce(fi.notes, fi.qa_notes, fi.observed_land_use, fi.access_status) AS excerpt,
            fi.lat AS lat,
            fi.lng AS lng,
            fi.created_at AS "createdAt",
            (
              CASE
                WHEN ${queryText} <> '' THEN
                  coalesce(ts_rank_cd(
                    setweight(to_tsvector('english', coalesce(fi.parcel_id, '') || ' ' || coalesce(fi.observed_land_use, '')), 'A') ||
                    setweight(to_tsvector('english', coalesce(fi.building_condition, '') || ' ' || coalesce(fi.access_status, '')), 'B') ||
                    setweight(to_tsvector('english', coalesce(fi.notes, '') || ' ' || coalesce(fi.qa_notes, '')), 'C'),
                    websearch_to_tsquery('english', ${queryText})
                  ), 0)
                ELSE 0
              END
              + CASE WHEN ${targetPropertyId ?? ''} <> '' AND lower(fi.parcel_id) = lower(${targetPropertyId ?? ''}) THEN 0.5 ELSE 0 END
            )::double precision AS score,
            CASE
              WHEN ${hasCenter} AND fi.lat ~ '^-?[0-9]+(\\.[0-9]+)?$' AND fi.lng ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN
                ST_Distance(
                  ST_SetSRID(ST_MakePoint(fi.lng::double precision, fi.lat::double precision), 4326)::geography,
                  ST_SetSRID(ST_MakePoint(${hasCenter ? params.center![0] : 0}, ${hasCenter ? params.center![1] : 0}), 4326)::geography
                )
              ELSE NULL
            END AS "distanceMeters"
          FROM public.field_inspections fi
          WHERE (${scope.isSuperAdmin} OR fi.tenant_id = ${tenantId})
            AND (${targetPropertyId ?? ''} = '' OR lower(fi.parcel_id) = lower(${targetPropertyId ?? ''}))
            AND (
              NOT ${Boolean(hasCenter && radiusMeters)}
              OR (
                fi.lat ~ '^-?[0-9]+(\\.[0-9]+)?$'
                AND fi.lng ~ '^-?[0-9]+(\\.[0-9]+)?$'
                AND ST_DWithin(
                  ST_SetSRID(ST_MakePoint(fi.lng::double precision, fi.lat::double precision), 4326)::geography,
                  ST_SetSRID(ST_MakePoint(${hasCenter ? params.center![0] : 0}, ${hasCenter ? params.center![1] : 0}), 4326)::geography,
                  ${radiusMeters ?? 0}
                )
              )
            )
            AND (
              ${queryText} = ''
              OR (
                setweight(to_tsvector('english', coalesce(fi.parcel_id, '') || ' ' || coalesce(fi.observed_land_use, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(fi.building_condition, '') || ' ' || coalesce(fi.access_status, '')), 'B') ||
                setweight(to_tsvector('english', coalesce(fi.notes, '') || ' ' || coalesce(fi.qa_notes, '')), 'C')
              ) @@ websearch_to_tsquery('english', ${queryText})
              OR (${targetPropertyId ?? ''} <> '' AND lower(fi.parcel_id) = lower(${targetPropertyId ?? ''}))
              OR ${Boolean(hasCenter && radiusMeters)}
            )
          ORDER BY score DESC, fi.created_at DESC
          LIMIT ${safeLimit}
        `);

        for (const row of (inspRows.rows ?? []) as Array<Record<string, unknown>>) {
          results.push({
            id: String(row.id ?? ''),
            recordType: 'field_inspection',
            propertyId: String(row.propertyId ?? ''),
            tenantId: String(row.tenantId ?? ''),
            userUid: String(row.userUid ?? ''),
            title: `Field Inspection (${String(row.observedLandUse ?? row.buildingCondition ?? 'site record')})`,
            excerpt: String(row.excerpt ?? ''),
            observedLandUse: row.observedLandUse ? String(row.observedLandUse) : null,
            buildingCondition: row.buildingCondition ? String(row.buildingCondition) : null,
            lat: parseOptionalCoord(row.lat),
            lng: parseOptionalCoord(row.lng),
            distanceMeters: row.distanceMeters != null ? Number(row.distanceMeters) : null,
            score: Number(row.score ?? 0),
            createdAt: row.createdAt ? String(row.createdAt) : null,
          });
        }

        return applyRequesterScope(results, scope)
          .sort((a, b) => b.score - a.score)
          .slice(0, safeLimit);
      });

      return { records: hits, backend: 'postgres' };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Workspace lexical search failed in SQL, falling back to Firestore:', sqlErr);
    }
  }

  // Firestore fallback when SQL is inactive or unreachable
  if (!firestoreDb || typeof firestoreDb.collection !== 'function') {
    return { records: [], backend: 'firestore-fallback' };
  }

  const collected: WorkspaceRecordHit[] = [];

  const fetchCollection = async (
    collectionName: string,
    recordType: WorkspaceRecordType,
    propertyField: string
  ) => {
    try {
      let ref: any = firestoreDb.collection(collectionName);
      if (targetPropertyId) {
        ref = ref.where(propertyField, '==', targetPropertyId);
      } else if (!scope.isSuperAdmin && tenantId) {
        ref = ref.where('tenantId', '==', tenantId);
      }
      const snapshot = await ref.get();
      snapshot.forEach((doc: any) => {
        const data = (typeof doc.data === 'function' ? doc.data() : doc) || {};
        if (recordType === 'property_note' && data.isArchived) return;

        const rowTenant = String(data.tenantId ?? '');
        if (!scope.isSuperAdmin && tenantId && rowTenant && rowTenant !== tenantId) {
          return;
        }

        const propId = String(data[propertyField] ?? data.propertyId ?? data.parcelId ?? '');
        const userUid = String(data.userUid ?? data.ownerUid ?? data.surveyorUserId ?? '');
        const title =
          recordType === 'property_note'
            ? String(data.title ?? 'Parcel Note')
            : recordType === 'field_observation'
              ? `Field Observation (Risk: ${String(data.riskRating ?? 'unspecified')})`
              : `Field Inspection (${String(data.observedLandUse ?? data.buildingCondition ?? 'site record')})`;
        const excerpt =
          recordType === 'property_note'
            ? String(data.content ?? '')
            : recordType === 'field_observation'
              ? String(data.observationText ?? '')
              : String(data.notes ?? data.qaNotes ?? data.observedLandUse ?? data.accessStatus ?? '');

        const lat = parseOptionalCoord(data.lat);
        const lng = parseOptionalCoord(data.lng);
        let distanceMeters: number | null = null;
        if (hasCenter && radiusMeters !== undefined) {
          if (lat === null || lng === null) {
            if (!targetPropertyId || propId.toLowerCase() !== targetPropertyId.toLowerCase()) {
              return;
            }
          } else {
            distanceMeters = haversineMeters(params.center!, [lng, lat]);
            if (distanceMeters > radiusMeters) {
              return;
            }
          }
        }

        const haystack = `${propId} ${title} ${excerpt} ${data.observedLandUse ?? ''} ${data.riskRating ?? ''}`;
        const score = scoreFirestoreRecord(queryText, haystack, propId, targetPropertyId);
        if (queryText.length > 0 && score <= 0 && (!targetPropertyId || propId.toLowerCase() !== targetPropertyId.toLowerCase())) {
          return;
        }

        collected.push({
          ...data,
          id: String(doc.id ?? data.id ?? ''),
          recordType,
          propertyId: propId,
          tenantId: rowTenant,
          userUid,
          title,
          excerpt,
          riskRating: data.riskRating ?? null,
          observedLandUse: data.observedLandUse ?? null,
          buildingCondition: data.buildingCondition ?? null,
          lat,
          lng,
          distanceMeters,
          score,
          createdAt: data.createdAt ? String(data.createdAt) : null,
        });
      });
    } catch (fsErr) {
      console.error(`[DB-FS-ERROR] Firestore fallback failed for ${collectionName}:`, fsErr);
    }
  };

  await Promise.all([
    fetchCollection('property_notes', 'property_note', 'propertyId'),
    fetchCollection('field_observations', 'field_observation', 'propertyId'),
    fetchCollection('field_inspections', 'field_inspection', 'parcelId'),
  ]);

  const scoped = applyRequesterScope(collected, scope)
    .sort((a, b) => b.score - a.score)
    .slice(0, safeLimit);

  return { records: scoped, backend: 'firestore-fallback' };
}
