/**
 * ============================================================
 * FILE: src/components/ui/PermissionToggle.tsx
 * PURPOSE:
 *   Toggle switch that grants/revokes a specific user's permission on
 *   a dataset by POSTing to the /api/user/permissions endpoint with a
 *   Firebase auth token.
 *
 * RESPONSIBILITIES:
 *   - Render a controlled on/off toggle for a (userId, datasetId, permissionType) triple
 *   - Call /api/user/permissions with an ID token on toggle
 *   - Show inline success/error toast feedback and loading state
 *
 * ARCHITECTURE ROLE:
 *   Admin-facing control for managing dataset access grants.
 *
 * KEY ELEMENTS:
 *   - PermissionToggle component
 *   - PermissionToggleProps interface (userId, datasetId, permissionType, initialState, onToggleSuccess)
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - lucide-react (Loader2, CheckCircle2, XCircle)
 *   - motion/react (motion, AnimatePresence)
 *
 * DATA FLOW:
 *   Input:
 *     userId + datasetId + permissionType + initialState
 *   Output:
 *     POST /api/user/permissions {userId, datasetId, permissionType, value};
 *     updates local checked state and fires onToggleSuccess
 *
 * CHANGE NOTES:
 *   - Requires an authenticated user; fetches a fresh ID token per toggle
 *   - Added role=switch + aria-checked + aria-label for WCAG 2.1 4.1.2 compliance (Workstream E, 2026-09-04)
 *   - 2026-12-27: Migrated track to bg-primary-fill / bg-border-control and thumb to
 *     bg-fg-on-primary for WCAG 2.2 SC 1.4.11 AA contrast across light and dark modes.
 *
 * AI AGENT NOTES:
 *   - Endpoint lives behind the app's backend; keep Bearer token flow intact
 * ============================================================
 */
import React, { useCallback, useRef, useState } from 'react';
import { auth } from '@/lib/firebase';
import { Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { usePausableDismiss } from '@/hooks/usePausableDismiss';

import { apiFetch } from '@/lib/apiClient';
interface PermissionToggleProps {
  userId: string;
  datasetId: string;
  permissionType: 'create' | 'read' | 'update' | 'delete';
  initialState: boolean;
  onToggleSuccess?: () => void;
}

export const PermissionToggle: React.FC<PermissionToggleProps> = ({
  userId,
  datasetId,
  permissionType,
  initialState,
  onToggleSuccess
}) => {
  const [checked, setChecked] = useState(initialState);
  const [loading, setLoading] = useState(false);
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<{ id: number; type: 'success' | 'error'; message: string } | null>(null);

  const handleDismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const {
    keepOpen,
    toggleKeepOpen,
    dismiss,
    containerProps,
  } = usePausableDismiss({
    isOpen: Boolean(toast),
    durationMs: 4000,
    onDismiss: handleDismissToast,
    resetKey: toast?.id ?? null,
  });

  const showToast = (type: 'success' | 'error', message: string) => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, type, message });
  };

  const handleToggle = async () => {
    if (loading) return;
    setLoading(true);
    const newValue = !checked;

    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error("You must be logged in to modify permissions.");
      }
      
      const token = await user.getIdToken();
      
      const response = await apiFetch('/api/user/permissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          userId,
          datasetId,
          permissionType,
          value: newValue
        })
      });

      let responseData;
      const contentType = response.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        responseData = await response.json();
      } else {
        const text = await response.text();
        const status = response.status;
        throw new Error(`Server returned status [${status}]. Raw: ${text.substring(0, 100)}`);
      }

      if (!response.ok) {
        throw new Error(responseData?.error || `Failed to update permission. Server status: ${response.status}`);
      }

      setChecked(newValue);
      showToast('success', `Permission successfully ${newValue ? 'granted' : 'revoked'}.`);
      if (onToggleSuccess) {
        onToggleSuccess();
      }
    } catch (err: unknown) {
      console.error('[PermissionToggleError]', err);
      const message = err instanceof Error && err.message ? err.message : 'Network request failed.';
      showToast('error', message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={`${permissionType} permission`}
        disabled={loading}
        onClick={handleToggle}
        className={`
          relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent 
          transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-2
          ${checked ? 'bg-primary-fill' : 'bg-border-control'}
          ${loading ? 'opacity-60 cursor-not-allowed' : ''}
        `}
        id={`toggle-${userId}-${datasetId}-${permissionType}`}
      >
        <span className="sr-only">Toggle permission</span>
        <span
          className={`
            pointer-events-none relative inline-block h-5 w-5 transform rounded-full bg-fg-on-primary shadow ring-0 
            transition duration-200 ease-in-out flex items-center justify-center
            ${checked ? 'translate-x-5' : 'translate-x-0'}
          `}
        >
          {loading && (
            <Loader2 className="h-3 w-3 animate-spin text-primary-600" />
          )}
        </span>
      </button>

      {/* Floating Mini Toast feedback specific to this item */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            className="absolute z-50 left-12 top-1/2 -translate-y-1/2 whitespace-nowrap"
          >
            <InlineAlert
              variant={toast.type === 'success' ? 'success' : 'error'}
              onDismiss={dismiss}
              dismissLabel="Dismiss permission status"
              keepOpen={keepOpen}
              onToggleKeepOpen={toggleKeepOpen}
              className="items-center gap-1.5 px-3 py-1.5 font-medium shadow-lg"
              {...containerProps}
            >
              <span>{toast.message}</span>
            </InlineAlert>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
