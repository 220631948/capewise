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
 *   - @/lib/safeFirestore (getDoc)
 *   - @/lib/firebase (db, auth)
 *   - @/contexts/useProfile, @/services/AuditService
 *   - POST /api/quota/maps/increment (server-side Admin SDK increment)
 *
 * DATA FLOW:
 *   Input:
 *     tenant profile context; recordApiCall invocations
 *   Output:
 *     quota metrics; server-side Firestore increments under tenants/{id}/system_internal/quotaUsage
 *
 * CHANGE NOTES:
 *   - 2026-12-21 SECURITY: Replaced direct client Firestore setDoc on
 *     tenants/{id}/system_internal/quotaUsage with authenticated POST
 *     /api/quota/maps/increment so standard users cannot tamper with quota
 *     counters or limits. Network failures are non-blocking.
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
import { getDoc } from '@/lib/safeFirestore';
import { useProfile } from '@/contexts/useProfile';
import { auditService } from '@/services/AuditService';

const DEFAULT_QUOTA_LIMIT = 5000; // Daily Google Maps Platform calls
const WARNING_PERCENTAGE = 0.8; // 80% warning threshold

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
      const localLimit = parseInt(
        localStorage.getItem(`gmp_quota_limit_${tenantId}`) || String(DEFAULT_QUOTA_LIMIT),
        10
      );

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
          console.warn(
            '[useQuotaMonitor] Could not sync quota metrics from Firestore. Using physical local cache.',
            err
          );
        }
      }
    }

    loadQuota();
    return () => {
      isMounted = false;
    };
  }, [tenantId, todayKey]);

  // Method to increment calls count and check warning threshold
  const recordApiCall = async (amount = 1) => {
    const newCount = apiCallsCount + amount;
    setApiCallsCount(newCount);

    const localKey = `gmp_quota_${tenantId}_${todayKey}`;
    localStorage.setItem(localKey, String(newCount));

    // Async sync via authenticated server endpoint (Admin SDK FieldValue.increment).
    // Non-blocking so map interactions continue if the backend is temporarily unreachable.
    if (auth.currentUser && tenantId) {
      try {
        const idToken = await auth.currentUser.getIdToken();
        const response = await fetch('/api/quota/maps/increment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ amount }),
        });
        if (!response.ok) {
          console.warn(
            `[useQuotaMonitor] Server quota increment returned HTTP ${response.status}.`
          );
        }
      } catch (err) {
        console.warn('[useQuotaMonitor] Could not record API quota increment on server.', err);
      }
    }

    // Check 80% criteria threshold
    const warningCount = quotaLimit * WARNING_PERCENTAGE;
    if (newCount >= warningCount && !hasWarned) {
      setHasWarned(true);
      console.warn(
        `[useQuotaMonitor] Quota warning threshold breached at ${newCount}/${quotaLimit} calls (80%+)`
      );

      // Log to Audit trail. Quota telemetry must never break the interaction
      // path that called recordApiCall (pan / zoom / base-map switch).
      try {
        await auditService.logAction({
          action: 'quota_warning',
          targetId: 'google_maps_api',
          targetTenant: tenantId || 'system',
          metadata: {
            currentUsageCount: newCount,
            quotaLimit,
            warningTriggerPercent: WARNING_PERCENTAGE * 100,
            timestamp: new Date().toISOString(),
          },
        });
      } catch (err) {
        console.warn('[useQuotaMonitor] Could not record quota warning audit event.', err);
      }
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
    warningCount: quotaLimit * WARNING_PERCENTAGE,
  };
}
