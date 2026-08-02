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

  const tenantId = profile?.tenantId || 'tenant_coct_statutory';
  const todayKey = new Date().toISOString().split('T')[0]; // Format: YYYY-MM-DD

  // Load current API quota counts from firestore & localstorage fallback
  useEffect(() => {
    let isMounted = true;

    async function loadQuota() {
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
    if (auth.currentUser) {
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
        targetTenant: tenantId,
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
