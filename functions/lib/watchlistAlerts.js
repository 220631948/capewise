"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.onPropertyUpdated = exports.onPropertyCreated = exports.WATCHED_PROPERTY_FIELDS = void 0;
exports.hasWatchedPropertyFieldsChanged = hasWatchedPropertyFieldsChanged;
exports.createFirestoreAdapter = createFirestoreAdapter;
exports.checkWatchlists = checkWatchlists;
exports.handlePropertyUpdated = handlePropertyUpdated;
/**
 * ============================================================
 * FILE: functions/src/watchlistAlerts.ts
 * PURPOSE:
 *   Firestore-triggered functions that watch the `erfs/{erfId}`
 *   collection and, whenever an erf (property) is created or updated,
 *   evaluate stored watchlists with tenant-membership verification via
 *   `/users/{ownerUid}` before writing matching alerts into `match_logs`.
 *
 * RESPONSIBILITIES:
 *   - onPropertyCreated / onPropertyUpdated triggers on erfs/{erfId}
 *   - Skip unchanged property updates when watched fields did not change
 *   - Load watchlists (preserving existing ownerUid-scoped docs), evaluate
 *     property filters in memory first, and batch-verify matching owners'
 *     tenant membership via `/users/{ownerUid}`
 *   - Fail closed whenever `property.tenantId` is non-empty and differs
 *     from the owner's tenantId (or the user doc is missing)
 *   - Deduplicate in one `match_logs` query per `erfNumber`: skip a match
 *     when a match_logs entry already exists for that watchlistId + erfNumber pair
 *   - Batch-write new match_logs docs (unread by default), chunked at 500 writes
 *
 * ARCHITECTURE ROLE:
 *   Consumer of the property (erf) dataset; produces the alert feed
 *   that surfaces in the client's watchlist UI. Re-exported from
 *   functions/src/index.ts for deployment.
 *
 * KEY ELEMENTS:
 *   - onPropertyCreated — onDocumentCreated('erfs/{erfId}')
 *   - onPropertyUpdated — onDocumentUpdated('erfs/{erfId}')
 *   - hasWatchedPropertyFieldsChanged / handlePropertyUpdated — watched-field update gate
 *   - checkWatchlists — internal/testable matcher over the `watchlists` collection
 *   - createFirestoreAdapter — Firestore adapter with batched getAll and erfNumber dedup
 *   - `match_logs` collection (alert output)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (onDocumentCreated/Updated)
 *   - firebase-admin (Firestore, batch writes)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore change event on erfs/{erfId} (created or updated snapshot)
 *   Output:
 *     Zero or more match_logs docs (watchlistId, ownerUid, optional tenantId,
 *     erfNumber, allotmentArea, matchedAt, read:false) committed in batches of up to 500.
 *
 * CHANGE NOTES:
 *   - 2026-12-21 (Read batching & update gate): Added watched-field gate in
 *     `onPropertyUpdated`, moved in-memory filter evaluation ahead of `/users`
 *     reads, batched `/users/{ownerUid}` reads via `db.getAll(...)`, batched
 *     `match_logs` dedup to one `erfNumber` query, and chunked batch commits at 500.
 *   - 2026-12-11 (Tenant isolation): Added cached `/users/{ownerUid}`
 *     tenant lookup in `checkWatchlists` so tenant-scoped erfs fail closed
 *     if the watchlist owner belongs to a different tenant or lacks a user
 *     doc, while preserving legacy `ownerUid`-only watchlists.
 *   - Price comparison falls back through askingPrice -> lastValuation
 *     -> landValue; filters min/max price gate on that value.
 *   - Matcher is deliberately O(N) over watchlists (documented MVP
 *     trade-off; scaling would need a local/inverted index).
 *
 * AI AGENT NOTES:
 *   - Do NOT add `.where('tenantId', ...)` to the `watchlists` query;
 *     client watchlists are `ownerUid`-scoped and omit `tenantId`.
 *   - Keep the erfNumber used for dedup consistent with what the client
 *     writes, or duplicate alerts will appear.
 *   - Do not remove the match_logs existence check — it is the only
 *     guard against alert spam on repeated updates.
 * ============================================================
 */
const firestore_1 = require("firebase-functions/v2/firestore");
const admin = __importStar(require("firebase-admin"));
const USER_GET_ALL_CHUNK_SIZE = 100;
const FIRESTORE_BATCH_WRITE_LIMIT = 500;
const FALLBACK_CONCURRENCY_LIMIT = 10;
exports.WATCHED_PROPERTY_FIELDS = [
    'allotmentArea',
    'zoning',
    'askingPrice',
    'lastValuation',
    'landValue',
    'tenantId',
    'erfNumber',
];
function getFirestoreDb() {
    if (!admin.apps.length) {
        admin.initializeApp();
    }
    return admin.firestore();
}
function valuesEqual(a, b) {
    return a === b || (Number.isNaN(a) && Number.isNaN(b));
}
function hasWatchedPropertyFieldsChanged(before, after) {
    if (!after) {
        return false;
    }
    if (!before) {
        return true;
    }
    for (const field of exports.WATCHED_PROPERTY_FIELDS) {
        if (!valuesEqual(before[field], after[field])) {
            return true;
        }
    }
    return false;
}
async function mapBoundedParallel(items, concurrency, worker) {
    if (items.length === 0) {
        return [];
    }
    const results = new Array(items.length);
    let nextIndex = 0;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
        while (nextIndex < items.length) {
            const currentIndex = nextIndex++;
            results[currentIndex] = await worker(items[currentIndex]);
        }
    }));
    return results;
}
function matchesWatchlistFilters(property, filters) {
    // Check Allotment Area (case insensitive)
    if (filters.allotmentArea && property.allotmentArea) {
        if (String(property.allotmentArea).toLowerCase() !== String(filters.allotmentArea).toLowerCase()) {
            return false;
        }
    }
    else if (filters.allotmentArea) {
        return false;
    }
    // Check Zoning
    if (filters.zoning && property.zoning) {
        if (!String(property.zoning).toLowerCase().includes(String(filters.zoning).toLowerCase())) {
            return false;
        }
    }
    else if (filters.zoning) {
        return false;
    }
    // Check Price against askingPrice, lastValuation, or landValue
    const priceToCompare = property.askingPrice || property.lastValuation || property.landValue;
    if (priceToCompare) {
        if (filters.minPrice && priceToCompare < filters.minPrice)
            return false;
        if (filters.maxPrice && priceToCompare > filters.maxPrice)
            return false;
    }
    else if (filters.minPrice || filters.maxPrice) {
        return false;
    }
    return true;
}
function createFirestoreAdapter(db) {
    return {
        getWatchlists: async () => {
            const snap = await db.collection('watchlists').get();
            return snap.docs;
        },
        getUserDoc: async (uid) => {
            return db.collection('users').doc(uid).get();
        },
        getUserDocs: async (uids) => {
            const result = new Map();
            if (uids.length === 0) {
                return result;
            }
            for (let i = 0; i < uids.length; i += USER_GET_ALL_CHUNK_SIZE) {
                const chunk = uids.slice(i, i + USER_GET_ALL_CHUNK_SIZE);
                const refs = chunk.map((uid) => db.collection('users').doc(uid));
                const snaps = await db.getAll(...refs);
                for (let j = 0; j < chunk.length; j++) {
                    result.set(chunk[j], snaps[j]);
                }
            }
            return result;
        },
        hasExistingMatchLog: async (watchlistId, erfNumber) => {
            const existingMatch = await db
                .collection('match_logs')
                .where('watchlistId', '==', watchlistId)
                .where('erfNumber', '==', erfNumber)
                .limit(1)
                .get();
            return !existingMatch.empty;
        },
        getExistingMatchLogWatchlistIds: async (erfNumber) => {
            const existingMatches = await db
                .collection('match_logs')
                .where('erfNumber', '==', erfNumber)
                .get();
            const matchedWatchlistIds = new Set();
            for (const doc of existingMatches.docs) {
                const watchlistId = doc.data()?.watchlistId;
                if (typeof watchlistId === 'string' && watchlistId.length > 0) {
                    matchedWatchlistIds.add(watchlistId);
                }
            }
            return matchedWatchlistIds;
        },
        commitMatchLogs: async (entries) => {
            for (let i = 0; i < entries.length; i += FIRESTORE_BATCH_WRITE_LIMIT) {
                const chunk = entries.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
                const batch = db.batch();
                for (const match of chunk) {
                    const ref = db.collection('match_logs').doc();
                    batch.set(ref, match);
                }
                await batch.commit();
            }
        },
    };
}
async function checkWatchlists(property, propertyId, dbAdapter) {
    const adapter = dbAdapter ?? createFirestoreAdapter(getFirestoreDb());
    // Preserve existing ownerUid-scoped watchlists (do NOT query .where('tenantId', ...))
    const watchlistDocs = await adapter.getWatchlists();
    // Step 1: Filter watchlists in memory before reading any /users/{ownerUid} documents.
    const filterCandidates = [];
    for (const doc of watchlistDocs) {
        const list = doc.data() || {};
        const ownerUid = typeof list.ownerUid === 'string' ? list.ownerUid.trim() : '';
        if (!ownerUid) {
            continue;
        }
        const filters = list.filters || {};
        if (matchesWatchlistFilters(property, filters)) {
            filterCandidates.push({ id: doc.id, ownerUid });
        }
    }
    if (filterCandidates.length === 0) {
        return [];
    }
    // Step 2: Batch-fetch unique owner documents for filter-matching watchlists only.
    const uniqueOwnerUids = Array.from(new Set(filterCandidates.map((c) => c.ownerUid)));
    let userDocsByUid;
    if (adapter.getUserDocs) {
        userDocsByUid = await adapter.getUserDocs(uniqueOwnerUids);
    }
    else {
        const fetched = await mapBoundedParallel(uniqueOwnerUids, FALLBACK_CONCURRENCY_LIMIT, async (uid) => [uid, await adapter.getUserDoc(uid)]);
        userDocsByUid = new Map(fetched);
    }
    const ownerTenantByUid = new Map();
    for (const uid of uniqueOwnerUids) {
        const userSnap = userDocsByUid.get(uid);
        if (!userSnap || !userSnap.exists) {
            ownerTenantByUid.set(uid, null);
        }
        else {
            const rawTenant = userSnap.data()?.tenantId;
            ownerTenantByUid.set(uid, typeof rawTenant === 'string' ? rawTenant.trim() : '');
        }
    }
    // Step 3: Apply fail-closed tenant check for tenant-scoped properties.
    const propertyTenantId = typeof property.tenantId === 'string' ? property.tenantId.trim() : '';
    const verifiedCandidates = [];
    for (const candidate of filterCandidates) {
        const ownerTenantId = ownerTenantByUid.get(candidate.ownerUid) ?? null;
        // Fail closed when the property is tenant-scoped and either the owner user doc is missing
        // or the owner belongs to a different (or empty) tenant.
        if (propertyTenantId.length > 0) {
            if (ownerTenantId === null || ownerTenantId !== propertyTenantId) {
                continue;
            }
        }
        verifiedCandidates.push({
            id: candidate.id,
            ownerUid: candidate.ownerUid,
            ownerTenantId,
        });
    }
    if (verifiedCandidates.length === 0) {
        return [];
    }
    // Step 4: Deduplicate existing match_logs for erfNumber in one query (or bounded fallback).
    const erfNumber = String(property.erfNumber || propertyId);
    let existingWatchlistIds;
    if (adapter.getExistingMatchLogWatchlistIds) {
        existingWatchlistIds = await adapter.getExistingMatchLogWatchlistIds(erfNumber);
    }
    else {
        const uniqueCandidateIds = Array.from(new Set(verifiedCandidates.map((c) => c.id)));
        const checks = await mapBoundedParallel(uniqueCandidateIds, FALLBACK_CONCURRENCY_LIMIT, async (watchlistId) => [watchlistId, await adapter.hasExistingMatchLog(watchlistId, erfNumber)]);
        existingWatchlistIds = new Set(checks.filter(([, exists]) => exists).map(([watchlistId]) => watchlistId));
    }
    const matchesToCreate = [];
    const now = new Date().toISOString();
    for (const candidate of verifiedCandidates) {
        if (existingWatchlistIds.has(candidate.id)) {
            continue;
        }
        const entry = {
            watchlistId: candidate.id,
            ownerUid: candidate.ownerUid,
            erfNumber,
            allotmentArea: property.allotmentArea || 'Unknown',
            matchedAt: now,
            read: false,
        };
        if (candidate.ownerTenantId) {
            entry.tenantId = candidate.ownerTenantId;
        }
        matchesToCreate.push(entry);
    }
    if (matchesToCreate.length > 0) {
        await adapter.commitMatchLogs(matchesToCreate);
    }
    return matchesToCreate;
}
async function handlePropertyUpdated(before, after, propertyId, dbAdapter) {
    if (!after) {
        return [];
    }
    if (!hasWatchedPropertyFieldsChanged(before, after)) {
        return [];
    }
    return checkWatchlists(after, propertyId, dbAdapter);
}
exports.onPropertyCreated = (0, firestore_1.onDocumentCreated)('erfs/{erfId}', async (event) => {
    const data = event.data?.data();
    if (!data)
        return;
    await checkWatchlists(data, event.params.erfId);
});
exports.onPropertyUpdated = (0, firestore_1.onDocumentUpdated)('erfs/{erfId}', async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    await handlePropertyUpdated(before, after, event.params.erfId);
});
//# sourceMappingURL=watchlistAlerts.js.map