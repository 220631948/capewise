/**
 * ============================================================
 * FILE: src/components/WorkspaceOnboardingModal.tsx
 * PURPOSE:
 *   Guided inline workspace onboarding dialog rendered inside AppLayout
 *   by TenantAuthGuard when an authenticated user without a tenantId
 *   navigates to a protected workspace route.
 *
 * RESPONSIBILITIES:
 *   - Offer two setup modes: 1-click Personal Workspace (prefilled from
 *     user displayName or email) and Team Organization (custom name)
 *   - Validate organization names and announce errors assertively
 *   - Call POST /api/provision-personal-workspace (personal mode) or
 *     POST /api/register-tenant (team mode), exchange customToken via
 *     signInWithCustomToken, and refresh custom claims so TenantAuthGuard
 *     unlocks the requested route in place
 *   - Provide a Back to Live Map dismissal path (button, close icon, Escape)
 *
 * ARCHITECTURE ROLE:
 *   Inline tenancy onboarding overlay for protected /app/* routes; keeps
 *   the user inside AppLayout without mounting protected children until
 *   a tenantId is provisioned.
 *
 * KEY ELEMENTS:
 *   - derivePersonalWorkspaceName (pure helper)
 *   - validateWorkspaceName (pure helper)
 *   - WorkspaceOnboardingModal (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate)
 *   - firebase/auth (signInWithCustomToken)
 *   - @/lib/firebase (auth)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/Dialog, Button, Input
 *   - lucide-react (User, Building2, ArrowRight, AlertCircle, MapPin, ShieldCheck)
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated Firebase user without tenantId; user workspace mode/name
 *   Output:
 *     POST /api/provision-personal-workspace (personal mode) or
 *     POST /api/register-tenant (team mode) -> customToken sign-in ->
 *     refreshed claims (unlocking TenantAuthGuard on current route) or
 *     navigation to /app/map
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Routed personal mode to POST /api/provision-personal-workspace
 *     so solo workspaces receive deterministic personal_{uid} IDs and qualify
 *     for B2B invite upgrades via isEligiblePersonalWorkspaceUpgrade.
 *   - 2026-12-21: Created to replace the full-page /register-tenant ejection
 *     in TenantAuthGuard with a WCAG 2.2 AA inline onboarding modal.
 *
 * AI AGENT NOTES:
 *   - Uses sanctioned app tokens only (surface-50..900, primary-*, state-error,
 *     focus-ring). Never use surface-950 or raw hex in authenticated surfaces.
 *   - Keep protected children unmounted in TenantAuthGuard while this modal
 *     is active so unprovisioned users cannot trigger tenant-scoped queries.
 * ============================================================
 */

import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { signInWithCustomToken } from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  MapPin,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';
import {
  derivePersonalWorkspaceName,
  validateWorkspaceName,
  type WorkspaceUserIdentity,
} from '@/components/workspaceOnboardingHelpers';

export { derivePersonalWorkspaceName, validateWorkspaceName, type WorkspaceUserIdentity };

export type WorkspaceOnboardingMode = 'personal' | 'team';

export const WorkspaceOnboardingModal: React.FC = () => {
  const { user, refreshCustomClaims } = useAuth();
  const navigate = useNavigate();

  const personalWorkspaceName = useMemo(
    () => derivePersonalWorkspaceName(user),
    [user]
  );

  const [mode, setMode] = useState<WorkspaceOnboardingMode>('personal');
  const [organizationName, setOrganizationName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const orgInputRef = useRef<HTMLInputElement | null>(null);

  const handleBackToMap = () => {
    if (isSubmitting) return;
    navigate('/app/map', { replace: true });
  };

  const handleModeChange = (nextMode: WorkspaceOnboardingMode) => {
    if (isSubmitting) return;
    setMode(nextMode);
    setError(null);
  };

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) return;

    const targetName = mode === 'personal' ? personalWorkspaceName : organizationName.trim();

    if (mode === 'team') {
      const validationError = validateWorkspaceName(targetName);
      if (validationError) {
        setError(validationError);
        orgInputRef.current?.focus();
        return;
      }
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (!user) {
        throw new Error('Please sign in first to activate your workspace.');
      }

      const idToken = await user.getIdToken();
      const endpoint =
        mode === 'personal'
          ? '/api/provision-personal-workspace'
          : '/api/register-tenant';
      const requestBody = mode === 'personal' ? {} : { tenantName: targetName };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(requestBody),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string' && data.error.trim()
            ? data.error
            : 'Unable to activate workspace right now. Please try again.'
        );
      }

      if (data?.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      }
      await refreshCustomClaims();
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to activate workspace right now. Please try again.';
      setError(message);
      if (mode === 'team') {
        orgInputRef.current?.focus();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const errorId = 'workspace-onboarding-error';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSubmitting) {
          handleBackToMap();
        }
      }}
    >
      <DialogContent
        aria-modal="true"
        className="max-w-lg border-surface-200 bg-surface-50 text-surface-900 p-6 sm:p-7 rounded-2xl shadow-2xl"
        onEscapeKeyDown={(event) => {
          if (isSubmitting) {
            event.preventDefault();
          }
        }}
        onPointerDownOutside={(event) => {
          if (isSubmitting) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader className="space-y-2 pr-8">
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-semibold text-primary-700 dark:text-primary-400">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Workspace Setup
          </div>
          <DialogTitle className="text-xl font-bold tracking-tight text-surface-900 font-display">
            Activate your CapeWise workspace
          </DialogTitle>
          <DialogDescription className="text-sm text-surface-600 leading-relaxed">
            Choose a solo workspace for instant one-click access or create a shared organization for your team. You will stay right on this page once setup finishes.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div
            role="radiogroup"
            aria-label="Workspace setup mode"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'personal'}
              disabled={isSubmitting}
              onClick={() => handleModeChange('personal')}
              className={cn(
                'flex min-h-[44px] flex-col items-start gap-2 rounded-xl border p-4 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                mode === 'personal'
                  ? 'border-primary-500 bg-primary-500/10 shadow-sm'
                  : 'border-surface-200 bg-surface-100/60 hover:border-surface-300'
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary-500/15 text-primary-600 dark:text-primary-400">
                  <UserIcon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-4 w-4 rounded-full border-2 flex items-center justify-center',
                    mode === 'personal'
                      ? 'border-primary-600 dark:border-primary-400'
                      : 'border-surface-400'
                  )}
                >
                  {mode === 'personal' && (
                    <span className="h-2 w-2 rounded-full bg-primary-600 dark:bg-primary-400" />
                  )}
                </span>
              </div>
              <div>
                <p className="text-sm font-semibold text-surface-900">Personal Workspace</p>
                <p className="mt-0.5 text-xs text-surface-600">
                  One-click setup for solo property and zoning analysis.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === 'team'}
              disabled={isSubmitting}
              onClick={() => handleModeChange('team')}
              className={cn(
                'flex min-h-[44px] flex-col items-start gap-2 rounded-xl border p-4 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                mode === 'team'
                  ? 'border-primary-500 bg-primary-500/10 shadow-sm'
                  : 'border-surface-200 bg-surface-100/60 hover:border-surface-300'
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary-500/15 text-primary-600 dark:text-primary-400">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-4 w-4 rounded-full border-2 flex items-center justify-center',
                    mode === 'team'
                      ? 'border-primary-600 dark:border-primary-400'
                      : 'border-surface-400'
                  )}
                >
                  {mode === 'team' && (
                    <span className="h-2 w-2 rounded-full bg-primary-600 dark:bg-primary-400" />
                  )}
                </span>
              </div>
              <div>
                <p className="text-sm font-semibold text-surface-900">Team Organization</p>
                <p className="mt-0.5 text-xs text-surface-600">
                  Name your firm to invite colleagues with role-based access.
                </p>
              </div>
            </button>
          </div>

          {mode === 'personal' ? (
            <div className="rounded-xl border border-surface-200 bg-surface-100/70 p-4 space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                Workspace name
              </p>
              <p className="text-sm font-semibold text-surface-900">{personalWorkspaceName}</p>
              <p className="text-xs text-surface-600">
                Private tenant isolation enabled automatically. You can rename or invite teammates later in Settings.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="onboarding-org-name"
                className="block text-xs font-semibold uppercase tracking-wider text-surface-700"
              >
                Organization name
              </label>
              <Input
                ref={orgInputRef}
                id="onboarding-org-name"
                name="organizationName"
                type="text"
                autoComplete="organization"
                required
                value={organizationName}
                onChange={(e) => {
                  setOrganizationName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. Cape Town Planning Studio"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                disabled={isSubmitting}
              />
            </div>
          )}

          {error && (
            <div
              id={errorId}
              role="alert"
              aria-live="assertive"
              className="flex items-start gap-2.5 rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs font-medium text-state-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter className="flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-between sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              onClick={handleBackToMap}
              disabled={isSubmitting}
              className="min-h-[44px] w-full sm:w-auto"
            >
              <MapPin className="mr-2 h-4 w-4" aria-hidden="true" />
              Back to Live Map
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={isSubmitting}
              disabled={isSubmitting}
              className="min-h-[44px] w-full sm:w-auto"
            >
              {mode === 'personal' ? 'Start Personal Workspace' : 'Create Team Organization'}
              {!isSubmitting && <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
