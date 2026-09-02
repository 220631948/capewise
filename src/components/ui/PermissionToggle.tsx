/**
 * ============================================================
 * FILE: src/components/ui/PermissionToggle.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 *
 * AI AGENT NOTES:
 *   - Endpoint lives behind the app's backend; keep Bearer token flow intact
 * ============================================================
 */
import React, { useState } from 'react';
import { auth } from '@/lib/firebase';
import { Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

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
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast(null);
    }, 4000);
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
      
      const response = await fetch('/api/user/permissions', {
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
    } catch (err: any) {
      console.error('[PermissionToggleError]', err);
      showToast('error', err.message || 'Network request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        disabled={loading}
        onClick={handleToggle}
        className={`
          relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent 
          transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-2
          ${checked ? 'bg-primary-600 bg-primary-600' : 'bg-surface-200'}
          ${loading ? 'opacity-60 cursor-not-allowed' : ''}
        `}
        id={`toggle-${userId}-${datasetId}-${permissionType}`}
      >
        <span className="sr-only">Toggle permission</span>
        <span
          className={`
            pointer-events-none relative inline-block h-5 w-5 transform rounded-full bg-surface-50 shadow ring-0 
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
            className={`
              absolute z-50 left-12 top-1/2 -translate-y-1/2 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium shadow-lg border whitespace-nowrap
              ${toast.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}
            `}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
            )}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
