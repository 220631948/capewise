/**
 * ============================================================
 * FILE: functions/src/watchlistAlerts.ts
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

/**
 * ============================================================
 * FILE: functions/src/watchlistAlerts.ts
 * PURPOSE:
 *   Firestore-triggered functions that watch the `erfs/{erfId}`
 *   collection and, whenever an erf (property) is created or updated,
 *   evaluate every stored watchlist filter and write matching alerts
 *   into the `match_logs` collection for the watchlist owners.
 *
 * RESPONSIBILITIES:
 *   - onPropertyCreated / onPropertyUpdated triggers on erfs/{erfId}
 *   - Load all watchlists and evaluate each against the new property
 *     state (allotmentArea, zoning, price band)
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
 *   - checkWatchlists — internal matcher over the `watchlists` collection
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
 *     Zero or more match_logs docs (watchlistId, ownerUid, erfNumber,
 *     allotmentArea, matchedAt, read:false) committed in one batch.
 *
 * CHANGE NOTES:
 *   - Price comparison falls back through askingPrice -> lastValuation
 *     -> landValue; filters min/max price gate on that value.
 *   - Matcher is deliberately O(N) over all watchlists (documented MVP
 *     trade-off; scaling would need a local/inverted index).
 *   - onPropertyUpdated re-evaluates on every write even when watched
 *     fields did not change (a TODO is noted in the code).
 *
 * AI AGENT NOTES:
 *   - Keep the erfNumber used for dedup consistent with what the client
 *     writes, or duplicate alerts will appear.
 *   - Do not remove the match_logs existence check — it is the only
 *     guard against alert spam on repeated updates.
 * ============================================================
 */
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';

if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

async function checkWatchlists(property: any, propertyId: string) {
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
    } else if (filters.allotmentArea) {
      isMatch = false;
    }
    
    // Check Zoning
    if (filters.zoning && property.zoning) {
      if (!property.zoning.toLowerCase().includes(filters.zoning.toLowerCase())) {
         isMatch = false;
      }
    } else if (filters.zoning) {
      isMatch = false;
    }
    
    // Check Price against lastValuation or askingPrice
    const priceToCompare = property.askingPrice || property.lastValuation || property.landValue;
    if (priceToCompare) {
      if (filters.minPrice && priceToCompare < filters.minPrice) isMatch = false;
      if (filters.maxPrice && priceToCompare > filters.maxPrice) isMatch = false;
    } else if (filters.minPrice || filters.maxPrice) {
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

export const onPropertyCreated = onDocumentCreated('erfs/{erfId}', async (event) => {
  const data = event.data?.data();
  if (!data) return;
  await checkWatchlists(data, event.params.erfId);
});

export const onPropertyUpdated = onDocumentUpdated('erfs/{erfId}', async (event) => {
  const after = event.data?.after.data();
  if (!after) return;
  // Technically we should check if fields that matter changed
  await checkWatchlists(after, event.params.erfId);
});
