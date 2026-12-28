/**
 * ============================================================
 * FILE: src/pages/JoinPage.tsx
 * PURPOSE:
 *   Public organization invitation claim page mounted at /join.
 *   Previews invite metadata via GET /api/invite/preview, routes
 *   unauthenticated users through /sign-up or /sign-in while
 *   preserving the /join?invite=<code> return destination, and
 *   redeems the invitation via POST /api/invite/validate (including
 *   explicit confirmation for single-owner personal workspace upgrades).
 *
 * RESPONSIBILITIES:
 *   - Read the ?invite=<code> query parameter and fetch rate-limited preview metadata
 *   - Preserve /join?invite=<code> in router state across /sign-up and /sign-in
 *   - Redeem invites for authenticated users, exchange customToken, refresh claims,
 *     and redirect to /app/map
 *   - Require explicit confirmation before transitioning an existing personal workspace
 *     into an organization workspace
 *   - Render actionable recovery states for missing, invalid, expired, revoked,
 *     exhausted, mismatched-email, and organization-conflict errors
 *
 * ARCHITECTURE ROLE:
 *   Public onboarding entry point for email invitation links under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - JoinPage (exported component)
 *   - resolveJoinErrorCopy (pure helper mapping API error codes to recovery guidance)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useLocation, useNavigate, useSearchParams)
 *   - firebase/auth (signInWithCustomToken)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/lib/firebase (auth)
 *   - @/utils/displayCopy (formatRoleLabel)
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input:
 *     ?invite=<code> query param, GET /api/invite/preview, AuthContext session
 *   Output:
 *     POST /api/invite/validate -> signInWithCustomToken -> refreshCustomClaims -> /app/map
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Handle INVITE_EMAIL_UNVERIFIED with clear verification guidance,
 *     resend verification email, and token-refresh retry actions.
 *   - 2026-12-24: Created to implement the /join invite claim flow and personal
 *     workspace upgrade confirmation.
 *
 * AI AGENT NOTES:
 *   - Never expose internal governance markers or raw enum strings in user-facing copy.
 *   - Keep personal workspace upgrade confirmation explicit; never auto-confirm on
 *     behalf of an existing personal-workspace user.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { sendEmailVerification, signInWithCustomToken } from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardFooter } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';
import { auth, db } from '@/lib/firebase';
import { loadFirestore } from '@/lib/firebaseLazy';
import {
  buildMandatoryConsentPayload,
  hasRecordedPolicyAcceptance,
} from '@/lib/consent';
import { formatRoleLabel } from '@/utils/displayCopy';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface JoinPreviewData {
  valid: boolean;
  status: 'valid' | 'missing' | 'invalid' | 'expired' | 'revoked' | 'exhausted';
  code?: string;
  tenantName?: string;
  role?: string;
  emailHint?: string | null;
  expiresAt?: string;
  error?: string;
}

export interface JoinClaimError {
  code: string;
  title: string;
  description: string;
  recoveryHint: string;
}

export function isPersonalWorkspaceClaim(
  tenantId: unknown,
  uid: string | undefined | null,
): boolean {
  if (typeof tenantId !== 'string' || !uid) return false;
  const clean = tenantId.trim();
  return clean === `personal_${uid}` || clean === `tenant_personal_${uid}`;
}

export function resolveJoinErrorCopy(
  code: string | undefined,
  fallbackMessage?: string,
  options?: { emailHint?: string | null; signedInEmail?: string | null; tenantName?: string },
): JoinClaimError {
  switch (code) {
    case 'MISSING_INVITE_CODE':
      return {
        code,
        title: 'Missing invitation link',
        description: 'This page requires an invitation code from your team invitation email.',
        recoveryHint: 'Open the full invitation link sent to your inbox, or ask your workspace administrator to resend it.',
      };
    case 'INVITE_NOT_FOUND':
      return {
        code,
        title: 'Invitation not found',
        description: 'We could not find an invitation matching this link.',
        recoveryHint: 'Check that you copied the complete link from your email, or request a fresh invitation from your workspace administrator.',
      };
    case 'INVITE_REVOKED':
      return {
        code,
        title: 'Invitation revoked',
        description: options?.tenantName
          ? `This invitation to join ${options.tenantName} has been revoked by an administrator.`
          : 'This invitation has been revoked by an administrator.',
        recoveryHint: 'Ask your workspace administrator to send a new invitation link if you still need access.',
      };
    case 'INVITE_EXPIRED':
      return {
        code,
        title: 'Invitation expired',
        description: options?.tenantName
          ? `This invitation to join ${options.tenantName} has expired.`
          : 'This invitation link has expired.',
        recoveryHint: 'Ask your workspace administrator to send a new invitation link.',
      };
    case 'INVITE_EXPIRED_OR_REVOKED':
      return {
        code,
        title: 'Invitation no longer active',
        description: fallbackMessage || 'This invitation has expired or was revoked by an administrator.',
        recoveryHint: 'Ask your workspace administrator to send a fresh invitation link.',
      };
    case 'INVITE_EXHAUSTED':
      return {
        code,
        title: 'Invitation already used',
        description: options?.tenantName
          ? `This invitation to ${options.tenantName} has already reached its usage limit.`
          : 'This invitation has already reached its usage limit.',
        recoveryHint: 'If you already accepted it, sign in to open your workspace. Otherwise, ask your administrator for a new invite.',
      };
    case 'INVITE_EMAIL_UNVERIFIED':
      return {
        code,
        title: 'Verify your email address',
        description: options?.signedInEmail
          ? `Your email address (${options.signedInEmail}) must be verified before you can accept this invitation.`
          : 'Please verify your email address before accepting this invitation.',
        recoveryHint:
          'Check your inbox for a verification email, verify your address, and then retry accepting this invitation.',
      };
    case 'INVITE_EMAIL_MISMATCH':
      return {
        code,
        title: 'Signed in with a different email',
        description: options?.signedInEmail
          ? `You are currently signed in as ${options.signedInEmail}, which does not match the invited email${options.emailHint ? ` (${options.emailHint})` : ''}.`
          : 'Your currently signed-in account does not match the email address on this invitation.',
        recoveryHint: 'Sign out and sign in or create an account with the invited email address.',
      };
    case 'CROSS_TENANT_REBIND_FORBIDDEN':
      return {
        code,
        title: 'Account already belongs to an organization',
        description:
          'Your CapeWise account is already connected to another organization workspace and cannot switch organizations directly.',
        recoveryHint:
          'You can sign out and accept this invitation with a different email address, or contact CapeWise support or your administrator for migration assistance.',
      };
    case 'TERMS_ACCEPTANCE_REQUIRED':
    case 'POLICY_VERSION_INVALID':
    case 'CONSENT_INVALID':
      return {
        code,
        title: 'Policy acceptance required',
        description: fallbackMessage || 'Please review and accept the current Terms of Use and Privacy Policy before joining.',
        recoveryHint: 'Review the Terms of Use and Privacy Policy links, check the confirmation box, and try again.',
      };
    case 'RATE_LIMITED':
      return {
        code,
        title: 'Too many attempts',
        description: 'You have checked this invitation too many times in a short period.',
        recoveryHint: 'Please wait a few minutes before trying again.',
      };
    default:
      return {
        code: code || 'UNKNOWN_ERROR',
        title: 'Unable to claim invitation',
        description: fallbackMessage || 'Something went wrong while processing your invitation.',
        recoveryHint: 'Try again in a moment, or contact your workspace administrator if the issue persists.',
      };
  }
}

export interface JoinPageProps {
  checkUserConsentOverride?: (uid: string) => Promise<boolean>;
}

export const JoinPage: React.FC<JoinPageProps> = ({ checkUserConsentOverride } = {}) => {
  useRouteMeta({
    title: 'Join workspace — CapeWise GIS',
    description:
      'Accept your organization invitation and join your team workspace on CapeWise.',
  });

  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, claims, isAuthReady, loading: authLoading, refreshCustomClaims, logout } = useAuth();

  const inviteCode = (searchParams.get('invite') || '').trim();
  const [preview, setPreview] = useState<JoinPreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(Boolean(inviteCode));
  const [previewError, setPreviewError] = useState<JoinClaimError | null>(null);

  const [isRedeeming, setIsRedeeming] = useState(false);
  const [claimError, setClaimError] = useState<JoinClaimError | null>(null);
  const [claimSuccess, setClaimSuccess] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<{
    currentWorkspaceName: string;
    targetTenantName: string;
    role?: string;
  } | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [verificationSentMessage, setVerificationSentMessage] = useState<string | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [hasRecordedConsent, setHasRecordedConsent] = useState(false);
  const [consentCheckStatus, setConsentCheckStatus] = useState<'idle' | 'loading' | 'loaded'>('idle');

  const autoRedeemAttemptedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user?.uid) {
      setHasRecordedConsent(false);
      setConsentCheckStatus('idle');
      return;
    }

    let cancelled = false;
    setConsentCheckStatus('loading');
    setHasRecordedConsent(false);

    (async () => {
      try {
        let accepted = false;
        if (checkUserConsentOverride) {
          accepted = await checkUserConsentOverride(user.uid);
        } else {
          const { doc, getDoc } = await loadFirestore();
          const userSnap = await getDoc(doc(db, 'users', user.uid));
          accepted = userSnap.exists() && hasRecordedPolicyAcceptance(userSnap.data());
        }
        if (!cancelled) {
          setHasRecordedConsent(accepted);
          setConsentCheckStatus('loaded');
        }
      } catch {
        // Fail closed: require explicit consent confirmation if user doc cannot be verified.
        if (!cancelled) {
          setHasRecordedConsent(false);
          setConsentCheckStatus('loaded');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.uid, checkUserConsentOverride]);

  const hasPersonalWorkspaceClaim = useMemo(
    () => isPersonalWorkspaceClaim(claims?.tenantId, user?.uid),
    [claims?.tenantId, user?.uid],
  );

  const loadPreview = useCallback(async () => {
    if (!inviteCode) {
      setPreview(null);
      setPreviewLoading(false);
      setPreviewError(resolveJoinErrorCopy('MISSING_INVITE_CODE'));
      return;
    }

    setPreviewLoading(true);
    setPreviewError(null);
    setClaimError(null);

    try {
      const response = await fetch(`/api/invite/preview?code=${encodeURIComponent(inviteCode)}`);
      const data = (await response.json().catch(() => ({}))) as JoinPreviewData;

      if (!response.ok || !data.valid) {
        const mappedCode =
          data.status === 'revoked'
            ? 'INVITE_REVOKED'
            : data.status === 'expired'
              ? 'INVITE_EXPIRED'
              : data.code || (response.status === 429 ? 'RATE_LIMITED' : 'INVITE_NOT_FOUND');
        setPreview(data);
        setPreviewError(
          resolveJoinErrorCopy(mappedCode, data.error, {
            tenantName: data.tenantName,
            emailHint: data.emailHint,
          }),
        );
        return;
      }

      setPreview(data);
    } catch {
      setPreview(null);
      setPreviewError(
        resolveJoinErrorCopy(
          'NETWORK_ERROR',
          'Could not reach the invitation service. Please check your connection and try again.',
        ),
      );
    } finally {
      setPreviewLoading(false);
    }
  }, [inviteCode]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const canRedeemWithConsent = hasRecordedConsent || termsAccepted;

  const redeemInvite = useCallback(
    async (confirmPersonalWorkspaceUpgrade: boolean, forceTokenRefresh = false) => {
      const activeUser = auth.currentUser || user;
      if (!activeUser || !inviteCode) return;
      if (!canRedeemWithConsent) return;

      setIsRedeeming(true);
      setClaimError(null);
      setVerificationSentMessage(null);

      try {
        if (forceTokenRefresh) {
          await activeUser.reload();
        }
        const idToken = await activeUser.getIdToken(forceTokenRefresh);
        const response = await fetch('/api/invite/validate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            inviteCode,
            confirmPersonalWorkspaceUpgrade,
            ...buildMandatoryConsentPayload(false),
          }),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          if (data?.code === 'PERSONAL_WORKSPACE_UPGRADE_CONFIRMATION_REQUIRED') {
            setUpgradePrompt({
              currentWorkspaceName: data.currentWorkspaceName || 'Personal Workspace',
              targetTenantName: data.targetTenantName || preview?.tenantName || 'Organization Workspace',
              role: data.role || preview?.role,
            });
            return;
          }

          setClaimError(
            resolveJoinErrorCopy(data?.code, data?.error, {
              emailHint: preview?.emailHint,
              signedInEmail: activeUser.email,
              tenantName: preview?.tenantName,
            }),
          );
          return;
        }

        if (data?.customToken) {
          await signInWithCustomToken(auth, data.customToken);
        }
        await refreshCustomClaims();

        const joinedName = data?.tenantName || preview?.tenantName || 'your organization workspace';
        setClaimSuccess(`Joined ${joinedName}. Opening your workspace...`);
        navigate('/app/map', { replace: true });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : undefined;
        setClaimError(resolveJoinErrorCopy('UNKNOWN_ERROR', msg));
      } finally {
        setIsRedeeming(false);
      }
    },
    [canRedeemWithConsent, inviteCode, navigate, preview?.emailHint, preview?.role, preview?.tenantName, refreshCustomClaims, user],
  );

  // Automatically redeem ONLY for tenantless accounts that already have recorded
  // policy acceptance on users/{uid}. Accounts lacking recorded consent or holding
  // an existing personal workspace ALWAYS require explicit confirmation first.
  useEffect(() => {
    if (
      !inviteCode ||
      !preview?.valid ||
      !isAuthReady ||
      authLoading ||
      !user ||
      consentCheckStatus !== 'loaded' ||
      !hasRecordedConsent ||
      isRedeeming ||
      claimSuccess ||
      claimError ||
      upgradePrompt ||
      hasPersonalWorkspaceClaim
    ) {
      return;
    }

    const attemptKey = `${inviteCode}:${user.uid}`;
    if (autoRedeemAttemptedRef.current === attemptKey) {
      return;
    }

    // Only auto-redeem when the signed-in account has no tenant claim yet
    // and already has recorded acceptance on users/{uid}.
    if (!claims?.tenantId) {
      autoRedeemAttemptedRef.current = attemptKey;
      void redeemInvite(false);
    }
  }, [
    authLoading,
    claimError,
    claimSuccess,
    claims?.tenantId,
    consentCheckStatus,
    hasPersonalWorkspaceClaim,
    hasRecordedConsent,
    inviteCode,
    isAuthReady,
    isRedeeming,
    preview?.valid,
    redeemInvite,
    upgradePrompt,
    user,
  ]);

  const handleResendVerification = async () => {
    const activeUser = auth.currentUser || user;
    if (!activeUser) return;
    setIsSendingVerification(true);
    setVerificationSentMessage(null);
    try {
      await sendEmailVerification(activeUser);
      setVerificationSentMessage('Verification email sent. Check your inbox and then retry.');
    } catch {
      setVerificationSentMessage(
        'Could not send verification email right now. Please wait a moment and try again.',
      );
    } finally {
      setIsSendingVerification(false);
    }
  };

  const handleSwitchAccount = async () => {
    setIsSigningOut(true);
    try {
      await logout();
      setClaimError(null);
      setUpgradePrompt(null);
      autoRedeemAttemptedRef.current = null;
      navigate('/sign-in', { state: { from: location } });
    } finally {
      setIsSigningOut(false);
    }
  };

  const showPersonalUpgradeConfirmation =
    Boolean(user && preview?.valid && !claimError && !claimSuccess) &&
    (hasPersonalWorkspaceClaim || Boolean(upgradePrompt));

  const targetOrgName = upgradePrompt?.targetTenantName || preview?.tenantName || 'Organization Workspace';
  const assignedRoleLabel = formatRoleLabel(upgradePrompt?.role || preview?.role);
  const currentError = previewError || claimError;

  return (
    <div className="flex-1 relative flex items-center justify-center w-full min-h-screen overflow-hidden bg-surface-950 text-surface-50 selection:bg-primary-500/30 px-4 py-12">
      <div className="flex flex-col items-center justify-center w-full max-w-md relative z-10">
        <div className="mb-8 text-center flex flex-col items-center">
          <div className="w-14 h-14 bg-surface-900/70 rounded-2xl flex items-center justify-center border border-surface-700/50 mb-5 ring-1 ring-primary-500/20">
            <Users aria-hidden="true" className="h-6 w-6 text-primary-400" />
          </div>
          <h1 className="text-3xl font-semibold tracking-tight text-surface-50 mb-2 font-display">
            Workspace Invitation
          </h1>
          <p className="text-surface-200 text-sm font-light tracking-wide">
            Accept your team invitation to access CapeWise.
          </p>
        </div>

        <Card className="w-full border-surface-700/50 bg-surface-900/70 text-surface-50 rounded-3xl overflow-hidden shadow-2xl">
          <CardContent className="p-8 space-y-6">
            {previewLoading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center py-8 gap-3 text-center"
              >
                <div
                  aria-hidden="true"
                  className="animate-spin rounded-full h-8 w-8 border-2 border-primary-400 border-t-transparent"
                />
                <p className="text-sm text-surface-200">Checking your invitation...</p>
              </div>
            ) : claimSuccess ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-2xl bg-state-success/15 border border-state-success/30 p-5 text-center space-y-3"
              >
                <CheckCircle2 aria-hidden="true" className="h-8 w-8 text-state-success mx-auto" />
                <p className="text-sm font-semibold text-surface-50">{claimSuccess}</p>
              </div>
            ) : currentError ? (
              <div className="space-y-5">
                <div
                  role="alert"
                  aria-live="assertive"
                  className="rounded-2xl bg-state-error/15 border border-state-error/30 p-5 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    {currentError.code === 'INVITE_EXPIRED' ||
                    currentError.code === 'INVITE_EXPIRED_OR_REVOKED' ? (
                      <Clock aria-hidden="true" className="h-5 w-5 text-state-error shrink-0 mt-0.5" />
                    ) : currentError.code === 'INVITE_EMAIL_UNVERIFIED' ? (
                      <Mail aria-hidden="true" className="h-5 w-5 text-state-error shrink-0 mt-0.5" />
                    ) : currentError.code === 'CROSS_TENANT_REBIND_FORBIDDEN' ? (
                      <ShieldAlert aria-hidden="true" className="h-5 w-5 text-state-error shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle aria-hidden="true" className="h-5 w-5 text-state-error shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1.5">
                      <h2 className="text-base font-semibold text-surface-50">{currentError.title}</h2>
                      <p className="text-sm text-surface-200 leading-relaxed">{currentError.description}</p>
                    </div>
                  </div>
                  <p className="text-xs text-surface-200 border-t border-state-error/20 pt-3 leading-relaxed">
                    {currentError.recoveryHint}
                  </p>
                </div>

                <div className="flex flex-col gap-3">
                  {currentError.code === 'INVITE_EMAIL_UNVERIFIED' && user ? (
                    <>
                      {verificationSentMessage ? (
                        <p
                          role="status"
                          aria-live="polite"
                          className="text-xs text-primary-300 bg-primary-500/10 border border-primary-500/30 rounded-xl px-3.5 py-2.5"
                        >
                          {verificationSentMessage}
                        </p>
                      ) : null}
                      <Button
                        type="button"
                        onClick={() => void redeemInvite(false, true)}
                        disabled={isRedeeming}
                        className="w-full min-h-[48px] font-semibold rounded-xl"
                      >
                        <RefreshCw aria-hidden="true" className="h-4 w-4 mr-2" />
                        {isRedeeming ? 'Checking verification...' : "I've verified my email — try again"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleResendVerification}
                        disabled={isSendingVerification || isRedeeming}
                        className="w-full min-h-[48px] rounded-xl border-surface-700/60 bg-surface-800/50 text-surface-100 hover:bg-surface-800"
                      >
                        <Mail aria-hidden="true" className="h-4 w-4 mr-2" />
                        {isSendingVerification ? 'Sending verification email...' : 'Resend verification email'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={handleSwitchAccount}
                        disabled={isSigningOut || isRedeeming}
                        className="w-full min-h-[44px] text-xs text-surface-200 hover:text-surface-50"
                      >
                        <LogOut aria-hidden="true" className="h-3.5 w-3.5 mr-2" />
                        {isSigningOut ? 'Signing out...' : 'Sign out and switch account'}
                      </Button>
                    </>
                  ) : null}

                  {currentError.code === 'INVITE_EMAIL_MISMATCH' && user ? (
                    <Button
                      type="button"
                      onClick={handleSwitchAccount}
                      disabled={isSigningOut}
                      className="w-full min-h-[48px] font-semibold rounded-xl"
                    >
                      <LogOut aria-hidden="true" className="h-4 w-4 mr-2" />
                      {isSigningOut ? 'Signing out...' : 'Sign out and switch account'}
                    </Button>
                  ) : null}

                  {currentError.code === 'CROSS_TENANT_REBIND_FORBIDDEN' ? (
                    <>
                      <Button asChild className="w-full min-h-[48px] font-semibold rounded-xl">
                        <Link to="/app/map">Open my current workspace</Link>
                      </Button>
                      {user ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleSwitchAccount}
                          disabled={isSigningOut}
                          className="w-full min-h-[48px] rounded-xl border-surface-700/60 bg-surface-800/50 text-surface-100 hover:bg-surface-800"
                        >
                          <LogOut aria-hidden="true" className="h-4 w-4 mr-2" />
                          {isSigningOut ? 'Signing out...' : 'Sign out and use another account'}
                        </Button>
                      ) : null}
                      <Button
                        asChild
                        variant="ghost"
                        className="w-full min-h-[44px] text-primary-400 hover:text-primary-300"
                      >
                        <Link to="/support">Contact support for workspace migration</Link>
                      </Button>
                    </>
                  ) : null}

                  {currentError.code === 'NETWORK_ERROR' || currentError.code === 'RATE_LIMITED' ? (
                    <Button
                      type="button"
                      onClick={() => void loadPreview()}
                      className="w-full min-h-[48px] font-semibold rounded-xl"
                    >
                      <RefreshCw aria-hidden="true" className="h-4 w-4 mr-2" />
                      Try again
                    </Button>
                  ) : null}

                  {currentError.code !== 'CROSS_TENANT_REBIND_FORBIDDEN' &&
                  currentError.code !== 'INVITE_EMAIL_MISMATCH' &&
                  !(currentError.code === 'INVITE_EMAIL_UNVERIFIED' && user) ? (
                    <div className="flex flex-col gap-2.5">
                      <Button asChild className="w-full min-h-[48px] font-semibold rounded-xl">
                        <Link to="/sign-in">Go to sign in</Link>
                      </Button>
                      <Button
                        asChild
                        variant="ghost"
                        className="w-full min-h-[44px] text-surface-200 hover:text-surface-50"
                      >
                        <Link to="/">Return to home</Link>
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : preview?.valid ? (
              <div className="space-y-6">
                {/* Invitation Metadata Summary */}
                <div className="rounded-2xl bg-surface-950/70 border border-surface-700/50 p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary-600/20 border border-primary-500/30 flex items-center justify-center shrink-0">
                      <Building2 aria-hidden="true" className="h-5 w-5 text-primary-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs uppercase tracking-wider font-semibold text-primary-400">
                        You have been invited to join
                      </p>
                      <h2 className="text-lg font-semibold text-surface-50 truncate mt-0.5">
                        {targetOrgName}
                      </h2>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 pt-3 border-t border-surface-700/40 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-surface-200">Assigned role</span>
                      <span className="font-medium text-surface-50">{assignedRoleLabel}</span>
                    </div>
                    {preview.emailHint ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-surface-200 flex items-center gap-1.5">
                          <Mail aria-hidden="true" className="h-3.5 w-3.5 text-primary-400" />
                          Invited email
                        </span>
                        <span className="font-mono text-xs text-surface-100">{preview.emailHint}</span>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Auth Hydration Pending */}
                {!isAuthReady || authLoading ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center justify-center gap-3 py-4 text-sm text-surface-200"
                  >
                    <div
                      aria-hidden="true"
                      className="animate-spin rounded-full h-4 w-4 border-2 border-primary-400 border-t-transparent"
                    />
                    <span>Checking your account session...</span>
                  </div>
                ) : !user ? (
                  /* Unauthenticated Invitee Actions */
                  <div className="space-y-3">
                    <Button
                      asChild
                      className="w-full min-h-[50px] font-semibold rounded-xl"
                    >
                      <Link to="/sign-up" state={{ from: location }}>
                        <UserPlus aria-hidden="true" className="h-4 w-4 mr-2" />
                        Create account to join
                      </Link>
                    </Button>
                    <Button
                      asChild
                      variant="outline"
                      className="w-full min-h-[50px] rounded-xl border-surface-700/60 bg-surface-800/50 text-surface-100 hover:bg-surface-800"
                    >
                      <Link to="/sign-in" state={{ from: location }}>
                        Sign in with existing account
                        <ArrowRight aria-hidden="true" className="h-4 w-4 ml-2" />
                      </Link>
                    </Button>
                  </div>
                ) : showPersonalUpgradeConfirmation ? (
                  /* Explicit Confirmation for Personal Workspace Upgrade */
                  <div className="space-y-4">
                    <div className="rounded-2xl bg-state-warning/15 border border-state-warning/30 p-4 space-y-2">
                      <p className="text-sm font-semibold text-surface-50">
                        Switch from your personal workspace
                      </p>
                      <p className="text-xs text-surface-200 leading-relaxed">
                        You are signed in as <span className="font-mono text-surface-50">{user.email}</span> using{' '}
                        <span className="font-medium text-surface-50">
                          {upgradePrompt?.currentWorkspaceName || 'your personal workspace'}
                        </span>
                        . Accepting this invitation will move your active workspace to{' '}
                        <span className="font-medium text-surface-50">{targetOrgName}</span> as{' '}
                        <span className="font-medium text-surface-50">{assignedRoleLabel}</span>.
                      </p>
                    </div>

                    <div className="flex items-start gap-3 rounded-xl border border-surface-700/60 bg-surface-950/60 p-3.5">
                      <input
                        id="join-upgrade-terms-accept"
                        name="termsAccepted"
                        type="checkbox"
                        checked={canRedeemWithConsent}
                        disabled={hasRecordedConsent}
                        onChange={(e) => setTermsAccepted(e.target.checked)}
                        className="mt-0.5 h-6 w-6 shrink-0 rounded border-border-control accent-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        required
                      />
                      <label
                        htmlFor="join-upgrade-terms-accept"
                        className="text-xs leading-relaxed text-surface-200 cursor-pointer"
                      >
                        I agree to the{' '}
                        <Link
                          to="/terms"
                          className="font-semibold text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          Terms of Use
                        </Link>{' '}
                        and{' '}
                        <Link
                          to="/privacy"
                          className="font-semibold text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          Privacy Policy
                        </Link>
                        .
                      </label>
                    </div>

                    <Button
                      type="button"
                      onClick={() => void redeemInvite(true)}
                      disabled={isRedeeming || !canRedeemWithConsent}
                      className="w-full min-h-[50px] font-semibold rounded-xl"
                    >
                      {isRedeeming ? 'Joining organization...' : `Confirm & join ${targetOrgName}`}
                    </Button>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={handleSwitchAccount}
                        disabled={isSigningOut || isRedeeming}
                        className="min-h-[44px] text-xs text-surface-200 hover:text-surface-50 px-2"
                      >
                        Switch account
                      </Button>
                      <Button
                        asChild
                        variant="ghost"
                        className="min-h-[44px] text-xs text-surface-200 hover:text-surface-50 px-2"
                      >
                        <Link to="/app/map">Keep personal workspace</Link>
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* Authenticated User Ready to Redeem */
                  <div className="space-y-4">
                    <p className="text-xs text-surface-200 text-center">
                      Signed in as <span className="font-mono text-surface-50">{user.email}</span>
                    </p>
                    <div className="flex items-start gap-3 rounded-xl border border-surface-700/60 bg-surface-950/60 p-3.5">
                      <input
                        id="join-terms-accept"
                        name="termsAccepted"
                        type="checkbox"
                        checked={canRedeemWithConsent}
                        disabled={hasRecordedConsent}
                        onChange={(e) => setTermsAccepted(e.target.checked)}
                        className="mt-0.5 h-6 w-6 shrink-0 rounded border-border-control accent-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        required
                      />
                      <label
                        htmlFor="join-terms-accept"
                        className="text-xs leading-relaxed text-surface-200 cursor-pointer"
                      >
                        I agree to the{' '}
                        <Link
                          to="/terms"
                          className="font-semibold text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          Terms of Use
                        </Link>{' '}
                        and{' '}
                        <Link
                          to="/privacy"
                          className="font-semibold text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          Privacy Policy
                        </Link>
                        .
                      </label>
                    </div>
                    <Button
                      type="button"
                      onClick={() => void redeemInvite(false)}
                      disabled={isRedeeming || consentCheckStatus === 'loading' || !canRedeemWithConsent}
                      className="w-full min-h-[50px] font-semibold rounded-xl"
                    >
                      {isRedeeming ? 'Accepting invitation...' : `Accept invitation & join ${targetOrgName}`}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={handleSwitchAccount}
                      disabled={isSigningOut || isRedeeming}
                      className="w-full min-h-[44px] text-xs text-surface-200 hover:text-surface-50"
                    >
                      <LogOut aria-hidden="true" className="h-3.5 w-3.5 mr-2" />
                      {isSigningOut ? 'Signing out...' : 'Use a different account'}
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
          </CardContent>

          <CardFooter className="flex items-center justify-center gap-2 bg-surface-950/40 px-8 py-4 border-t border-surface-700/40">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-primary-400" />
            <span className="text-xs text-surface-200 tracking-wide">
              Single-use verified organization invitation
            </span>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
};
