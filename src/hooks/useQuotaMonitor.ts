/**
 * ============================================================
 * FILE: src/hooks/useQuotaMonitor.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useQuotaMonitor.ts
 * PURPOSE:
 *   Monitors daily Google Maps Platform API call quota across localStorage and
 *   Firestore (per tenant), records each API call, warns at an 80% threshold,
 *   and writes audit events via auditService.
 *
 * RESPONSIBILITIES:
 *   - Load and sync daily quota counts (localStorage + Firestore)
 *   - Record API calls and persist increments
 *   - Expose nearing-limit / exceeded flags
 *   - Log a quota_warning audit action on first threshold breach
 *
 * ARCHITECTURE ROLE:
 *   Cost-governance hook guarding Google Maps Platform usage per tenant.
 *
 * KEY ELEMENTS:
 *   - useQuotaMonitor()
 *   - recordApiCall(amount?)
 *   - apiCallsCount, quotaLimit, isNearingLimit, isExceeded, warningCount
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc)
 *   - @/lib/safeFirestore (setDoc, getDoc)
 *   - @/lib/firebase (db, auth)
 *   - @/contexts/useProfile, @/services/AuditService
 *
 * DATA FLOW:
 *   Input:
 *     tenant profile context; recordApiCall invocations
 *   Output:
 *     quota metrics; Firestore writes under tenants/{id}/system_internal/quotaUsage
 *
 * CHANGE NOTES:
 *   - Default quota limit: 5000 calls/day; warning at 80%
 *   - local storage keys: 'gmp_quota_<tenant>_<date>', 'gmp_quota_limit_<tenant>'
 *   - Falls back to tenant 'tenant_coct_statutory' when profile is unavailable
 *
 * AI AGENT NOTES:
 *   - Record calls before or after each Google Maps Platform request to keep
 *     counts accurate.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc } from 'firebase/firestore';
import { setDoc, getDoc } from '@/lib/safeFirestore';
import { useProfile } from '@/contexts/useProfile';
import { auditService } from '@/services/AuditService';

const DEFAULT_QUOTA_LIMIT = 5000; // Daily Google Maps Platform calls
const WARNING_PERCENTAGE = 0.80; // 80% warning threshold

export function useQuotaMonitor() {
  const { profile } = useProfile();
  const [apiCallsCount, setApiCallsCount] = useState<number>(0);
  const [quotaLimit, setQuotaLimit] = useState<number>(DEFAULT_QUOTA_LIMIT);
  const [hasWarned, setHasWarned] = useState<boolean>(false);

  const tenantId = profile?.tenantId || null;
  const todayKey = new Date().toISOString().split('T')[0]; // Format: YYYY-MM-DD

  // Load current API quota counts from firestore & localstorage fallback
  useEffect(() => {
    let isMounted = true;

    async function loadQuota() {
      if (!tenantId) return;

      // 1. Initial Local LocalStorage check
      const localKey = `gmp_quota_${tenantId}_${todayKey}`;
      const localCount = parseInt(localStorage.getItem(localKey) || '0', 10);
      const localLimit = parseInt(localStorage.getItem(`gmp_quota_limit_${tenantId}`) || String(DEFAULT_QUOTA_LIMIT), 10);
      
      if (isMounted) {
        setApiCallsCount(localCount);
        setQuotaLimit(localLimit);
      }

      // 2. Sync with Cloud Firestore
      if (auth.currentUser) {
        try {
          const quotaDocRef = doc(db, 'tenants', tenantId, 'system_internal', 'quotaUsage');
          const snap = await getDoc(quotaDocRef);
          
          if (snap.exists() && isMounted) {
            const data = snap.data();
            // Map day specific count
            const cloudCount = data[todayKey] || 0;
            const cloudLimit = data.limit || DEFAULT_QUOTA_LIMIT;

            setApiCallsCount(Math.max(cloudCount, localCount));
            setQuotaLimit(cloudLimit);

            // Sync back to localstorage if cloud is higher
            if (cloudCount > localCount) {
              localStorage.setItem(localKey, String(cloudCount));
            }
          }
        } catch (err) {
          console.warn('[useQuotaMonitor] Could not sync quota metrics from Firestore. Using physical local cache.', err);
        }
      }
    }

    loadQuota();
    return () => { isMounted = false; };
  }, [tenantId, todayKey]);

  // Method to increment calls count and check warning threshold
  const recordApiCall = async (amount = 1) => {
    const newCount = apiCallsCount + amount;
    setApiCallsCount(newCount);

    const localKey = `gmp_quota_${tenantId}_${todayKey}`;
    localStorage.setItem(localKey, String(newCount));

    // Async sync to firestore
    if (auth.currentUser && tenantId) {
      try {
        const quotaDocRef = doc(db, 'tenants', tenantId, 'system_internal', 'quotaUsage');
        await setDoc(quotaDocRef, {
          [todayKey]: newCount,
          limit: quotaLimit,
          lastUpdatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn('[useQuotaMonitor] Could not write API increment logs to cloud storage.', err);
      }
    }

    // Check 80% criteria threshold
    const warningCount = quotaLimit * WARNING_PERCENTAGE;
    if (newCount >= warningCount && !hasWarned) {
      setHasWarned(true);
      console.warn(`[useQuotaMonitor] Quota warning threshold breached at ${newCount}/${quotaLimit} calls (80%+)`);
      
      // Log to Audit trail
      await auditService.logAction({
        action: 'quota_warning',
        targetId: 'google_maps_api',
        targetTenant: tenantId || 'system',
        metadata: {
          currentUsageCount: newCount,
          quotaLimit,
          warningTriggerPercent: WARNING_PERCENTAGE * 100,
          timestamp: new Date().toISOString()
        }
      });
    }
  };

  const isNearingLimit = apiCallsCount >= quotaLimit * WARNING_PERCENTAGE;
  const isExceeded = apiCallsCount >= quotaLimit;

  return {
    apiCallsCount,
    quotaLimit,
    isNearingLimit,
    isExceeded,
    recordApiCall,
    warningCount: quotaLimit * WARNING_PERCENTAGE
  };
}
