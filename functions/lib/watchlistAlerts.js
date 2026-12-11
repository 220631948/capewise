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
exports.onPropertyUpdated = exports.onPropertyCreated = void 0;
exports.checkWatchlists = checkWatchlists;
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
 *   - Load watchlists (preserving existing ownerUid-scoped docs) and
 *     verify each watchlist owner's tenant membership via `/users/{ownerUid}`
 *   - Fail closed whenever `property.tenantId` is non-empty and differs
 *     from the owner's tenantId (or the user doc is missing)
 *   - Deduplicate: skip a match when a match_logs entry already exists
 *     for that watchlistId + erfNumber pair
 *   - Batch-write new match_logs docs (unread by default)
 *
 * ARCHITECTURE ROLE:
 *   Consumer of the property (erf) dataset; produces the alert feed
 *   that surfaces in the client's watchlist UI. Re-exported from
 *   functions/src/index.ts for deployment.
 *
 * KEY ELEMENTS:
 *   - onPropertyCreated — onDocumentCreated('erfs/{erfId}')
 *   - onPropertyUpdated — onDocumentUpdated('erfs/{erfId}')
 *   - checkWatchlists — internal/testable matcher over the `watchlists` collection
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
 *     erfNumber, allotmentArea, matchedAt, read:false) committed in one batch.
 *
 * CHANGE NOTES:
 *   - 2026-12-11 (Tenant isolation): Added cached `/users/{ownerUid}`
 *     tenant lookup in `checkWatchlists` so tenant-scoped erfs fail closed
 *     if the watchlist owner belongs to a different tenant or lacks a user
 *     doc, while preserving legacy `ownerUid`-only watchlists.
 *   - Price comparison falls back through askingPrice -> lastValuation
 *     -> landValue; filters min/max price gate on that value.
 *   - Matcher is deliberately O(N) over watchlists (documented MVP
 *     trade-off; scaling would need a local/inverted index).
 *   - onPropertyUpdated re-evaluates on every write even when watched
 *     fields did not change (a TODO is noted in the code).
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
function getFirestoreDb() {
    if (!admin.apps.length) {
        admin.initializeApp();
    }
    return admin.firestore();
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
        hasExistingMatchLog: async (watchlistId, erfNumber) => {
            const existingMatch = await db
                .collection('match_logs')
                .where('watchlistId', '==', watchlistId)
                .where('erfNumber', '==', erfNumber)
                .limit(1)
                .get();
            return !existingMatch.empty;
        },
        commitMatchLogs: async (entries) => {
            const batch = db.batch();
            for (const match of entries) {
                const ref = db.collection('match_logs').doc();
                batch.set(ref, match);
            }
            await batch.commit();
        },
    };
}
async function checkWatchlists(property, propertyId, dbAdapter) {
    const adapter = dbAdapter ?? createFirestoreAdapter(getFirestoreDb());
    // Preserve existing ownerUid-scoped watchlists (do NOT query .where('tenantId', ...))
    const watchlistDocs = await adapter.getWatchlists();
    const propertyTenantId = typeof property.tenantId === 'string' ? property.tenantId.trim() : '';
    const erfNumber = String(property.erfNumber || propertyId);
    const ownerTenantCache = new Map();
    const matchesToCreate = [];
    const now = new Date().toISOString();
    for (const doc of watchlistDocs) {
        const list = doc.data() || {};
        const ownerUid = typeof list.ownerUid === 'string' ? list.ownerUid.trim() : '';
        if (!ownerUid) {
            continue;
        }
        let ownerTenantId = ownerTenantCache.get(ownerUid);
        if (ownerTenantId === undefined) {
            const userSnap = await adapter.getUserDoc(ownerUid);
            if (!userSnap.exists) {
                ownerTenantId = null;
            }
            else {
                const rawTenant = userSnap.data()?.tenantId;
                ownerTenantId = typeof rawTenant === 'string' ? rawTenant.trim() : '';
            }
            ownerTenantCache.set(ownerUid, ownerTenantId);
        }
        // Fail closed when the property is tenant-scoped and either the owner user doc is missing
        // or the owner belongs to a different (or empty) tenant.
        if (propertyTenantId.length > 0) {
            if (ownerTenantId === null || ownerTenantId !== propertyTenantId) {
                continue;
            }
        }
        const filters = list.filters || {};
        let isMatch = true;
        // Check Allotment Area (case insensitive)
        if (filters.allotmentArea && property.allotmentArea) {
            if (String(property.allotmentArea).toLowerCase() !== String(filters.allotmentArea).toLowerCase()) {
                isMatch = false;
            }
        }
        else if (filters.allotmentArea) {
            isMatch = false;
        }
        // Check Zoning
        if (filters.zoning && property.zoning) {
            if (!String(property.zoning).toLowerCase().includes(String(filters.zoning).toLowerCase())) {
                isMatch = false;
            }
        }
        else if (filters.zoning) {
            isMatch = false;
        }
        // Check Price against lastValuation or askingPrice
        const priceToCompare = property.askingPrice || property.lastValuation || property.landValue;
        if (priceToCompare) {
            if (filters.minPrice && priceToCompare < filters.minPrice)
                isMatch = false;
            if (filters.maxPrice && priceToCompare > filters.maxPrice)
                isMatch = false;
        }
        else if (filters.minPrice || filters.maxPrice) {
            isMatch = false;
        }
        if (isMatch) {
            const alreadyMatched = await adapter.hasExistingMatchLog(doc.id, erfNumber);
            if (!alreadyMatched) {
                const entry = {
                    watchlistId: doc.id,
                    ownerUid,
                    erfNumber,
                    allotmentArea: property.allotmentArea || 'Unknown',
                    matchedAt: now,
                    read: false,
                };
                if (ownerTenantId) {
                    entry.tenantId = ownerTenantId;
                }
                matchesToCreate.push(entry);
            }
        }
    }
    if (matchesToCreate.length > 0) {
        await adapter.commitMatchLogs(matchesToCreate);
    }
    return matchesToCreate;
}
exports.onPropertyCreated = (0, firestore_1.onDocumentCreated)('erfs/{erfId}', async (event) => {
    const data = event.data?.data();
    if (!data)
        return;
    await checkWatchlists(data, event.params.erfId);
});
exports.onPropertyUpdated = (0, firestore_1.onDocumentUpdated)('erfs/{erfId}', async (event) => {
    const after = event.data?.after.data();
    if (!after)
        return;
    // Technically we should check if fields that matter changed
    await checkWatchlists(after, event.params.erfId);
});
//# sourceMappingURL=watchlistAlerts.js.map