/**
 * ============================================================
 * FILE: src/db/operations.ts
 * PURPOSE:
 *   SQL-backed data operations that mirror or supplement Firestore
 *   records: user synchronization, property notes, field observations,
 *   CRM property-lead intake and energy telemetry. Guards all queries
 *   behind an isSqlActive() flag so the app works without Postgres
 *   configured.
 *
 * RESPONSIBILITIES:
 *   - Sync a Firebase user into the users table
 *   - CRUD for property notes and field observations (SQL + Firestore)
 *   - CRM/property-lead record creation and queries
 *   - Energy reading persist/read/delete (SQL-only telemetry)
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
 *   - saveEnergyReading/getEnergyReadings/deleteEnergyReading (PBI-043)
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
 *   - PBI-043: energy helpers are SQL-only by design (no Firestore mirror);
 *     getEnergyReadings joins users so the same scope filter applies.
 *
 * AI AGENT NOTES:
 *   - Keep fallback paths in sync with SQL behavior.
 * ============================================================
 */
import { db as sqlDb } from './index.ts';
import * as sqlSchema from './schema.ts';
import { eq, desc } from 'drizzle-orm';

// Helper to determine if custom Cloud SQL connection is configured and active
const isSqlActive = () => {
  return !!process.env.SQL_HOST;
};

// Phase C (Task 1): verified requester scope for read-side ownership.
// super_admin sees all rows; everyone else sees only rows stamped with
// their own uid. Deny-by-default: rows with an empty userUid never match.
export interface RequesterScope {
  uid: string;
  isSuperAdmin: boolean;
}

export function applyRequesterScope<T extends { userUid?: string | null }>(rows: T[], scope: RequesterScope): T[] {
  if (scope.isSuperAdmin) return rows;
  return rows.filter((row) => (row.userUid || '') === scope.uid);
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
  if (isSqlActive()) {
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
  
  if (isSqlActive()) {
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
  firestoreDb: any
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
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Failed to save note to Firestore:', fsErr);
  }

  // B. Save to SQL if active
  if (isSqlActive()) {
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
          .values({ uid: item.userUid, email: item.userEmail })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.propertyNotes)
        .values({
          userId: sqlUserId,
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
  if (isSqlActive()) {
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

  if (isSqlActive()) {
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
  firestoreDb: any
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
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Observation failed in Firestore:', fsErr);
  }

  // SQL if active
  if (isSqlActive()) {
    try {
      // Find SQL user ID
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.fieldObservations)
        .values({
          userId: sqlUserId,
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
export async function getPropertyLeads(propertyId: string, firestoreDb: any, scope: RequesterScope) {

  if (isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.propertyLeads.id,
        propertyId: sqlSchema.propertyLeads.propertyId,
        clientName: sqlSchema.propertyLeads.clientName,
        clientContact: sqlSchema.propertyLeads.clientContact,
        interestLevel: sqlSchema.propertyLeads.interestLevel,
        notes: sqlSchema.propertyLeads.notes,
        budgetZar: sqlSchema.propertyLeads.budgetZar,
        createdAt: sqlSchema.propertyLeads.createdAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid
      })
      .from(sqlSchema.propertyLeads)
      .innerJoin(sqlSchema.users, eq(sqlSchema.propertyLeads.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.propertyLeads.propertyId, propertyId))
      .orderBy(desc(sqlSchema.propertyLeads.createdAt));

      return applyRequesterScope(results, scope);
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
      results.push({
        id: doc.id,
        propertyId: data.propertyId,
        clientName: data.clientName,
        clientContact: data.clientContact,
        interestLevel: data.interestLevel,
        notes: data.notes || '',
        budgetZar: data.budgetZar || 0,
        createdAt: data.createdAt,
        userUid: data.userUid || '',
        userEmail: data.userEmail || ''
      });
    });

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return applyRequesterScope(results, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for leads:', fsErr);
    return [];
  }
}

// 8. Save Property Lead Link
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
  },
  firestoreDb: any
) {
  const now = new Date().toISOString();

  // Firestore saving
  let docId = '';
  try {
    const newDoc = firestoreDb.collection('property_leads').doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      propertyId,
      clientName: item.clientName,
      clientContact: item.clientContact,
      interestLevel: item.interestLevel,
      notes: item.notes || '',
      budgetZar: item.budgetZar || 0,
      createdAt: now,
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] CRM Lead saving failed in Firestore:', fsErr);
  }

  // SQL connection mapping
  if (isSqlActive()) {
    try {
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.propertyLeads)
        .values({
          userId: sqlUserId,
          propertyId,
          clientName: item.clientName,
          clientContact: item.clientContact,
          interestLevel: item.interestLevel,
          notes: item.notes || null,
          budgetZar: item.budgetZar || null
        })
        .returning();

      return { id: result[0]?.id, firestoreId: docId };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save CRM Lead to SQL:', sqlErr);
    }
  }

  return { id: docId, firestoreId: docId };
}

// 9. Save Energy Reading (PBI-043)
// Solar/storage telemetry. SQL-only: readings are high-frequency telemetry,
// not durable documents, so there is no Firestore mirror to fall back to.
export async function saveEnergyReading(
  propertyId: string,
  item: {
    userUid: string;
    userEmail: string;
    readingAt: Date;
    source: string;
    consumptionKwh: number;
    productionKwh?: number;
    storedKwh?: number;
  }
) {
  if (!isSqlActive()) {
    return null;
  }

  try {
    // Resolve (or create) the SQL user row, matching saveFieldObservation.
    const userList = await sqlDb.select()
      .from(sqlSchema.users)
      .where(eq(sqlSchema.users.uid, item.userUid))
      .limit(1);

    let sqlUserId: number;
    if (userList.length === 0) {
      const newUser = await sqlDb.insert(sqlSchema.users)
        .values({ uid: item.userUid, email: item.userEmail })
        .returning();
      sqlUserId = newUser[0].id;
    } else {
      sqlUserId = userList[0].id;
    }

    const result = await sqlDb.insert(sqlSchema.energyReadings)
      .values({
        propertyId,
        userId: sqlUserId,
        readingAt: item.readingAt,
        source: item.source,
        consumptionKwh: item.consumptionKwh,
        productionKwh: item.productionKwh ?? null,
        storedKwh: item.storedKwh ?? null
      })
      .returning();

    return result[0] ?? null;
  } catch (sqlErr) {
    console.error('[DB-SQL-ERROR] Failed to save energy reading to SQL:', sqlErr);
    return null;
  }
}

// 10. Fetch Energy Readings (PBI-043)
// Joins users so applyRequesterScope can filter on userUid.
export async function getEnergyReadings(propertyId: string, scope: RequesterScope) {
  if (!isSqlActive()) {
    return [];
  }

  try {
    const results = await sqlDb.select({
      id: sqlSchema.energyReadings.id,
      propertyId: sqlSchema.energyReadings.propertyId,
      readingAt: sqlSchema.energyReadings.readingAt,
      source: sqlSchema.energyReadings.source,
      consumptionKwh: sqlSchema.energyReadings.consumptionKwh,
      productionKwh: sqlSchema.energyReadings.productionKwh,
      storedKwh: sqlSchema.energyReadings.storedKwh,
      createdAt: sqlSchema.energyReadings.createdAt,
      userEmail: sqlSchema.users.email,
      userUid: sqlSchema.users.uid
    })
    .from(sqlSchema.energyReadings)
    .innerJoin(sqlSchema.users, eq(sqlSchema.energyReadings.userId, sqlSchema.users.id))
    .where(eq(sqlSchema.energyReadings.propertyId, propertyId))
    .orderBy(desc(sqlSchema.energyReadings.readingAt));

    return applyRequesterScope(results, scope);
  } catch (sqlErr) {
    console.error('[DB-SQL-ERROR] Failed to load energy readings from SQL:', sqlErr);
    return [];
  }
}

// 11. Delete Energy Reading (PBI-043)
// Telemetry retention: a reading removed by its owner is gone (no Firestore copy).
export async function deleteEnergyReading(readingId: number) {
  if (!isSqlActive()) {
    return { success: false, reason: 'sql_not_active' };
  }

  try {
    await sqlDb.delete(sqlSchema.energyReadings)
      .where(eq(sqlSchema.energyReadings.id, readingId));
    return { success: true };
  } catch (sqlErr) {
    console.error('[DB-SQL-ERROR] Failed to delete energy reading from SQL:', sqlErr);
    return { success: false, reason: 'sql_error' };
  }
}
