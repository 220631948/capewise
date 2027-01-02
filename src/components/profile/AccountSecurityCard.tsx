/**
 * ============================================================
 * FILE: src/components/profile/AccountSecurityCard.tsx
 * PURPOSE:
 *   Self-serve account security card rendered on ProfilePage. Provides
 *   re-authenticated password rotation for email/password accounts, read-only
 *   provider guidance for Google-only accounts, and multi-factor authentication
 *   (MFA) enrollment, factor listing, and removal with graceful fallback when
 *   Firebase Identity Platform MFA is unavailable.
 *
 * RESPONSIBILITIES:
 *   - Detect sign-in provider (email/password vs Google-only)
 *   - Validate and submit password changes after current-password re-authentication
 *   - Display read-only Google provider badge + Google Account Security link
 *   - List enrolled MFA factors, enroll a TOTP authenticator after re-authentication,
 *     and unenroll factors
 *   - Surface a clear fallback notice when Identity Platform MFA is not enabled
 *
 * ARCHITECTURE ROLE:
 *   Presentation + security action card embedded inside src/pages/app/ProfilePage.tsx.
 *   Accepts optional actionsOverride for deterministic unit testing without live Firebase.
 *
 * KEY ELEMENTS:
 *   - AccountSecurityCard component
 *   - AccountSecurityActions interface
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (password, reauth, and multiFactor helpers)
 *   - @/components/ui (Card, Button, Input, Badge, InlineAlert)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: Firebase User (from AuthContext) + user form inputs
 *   Output: Firebase Auth password/MFA mutations + accessible inline status feedback
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added email verification recovery callbacks and inline notice
 *     with resend/refresh controls in the MFA section, gating TOTP setup until
 *     the user's email address is verified.
 *   - 2026-12-30: Created self-serve Security card for password rotation and MFA.
 *
 * AI AGENT NOTES:
 *   - Never log passwords, TOTP secrets, or verification codes.
 *   - Use only sanctioned design tokens from src/index.css (no raw hex, slate/zinc/indigo/white/black).
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import type { User, TotpSecret } from 'firebase/auth';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import {
  isPasswordAuthUser,
  isGoogleOnlyUser,
  reauthenticateCurrentUser,
  changeCurrentUserPassword,
  sendCurrentUserVerificationEmail,
  reloadCurrentUserVerification,
  getEnrolledMfaFactors,
  startTotpMfaEnrollment,
  completeTotpMfaEnrollment,
  unenrollMfaFactor,
  MfaUnavailableError,
  type EnrolledMfaFactor,
  type TotpEnrollmentChallenge,
} from '@/lib/firebase';
import {
  Shield,
  KeyRound,
  Smartphone,
  ExternalLink,
  Trash2,
  CheckCircle2,
  Copy,
  Check,
  Mail,
  RefreshCw,
} from 'lucide-react';

export interface AccountSecurityActions {
  reauthenticate?: (user: User, options?: { currentPassword?: string }) => Promise<string>;
  changePassword?: (user: User, currentPassword: string, newPassword: string) => Promise<void>;
  sendVerificationEmail?: (user: User) => Promise<void>;
  reloadVerificationStatus?: (user: User) => Promise<boolean>;
  getEnrolledFactors?: (user: User) => EnrolledMfaFactor[];
  startTotpEnrollment?: (user: User) => Promise<TotpEnrollmentChallenge>;
  completeTotpEnrollment?: (
    user: User,
    secret: TotpSecret,
    verificationCode: string,
    displayName?: string,
  ) => Promise<EnrolledMfaFactor[]>;
  unenrollFactor?: (user: User, factorUid: string) => Promise<EnrolledMfaFactor[]>;
}

export interface AccountSecurityCardProps {
  user: User | null | undefined;
  actionsOverride?: AccountSecurityActions;
  emailVerified?: boolean;
  onEmailVerifiedChange?: (verified: boolean) => void;
}

const MIN_PASSWORD_LENGTH = 8;

function formatAuthError(err: unknown, fallback: string): string {
  if (err instanceof MfaUnavailableError) {
    return err.message;
  }
  const code = typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code || '')
    : '';
  switch (code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Your current password could not be verified. Check it and try again.';
    case 'auth/weak-password':
      return 'Choose a stronger password with at least 8 characters.';
    case 'auth/requires-recent-login':
      return 'Please re-authenticate before making this security change.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in verification was cancelled before completion.';
    case 'auth/invalid-verification-code':
      return 'That 6-digit authenticator code was not accepted. Check your app and try again.';
    case 'auth/too-many-requests':
      return 'Too many verification requests were sent recently. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Could not reach the authentication service. Check your connection and try again.';
    default:
      return err instanceof Error && err.message.trim() ? err.message : fallback;
  }
}

function formatFactorType(factorId: string): string {
  if (factorId === 'totp') return 'Authenticator app (TOTP)';
  if (factorId === 'phone') return 'SMS verification';
  return 'Second factor';
}

export const AccountSecurityCard: React.FC<AccountSecurityCardProps> = ({
  user,
  actionsOverride,
  emailVerified: emailVerifiedProp,
  onEmailVerifiedChange,
}) => {
  const hasPasswordProvider = isPasswordAuthUser(user);
  const isGoogleOnly = isGoogleOnlyUser(user);

  const reauthFn = actionsOverride?.reauthenticate ?? reauthenticateCurrentUser;
  const changePasswordFn = actionsOverride?.changePassword ?? changeCurrentUserPassword;
  const sendVerificationFn = actionsOverride?.sendVerificationEmail ?? sendCurrentUserVerificationEmail;
  const reloadVerificationFn = actionsOverride?.reloadVerificationStatus ?? reloadCurrentUserVerification;
  const getFactorsFn = actionsOverride?.getEnrolledFactors ?? getEnrolledMfaFactors;
  const startTotpFn = actionsOverride?.startTotpEnrollment ?? startTotpMfaEnrollment;
  const completeTotpFn = actionsOverride?.completeTotpEnrollment ?? completeTotpMfaEnrollment;
  const unenrollFn = actionsOverride?.unenrollFactor ?? unenrollMfaFactor;

  const [localEmailVerified, setLocalEmailVerified] = useState<boolean>(() =>
    emailVerifiedProp !== undefined ? emailVerifiedProp : Boolean(user?.emailVerified),
  );
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [isRefreshingVerification, setIsRefreshingVerification] = useState(false);
  const [verificationError, setVerificationError] = useState('');
  const [verificationInfo, setVerificationInfo] = useState('');
  const [verificationSuccess, setVerificationSuccess] = useState('');

  const isEmailVerified = emailVerifiedProp !== undefined ? emailVerifiedProp : localEmailVerified;
  const isVerificationBusy = isSendingVerification || isRefreshingVerification;

  // Password rotation state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  // MFA state
  const [enrolledFactors, setEnrolledFactors] = useState<EnrolledMfaFactor[]>(() =>
    user ? getFactorsFn(user) : [],
  );
  const [mfaReauthPassword, setMfaReauthPassword] = useState('');
  const [pendingChallenge, setPendingChallenge] = useState<TotpEnrollmentChallenge | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpLabel, setTotpLabel] = useState('Authenticator app');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [isMfaBusy, setIsMfaBusy] = useState(false);
  const [mfaUnavailableNotice, setMfaUnavailableNotice] = useState('');
  const [mfaError, setMfaError] = useState('');
  const [mfaSuccess, setMfaSuccess] = useState('');

  useEffect(() => {
    setEnrolledFactors(user ? getFactorsFn(user) : []);
  }, [user, getFactorsFn]);

  useEffect(() => {
    const nextVerified = emailVerifiedProp !== undefined ? emailVerifiedProp : Boolean(user?.emailVerified);
    setLocalEmailVerified(nextVerified);
    if (nextVerified) {
      setMfaUnavailableNotice('');
    }
  }, [emailVerifiedProp, user, user?.emailVerified]);

  const handleSendVerificationEmail = async () => {
    if (!user) return;
    setVerificationError('');
    setVerificationInfo('');
    setVerificationSuccess('');
    setIsSendingVerification(true);
    try {
      await sendVerificationFn(user);
      setVerificationSuccess('Verification email sent. Check your inbox and then click Refresh status.');
    } catch (err: unknown) {
      setVerificationError(
        formatAuthError(err, 'Could not send a verification email right now. Please try again shortly.'),
      );
    } finally {
      setIsSendingVerification(false);
    }
  };

  const handleRefreshVerificationStatus = async () => {
    if (!user) return;
    setVerificationError('');
    setVerificationInfo('');
    setVerificationSuccess('');
    setIsRefreshingVerification(true);
    try {
      const verified = await reloadVerificationFn(user);
      setLocalEmailVerified(verified);
      onEmailVerifiedChange?.(verified);
      if (verified) {
        setMfaUnavailableNotice('');
        setVerificationSuccess('Your email address is verified. You can now set up multi-factor authentication.');
      } else {
        setVerificationInfo('Your email is still unverified. Open the link in your inbox, then refresh again.');
      }
    } catch (err: unknown) {
      setVerificationError(
        formatAuthError(err, 'Could not refresh your verification status. Please try again.'),
      );
    } finally {
      setIsRefreshingVerification(false);
    }
  };

  const handlePasswordSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;

    setPasswordError('');
    setPasswordSuccess('');

    if (!currentPassword) {
      setPasswordError('Enter your current password to verify your identity.');
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(`New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError('Choose a new password that differs from your current password.');
      return;
    }

    setIsUpdatingPassword(true);
    try {
      await changePasswordFn(user, currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess('Your password has been updated. Use your new password the next time you sign in.');
    } catch (err: unknown) {
      setPasswordError(formatAuthError(err, 'Could not update your password. Please try again.'));
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleBeginMfaSetup = async () => {
    if (!user) return;
    if (!isEmailVerified) {
      setMfaUnavailableNotice('Verify your email address before enrolling multi-factor authentication.');
      return;
    }
    setMfaError('');
    setMfaSuccess('');
    setMfaUnavailableNotice('');

    if (hasPasswordProvider && !mfaReauthPassword) {
      setMfaError('Enter your current password below to verify your identity before enrolling MFA.');
      return;
    }

    setIsMfaBusy(true);
    try {
      await reauthFn(user, hasPasswordProvider ? { currentPassword: mfaReauthPassword } : {});
      const challenge = await startTotpFn(user);
      setPendingChallenge(challenge);
      setMfaReauthPassword('');
      setTotpCode('');
    } catch (err: unknown) {
      if (err instanceof MfaUnavailableError || (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'MFA_UNAVAILABLE')) {
        setMfaUnavailableNotice(
          err instanceof Error && err.message
            ? err.message
            : 'Multi-factor authentication is not enabled in this environment yet.',
        );
      } else {
        setMfaError(formatAuthError(err, 'Unable to start multi-factor authentication setup.'));
      }
    } finally {
      setIsMfaBusy(false);
    }
  };

  const handleCompleteMfaSetup = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user || !pendingChallenge) return;

    setMfaError('');
    setMfaSuccess('');
    setIsMfaBusy(true);
    try {
      const updated = await completeTotpFn(user, pendingChallenge.secret, totpCode, totpLabel);
      setEnrolledFactors(updated);
      setPendingChallenge(null);
      setTotpCode('');
      setMfaSuccess('Multi-factor authentication is now enabled on your account.');
    } catch (err: unknown) {
      setMfaError(formatAuthError(err, 'Could not verify the authenticator code.'));
    } finally {
      setIsMfaBusy(false);
    }
  };

  const handleRemoveFactor = async (factorUid: string) => {
    if (!user) return;
    setMfaError('');
    setMfaSuccess('');

    if (hasPasswordProvider && !mfaReauthPassword) {
      setMfaError('Enter your current password to verify your identity before removing a second factor.');
      return;
    }

    setIsMfaBusy(true);
    try {
      await reauthFn(user, hasPasswordProvider ? { currentPassword: mfaReauthPassword } : {});
      const updated = await unenrollFn(user, factorUid);
      setEnrolledFactors(updated);
      setMfaReauthPassword('');
      setMfaSuccess('Second factor removed from your account.');
    } catch (err: unknown) {
      setMfaError(formatAuthError(err, 'Unable to remove this second factor.'));
    } finally {
      setIsMfaBusy(false);
    }
  };

  const handleCopySecret = async () => {
    if (!pendingChallenge?.secretKey || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(pendingChallenge.secretKey);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <Card>
      <CardHeader className="pb-4 border-b border-border-default">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-fg-primary">
              <Shield className="h-5 w-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Security &amp; Sign-In
            </CardTitle>
            <CardDescription className="mt-1 text-fg-secondary">
              Rotate your password and protect your account with two-factor authentication.
            </CardDescription>
          </div>
          <Badge variant={enrolledFactors.length > 0 ? 'success' : 'secondary'}>
            {enrolledFactors.length > 0 ? 'MFA Active' : 'MFA Not Enrolled'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="pt-6 space-y-8">
        {/* Password Management */}
        <section aria-labelledby="profile-password-heading" className="space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <h3 id="profile-password-heading" className="text-sm font-semibold text-fg-primary">
              Password
            </h3>
          </div>

          {hasPasswordProvider ? (
            <form onSubmit={handlePasswordSubmit} className="space-y-4 p-4 rounded-xl bg-muted border border-border-default">
              {passwordError && (
                <InlineAlert variant="error" className="text-xs rounded-md">
                  {passwordError}
                </InlineAlert>
              )}
              {passwordSuccess && (
                <InlineAlert variant="success" className="text-xs rounded-md">
                  {passwordSuccess}
                </InlineAlert>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="security-current-password" className="text-xs font-medium text-fg-primary">
                    Current Password
                  </label>
                  <Input
                    id="security-current-password"
                    name="currentPassword"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={isUpdatingPassword}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="security-new-password" className="text-xs font-medium text-fg-primary">
                    New Password
                  </label>
                  <Input
                    id="security-new-password"
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={MIN_PASSWORD_LENGTH}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={isUpdatingPassword}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="security-confirm-password" className="text-xs font-medium text-fg-primary">
                    Confirm New Password
                  </label>
                  <Input
                    id="security-confirm-password"
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={MIN_PASSWORD_LENGTH}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isUpdatingPassword}
                    required
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-fg-secondary">
                  Use at least {MIN_PASSWORD_LENGTH} characters. Re-verification with your current password is required.
                </p>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isUpdatingPassword}
                  className="min-h-[44px]"
                >
                  {isUpdatingPassword ? 'Updating Password…' : 'Update Password'}
                </Button>
              </div>
            </form>
          ) : (
            <div className="p-4 rounded-xl bg-muted border border-border-default flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="outline" className="bg-primary-tint text-fg-primary-tint border-primary-tint text-xs font-semibold">
                    {isGoogleOnly ? 'Signed in with Google' : 'Managed Sign-In Provider'}
                  </Badge>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {isGoogleOnly
                    ? 'Your password is managed by Google. Update your password or recovery options directly in your Google Account security settings.'
                    : 'Password rotation is managed by your external sign-in provider.'}
                </p>
              </div>
              {isGoogleOnly && (
                <a
                  href="https://myaccount.google.com/security"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border border-border-control bg-elevated px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Manage Security at Google
                  <ExternalLink className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                </a>
              )}
            </div>
          )}
        </section>

        {/* Multi-Factor Authentication */}
        <section aria-labelledby="profile-mfa-heading" className="space-y-4 pt-4 border-t border-border-default">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <h3 id="profile-mfa-heading" className="text-sm font-semibold text-fg-primary">
                Two-Factor Authentication (MFA)
              </h3>
            </div>
            <span className="text-xs text-fg-secondary">
              {enrolledFactors.length} {enrolledFactors.length === 1 ? 'factor enrolled' : 'factors enrolled'}
            </span>
          </div>

          {user && !isEmailVerified && (
            <div className="p-4 rounded-xl bg-muted border border-border-default space-y-3">
              <InlineAlert variant="warning" className="text-xs rounded-md">
                Verify your email address before enrolling multi-factor authentication. Send a verification email, follow the link in your inbox, and refresh your status below.
              </InlineAlert>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isVerificationBusy}
                  onClick={() => void handleSendVerificationEmail()}
                  className="min-h-[44px] cursor-pointer"
                >
                  <Mail className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  {isSendingVerification ? 'Sending…' : 'Send verification email'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isVerificationBusy}
                  onClick={() => void handleRefreshVerificationStatus()}
                  className="min-h-[44px] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  {isRefreshingVerification ? 'Refreshing…' : 'Refresh status'}
                </Button>
              </div>
              {verificationError && (
                <InlineAlert variant="error" className="text-xs rounded-md">
                  {verificationError}
                </InlineAlert>
              )}
              {verificationInfo && (
                <InlineAlert variant="info" className="text-xs rounded-md">
                  {verificationInfo}
                </InlineAlert>
              )}
              {verificationSuccess && (
                <InlineAlert variant="success" className="text-xs rounded-md">
                  {verificationSuccess}
                </InlineAlert>
              )}
            </div>
          )}
          {isEmailVerified && verificationSuccess && (
            <InlineAlert variant="success" className="text-xs rounded-md">
              {verificationSuccess}
            </InlineAlert>
          )}
          {mfaUnavailableNotice && (
            <InlineAlert variant="warning" className="text-xs rounded-md">
              {mfaUnavailableNotice}
            </InlineAlert>
          )}
          {mfaError && (
            <InlineAlert variant="error" className="text-xs rounded-md">
              {mfaError}
            </InlineAlert>
          )}
          {mfaSuccess && (
            <InlineAlert variant="success" className="text-xs rounded-md">
              {mfaSuccess}
            </InlineAlert>
          )}

          <div className="p-4 rounded-xl bg-muted border border-border-default space-y-4">
            {enrolledFactors.length > 0 ? (
              <ul className="space-y-2.5" aria-label="Enrolled second factors">
                {enrolledFactors.map((factor) => (
                  <li
                    key={factor.uid}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-elevated border border-border-default"
                  >
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="h-4 w-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <p className="text-sm font-medium text-fg-primary">
                          {factor.displayName || formatFactorType(factor.factorId)}
                        </p>
                        <p className="text-xs text-fg-secondary">
                          {formatFactorType(factor.factorId)}
                          {factor.enrollmentTime ? ` • Enrolled ${factor.enrollmentTime}` : ''}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isMfaBusy}
                      onClick={() => void handleRemoveFactor(factor.uid)}
                      className="min-h-[44px] border-state-error/40 text-state-error hover:bg-state-error/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-fg-secondary leading-relaxed">
                Add an authenticator app (TOTP) as a second verification step when signing in to your CapeWise workspace.
              </p>
            )}

            {hasPasswordProvider && !pendingChallenge && (
              <div className="max-w-sm space-y-1.5">
                <label htmlFor="security-mfa-reauth-password" className="text-xs font-medium text-fg-primary">
                  Current Password (required to enroll or remove MFA)
                </label>
                <Input
                  id="security-mfa-reauth-password"
                  name="mfaReauthPassword"
                  type="password"
                  autoComplete="current-password"
                  value={mfaReauthPassword}
                  onChange={(e) => setMfaReauthPassword(e.target.value)}
                  placeholder="Verify current password"
                  disabled={isMfaBusy || !isEmailVerified}
                />
              </div>
            )}

            {!pendingChallenge ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isMfaBusy || !isEmailVerified}
                  onClick={() => void handleBeginMfaSetup()}
                  className="min-h-[44px] cursor-pointer"
                >
                  {isMfaBusy ? 'Preparing Setup…' : 'Set Up Authenticator App (TOTP)'}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleCompleteMfaSetup} className="space-y-4 p-4 rounded-lg bg-elevated border border-border-default">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-fg-primary">
                    1. Add this setup key to your authenticator app
                  </p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <code className="px-2.5 py-1.5 rounded-md bg-muted border border-border-default font-mono text-xs text-fg-primary break-all">
                      {pendingChallenge.secretKey}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleCopySecret()}
                      className="min-h-[44px] cursor-pointer"
                    >
                      {copiedSecret ? (
                        <>
                          <Check className="h-3.5 w-3.5 mr-1.5 text-state-success" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                          Copy Key
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="security-mfa-label" className="text-xs font-medium text-fg-primary">
                      Device Label
                    </label>
                    <Input
                      id="security-mfa-label"
                      name="mfaLabel"
                      value={totpLabel}
                      onChange={(e) => setTotpLabel(e.target.value)}
                      maxLength={64}
                      disabled={isMfaBusy}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="security-mfa-code" className="text-xs font-medium text-fg-primary">
                      6-Digit Verification Code
                    </label>
                    <Input
                      id="security-mfa-code"
                      name="mfaVerificationCode"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      disabled={isMfaBusy}
                      required
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" size="sm" disabled={isMfaBusy} className="min-h-[44px]">
                    {isMfaBusy ? 'Verifying…' : 'Verify & Enable MFA'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isMfaBusy}
                    onClick={() => {
                      setPendingChallenge(null);
                      setTotpCode('');
                      setMfaError('');
                    }}
                    className="min-h-[44px]"
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
          </div>
        </section>
      </CardContent>
    </Card>
  );
};
