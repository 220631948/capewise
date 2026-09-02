/**
 * ============================================================
 * FILE: functions/lib/watchlistAlerts.js
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's functions layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
const firestore_1 = require("firebase-functions/v2/firestore");
const admin = __importStar(require("firebase-admin"));
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
async function checkWatchlists(property, propertyId) {
    // Get all watchlists (in production, we'd scale this by matching locally or inverted index)
    // For now, simple O(N) evaluation since this is an MVP
    const watchlistsSnap = await db.collection('watchlists').get();
    const matchesToCreate = [];
    const now = new Date().toISOString();
    for (const doc of watchlistsSnap.docs) {
        const list = doc.data();
        const filters = list.filters || {};
        let isMatch = true;
        // Check Allotment Area (case insensitive)
        if (filters.allotmentArea && property.allotmentArea) {
            if (property.allotmentArea.toLowerCase() !== filters.allotmentArea.toLowerCase()) {
                isMatch = false;
            }
        }
        else if (filters.allotmentArea) {
            isMatch = false;
        }
        // Check Zoning
        if (filters.zoning && property.zoning) {
            if (!property.zoning.toLowerCase().includes(filters.zoning.toLowerCase())) {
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
            // Check if match log for this ERF and watchlist already exists
            const existingMatch = await db.collection('match_logs')
                .where('watchlistId', '==', doc.id)
                .where('erfNumber', '==', property.erfNumber)
                .limit(1).get();
            if (existingMatch.empty) {
                matchesToCreate.push({
                    watchlistId: doc.id,
                    ownerUid: list.ownerUid,
                    erfNumber: property.erfNumber || propertyId,
                    allotmentArea: property.allotmentArea || 'Unknown',
                    matchedAt: now,
                    read: false
                });
            }
        }
    }
    // Batch insert
    if (matchesToCreate.length > 0) {
        const batch = db.batch();
        matchesToCreate.forEach(match => {
            const ref = db.collection('match_logs').doc();
            batch.set(ref, match);
        });
        await batch.commit();
    }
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