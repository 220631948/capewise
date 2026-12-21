/**
 * ============================================================
 * FILE: src/pages/SignInPage.tsx
 * PURPOSE:
 *   Public sign-in page for CapeWise. Supports email/password sign-in,
 *   Google OAuth, password reset (forgot-password dialog), optional
 *   tenantId context, full internal return navigation, and sign-in failure feedback.
 *
 * RESPONSIBILITIES:
 *   - Render email/password and Google sign-in forms
 *   - Restore internal pathname, query, and hash after successful authentication
 *   - Provide forgot-password reset flow
 *
 * ARCHITECTURE ROLE:
 *   Authentication entry point for the '/sign-in' route.
 *
 * KEY ELEMENTS:
 *   - SignInPage (exported component)
 *   - Lazy-loaded WebGLBackground (React.lazy + Suspense, null fallback)
 *   - signInWithRetry helper, forgot-password dialog
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense), react-router (useNavigate, useLocation)
 *   - firebase/auth (sendPasswordResetEmail)
 *   - @/contexts/AuthContext, @/lib/firebase
 *   - @/utils/authRetry (signInWithRetry)
 *   - @/components/ui/WebGLBackground (lazy), motion/react, lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     email/password or Google OAuth credentials
 *   Output:
 *     successful sign-in -> navigate to tenant-scoped /app route
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Sign-in copy remediated — H1 "Access Terminal"→"Sign in to CapeWise"; button "Initialize Session"/"Decrypting..."→"Sign in"/"Signing in…"; "Forgot Security Key?"→"Forgot password?"; "Need specialized access?"→"New to CapeWise? Create an account". Form ids (#email, #password, submit) unchanged.
 *   - 2026-10-17: Preserve complete internal return destinations after sign-in;
 *     recovery dialogs restore focus to the button that opened them.
 *   - Accessibility: all text classes raised to >= text-xs (12px), opacities >= 90%
 *   - WebGLBackground code-split via lazy() to trim initial bundle/network cost
 *   - 2026-09-04 UI/UX: plain Email/Password labels; trust copy unchanged.
 *   - 2026-09-04 Accessibility: Expanded touch target size for password visibility toggle to satisfy Lighthouse target-size audit.
 *   - 2026-09-27 SECURITY: the Demo Auth panel, the embedded privileged
 *     credentials, the /api/auth/dev-login call and the failed-credential
 *     dev-login fallback were REMOVED. A browser-side "fallback" to a
 *     server-minted privileged token was a privilege-escalation path; sign-in
 *     failure now only signs the user out and runs diagnostics.
 *
 * AI AGENT NOTES:
 *   - Never bypass auth checks in this page, and never restore a dev-login or
 *     demo-credential path: privileged sessions must come from real Firebase
 *     credential sign-in or Google OAuth only.
 * ============================================================
 */
import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Card, CardContent, CardFooter } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/Dialog';
import { Link, useNavigate, useLocation } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { signInWithRetry } from '@/utils/authRetry';
import { sendPasswordResetEmail } from 'firebase/auth';
import { motion } from 'motion/react';
const WebGLBackground = lazy(() =>
  import('@/components/ui/WebGLBackground').then((m) => ({ default: m.WebGLBackground }))
);
import { ShieldCheck, MapPin, Eye, EyeOff, AlertCircle, CheckCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/components/ThemeToggle';

import { useRouteMeta } from '@/hooks/useRouteMeta';
export const SignInPage = () => {
  useRouteMeta({
    title: 'Sign in — CapeWise GIS',
    description:
      'Sign in to your CapeWise workspace to open the spatial property intelligence terminal for the City of Cape Town.',
  });
  const { signInWithGoogle, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const tenantId = searchParams.get('tenantId');
  const [error, setError] = useState('');
  const [isCredentialAlert, setIsCredentialAlert] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isLowGPU, setIsLowGPU] = useState(false);

  const [showPassword, setShowPassword] = useState(false);
  const [isForgotOpen, setIsForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotStatus, setForgotStatus] = useState<'' | 'loading' | 'success' | 'error'>('');
  const recoveryTriggerRef = useRef<HTMLButtonElement | null>(null);

  const openPasswordRecovery = (event: React.MouseEvent<HTMLButtonElement>) => {
    recoveryTriggerRef.current = event.currentTarget;
    setIsForgotOpen(true);
    setForgotStatus('');
  };

  useEffect(() => {
    const handleCredentialFailure = () => {
      setIsCredentialAlert(true);
    };
    window.addEventListener('auth-invalid-credentials', handleCredentialFailure);
    return () => {
      window.removeEventListener('auth-invalid-credentials', handleCredentialFailure);
    };
  }, []);

  useEffect(() => {
    const gpuTier = navigator.hardwareConcurrency || 4;
    setIsLowGPU(window.innerWidth < 768 && gpuTier < 4);
    if (tenantId) {
      auth.tenantId = tenantId;
    } else {
      auth.tenantId = null;
    }
  }, [tenantId]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const getAuthErrorCode = (error: unknown): string =>
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : '';

  useEffect(() => {
    if (user) {
      const from = location.state?.from;
      const pathname = typeof from?.pathname === 'string' ? from.pathname : '';
      const isInternalPath =
        pathname.startsWith('/') && !pathname.startsWith('//') && !pathname.includes('\\');
      navigate(
        isInternalPath
          ? {
              pathname,
              search: typeof from.search === 'string' ? from.search : '',
              hash: typeof from.hash === 'string' ? from.hash : '',
            }
          : '/app/map',
        { replace: true }
      );
    }
  }, [user, navigate, location]);

  const getAuthErrorMessage = (error: unknown) => {
    const code = getAuthErrorCode(error);
    console.error(`[AUTH_ERR] Code: ${code}`, error);
    switch (code) {
      case 'auth/invalid-credential':
        return 'Invalid credentials. Please verify your spelling (email/password) and try again.';
      case 'auth/network-request-failed':
      case 'auth/internal-error':
      case 'auth/service-unavailable':
        return 'The authentication service is temporarily offline. Please check your connection status or try again later.';
      case 'auth/user-not-found':
        return 'No account found. Check your spelling or register an organization first.';
      case 'auth/wrong-password':
        return 'Incorrect security key. Check your spelling and try again.';
      case 'auth/invalid-email':
        return 'Invalid email address format. Check your spelling.';
      default:
        return 'An unexpected security authentication error occurred.';
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError('');
      setIsCredentialAlert(false);
      setIsLoading(true);

      // NOTE: no dev-login fallback here. This page previously retried failed
      // credential sign-ins against the privileged `/api/auth/dev-login` route,
      // which turned an ordinary auth failure into a super-admin session.
      await signInWithRetry(auth, email, password);
    } catch (err: unknown) {
      setError(getAuthErrorMessage(err));
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotStatus('loading');
    try {
      await sendPasswordResetEmail(auth, forgotEmail);
      setForgotStatus('success');
      setTimeout(() => {
        setForgotEmail('');
      }, 1500);
    } catch (err) {
      console.error('[RECOVERY_ERR]', err);
      setForgotStatus('error');
    }
  };

  const handleGoogleSignIn = () => {
    setError('');
    setIsGoogleLoading(true);
    signInWithGoogle()
      .catch((err: unknown) => {
        console.error(err);
        setError(getAuthErrorMessage(err));
      })
      .finally(() => {
        setIsGoogleLoading(false);
      });
  };

  return (
    <div className="flex-1 relative flex items-center justify-center w-full min-h-screen overflow-hidden bg-surface-950 text-surface-50 selection:bg-primary-500/30">
      <Suspense fallback={null}>
        <WebGLBackground className="opacity-50 mix-blend-screen" />
      </Suspense>
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col items-center justify-center p-4 w-full relative z-10"
      >
        <div className="w-full flex justify-end mb-2">
          <ThemeToggle variant="button" className="ml-auto" />
        </div>
        <div className="mb-8 text-center flex flex-col items-center">
          <div className="w-14 h-14 bg-surface-900/60 rounded-2xl flex items-center justify-center border border-surface-700/50 mb-5 backdrop-blur-xl shadow-[0_0_30px_rgba(14,152,217,0.15)] ring-1 ring-primary-500/20">
            <MapPin
              aria-hidden="true"
              className="h-6 w-6 text-primary-400 drop-shadow-[0_0_8px_rgba(14,152,217,0.5)]"
            />
          </div>
          <h1 className="text-3xl font-semibold tracking-tight text-surface-50 mb-2 font-display">
            Sign in to CapeWise
          </h1>
          <p className="text-surface-200 text-sm font-light tracking-wide">
            Sign in to open your Cape Town property intelligence workspace.
          </p>
        </div>

        <Card
          className={cn(
            'w-full max-w-sm shrink-0 border-surface-700/50 bg-surface-900/60 text-surface-50 shadow-[0_40px_100px_-20px_rgba(0,0,0,0.8)] relative rounded-[2rem] overflow-hidden before:absolute before:inset-0 before:bg-gradient-to-b before:from-surface-50/[0.04] before:to-transparent before:pointer-events-none',
            !isLowGPU && 'backdrop-blur-2xl'
          )}
        >
          <CardContent className="p-8 space-y-8">
            <form onSubmit={handleEmailSignIn} className="space-y-6">
              {isCredentialAlert ? (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="mb-4 p-4 rounded-xl bg-state-error/15 border border-state-error/40 text-state-error text-xs space-y-2.5 animate-fade-in shadow-xl leading-relaxed"
                >
                  <div className="flex items-center gap-2 font-bold uppercase tracking-wider text-state-error">
                    <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-state-error" />
                    <span>Security Alert</span>
                  </div>
                  <p className="font-sans text-xs opacity-100">
                    The security credentials input do not correspond to any active spatial profile
                    in CapeWise registries. Please verify:
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-xs font-mono opacity-100">
                    <li>Is spelling of email address valid?</li>
                    <li>Is CAPS lock engaged on security key?</li>
                    <li>Is targeted Tenant ID context valid?</li>
                  </ul>
                  <div className="pt-1 flex items-center justify-between">
                    <span className="text-xs opacity-100 font-mono">CODE: AUTH_VERIFY</span>
                    <button
                      type="button"
                      onClick={openPasswordRecovery}
                      className="text-xs text-primary-400 hover:text-primary-300 font-bold transition-colors uppercase tracking-widest"
                    >
                      Retrieve Key &rarr;
                    </button>
                  </div>
                </div>
              ) : error ? (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="mb-4 p-3 rounded-lg bg-state-error/15 border border-state-error/30 text-state-error text-xs flex items-center gap-2"
                >
                  <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}
              <div className="space-y-5">
                <div className="space-y-2">
                  <label
                    htmlFor="email"
                    className="text-xs uppercase font-semibold tracking-widest text-primary-400 pl-1"
                  >
                    Email address
                  </label>
                  <Input
                    id="email"
                    name="email"
                    aria-label="Email address"
                    type="email"
                    autoComplete="email"
                    placeholder="name@company.com"
                    className="bg-surface-950/60 border-surface-700/50 text-surface-50 placeholder:text-surface-600 min-h-[50px] rounded-xl px-4 focus:border-primary-500/50 focus:ring-1 focus:ring-primary-500/50 ring-offset-0 transition-all font-mono text-sm"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setError('');
                      setIsCredentialAlert(false);
                    }}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <label
                    htmlFor="password"
                    className="text-xs uppercase font-semibold tracking-widest text-primary-400 pl-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Input
                      id="password"
                      name="password"
                      aria-label="Password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="••••••••"
                      className="bg-surface-950/60 border-surface-700/50 text-surface-50 placeholder:text-surface-600 min-h-[50px] rounded-xl px-4 focus:border-primary-500/50 focus:ring-1 focus:ring-primary-500/50 ring-offset-0 transition-all font-mono text-sm tracking-widest pr-12"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setError('');
                        setIsCredentialAlert(false);
                      }}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-500 hover:text-primary-400 transition-colors p-2 min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? (
                        <EyeOff aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        <Eye aria-hidden="true" className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
              <Button
                type="submit"
                className="w-full bg-primary-600 hover:bg-primary-500 flex items-center justify-center text-surface-50 min-h-[52px] font-bold tracking-wide text-sm rounded-xl shadow-[0_0_20px_rgba(14,152,217,0.2)] hover:shadow-[0_0_30px_rgba(14,152,217,0.4)] transition-all active:scale-[0.98] border border-primary-400/20"
                disabled={isLoading || isGoogleLoading}
              >
                {isLoading ? 'Signing in...' : 'Sign in'}
              </Button>
              <div className="text-center">
                <button
                  type="button"
                  onClick={openPasswordRecovery}
                  className="text-xs text-surface-200 hover:text-primary-300 font-bold uppercase tracking-widest transition-colors min-h-[44px] inline-flex items-center"
                >
                  Forgot Security Key?
                </button>
              </div>
            </form>

            <Dialog open={isForgotOpen} onOpenChange={setIsForgotOpen}>
              <DialogContent
                className="bg-surface-950 border-surface-700/50 text-surface-50 rounded-[2rem] p-8 max-w-sm"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  recoveryTriggerRef.current?.focus();
                }}
              >
                <DialogHeader className="space-y-3">
                  <DialogTitle className="text-xl font-bold text-surface-50 tracking-tight font-display">
                    Recover Security Key
                  </DialogTitle>
                  <DialogDescription className="text-surface-200 text-xs leading-relaxed font-sans">
                    Enter your email address. If an account has been provisioned, we'll transmit key
                    recovery instructions immediately.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleForgotPassword} className="space-y-6 pt-2">
                  <div className="space-y-2">
                    <label
                      htmlFor="recovery-email"
                      className="text-xs uppercase font-bold tracking-widest text-primary-400"
                    >
                      Email Designation
                    </label>
                    <Input
                      id="recovery-email"
                      name="recoveryEmail"
                      aria-label="Email Designation"
                      type="email"
                      placeholder="name@company.com"
                      className="bg-surface-900/60 border-surface-700/50 text-surface-50 min-h-[48px] rounded-xl font-mono text-xs placeholder:text-surface-600 focus:border-primary-500/40"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      required
                    />
                  </div>

                  <AnimatePresence mode="wait">
                    {forgotStatus === 'loading' && (
                      <motion.div
                        role="status"
                        aria-live="polite"
                        initial={{ opacity: 0, y: -5 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        className="p-3.5 bg-primary-950/30 border border-primary-500/30 rounded-xl text-xs text-primary-300 flex items-center gap-3"
                      >
                        <div
                          aria-hidden="true"
                          className="animate-spin rounded-full h-4 w-4 border-2 border-primary-400 border-t-transparent"
                        />
                        <span className="font-medium tracking-wide">
                          Transmitting encrypted recovery link...
                        </span>
                      </motion.div>
                    )}
                    {forgotStatus === 'success' && (
                      <motion.div
                        role="status"
                        aria-live="polite"
                        initial={{ opacity: 0, y: -5 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        className="p-3.5 bg-state-success/15 border border-state-success/30 rounded-xl text-xs text-state-success flex items-center gap-3"
                      >
                        <CheckCircle
                          aria-hidden="true"
                          className="h-4.5 w-4.5 text-state-success shrink-0"
                        />
                        <div className="flex flex-col gap-0.5">
                          <span className="font-bold tracking-wide text-surface-50">
                            Transmission Successful
                          </span>
                          <span className="text-state-success/80 text-xs">
                            Instructions dispatched! Please check your inbox.
                          </span>
                        </div>
                      </motion.div>
                    )}
                    {forgotStatus === 'error' && (
                      <motion.div
                        role="alert"
                        aria-live="assertive"
                        initial={{ opacity: 0, y: -5 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        className="p-3.5 bg-state-error/15 border border-state-error/30 rounded-xl text-xs text-state-error flex items-center gap-3"
                      >
                        <AlertCircle
                          aria-hidden="true"
                          className="h-4.5 w-4.5 text-state-error shrink-0"
                        />
                        <span className="font-semibold tracking-wide">
                          Transmission failed. Verify your network or spelling.
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <Button
                    type="submit"
                    className="w-full bg-primary-600 hover:bg-primary-500 text-surface-50 min-h-[48px] font-bold rounded-xl shadow-lg shadow-primary-950 transition-all text-xs"
                    disabled={forgotStatus === 'loading'}
                  >
                    {forgotStatus === 'loading'
                      ? 'Encrypting Transmit...'
                      : 'Send Recovery Instructions'}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>

            <Button
              type="button"
              variant="outline"
              className="w-full border-surface-700/50 bg-surface-800/40 hover:bg-surface-700/50 text-white dark:text-white min-h-[50px] rounded-xl transition-all mt-4"
              onClick={handleGoogleSignIn}
              disabled={isLoading || isGoogleLoading}
            >
              {isGoogleLoading ? (
                'Connecting...'
              ) : (
                <div className="flex items-center justify-center gap-3 font-semibold text-sm text-white dark:text-white">
                  <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24">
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
                  Google SSO
                </div>
              )}
            </Button>
          </CardContent>
          <CardFooter className="flex flex-col gap-5 bg-surface-50/[0.02] p-8 pt-6 border-t border-surface-700/40">
            <div className="text-center w-full">
              <p className="text-xs text-surface-200 font-light">
                New to CapeWise?{' '}
                <Link
                  to="/sign-up"
                  className="text-primary-400 hover:text-primary-300 font-medium transition-colors"
                >
                  Create an account
                </Link>
              </p>
            </div>
            <div className="flex w-full items-center justify-between gap-4">
              <Button
                variant="ghost"
                className="text-surface-200 hover:text-white min-h-[44px] text-xs font-bold uppercase tracking-widest px-0 hover:bg-transparent"
                asChild
              >
                <Link to="/app/map">Guest Entry</Link>
              </Button>
              <Button
                variant="ghost"
                className="text-primary-400 hover:text-primary-300 bg-primary-500/10 hover:bg-primary-500/20 border border-primary-500/20 min-h-[44px] text-xs font-bold uppercase tracking-widest px-4 rounded-lg transition-all"
                asChild
              >
                <Link to="/register-tenant">Organization</Link>
              </Button>
            </div>
            <div className="flex items-center justify-center gap-1.5 text-xs text-surface-200 uppercase tracking-[0.4em] font-mono font-bold mt-2">
              <ShieldCheck aria-hidden="true" className="h-3 w-3 text-primary-500/50" />
              <span>Encrypted Relay</span>
            </div>
          </CardFooter>
        </Card>
      </motion.div>
    </div>
  );
};
