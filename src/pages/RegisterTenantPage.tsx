/**
 * ============================================================
 * FILE: src/pages/RegisterTenantPage.tsx
 * PURPOSE:
 *   Public tenant onboarding page for CapeWise. Collects organization details
 *   and submits them to the /api/register-tenant endpoint, which creates the
 *   tenant Firestore document, sets tenant custom claims, and returns a token
 *   to complete direct sign-in.
 *
 * RESPONSIBILITIES:
 *   - Render organization registration form with validation
 *   - Submit payload to /api/register-tenant backend endpoint
 *   - Complete sign-in with custom token and navigate to /app/map
 *
 * ARCHITECTURE ROLE:
 *   Auth/signup-flow page for the 'register-tenant' route; creates the
 *   organization container before the user enters the workspace.
 *
 * KEY ELEMENTS:
 *   - RegisterTenantPage (exported React.FC)
 *   - handleSubmit (async tenant creation & custom token exchange)
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate, Link)
 *   - firebase/auth (signInWithCustomToken)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/Button, @/components/ui/WebGLBackground
 *   - lucide-react (Building2, ArrowRight, Loader2, ShieldCheck)
 *
 * DATA FLOW:
 *   Input:
 *     Organization name from form input; ID token from active Firebase Auth user
 *   Output:
 *     POST /api/register-tenant; refreshed custom claims + navigation to /app/map
 *
 * CHANGE NOTES:
 *   - 2026-10-07 (A11Y-007/OPT-012): the registration error is now a live region
 *     (role=alert + aria-live=assertive, id=register-tenant-error); #tenantName gets
 *     aria-invalid/aria-describedby and receives focus when submission fails.
 *   - Upgraded button and badge contrast using primary-600 / primary-400 tokens
 *   - Follows Section 10 documentation headers and WCAG 2.2 AA standards
 *   - Fixed invalid bg-surface-850→800 per valid shade contract (src/index.css)
 *   - 2026-09-04 UI/UX: relay footer trust line minimum 11px.
 *   - 2026-12-21: Removed redundant bg-primary-600/text-white overrides on Create Account
 *     Button and migrated Initialize System submit button to semantic primary fill tokens.
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* tokens exclusively
 * ============================================================
 */

import React, { useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import { Building2, ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { WebGLBackground } from '@/components/ui/WebGLBackground';
import { resolveInternalReturnDestination } from '@/utils/returnPath';
import { buildMandatoryConsentPayload } from '@/lib/consent';

import { useRouteMeta } from '@/hooks/useRouteMeta';
export const RegisterTenantPage: React.FC = () => {
  useRouteMeta({
    title: 'Create a workspace — CapeWise GIS',
    description:
      'Create a shared CapeWise workspace with role-based memberships for your property, planning or valuation team.',
  });
  const [tenantName, setTenantName] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { user, refreshCustomClaims } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!tenantName.trim()) return;
    if (!termsAccepted) {
      setError('Please accept the Terms of Use and Privacy Policy to create a workspace.');
      document.getElementById('register-tenant-terms-accept')?.focus();
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (!user) {
        throw new Error('Please sign in first to register an organization.');
      }

      // Get ID Token
      const idToken = await user.getIdToken();

      // Call backend to create tenant and assign claims
      const res = await fetch('/api/register-tenant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          tenantName,
          ...buildMandatoryConsentPayload(false),
        })
      });

      const data = await res.json();
      
      if (!res.ok) {
        throw new Error(data.error || 'Failed to register tenant');
      }

      // Sign in again with the new custom token to refresh claims immediately
      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      }
      await refreshCustomClaims();

      const destination = resolveInternalReturnDestination(location.state?.from);
      const target =
        typeof destination !== 'string' && destination.pathname === '/register-tenant'
          ? '/app/map'
          : destination;
      navigate(target, { replace: true });
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to register tenant.');
      document.getElementById('tenantName')?.focus();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-950 p-4 relative overflow-hidden text-surface-50">
        <WebGLBackground className="opacity-20 pointer-events-none" />
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="text-center bg-surface-900/80 backdrop-blur-xl p-10 rounded-3xl border border-surface-800 shadow-2xl max-w-sm w-full relative z-10"
        >
          <div className="w-16 h-16 bg-primary-500/10 rounded-2xl flex items-center justify-center mx-auto mb-6 border border-primary-500/30">
            <Building2 className="w-8 h-8 text-primary-400" />
          </div>
          <h1 className="text-xl font-bold text-white mb-3 tracking-tight font-display">Create a Team Workspace</h1>
          <p className="text-surface-300 mb-8 text-sm leading-relaxed font-light">
            Create an account or sign in to set up a shared workspace for your team.
          </p>
          <div className="flex flex-col gap-3">
            <Button asChild className="w-full font-bold min-h-[48px] rounded-xl border-0 shadow-lg shadow-primary-600/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
              <Link to="/sign-up" state={{ from: location }}>Create Account</Link>
            </Button>
            <Button variant="ghost" asChild className="w-full min-h-[48px] rounded-xl text-surface-300 hover:text-white hover:bg-surface-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
              <Link to="/sign-in" state={{ from: location }}>Sign In Instead</Link>
            </Button>
          </div>
          <p className="mt-6 text-[10px] text-surface-200 uppercase tracking-widest font-semibold font-mono">Secure Professional Access</p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-surface-950 p-4 relative overflow-hidden text-surface-50 selection:bg-primary-500/30">
      <WebGLBackground className="opacity-40 mix-blend-screen" />
      
      <motion.div 
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ delay: 0.1 }}
        className="w-full max-w-md bg-surface-900/60 backdrop-blur-2xl rounded-[2rem] shadow-[0_40px_100px_-20px_rgba(0,0,0,0.8)] relative z-10 overflow-hidden border border-surface-800"
      >
        <div className="p-8 space-y-8">
          <div className="flex items-center justify-center w-14 h-14 bg-surface-800 rounded-xl flex-col border border-surface-700 mb-5 mx-auto backdrop-blur-xl shadow-lg ring-1 ring-primary-500/20">
            <Building2 className="w-6 h-6 text-primary-400" />
          </div>
          
          <div className="text-center">
             <h1 className="text-3xl font-bold text-white mb-2 tracking-tight font-display">Create Workspace</h1>
             <p className="text-surface-300 text-sm font-light">
               Set up a shared workspace for your property or valuation team.
             </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="tenantName" className="block text-[10px] uppercase font-semibold tracking-widest text-primary-400/90 ml-1 font-mono">
                Workspace Name
              </label>
              <input
                id="tenantName"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'register-tenant-error' : undefined}
                name="tenantName"
                type="text"
                required
                value={tenantName}
                onChange={(e) => setTenantName(e.target.value)}
                placeholder="e.g. Cape Real Estate Hub"
                aria-label="Workspace Name"
                className="w-full bg-surface-950/80 border border-border-control text-white placeholder:text-fg-placeholder placeholder:opacity-100 min-h-[50px] rounded-xl px-4 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 transition-all font-mono text-sm"
              />
            </div>

            <div className="bg-primary-950/20 border border-primary-500/20 rounded-xl p-4 flex gap-4">
              <ShieldCheck className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" />
              <div className="text-[10px] text-surface-200 leading-relaxed font-mono">
                <p className="font-bold mb-1 uppercase tracking-wider text-primary-400">Workspace Privacy</p>
                <p>Your team&apos;s projects, layers, and saved maps are isolated to this workspace with role-based access.</p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-surface-700/60 bg-surface-950/60 p-3.5">
              <input
                id="register-tenant-terms-accept"
                name="termsAccepted"
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => {
                  setTermsAccepted(e.target.checked);
                  if (error) setError(null);
                }}
                className="mt-0.5 h-6 w-6 shrink-0 rounded border-border-control accent-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                required
              />
              <label
                htmlFor="register-tenant-terms-accept"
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
                </Link>{' '}
                on behalf of this workspace.
              </label>
            </div>

            {error && (
              <div id="register-tenant-error" role="alert" aria-live="assertive" className="text-[11px] font-bold text-state-error mt-2 flex items-center gap-2 bg-state-error/10 p-3 rounded-xl border border-state-error/20 uppercase tracking-wider font-mono">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting || !tenantName.trim() || !termsAccepted}
              className="w-full bg-primary-fill flex items-center justify-center hover:bg-primary-fill-hover text-fg-on-primary min-h-[52px] font-bold tracking-wide text-sm rounded-xl shadow-lg shadow-primary-600/25 transition-all active:scale-[0.98] border-0 disabled:opacity-50 disabled:cursor-not-allowed group gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              {isSubmitting ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <>
                  Create Workspace
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </button>
          </form>
        </div>
        
        <div className="p-5 bg-surface-950/60 border-t border-surface-800 text-center">
          <p className="text-[11px] text-surface-200 font-bold uppercase tracking-[0.2em] font-mono">
            Encrypted Connection Active • City of Cape Town
          </p>
        </div>
      </motion.div>
    </div>
  );
};
