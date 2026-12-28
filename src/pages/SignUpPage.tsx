/**
 * ============================================================
 * FILE: src/pages/SignUpPage.tsx
 * PURPOSE:
 *   Public account creation page. Lets users sign up with email/password
 *   or Google OAuth, runs a low-GPU capability check for rendering, and
 *   routes into the app on success. It does NOT collect tenant context:
 *   a new account is provisioned tenantless (tenantId null), and workspace
 *   provisioning is a separate step reached via the /register-tenant link.
 *
 * RESPONSIBILITIES:
 *   - Render email/password and Google sign-up flows
 *   - Guard rendering on low-end devices with a low-GPU warning/check
 *   - Navigate to the appropriate app route after sign-up
 *
 * ARCHITECTURE ROLE:
 *   Registration entry point for the '/signup' route.
 *
 * KEY ELEMENTS:
 *   - SignUpPage (exported component)
 *   - signUpWithEmail / signInWithGoogle helpers, low-GPU check
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate)
 *   - firebase/auth (createUserWithEmailAndPassword, GoogleAuthProvider)
 *   - @/contexts/AuthContext
 *   - @/utils/auth
 *
 * DATA FLOW:
 *   Input:
 *     email/password or Google OAuth credentials only
 *   Output:
 *     successful sign-up -> navigate to /app/map
 *     (account carries no tenantId; the claims-polling shortcut in
 *      src/contexts/AuthContext.tsx relies on exactly that state)
 *
 * CHANGE NOTES:
 *   - 2026-10-07 WCAG: three contrast-probe fixes on the dark sign-up card —
 *     "Identity Sync" badge `text-surface-500`→`text-surface-400` (3.82:1),
 *     Verified Endpoints `text-surface-600`→`text-surface-400` (2.46:1), and
 *     Register Organization Link `text-white/40`→`text-white/60` (3.81:1;
 *     span inherits, hover:text-white unchanged). Tokens only, no hex.
 *   - 2026-10-07 (A11Y-007/OPT-012): the submit error now renders as a live region
 *     (`role="alert" aria-live="assertive" id="signup-error"`) and the field it refers to gets
 *     aria-invalid + aria-describedby; the handler focuses that field. Mirrors SignInPage, which
 *     already announced errors correctly.
 *   - No leading directive; header inserted at top of file
 *   - 2026-09-04 UI/UX: Verified Endpoints trust line minimum 11px.
 *   - 2026-12-21: Removed redundant bg-primary-600/text-white overrides on the primary
 *     submit Button so semantic primary fill and --fg-on-primary tokens maintain AA contrast.
 *
 * AI AGENT NOTES:
 *   - Tenant context is required before provisioning user documents
 * ============================================================
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Card, CardContent, CardFooter } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Link, useNavigate, useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { motion } from 'motion/react';
import { WebGLBackground } from '@/components/ui/WebGLBackground';
import { ShieldCheck, UserPlus, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  isInviteJoinReturnDestination,
  resolveInternalReturnDestination,
} from '@/utils/returnPath';
import { AUTH_COPY } from '@/utils/displayCopy';
import { buildMandatoryConsentPayload } from '@/lib/consent';

import { useRouteMeta } from '@/hooks/useRouteMeta';
export const SignUpPage = () => {
  useRouteMeta({
    title: 'Create your account — CapeWise GIS',
    description:
      'Create a CapeWise analyst account for evidence-led property valuation, zoning and spatial buffer work in the City of Cape Town.',
  });
  const { signUpWithEmail, signInWithGoogle, provisionPersonalWorkspace, user, isProvisioningWorkspace } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState<'email' | 'confirmPassword' | 'terms' | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [provisioningFailed, setProvisioningFailed] = useState(false);
  const isProvisioningRef = useRef(false);
  const [isLowGPU, setIsLowGPU] = useState(false);
  
  useEffect(() => {
    const gpuTier = navigator.hardwareConcurrency || 4;
    setIsLowGPU(window.innerWidth < 768 && gpuTier < 4);
  }, []);
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const getAuthErrorCode = (error: unknown): string =>
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : '';

  const resolveTargetDestination = useCallback(
    () => resolveInternalReturnDestination(location.state?.from),
    [location.state],
  );
  const isInviteClaimFlow = isInviteJoinReturnDestination(location.state?.from);

  useEffect(() => {
    if (user && !isProvisioningWorkspace && !isProvisioningRef.current && !isProvisioning && !provisioningFailed) {
      navigate(resolveTargetDestination(), { replace: true });
    }
  }, [user, isProvisioningWorkspace, isProvisioning, provisioningFailed, navigate, resolveTargetDestination]);

  const getAuthErrorMessage = (error: unknown) => {
    const code = getAuthErrorCode(error);
    switch (code) {
      case 'auth/email-already-in-use':
        return 'This email is already registered.';
      case 'auth/weak-password':
        return 'Password is too weak. Use at least 6 characters.';
      case 'auth/invalid-email':
        return 'Invalid email address.';
      case 'auth/popup-closed-by-user':
        return 'Sign-up window was closed.';
      case 'auth/popup-blocked':
        return 'Popup blocked. Please allow popups or open app in a new tab.';
      default:
        return error instanceof Error && error.message ? error.message : 'An unexpected error occurred.';
    }
  };

  const handleRetryWorkspaceProvisioning = async () => {
    const currentUser = auth.currentUser || user;
    if (!currentUser) return;
    if (!termsAccepted) {
      setError('Please accept the Terms of Use and Privacy Policy to continue.');
      setErrorField('terms');
      document.getElementById('signup-terms-accept')?.focus();
      return;
    }
    try {
      setError('');
      setErrorField(null);
      setProvisioningFailed(false);
      isProvisioningRef.current = true;
      setIsProvisioning(true);
      if (!provisionPersonalWorkspace) {
        throw new Error('Workspace provisioning is unavailable.');
      }
      await provisionPersonalWorkspace(currentUser, buildMandatoryConsentPayload(false));
      isProvisioningRef.current = false;
      setIsProvisioning(false);
      navigate(resolveTargetDestination(), { replace: true });
    } catch (err: unknown) {
      console.error(err);
      isProvisioningRef.current = false;
      setIsProvisioning(false);
      setProvisioningFailed(true);
      setError(getAuthErrorMessage(err));
    }
  };

  const handleEmailSignUp = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!termsAccepted) {
      setError('Please accept the Terms of Use and Privacy Policy to create an account.');
      setErrorField('terms');
      document.getElementById('signup-terms-accept')?.focus();
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      setErrorField('confirmPassword');
      document.getElementById('confirmPassword')?.focus();
      return;
    }

    const consentPayload = buildMandatoryConsentPayload(false);
    try {
      setError('');
      setErrorField(null);
      setProvisioningFailed(false);
      isProvisioningRef.current = true;
      setIsLoading(true);
      setIsProvisioning(true);
      await signUpWithEmail(email, password, {
        deferPersonalWorkspaceProvisioning: isInviteClaimFlow,
        consent: consentPayload,
      });
      const activeUser = auth.currentUser;
      if (!activeUser) {
        throw new Error('Account created, but session could not be verified.');
      }
      if (!isInviteClaimFlow) {
        await provisionPersonalWorkspace(activeUser, consentPayload);
      }
      isProvisioningRef.current = false;
      setIsProvisioning(false);
      setIsLoading(false);
      navigate(resolveTargetDestination(), { replace: true });
    } catch (err: unknown) {
      console.error(err);
      isProvisioningRef.current = false;
      setIsProvisioning(false);
      setIsLoading(false);
      if (auth.currentUser) {
        setProvisioningFailed(true);
      } else {
        setErrorField('email');
        document.getElementById('email')?.focus();
      }
      setError(getAuthErrorMessage(err));
    }
  };

  const handleGoogleSignUp = async () => {
    if (!termsAccepted) {
      setError('Please accept the Terms of Use and Privacy Policy to create an account.');
      setErrorField('terms');
      document.getElementById('signup-terms-accept')?.focus();
      return;
    }
    const consentPayload = buildMandatoryConsentPayload(false);
    setError('');
    setErrorField(null);
    setProvisioningFailed(false);
    isProvisioningRef.current = true;
    setIsGoogleLoading(true);
    setIsProvisioning(true);
    try {
      const signedInUser = await signInWithGoogle({
        deferPersonalWorkspaceProvisioning: isInviteClaimFlow,
        consent: consentPayload,
      });
      const activeUser = signedInUser || auth.currentUser;
      if (!activeUser) {
        throw new Error('Google sign-up completed, but session could not be verified.');
      }
      if (!isInviteClaimFlow) {
        await provisionPersonalWorkspace(activeUser, consentPayload);
      }
      isProvisioningRef.current = false;
      setIsProvisioning(false);
      setIsGoogleLoading(false);
      navigate(resolveTargetDestination(), { replace: true });
    } catch (err: unknown) {
      console.error(err);
      isProvisioningRef.current = false;
      setIsProvisioning(false);
      setIsGoogleLoading(false);
      if (auth.currentUser) {
        setProvisioningFailed(true);
      }
      setError(getAuthErrorMessage(err));
    }
  };

  return (
    <div className="flex-1 relative flex items-center justify-center w-full min-h-screen overflow-hidden bg-surface-950 text-surface-50 selection:bg-state-error/30">
      <WebGLBackground className="opacity-40" />
      <motion.div 
         initial={{ opacity: 0, y: 20, scale: 0.98 }}
         animate={{ opacity: 1, y: 0, scale: 1 }}
         transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
         className="flex flex-col items-center justify-center p-4 w-full relative z-10"
      >
        <div className="mb-10 text-center flex flex-col items-center">
          <div className="w-16 h-16 bg-white/5 rounded-3xl flex items-center justify-center border border-white/10 mb-6 backdrop-blur-xl rotate-3 shadow-2xl">
            <UserPlus className="h-8 w-8 text-white opacity-80" />
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-white mb-3 font-display">{AUTH_COPY.signUpTitle}</h1>
          <p className="text-surface-200 font-light tracking-wide">{AUTH_COPY.signUpSubtitle}</p>
        </div>

        <Card 
          className={cn(
            "w-full max-w-sm shrink-0 border-white/10 bg-surface-900/40 text-white shadow-[0_40px_100px_-20px_rgba(0,0,0,0.8)] relative rounded-[2.5rem] overflow-hidden",
            !isLowGPU && "backdrop-blur-3xl"
          )}
        >
          <CardContent className="p-10 space-y-8">
            <form onSubmit={handleEmailSignUp} className="space-y-6">
              <div className="space-y-4">
                <div className="space-y-2">
                  <label htmlFor="email" className="text-xs uppercase font-semibold tracking-widest text-primary-400 pl-1">{AUTH_COPY.emailLabel}</label>
                  <Input 
                    id="email"
                    name="email"
                    type="email" 
                    autoComplete="email"
                    placeholder="name@company.com" 
                    aria-label={AUTH_COPY.emailLabel}
                    aria-invalid={errorField === 'email' ? true : undefined}
                    aria-describedby={errorField === 'email' ? 'signup-error' : undefined}
                    className="bg-surface-800/50 border-white/5 text-white placeholder:text-surface-500 min-h-[56px] rounded-2xl px-5 focus:ring-primary-500 ring-offset-surface-950" 
                    value={email} 
                    onChange={(e) => setEmail(e.target.value)} 
                    required 
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="password" className="text-xs uppercase font-semibold tracking-widest text-primary-400 pl-1">{AUTH_COPY.passwordLabel}</label>
                  <div className="relative">
                    <Input 
                      id="password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="••••••••" 
                      aria-label={AUTH_COPY.passwordLabel}
                      className="bg-surface-800/50 border-white/5 text-white placeholder:text-surface-500 min-h-[56px] rounded-2xl px-5 pr-12 focus:ring-primary-500 ring-offset-surface-950" 
                      value={password} 
                      onChange={(e) => setPassword(e.target.value)} 
                      required 
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-400 hover:text-primary-400 transition-colors p-2 min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  <label htmlFor="confirmPassword" className="text-xs uppercase font-semibold tracking-widest text-primary-400 pl-1">{AUTH_COPY.confirmPasswordLabel}</label>
                  <div className="relative">
                    <Input 
                      id="confirmPassword"
                      name="confirmPassword"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="••••••••" 
                      aria-label={AUTH_COPY.confirmPasswordLabel}
                      aria-invalid={errorField === 'confirmPassword' ? true : undefined}
                      aria-describedby={errorField === 'confirmPassword' ? 'signup-error' : undefined}
                      className="bg-surface-800/50 border-white/5 text-white placeholder:text-surface-500 min-h-[56px] rounded-2xl px-5 pr-12 focus:ring-primary-500 ring-offset-surface-950" 
                      value={confirmPassword} 
                      onChange={(e) => setConfirmPassword(e.target.value)} 
                      required 
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-400 hover:text-primary-400 transition-colors p-2 min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      aria-pressed={showConfirmPassword}
                    >
                      {showConfirmPassword ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div className="flex items-start gap-3 rounded-2xl border border-surface-700/60 bg-surface-800/40 p-3.5">
                  <input
                    id="signup-terms-accept"
                    name="termsAccepted"
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => {
                      setTermsAccepted(e.target.checked);
                      if (errorField === 'terms') {
                        setError('');
                        setErrorField(null);
                      }
                    }}
                    aria-invalid={errorField === 'terms' ? true : undefined}
                    aria-describedby={errorField === 'terms' ? 'signup-error' : undefined}
                    className="mt-0.5 h-6 w-6 shrink-0 rounded border-border-control accent-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    required
                  />
                  <label
                    htmlFor="signup-terms-accept"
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
                {error && <div id="signup-error" role="alert" aria-live="assertive" className="text-[11px] font-bold text-state-error mt-2 flex items-center gap-2 bg-state-error/10 p-3 rounded-xl border border-state-error/20 uppercase tracking-wider font-mono"><ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" /><span>{error}</span></div>}
              </div>
              {provisioningFailed && (auth.currentUser || user) ? (
                <Button
                  type="button"
                  onClick={handleRetryWorkspaceProvisioning}
                  className="w-full min-h-[60px] font-bold text-base rounded-2xl shadow-lg shadow-primary-600/20 transition-all active:scale-[0.98] border-0"
                  disabled={isProvisioning || !termsAccepted}
                >
                  {isProvisioning ? 'Setting up workspace...' : 'Retry Workspace Setup'}
                </Button>
              ) : (
                <Button type="submit" className="w-full min-h-[60px] font-bold text-base rounded-2xl shadow-lg shadow-primary-600/20 transition-all active:scale-[0.98] border-0" disabled={isLoading || isGoogleLoading || isProvisioning || !termsAccepted}>
                  {isProvisioning ? 'Setting up workspace...' : isLoading ? AUTH_COPY.signUpBusy : AUTH_COPY.signUpAction}
                </Button>
              )}
            </form>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-white/5" />
              </div>
              <div className="relative flex justify-center text-[10px] uppercase tracking-[0.2em] font-semibold">
                <span className="bg-surface-900/80 px-4 text-surface-200 backdrop-blur-sm rounded-full border border-white/5">{AUTH_COPY.orContinueWith}</span>
              </div>
            </div>

            <Button 
              type="button" 
              variant="outline" 
              className="w-full border-white/5 bg-white/5 hover:bg-white/10 text-white min-h-[56px] rounded-2xl transition-all" 
              onClick={handleGoogleSignUp}
              disabled={isLoading || isGoogleLoading || !termsAccepted}
            >
              <div className="flex items-center justify-center gap-3 font-semibold">
                <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    fill="#4285F4"
                  />
                  <path
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    fill="#34A853"
                  />
                  <path
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 12-4.53z"
                    fill="#EA4335"
                  />
                </svg>
                {isGoogleLoading ? 'Connecting...' : 'Google SSO'}
              </div>
            </Button>
          </CardContent>
          <CardFooter className="flex flex-col gap-6 bg-surface-50/[0.02] p-10 pt-8 border-t border-white/5">
            <div className="flex w-full items-center justify-between gap-4">
              <Button variant="ghost" className="text-surface-300 hover:text-white min-h-[44px] text-[11px] font-bold uppercase tracking-widest px-0 hover:bg-transparent" asChild>
                <Link to="/sign-in" state={location.state}>Existing Account</Link>
              </Button>
              <div className="flex items-center gap-2 text-[11px] text-surface-200 uppercase tracking-[0.2em] font-mono font-bold">
                <ShieldCheck className="h-3 w-3 text-state-success/50" />
                <span>{AUTH_COPY.verifiedAccountBadge}</span>
              </div>
            </div>
          </CardFooter>
        </Card>
      </motion.div>
    </div>
  );
};
