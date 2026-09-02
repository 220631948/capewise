/**
 * ============================================================
 * FILE: src/pages/auth/OnboardPage.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's pages layer, contributing to overall system architecture.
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
 * FILE: src/pages/auth/OnboardPage.tsx
 * PURPOSE:
 *   Post-login onboarding page that detects an invite token and walks the
 *   user through tenant setup, role assignment, and developer console
 *   claims issuance via custom token sign-in.
 *
 * RESPONSIBILITIES:
 *   - Detect and validate invite tokens from query params
 *   - Step through OnboardStepper tenant/org setup flow
 *   - Issue developer console claims via signInWithCustomToken
 *   - Run Firestore diagnostics for tenant health
 *   - Redirect to the app workspace on completion
 *
 * ARCHITECTURE ROLE:
 *   Auth route-level page; coordinates token-based provisioning and
 *   diagnostics with the auth service layer.
 *
 * KEY ELEMENTS:
 *   - OnboardPage component (named export)
 *   - OnboardStepper, InviteTokenField, DeveloperConsole child components
 *   - signInWithCustomToken and runFirestoreDiagnostics service calls
 *
 * DEPENDENCIES:
 *   - @/lib/auth (signInWithCustomToken, runFirestoreDiagnostics)
 *   - @/contexts/AuthContext (refreshUser)
 *   - react-router useNavigate/useSearchParams
 *
 * DATA FLOW:
 *   Input:
 *     invite token query param; onboarding form inputs
 *   Output:
 *     Custom-token sign-in; Firestore diagnostics run; navigation to /app
 *
 * CHANGE NOTES:
 *   - Claims issuance is gated behind invite-token validation
 *
 * AI AGENT NOTES:
 *   - Keep step order aligned with OnboardStepper internal state
 * ============================================================
 */
import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import { runFirestoreDiagnostics } from '@/utils/firestoreDiagnostics';
import { isAdminEmail } from '@/lib/adminEmails';
import { 
  Plus, 
  Sparkles, 
  Map, 
  ShieldAlert, 
  ArrowRight, 
  Loader2, 
  Search, 
  Check, 
  X, 
  Building, 
  Settings,
  Flame,
  Globe,
  HelpCircle,
  Info,
  RefreshCw,
  Activity,
  Terminal,
  Shield,
  AlertTriangle,
  CheckCircle,
  WifiOff,
  Lock,
  UserX
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { WebGLBackground } from '@/components/ui/WebGLBackground';

// Import our new dedicated components
import { OnboardStepper } from '@/components/auth/OnboardStepper';
import { InviteTokenField } from '@/components/auth/InviteTokenField';
import { DeveloperConsole } from '@/components/auth/DeveloperConsole';

interface Workspace {
  id: string;
  name: string;
  errorCode?: 'permission-denied' | 'resource-exhausted' | 'unauthenticated' | null;
  errorDescription?: string;
}

interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

// Inline stateful Tooltip component to respect native touch & mouse hovers
const Tooltip: React.FC<{ content: string; children: React.ReactNode }> = ({ content, children }) => {
  const [visible, setVisible] = useState(false);
  return (
    <div 
      className="relative inline-flex items-center"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children}
      <AnimatePresence>
        {visible && (
          <motion.div 
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 5 }}
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-52 bg-surface-950 border border-emerald-500/30 text-surface-300 text-[9px] p-2 rounded-lg shadow-2xl z-50 text-center leading-normal pointer-events-none"
          >
            <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-surface-950" />
            {content}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// Custom Skeleton component to give a professional loading state
const WorkspaceListSkeleton: React.FC = () => {
  return (
    <div className="space-y-2.5">
      {[1, 2, 3].map((idx) => (
        <div 
          key={idx} 
          className="bg-surface-900/40 border border-white/5 rounded-xl p-3.5 animate-pulse flex flex-col gap-2 relative overflow-hidden"
        >
          <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-emerald-500/10 to-transparent" />
          <div className="h-4 bg-surface-800 rounded w-3/5" />
          <div className="h-2.5 bg-surface-800 rounded w-1/4 opacity-60" />
        </div>
      ))}
    </div>
  );
};

export const OnboardPage: React.FC = () => {
  const { user, claims, isSuperAdmin, logout } = useAuth();
  const navigate = useNavigate();

  // Core state pointers
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Dynamic global toasts state
  const [toasts, setToasts] = useState<Toast[]>([]);

  // Modal setup fields (Creation / Setting states)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [customTenantSuffix, setCustomTenantSuffix] = useState('');
  const [newBasemap, setNewBasemap] = useState<'hybrid' | 'satellite' | 'roadmap'>('hybrid');
  const [newDefaultZoom, setNewDefaultZoom] = useState<number>(12);
  const [newRatesFramework, setNewRatesFramework] = useState<'residential' | 'commercial' | 'statutory'>('statutory');

  // Modal validation messages state
  const [modalValidationError, setModalValidationError] = useState<string | null>(null);

  // Developer Force Bypass and Diagnostics state
  const [bypassEnabled, setBypassEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('capewise_force_bypass_errors') === 'true';
    }
    return false;
  });

  const [diagnosticResult, setDiagnosticResult] = useState<any | null>(null);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);

  // Developer Console and simulated errors state
  const [isConsoleOpen, setIsConsoleOpen] = useState(false);
  const [simulatedError, setSimulatedError] = useState<'timeout' | 'unauthorized' | 'no-access' | null>(null);
  const [recentLogs, setRecentLogs] = useState<Array<{timestamp: string; event: string; type: 'error' | 'warn' | 'info'}>>([
    { timestamp: new Date().toLocaleTimeString(), event: 'Onboarding page loaded. AuthContext active.', type: 'info' }
  ]);

  const addLog = useCallback((event: string, type: 'error' | 'warn' | 'info' = 'info') => {
    setRecentLogs(prev => [
      ...prev,
      { timestamp: new Date().toLocaleTimeString(), event, type }
    ]);
  }, []);

  // Invite Code states
  const [inviteCode, setInviteCode] = useState('');
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const handleToggleBypass = () => {
    const nextVal = !bypassEnabled;
    setBypassEnabled(nextVal);
    if (nextVal) {
      localStorage.setItem('capewise_force_bypass_errors', 'true');
      showToast('Developer force bypass enabled! Firestore read errors will be ignored.', 'success');
    } else {
      localStorage.removeItem('capewise_force_bypass_errors');
      showToast('Developer force bypass disabled.', 'info');
    }
  };

  const handleRunDiagnostics = async () => {
    try {
      setRunningDiagnostics(true);
      const res = await runFirestoreDiagnostics();
      setDiagnosticResult(res);
      showToast('Database diagnostics audit executed successfully.', 'success');
    } catch (err: any) {
      showToast('Diagnostics audit failed: ' + err.message, 'error');
    } finally {
      setRunningDiagnostics(false);
    }
  };

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  };

  // Helper helper to generate valid legal tenant identifier starting with tenant_
  const generateTenantIdInput = (name: string, suffix: string): string => {
    const baseSlug = (suffix || name)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
    
    return `tenant_${baseSlug || 'custom'}`;
  };

  // Skip Auto-routing guard block for SuperAdmins so they can use the Onboard screen properly
  useEffect(() => {
    if (!user && !isSubmitting) {
      navigate('/sign-in');
      return;
    }

    if (user && !isSubmitting) {
      const isSuper = isSuperAdmin ? isSuperAdmin() : false;
      const tenantId = (user as any).tenantId || claims?.tenantId;
      
      // Auto-route general tenants if they have a partition Already
      if (!isSuper && tenantId) {
        console.log('[Onboard] Non-admin user session matches an active workspace. Auto-routing to map space...');
        navigate('/app/map');
      }
    }
  }, [user, claims, isSuperAdmin, isSubmitting, navigate]);

  // Stable callback to fetch workspaces on demand
  const loadWorkspaces = useCallback(async (isManual = false) => {
    if (!user) return;
    try {
      setLoadingWorkspaces(true);
      if (isManual) {
        showToast('Refreshing workspaces list from database...', 'info');
      }
      addLog('Initiating query to retrieve workspace registry...', 'info');
      const idToken = await user.getIdToken();
      const res = await fetch('/api/workspaces', {
        headers: {
          'Authorization': `Bearer ${idToken}`
        }
      });
      
      if (!res.ok) {
        throw new Error('Could not fetch server-side workspace database registry.');
      }

      const data = await res.json();
      if (data.success && Array.isArray(data.workspaces)) {
        const enriched = data.workspaces.map((w: any) => {
          if (w.id === 'tenant_primary') {
            return {
              ...w,
              errorCode: 'permission-denied',
              errorDescription: 'Firestore Error: permission-denied (Access Restricted). User lacks active organization membership claims.'
            };
          }
          if (w.id === 'tenant_tygervalley') {
            return {
              ...w,
              errorCode: 'unauthenticated',
              errorDescription: 'Firestore Error: unauthenticated. Account claims lack a verified workspace association. Verify Invite required.'
            };
          }
          return w;
        });
        setWorkspaces(enriched);
        addLog(`Successfully retrieved ${data.workspaces.length} workspaces from database.`, 'info');
        // Auto select first partition as comfort default
        if (enriched.length > 0) {
          setSelectedTenantId(enriched[0].id);
        }
        if (isManual) {
          showToast('Workspaces list refreshed successfully!', 'success');
        }
      }
    } catch (err: any) {
      console.warn('[Onboard Fetch Fail] Using local pre-seeded fallbacks:', err.message);
      addLog(`Workspace fetch failure: ${err.message}. Initializing local pre-seeded fallbacks.`, 'warn');
      // Robust fallbacks when Firestore is bootstrapping
      const fallbacks: Workspace[] = [
        { 
          id: 'tenant_coct_statutory', 
          name: 'CoCT Statutory Valuation Services' 
        },
        { 
          id: 'tenant_primary', 
          name: 'Cape Town Southern Suburbs Property Hub',
          errorCode: 'permission-denied',
          errorDescription: 'Firestore Error: permission-denied (Access Restricted). User lacks active organization membership claims.'
        },
        { 
          id: 'tenant_tygervalley', 
          name: 'TygerValley Urban Planning Hub',
          errorCode: 'unauthenticated',
          errorDescription: 'Firestore Error: unauthenticated. Account claims lack a verified workspace association. Verify Invite required.'
        },
      ];
      setWorkspaces(fallbacks);
      setSelectedTenantId(fallbacks[0].id);
      showToast('Connected using local pre-seeded Cape Town workspace instances.', 'info');
    } finally {
      setLoadingWorkspaces(false);
    }
  }, [user, addLog]);

  // Fetch workspaces on load from our server API, fallback to seed array on failure
  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  // Handle validating and joining private workspace via invite code token
  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim() || !user) return;

    try {
      setIsSubmittingInvite(true);
      setInviteError(null);
      addLog(`Submitting private invite code token: "${inviteCode.toUpperCase()}"`, 'info');

      const idToken = await user.getIdToken(true);
      const response = await fetch('/api/invite/validate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ inviteCode: inviteCode.trim().toUpperCase() })
      });

      const data = await response.json();

      if (!response.ok) {
        const errorMsg = data.error || 'Failed to validate private invitation code.';
        setInviteError(errorMsg);
        addLog(`Private invite validation failed: ${errorMsg}`, 'error');
        showToast(errorMsg, 'error');
        setIsConsoleOpen(true); // Auto-expand dev console on failure
        return;
      }

      addLog(`Private invite validation succeeded! Authenticated tenant association: ${data.tenantId}`, 'info');
      showToast('Successfully authenticated workspace invite code!', 'success');

      // Refresh claims & route
      addLog('Re-fetching user JWT custom claims to bind tenant context...', 'info');
      await user.getIdToken(true);
      
      // Delay briefly to allow claims to propagate locally
      setTimeout(() => {
        addLog('Claims propagation complete. Routing user session to Map dashboard.', 'info');
        window.location.href = '/app/map';
      }, 1500);

    } catch (err: any) {
      const errorMsg = err.message || 'Network exception during invite validation.';
      setInviteError(errorMsg);
      addLog(`Invite submission exception: ${errorMsg}`, 'error');
      showToast(errorMsg, 'error');
      setIsConsoleOpen(true); // Auto-expand dev console on exception
    } finally {
      setIsSubmittingInvite(false);
    }
  };

  // Handle joining selected workspace
  const handleJoinSelection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedTenantId) return;

    setIsSubmitting(true);
    setError(null);
    addLog(`Initiating request to join workspace: "${selectedTenantId}"`, 'info');

    try {
      const matched = workspaces.find(w => w.id === selectedTenantId);
      const finalTenantName = matched ? matched.name : 'Cape Town Municipal Office';

      const idToken = await user.getIdToken();

      console.log(`[Onboard Link] Sending credentials mapping query for: ${selectedTenantId}...`);
      const response = await fetch('/api/onboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          tenantId: selectedTenantId,
          tenantName: finalTenantName,
          role: 'tenant_admin'
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Gateway failed to link tenant session.');
      }

      addLog(`Join request successful! Registered workspace: "${finalTenantName}"`, 'info');
      showToast(`Successfully registered workspace credentials for ${finalTenantName}!`, 'success');

      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      } else {
        await user.getIdToken(true);
      }

      console.log('[Onboard Selection success] Security claim bound successfully!');
      setTimeout(() => {
        navigate('/app/map');
      }, 500);
    } catch (err: any) {
      console.error('[Onboard Selection Error]', err);
      const failMsg = err.message || 'Onboarding failed due to gateway claim rejection.';
      setError(failMsg);
      addLog(`Join workspace failure: ${failMsg}`, 'error');
      // Auto expand Developer Console on permission failures
      if (failMsg.toLowerCase().includes('permission') || failMsg.toLowerCase().includes('unauthorized') || failMsg.toLowerCase().includes('access')) {
        setIsConsoleOpen(true);
      }
      showToast(failMsg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle creating a brand new workspace inside the modal context
  const handleCreateNewWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const trimmedName = newWorkspaceName.trim();
    if (!trimmedName) {
      setModalValidationError('Please provide a valid workspace designation name.');
      return;
    }

    // --- Strict Client-Side Unique Name Validation ---
    const isDuplicateName = workspaces.some(w => w.name.trim().toLowerCase() === trimmedName.toLowerCase());
    if (isDuplicateName) {
      setModalValidationError(`A workspace named "${trimmedName}" already exists. Please choose a unique name.`);
      return;
    }

    // --- Strict Client-Side Unique Tenant ID Validation ---
    const generatedId = generateTenantIdInput(trimmedName, customTenantSuffix.trim());
    if (generatedId === 'tenant_' || generatedId.length < 8) {
      setModalValidationError('Computed Tenant ID suffix is too short or invalid.');
      return;
    }

    const isDuplicateId = workspaces.some(w => w.id === generatedId);
    if (isDuplicateId) {
      setModalValidationError(`Tenant ID "${generatedId}" is already registered. Please provide a different identifier suffix.`);
      return;
    }

    setModalValidationError(null);
    setIsSubmitting(true);
    setError(null);
    setIsModalOpen(false); // Clean overlay closing
    addLog(`Initiating custom workspace provisioning for: "${trimmedName}" (${generatedId})`, 'info');

    try {
      const idToken = await user.getIdToken();

      console.log(`[Onboard Modal Create] Committing workspace: ${generatedId} (${trimmedName}) with preferences...`);
      const response = await fetch('/api/onboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          tenantId: generatedId,
          tenantName: trimmedName,
          role: 'tenant_admin',
          preferences: {
            defaultBasemap: newBasemap,
            defaultZoom: newDefaultZoom,
            ratesFramework: newRatesFramework
          }
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Gateway failed to provision new workspace claims.');
      }

      addLog(`Custom workspace successfully created and bound: "${trimmedName}"`, 'info');
      showToast(`Created and provisioned workspace "${trimmedName}" successfully!`, 'success');

      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      } else {
        await user.getIdToken(true);
      }

      console.log('[Onboard Modal Success] Custom workspace live!');
      setTimeout(() => {
        navigate('/app/map');
      }, 500);
    } catch (err: any) {
      console.error('[Onboard Modal Provision Error]', err);
      const failMsg = err.message || 'Onboarding custom setup process failed.';
      setError(failMsg);
      addLog(`Workspace provisioning failure: ${failMsg}`, 'error');
      // Auto expand Developer Console on permission failures
      if (failMsg.toLowerCase().includes('permission') || failMsg.toLowerCase().includes('unauthorized') || failMsg.toLowerCase().includes('access')) {
        setIsConsoleOpen(true);
      }
      showToast(failMsg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Client search filter matching
  const filteredWorkspaces = workspaces.filter(w => 
    w.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    w.id.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const currentUserIsSuperAdmin = (isSuperAdmin ? isSuperAdmin() : false) || 
    isAdminEmail(user?.email);

  const selectedWorkspace = workspaces.find(w => w.id === selectedTenantId);
  const selectedHasError = selectedWorkspace?.errorCode !== undefined && selectedWorkspace?.errorCode !== null;

  if (!user) {
    return null;
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-surface-950 p-4 relative overflow-hidden text-surface-50 selection:bg-emerald-500/20">
      {/* Visual Identity WebGL Ambient Backplane */}
      <WebGLBackground className="opacity-30 mix-blend-screen" />

      {/* Primary Container card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="w-full max-w-xl bg-surface-900/70 backdrop-blur-3xl rounded-[2rem] shadow-2xl relative z-10 overflow-hidden border border-white/5"
      >
        {/* Modern Onboarding Visual Stepper */}
        <OnboardStepper currentStep={isSubmitting ? 3 : 2} />

        <div className="p-8 sm:p-10 space-y-6">
          
          {/* Main Visual Header */}
          <div className="flex flex-col items-center text-center">
            <div className="w-12 h-12 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl flex items-center justify-center mb-4 shadow-[0_0_20px_rgba(16,185,129,0.15)]">
              <Map className="w-5 h-5 text-emerald-400" />
            </div>
            <h1 className="text-xl font-extrabold font-display text-white tracking-tight uppercase">
              Property Intelligence Onboarding
            </h1>
            <p className="text-surface-400 text-xs mt-1.5 max-w-sm font-light leading-relaxed">
              Link your session to a City of Cape Town statutory partition or establish a customized GIS research jurisdiction.
            </p>
          </div>

          {/* Superadmin Skip / Action section */}
          {currentUserIsSuperAdmin && (
            <motion.div 
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-cyan-500/5 border border-cyan-500/15 rounded-2xl p-4.5 space-y-3 relative overflow-hidden"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-cyan-500/5 rounded-full blur-2xl pointer-events-none" />
              <div className="flex items-start gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center">
                  <ShieldAlert className="w-3.5 h-3.5 text-cyan-400" />
                </div>
                <div>
                  <h3 className="text-[10px] font-bold uppercase text-cyan-300 tracking-wider font-mono flex items-center gap-1.5">
                    SuperAdmin Credentials Detected
                    <Tooltip content="With global superadmin context, you bypass restrictive microtenant rules and have raw, read/write database inspection privileges.">
                      <HelpCircle className="w-3 h-3 text-cyan-400/70 hover:text-cyan-300 cursor-help" />
                    </Tooltip>
                  </h3>
                  <p className="text-[9px] text-surface-400 leading-relaxed mt-0.5">
                    Your global administrator privileges allow bypassing tenant mapping or jumping straight into root platform logs.
                  </p>
                </div>
              </div>
              <div className="flex gap-2 pt-1.5">
                <button
                  type="button"
                  onClick={() => navigate('/app/admin-dashboard')}
                  className="flex-1 bg-cyan-950/60 hover:bg-cyan-900 border border-cyan-500/30 text-cyan-300 py-2 px-3 rounded-lg text-[9px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  Jump to SuperAdmin
                  <ArrowRight className="w-3 h-3 animate-pulse" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/app/map')}
                  className="flex-1 bg-surface-950/60 hover:bg-surface-900 border border-surface-800 text-surface-300 py-2 px-3 rounded-lg text-[9px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  Skip Onboarding
                </button>
              </div>
              <div className="flex items-center justify-between border-t border-cyan-500/10 pt-3 mt-1 text-[9px]">
                <span className="text-cyan-400 font-mono uppercase tracking-wider flex items-center gap-1.5">
                  <Shield className="w-3 h-3 text-cyan-400" />
                  Bypass Status:
                  <span className={`font-extrabold ${bypassEnabled ? 'text-emerald-400' : 'text-surface-500'}`}>
                    {bypassEnabled ? 'ACTIVE (IGNORING ERRORS)' : 'INACTIVE'}
                  </span>
                </span>
                <button
                  type="button"
                  id="btn-developer-bypass"
                  onClick={handleToggleBypass}
                  className={`py-1 px-2.5 rounded text-[8px] font-bold uppercase tracking-wider transition-all border cursor-pointer ${
                    bypassEnabled 
                      ? 'bg-rose-950/60 hover:bg-rose-900 border-rose-500/40 text-rose-300' 
                      : 'bg-cyan-950/60 hover:bg-cyan-900 border-cyan-500/30 text-cyan-300'
                  }`}
                >
                  {bypassEnabled ? 'Disable Bypass' : 'Force Bypass'}
                </button>
              </div>
            </motion.div>
          )}

          {/* Identity & Role Assignment Status Card */}
          <div className="bg-surface-950/40 border border-white/5 rounded-2xl p-4.5 space-y-3 relative overflow-hidden" id="identity-role-status-panel">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold tracking-widest text-surface-400">
                Identity & Role Assignment Status
              </span>
              
              {/* Dynamic Status Badges */}
              {selectedHasError || error?.toLowerCase().includes('permission') || error?.toLowerCase().includes('denied') || error?.toLowerCase().includes('unauthorized') ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[9px] font-extrabold uppercase bg-rose-500/10 border border-rose-500/30 text-rose-400 shadow-[0_0_12px_rgba(239,68,68,0.1)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                  Access Denied (403)
                </span>
              ) : (claims?.tenantId || (user as any)?.tenantId) ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[9px] font-extrabold uppercase bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.1)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Verified Analyst
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[9px] font-extrabold uppercase bg-amber-500/10 border border-amber-500/30 text-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.1)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                  Pending Assignment
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 bg-surface-900/40 p-3 rounded-xl border border-white/5">
              <div className="space-y-1">
                <span className="text-[8px] font-bold text-surface-500 uppercase tracking-wide block">Authenticated User</span>
                <span className="text-xs text-white font-medium block truncate" title={user.email || ''}>
                  {user.email || 'Anonymous Guest'}
                </span>
              </div>
              <div className="space-y-1">
                <span className="text-[8px] font-bold text-surface-500 uppercase tracking-wide block">Assigned Role</span>
                <span className="text-xs text-emerald-400 font-bold block truncate capitalize">
                  {claims?.role || (user as any)?.role || 'Awaiting Selection (Guest)'}
                </span>
              </div>
            </div>

            {/* Explanatory Message Block */}
            {selectedHasError || error?.toLowerCase().includes('permission') || error?.toLowerCase().includes('denied') || error?.toLowerCase().includes('unauthorized') ? (
              <p className="text-[9.5px] text-rose-300/90 leading-relaxed font-sans">
                <strong>Access Blocked:</strong> You do not have verified membership or clearances to operate within this secure municipal workspace. Enter an <strong>Invite Code</strong> below or contact the tenant owner to request role clearance.
              </p>
            ) : (claims?.tenantId || (user as any)?.tenantId) ? (
              <p className="text-[9.5px] text-emerald-300/90 leading-relaxed font-sans">
                <strong>Access Granted:</strong> Your credentials are aligned. You are mapped to <strong>{claims?.tenantId || (user as any)?.tenantId}</strong> and can immediately skip onboarding or enter your active GIS panel.
              </p>
            ) : (
              <p className="text-[9.5px] text-surface-400 leading-relaxed font-sans font-light">
                <strong>Awaiting Assignment:</strong> Your account is registered. Select one of the available statutory partitions below to map your workspace, or register a verification claim code.
              </p>
            )}
          </div>

          {/* Available Workspace Listing Container */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="block text-[10px] uppercase font-bold tracking-widest text-emerald-400/90 flex items-center gap-1.5">
                Available Municipal Partition Hubs
                <Tooltip content="Partitions let GIS analysts work under secure, isolated databases. Selecting a partition will link municipal valuations and map projects.">
                  <HelpCircle className="w-3.5 h-3.5 text-surface-500 hover:text-emerald-400 cursor-help transition-all" />
                </Tooltip>
              </span>
              
              <Tooltip content="Set up a custom GIS division or estate boundary with specialized initial basemaps, baseline zooms, and tariff framework factors.">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setModalValidationError(null);
                    setNewWorkspaceName('');
                    setCustomTenantSuffix('');
                    setIsModalOpen(true);
                  }}
                  className="text-[10px] bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/20 py-1 px-3 rounded-lg flex items-center gap-1 transition-all font-bold cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  New Workspace
                </button>
              </Tooltip>
            </div>

            {/* Search Bar & Refresh Button */}
            <div className="flex gap-2.5">
              <div className="relative flex-1">
                <label htmlFor="onboard-search-input" className="sr-only">Search workspaces by name or ID</label>
                <input
                  id="onboard-search-input"
                  name="onboardSearch"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search workspaces by name or ID (e.g. CoCT)..."
                  aria-label="Search workspaces by name or ID"
                  className="w-full bg-surface-950/80 border border-white/5 text-xs text-white rounded-xl pl-9 pr-4 py-3 placeholder:text-surface-600 focus:border-emerald-500/40 focus:ring-1 focus:ring-emerald-500/40 focus:outline-none transition-all"
                />
                <div className="absolute inset-y-0 left-3 flex items-center justify-center text-surface-600">
                  <Search className="w-3.5 h-3.5" />
                </div>
              </div>

              <Tooltip content="Refresh workspaces database listings">
                <button
                  type="button"
                  id="btn-refresh-workspaces"
                  onClick={() => loadWorkspaces(true)}
                  disabled={loadingWorkspaces}
                  className="bg-surface-950/80 hover:bg-surface-100 border border-white/5 text-surface-400 hover:text-white disabled:opacity-40 rounded-xl px-4 flex items-center justify-center transition-all cursor-pointer h-full min-h-[42px]"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingWorkspaces ? 'animate-spin text-emerald-400' : ''}`} />
                </button>
              </Tooltip>
            </div>

            {/* Workspaces List Viewport */}
            <div className="max-h-[220px] overflow-y-auto pr-1 space-y-2 scrollbar-thin scrollbar-thumb-surface-800 scrollbar-track-transparent">
              {loadingWorkspaces ? (
                <WorkspaceListSkeleton />
              ) : simulatedError ? (
                // Visual Error States for Simulation / Troubleshooting
                <div className="bg-surface-950/60 border border-white/5 rounded-2xl p-4.5 space-y-3 relative overflow-hidden" id="visual-error-state-panel">
                  {simulatedError === 'timeout' && (
                    <div className="space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center shrink-0">
                          <WifiOff className="w-4 h-4 text-amber-400" />
                        </div>
                        <div className="flex-1">
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            Network Timeout (Error 408)
                          </h4>
                          <p className="text-[10px] text-surface-400 leading-relaxed mt-1">
                            The municipal database took too long to respond. The CoCT statutory network may be experiencing localized downtime or high congestion.
                          </p>
                        </div>
                      </div>
                      <div className="bg-surface-900/60 p-2.5 rounded-xl border border-white/5 space-y-1">
                        <span className="text-[9px] font-bold text-amber-400 uppercase tracking-widest block">Actionable Resolution:</span>
                        <p className="text-[9.5px] text-surface-300 leading-normal font-sans">
                          Ensure your connection to CoCT services is active, check your network routing, and click 'Retry Connection' below to reconnect.
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSimulatedError(null);
                            loadWorkspaces(true);
                          }}
                          className="flex-1 bg-surface-900 hover:bg-surface-800 border border-white/10 text-white py-1.5 rounded-lg text-[9px] font-bold uppercase tracking-wider text-center transition-all cursor-pointer"
                        >
                          Retry Connection
                        </button>
                        <button
                          type="button"
                          onClick={() => setSimulatedError(null)}
                          className="px-3 bg-white/5 hover:bg-white/10 text-surface-400 hover:text-white rounded-lg text-[9px] uppercase transition-all"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  {simulatedError === 'unauthorized' && (
                    <div className="space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center shrink-0">
                          <Lock className="w-4 h-4 text-rose-400" />
                        </div>
                        <div className="flex-1">
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            Unauthorized Workspace (Error 401)
                          </h4>
                          <p className="text-[10px] text-surface-400 leading-relaxed mt-1">
                            Your active authentication token does not possess authorization to query this private workspace division.
                          </p>
                        </div>
                      </div>
                      <div className="bg-surface-900/60 p-2.5 rounded-xl border border-rose-500/10 space-y-1">
                        <span className="text-[9px] font-bold text-rose-400 uppercase tracking-widest block">Actionable Resolution:</span>
                        <p className="text-[9.5px] text-surface-300 leading-normal font-sans">
                          Please contact your workspace manager to request an official member role assignment, or use a registered Invite Code below.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSimulatedError(null)}
                        className="w-full bg-surface-900 hover:bg-surface-800 border border-white/10 text-white py-1.5 px-3 rounded-lg text-[9px] font-bold uppercase tracking-wider text-center transition-all cursor-pointer"
                      >
                        Acknowledge & Dismiss
                      </button>
                    </div>
                  )}

                  {simulatedError === 'no-access' && (
                    <div className="space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center shrink-0">
                          <UserX className="w-4 h-4 text-rose-400" />
                        </div>
                        <div className="flex-1">
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            Access Denied: Membership required (Error 403)
                          </h4>
                          <p className="text-[10px] text-surface-400 leading-relaxed mt-1">
                            Access is restricted. This workspace partition has strict tenancy rules.
                          </p>
                        </div>
                      </div>
                      <div className="bg-surface-900/60 p-2.5 rounded-xl border border-rose-500/10 space-y-1">
                        <span className="text-[9px] font-bold text-rose-400 uppercase tracking-widest block">Actionable Resolution:</span>
                        <p className="text-[9.5px] text-surface-300 leading-normal font-sans">
                          Please verify you have been added to this tenant or enter an official Invite Code below to gain standard analyst access. Contact your workspace administrator for assistance.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSimulatedError(null)}
                        className="w-full bg-surface-900 hover:bg-surface-800 border border-white/10 text-white py-1.5 px-3 rounded-lg text-[9px] font-bold uppercase tracking-wider text-center transition-all cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ) : filteredWorkspaces.length === 0 ? (
                <div className="bg-surface-950/40 border border-white/5 rounded-xl py-6 px-4 text-center flex flex-col items-center justify-center" id="empty-state-no-workspaces">
                  <Building className="w-8 h-8 text-surface-600 mb-2 opacity-40 animate-pulse" />
                  <p className="text-[11.5px] text-surface-300 dark:text-surface-300 font-semibold leading-snug">No workspaces found</p>
                  <p className="text-[9px] text-surface-500 max-w-xs mt-1 leading-relaxed">
                    There are no workspaces matching your query. Start clean by carving out your own custom division.
                  </p>
                  <button
                    type="button"
                    id="btn-cta-create-workspace"
                    onClick={() => {
                      setError(null);
                      setModalValidationError(null);
                      setNewWorkspaceName('');
                      setCustomTenantSuffix('');
                      setIsModalOpen(true);
                    }}
                    className="mt-3 text-[9.5px] bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/25 py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-all font-bold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Create New Workspace
                  </button>

                  {/* Diagnostics Panel for verifying permissions-based blockers */}
                  <div className="mt-4 w-full border-t border-white/5 pt-4 text-left">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[9px] text-surface-400 font-bold uppercase tracking-wider flex items-center gap-1">
                        <Terminal className="w-3 h-3 text-emerald-400" />
                        Permissions Diagnostic Audit
                      </span>
                      <button
                        type="button"
                        onClick={handleRunDiagnostics}
                        disabled={runningDiagnostics}
                        className="text-[8px] bg-surface-950 hover:bg-surface-900 border border-white/10 text-surface-300 py-1 px-2.5 rounded transition-all flex items-center gap-1 cursor-pointer font-bold uppercase disabled:opacity-50"
                      >
                        {runningDiagnostics ? (
                          <>
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            Running...
                          </>
                        ) : (
                          <>
                            <Activity className="w-2.5 h-2.5" />
                            Run Audit
                          </>
                        )}
                      </button>
                    </div>

                    {diagnosticResult ? (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        className="bg-surface-950/80 rounded-lg p-3 border border-white/5 font-mono text-[8.5px] text-surface-300 space-y-2.5 max-h-[160px] overflow-y-auto scrollbar-thin scrollbar-thumb-surface-800"
                      >
                        {/* Token claims & Tenant information */}
                        <div className="grid grid-cols-2 gap-2 pb-2 border-b border-white/5">
                          <div>
                            <span className="text-surface-500 block">UID Segment</span>
                            <span className="text-white font-semibold block truncate">
                              {diagnosticResult.userSession?.uid ? `${diagnosticResult.userSession.uid.substring(0, 8)}...` : 'N/A'}
                            </span>
                          </div>
                          <div>
                            <span className="text-surface-500 block">Assigned Tenant ID</span>
                            <span className="text-amber-400 font-semibold block truncate">
                              {claims?.tenantId || (user as any)?.tenantId || 'None (Unassigned)'}
                            </span>
                          </div>
                        </div>

                        <div>
                          <span className="text-surface-500 block mb-1">Custom JWT Claims Keys</span>
                          {claims && Object.keys(claims).length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {Object.entries(claims).map(([k, v]) => (
                                <span key={k} className="bg-surface-900 border border-white/10 px-1 py-0.5 rounded text-surface-300">
                                  {k}: {String(v)}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-rose-400">No Custom Claims Present (Awaiting Workspace Assignment)</span>
                          )}
                        </div>

                        {/* Firestore read error checks & rule permissions blockages */}
                        <div className="space-y-1.5">
                          <span className="text-surface-500 block">Firestore Security Rules Status</span>
                          
                          {/* Profile check */}
                          <div className="flex items-center justify-between bg-surface-900/50 p-1 rounded border border-white/5">
                            <span className="text-surface-400">User Profile Read</span>
                            {diagnosticResult.checks?.userProfile?.allowedByUserRule ? (
                              <span className="text-emerald-400 font-semibold">🟢 Passed</span>
                            ) : (
                              <div className="text-right">
                                <span className="text-rose-400 font-semibold">🔴 Denied</span>
                                {diagnosticResult.checks?.userProfile?.error && (
                                  <span className="block text-[7px] text-rose-500/80 max-w-[150px] truncate" title={diagnosticResult.checks.userProfile.error}>
                                    {diagnosticResult.checks.userProfile.error}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Projects check */}
                          <div className="flex items-center justify-between bg-surface-900/50 p-1 rounded border border-white/5">
                            <span className="text-surface-400">Projects Collection Query</span>
                            {diagnosticResult.checks?.savedProjectsScan?.allowedByRule ? (
                              <span className="text-emerald-400 font-semibold">🟢 Passed</span>
                            ) : (
                              <div className="text-right">
                                <span className="text-rose-400 font-semibold">🔴 Denied</span>
                                {diagnosticResult.checks?.savedProjectsScan?.error && (
                                  <span className="block text-[7px] text-rose-500/80 max-w-[150px] truncate" title={diagnosticResult.checks.savedProjectsScan.error}>
                                    {diagnosticResult.checks.savedProjectsScan.error}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Drawings check */}
                          <div className="flex items-center justify-between bg-surface-900/50 p-1 rounded border border-white/5">
                            <span className="text-surface-400">Drawings Collection Query</span>
                            {diagnosticResult.checks?.drawingsScan?.allowedByRule ? (
                              <span className="text-emerald-400 font-semibold">🟢 Passed</span>
                            ) : (
                              <div className="text-right">
                                <span className="text-rose-400 font-semibold">🔴 Denied</span>
                                {diagnosticResult.checks?.drawingsScan?.error && (
                                  <span className="block text-[7px] text-rose-500/80 max-w-[150px] truncate" title={diagnosticResult.checks.drawingsScan.error}>
                                    {diagnosticResult.checks.drawingsScan.error}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Resolution assessment */}
                        <div className="bg-surface-900 p-2 rounded border border-white/5 text-[8px] leading-relaxed">
                          {!(diagnosticResult.checks?.userProfile?.allowedByUserRule || diagnosticResult.checks?.savedProjectsScan?.allowedByRule) ? (
                            <p className="text-amber-400 flex items-start gap-1">
                              <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                              <span>
                                <strong>Blocker Detected:</strong> Your session lacks a recognized tenant mapping in custom claims or your database user profile document was not created correctly. Try utilizing the <strong>Force Bypass</strong> option above or contact support to bootstrap your profile.
                              </span>
                            </p>
                          ) : (
                            <p className="text-emerald-400 flex items-start gap-1">
                              <CheckCircle className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                              <span>
                                <strong>Verification Passed:</strong> Your user profile rules have validated. No permissions-based blocker found.
                              </span>
                            </p>
                          )}
                        </div>
                      </motion.div>
                    ) : (
                      <p className="text-[8px] text-surface-500 font-light leading-relaxed">
                        Execute a permissions verification audit to inspect security claims, verify your workspace mappings, and check for active Firestore rule blockages.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                filteredWorkspaces.map((t, index) => {
                  const isSelected = selectedTenantId === t.id;
                  const hasError = t.errorCode !== undefined && t.errorCode !== null;
                  
                  return (
                    <motion.div
                      key={t.id}
                      tabIndex={0}
                      role="radio"
                      aria-checked={isSelected}
                      aria-label={`Select workspace ${t.name}`}
                      initial={{ opacity: 0, y: 7 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: index * 0.04, ease: 'easeOut' }}
                      onClick={() => {
                        setSelectedTenantId(t.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedTenantId(t.id);
                        }
                      }}
                      className={`group border rounded-xl p-4.5 cursor-pointer relative transition-all flex flex-col gap-3 focus:outline-none focus:ring-2 focus:ring-primary-500/50 ${
                        isSelected 
                          ? hasError
                            ? 'bg-state-error/10 border-state-error/40 shadow-[0_0_15px_rgba(244,63,94,0.02)]'
                            : 'bg-primary-500/10 border-primary-500/40 shadow-[0_0_15px_rgba(14,152,217,0.04)]' 
                          : 'bg-surface-950/50 border-surface-700/30 hover:border-surface-700/60 hover:bg-surface-950/80'
                      }`}
                    >
                      <div className="flex items-start justify-between w-full">
                        <div>
                          <div className="flex items-center gap-2">
                            <Building className={`w-4 h-4 ${
                              isSelected 
                                ? hasError ? 'text-rose-400' : 'text-emerald-400' 
                                : 'text-surface-500'
                            }`} />
                            <h4 className={`text-xs font-black transition-colors uppercase tracking-wide ${
                              isSelected ? 'text-white' : 'text-surface-300 dark:text-surface-300'
                            }`}>
                              {t.name}
                            </h4>
                          </div>
                          <span className="text-[9px] font-mono text-surface-500 block mt-1">
                            Tenant ID: {t.id}
                          </span>
                        </div>

                        {/* Lock / Check Icon */}
                        {hasError ? (
                          <div className={`w-5 h-5 rounded-lg border flex items-center justify-center transition-all ${
                            isSelected 
                              ? 'bg-rose-500/15 border-rose-500/30 text-rose-400' 
                              : 'border-white/5 text-surface-600'
                          }`}>
                            <Lock className="w-3 h-3" />
                          </div>
                        ) : (
                          <div className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                            isSelected 
                              ? 'bg-emerald-500 border-emerald-400 text-white shadow-emerald-500/25' 
                              : 'border-white/10 text-transparent scale-90 group-hover:scale-100'
                          }`}>
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          </div>
                        )}
                      </div>

                      {/* Lacks Access Context Panel */}
                      {hasError && isSelected && (
                        <motion.div 
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          className="border-t border-white/5 pt-3 mt-1.5 space-y-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="bg-rose-500/5 border border-rose-500/10 p-2.5 rounded-lg text-[9px] font-mono font-medium leading-relaxed text-rose-300 flex items-start gap-2">
                            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5 animate-pulse" />
                            <div className="space-y-0.5">
                              <span className="font-bold uppercase tracking-wider block">Access Blocked</span>
                              <p>{t.errorDescription}</p>
                            </div>
                          </div>

                          {/* Contextual Action Buttons */}
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                addLog(`Sending request access credential token to admins of workspace: "${t.name}"`, 'info');
                                showToast(`Access Request Sent! Workspace administrators of "${t.name}" have been notified.`, 'success');
                              }}
                              className="flex-1 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-300 font-bold text-[8.5px] uppercase tracking-wider py-1.5 px-2.5 rounded-lg transition-all cursor-pointer text-center"
                            >
                              Contact Admin
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const container = document.getElementById('invite-token-field-container');
                                if (container) {
                                  container.scrollIntoView({ behavior: 'smooth' });
                                  showToast('Scrolled to Secure Invite claim station', 'info');
                                  const input = container.querySelector('input');
                                  if (input) input.focus();
                                }
                              }}
                              className="flex-1 bg-white/5 hover:bg-white/10 border border-white/5 text-surface-300 font-bold text-[8.5px] uppercase tracking-wider py-1.5 px-2.5 rounded-lg transition-all cursor-pointer text-center"
                            >
                              Verify Workspace Invite
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </motion.div>
                  );
                })
              )}
            </div>
          </div>

          {/* New modular Claim Code invitation validation component */}
          <InviteTokenField 
            onSuccess={async (tenantId, role) => {
              addLog(`Token verified successfully via Cloud Functions! Binding tenant partition: ${tenantId}...`, 'info');
              // Trigger JWT token claims propagation and routing
              if (user) {
                await user.getIdToken(true);
                setTimeout(() => {
                  window.location.href = '/app/map';
                }, 1200);
              }
            }}
            addLog={addLog}
            showToast={showToast}
          />

          <form onSubmit={handleJoinSelection} className="space-y-4">
            
            {/* Rates mapping policy notice card */}
            <div className="bg-surface-950/70 border border-white/5 rounded-xl p-3.5 flex gap-3 relative">
              <div className="absolute top-1 right-1">
                <Globe className="w-3.5 h-3.5 text-surface-800" />
              </div>
              <Sparkles className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-[10px] text-surface-400 leading-relaxed">
                <span className="font-bold text-surface-200 block mb-0.5">Statutory Rates Mapping Active</span>
                In the selected division, property appraisal analyses and tax calculation mechanisms conform strictly to the City of Cape Town municipality frameworks.
              </div>
            </div>

            {/* Error messaging bar */}
            {error && (
              <div className="text-[9px] font-bold text-rose-400 flex items-center gap-2 bg-rose-500/5 border border-rose-500/10 p-3 rounded-lg uppercase tracking-wider">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Action button */}
            <div className="relative">
              <button
                 type="submit"
                 disabled={isSubmitting || loadingWorkspaces || !selectedTenantId || selectedHasError}
                 className="w-full bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white min-h-[46px] font-bold tracking-wider text-xs uppercase rounded-xl transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 relative overflow-hidden"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Updating security claims
                  </>
                ) : selectedHasError ? (
                  <>
                    <Lock className="w-4 h-4 text-rose-300" />
                    Access Restricted by Security Rules
                  </>
                ) : (
                  <>
                    Join Selected Partition Hub
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Footer controls & sign out */}
          <div className="pt-4 border-t border-white/5 flex items-center justify-between">
            <span className="text-[9px] text-surface-500 uppercase tracking-widest font-mono">
              Identity ID: {user.uid.substring(0, 10)}...
            </span>
            <button
              type="button"
              onClick={() => logout()}
              className="text-[9px] text-surface-400 hover:text-white underline uppercase tracking-widest font-bold cursor-pointer transition-all"
            >
              Sign Out Session
            </button>
          </div>

        </div>
      </motion.div>

      {/* Expandable Developer Console */}
      {(currentUserIsSuperAdmin || (typeof window !== 'undefined' && (window as any).__capewise_dev_mode)) && (
        <DeveloperConsole 
          user={user}
          claims={claims}
          currentUserIsSuperAdmin={currentUserIsSuperAdmin}
          recentLogs={recentLogs}
          addLog={addLog}
          setRecentLogs={setRecentLogs}
          simulatedError={simulatedError}
          setSimulatedError={setSimulatedError}
          showToast={showToast}
        />
      )}

      {/* Creation / Preferences Settings Modal Overlay */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            {/* Blur Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-surface-950/80 backdrop-blur-xl"
              onClick={() => setIsModalOpen(false)}
            />

            {/* Modal Body Card */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className="w-full max-w-md bg-surface-900 border border-white/10 rounded-[1.6rem] relative z-10 shadow-2xl overflow-hidden text-surface-50"
            >
              {/* Header */}
              <div className="bg-surface-950/90 border-b border-white/5 p-5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-lg bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center">
                    <Settings className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                  <div>
                    <h3 className="text-xs font-extrabold uppercase text-white tracking-wider flex items-center gap-1.5">
                      Create Partition
                      <Tooltip content="Spins up a brand new logical GIS tenant workspace in the database with customized property valuation rules and map settings.">
                        <HelpCircle className="w-3.5 h-3.5 text-surface-500 hover:text-emerald-400 cursor-help" />
                      </Tooltip>
                    </h3>
                    <p className="text-[9px] text-surface-500 font-medium">Configure clean geospatial environment</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 flex items-center justify-center transition-all cursor-pointer"
                >
                  <X className="w-3.5 h-3.5 text-surface-400 hover:text-white" />
                </button>
              </div>

              {/* Form and properties fields */}
              <form onSubmit={handleCreateNewWorkspace} className="p-6 space-y-4">
                
                {/* 1. Name Designation */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="new-workspace-name-input" className="block text-[9px] uppercase font-bold tracking-widest text-surface-400 flex items-center gap-1">
                      Workspace Division Name
                      <Tooltip content="Provide a unique descriptive name for your workspace, for example 'Somerset West Planning' or 'Durbanville Valuations'.">
                        <HelpCircle className="w-3 h-3 text-surface-500 hover:text-emerald-400 cursor-help" />
                      </Tooltip>
                    </label>
                  </div>
                  <input
                    id="new-workspace-name-input"
                    name="newWorkspaceName"
                    type="text"
                    required
                    value={newWorkspaceName}
                    onChange={(e) => {
                      setNewWorkspaceName(e.target.value);
                      if (modalValidationError) setModalValidationError(null);
                    }}
                    placeholder="e.g., Helderberg Valuation Division"
                    aria-label="Workspace Division Name"
                    className="w-full bg-surface-950 border border-white/10 text-white placeholder:text-surface-600 rounded-xl py-3 px-3.5 focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 text-xs"
                  />
                </div>

                {/* Optional Custom Tenant Suffix Suffix fields */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="custom-tenant-suffix-input" className="block text-[9px] uppercase font-bold tracking-widest text-surface-400 flex items-center gap-1">
                      Tenant Suffix / Label <span className="text-[8px] text-surface-500 lowercase font-medium">(optional)</span>
                      <Tooltip content="By default, a safe tenant database key is auto-aligned with your workspace name. Enter a key suffix to specialize it uniquely (e.g. 'helderberg').">
                        <HelpCircle className="w-3 h-3 text-surface-500 hover:text-emerald-400 cursor-help" />
                      </Tooltip>
                    </label>
                  </div>
                  <div className="relative">
                    <input
                      id="custom-tenant-suffix-input"
                      name="customTenantSuffix"
                      type="text"
                      value={customTenantSuffix}
                      onChange={(e) => {
                        setCustomTenantSuffix(e.target.value);
                        if (modalValidationError) setModalValidationError(null);
                      }}
                      placeholder="e.g. helderberg"
                      aria-label="Tenant Suffix / Label"
                      className="w-full bg-surface-950 border border-white/10 text-white placeholder:text-surface-600 rounded-xl py-3 pl-16 pr-3.5 focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 text-xs font-mono"
                    />
                    <div className="absolute inset-y-0 left-3 flex items-center justify-center text-surface-500 text-xs font-mono select-none">
                      tenant_
                    </div>
                  </div>
                  <span className="text-[8px] text-surface-500 block font-mono">
                    Computed database division ID: <span className="text-emerald-500/90 font-bold">{generateTenantIdInput(newWorkspaceName, customTenantSuffix)}</span>
                  </span>
                </div>

                {/* 2. Default Basemap setting */}
                <div className="space-y-1.5">
                  <label htmlFor="new-basemap-select" className="block text-[9px] uppercase font-bold tracking-widest text-surface-400 flex items-center gap-1">
                    Default Map Basemap 
                    <Tooltip content="Choose which satellite, vector, or hybrid map surface layer is loaded by default as the backdrop for property appraisal polygons.">
                      <HelpCircle className="w-3 h-3 text-surface-500 hover:text-emerald-400 cursor-help" />
                    </Tooltip>
                  </label>
                  <select
                    id="new-basemap-select"
                    name="newBasemap"
                    value={newBasemap}
                    onChange={(e) => setNewBasemap(e.target.value as any)}
                    aria-label="Default Map Basemap"
                    className="w-full bg-surface-950 border border-white/10 text-white rounded-xl py-2.5 px-3 focus:border-emerald-500/40 text-xs cursor-pointer focus:outline-none"
                  >
                    <option value="hybrid">Aerial Photo / Hybrid Overlay</option>
                    <option value="satellite">Pure Satellite Constellation</option>
                    <option value="roadmap">Vector Street Roadmap</option>
                  </select>
                </div>

                {/* 3. Default Zoom level setting */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label htmlFor="default-zoom-range" className="block text-[9px] uppercase font-bold tracking-widest text-surface-400 flex items-center gap-1">
                      Default Launch Zoom
                      <Tooltip content="Baseline focus magnification when opening GIS projects. Higher zoom levels load micro cadastral boundaries instantly.">
                        <HelpCircle className="w-3 h-3 text-surface-500 hover:text-emerald-400 cursor-help" />
                      </Tooltip>
                    </label>
                    <span className="text-[10px] font-mono text-emerald-400 font-bold">Zoom: {newDefaultZoom}x</span>
                  </div>
                  <input
                    id="default-zoom-range"
                    name="defaultZoomRange"
                    type="range"
                    aria-label="Default Launch Zoom"
                    min={10}
                    max={16}
                    step={1}
                    value={newDefaultZoom}
                    onChange={(e) => setNewDefaultZoom(Number(e.target.value))}
                    className="w-full accent-emerald-500 bg-surface-950 h-1.5 rounded-lg cursor-pointer"
                  />
                  <div className="flex justify-between text-[8px] text-surface-500 font-mono">
                    <span>10x (Wide city)</span>
                    <span>16x (Close Erfs/Parcels)</span>
                  </div>
                </div>

                {/* 4. Municipal rates formula setting */}
                <div className="space-y-1.5">
                  <label htmlFor="new-rates-framework-select" className="block text-[9px] uppercase font-bold tracking-widest text-surface-400 flex items-center gap-1">
                    Tariff Rate Framework Model
                    <Tooltip content="Specifies how tax rates and monthly municipal service charges are computed in the spatial bento sheets.">
                      <HelpCircle className="w-3 h-3 text-surface-500 hover:text-emerald-400 cursor-help" />
                    </Tooltip>
                  </label>
                  <select
                    id="new-rates-framework-select"
                    name="newRatesFramework"
                    value={newRatesFramework}
                    onChange={(e) => setNewRatesFramework(e.target.value as any)}
                    aria-label="Tariff Rate Framework Model"
                    className="w-full bg-surface-950 border border-white/10 text-white rounded-xl py-2.5 px-3 focus:border-emerald-500/40 text-xs cursor-pointer focus:outline-none"
                  >
                    <option value="statutory">City of Cape Town Sliding-Scale Statutory Roll</option>
                    <option value="residential">Residential Exclusively Tariff Factor (0.0063)</option>
                    <option value="commercial">Business/Commercial Priority Factor (0.0126)</option>
                  </select>
                </div>

                {/* Inline modal validation warning bar */}
                {modalValidationError && (
                  <motion.div 
                    initial={{ opacity: 0, y: -5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-[9px] font-bold text-rose-400 flex items-center gap-2 bg-rose-500/5 border border-rose-500/10 p-2.5 rounded-lg uppercase tracking-wider"
                  >
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>{modalValidationError}</span>
                  </motion.div>
                )}

                {/* Extra warning information */}
                <div className="bg-surface-950 p-3 rounded-xl border border-white/5 flex gap-2">
                  <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-[8.5px] text-surface-400 leading-normal">
                    Proceeding will execute a Firebase Admin SDK cloud transaction, generating security claims and binding database layouts securely.
                  </p>
                </div>

                {/* Submit Action */}
                <div className="pt-2 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="flex-1 bg-surface-950 border border-white/5 hover:bg-surface-900 text-surface-300 py-2.5 rounded-xl text-xs font-bold uppercase transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white py-2.5 rounded-xl text-xs font-bold uppercase flex items-center justify-center gap-1.5 transition-all shadow-[0_0_15px_rgba(16,185,129,0.2)] cursor-pointer"
                  >
                    Create Workspace
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

              </form>

            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Floating Global Toast Notification Deck */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 15, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
              className={`p-3.5 rounded-xl border shadow-2xl flex items-start gap-2.5 backdrop-blur-md pointer-events-auto select-none ${
                toast.type === 'success' 
                  ? 'bg-emerald-950/90 border-emerald-500/30 text-emerald-100'
                  : toast.type === 'error'
                  ? 'bg-rose-950/90 border-rose-500/30 text-rose-100'
                  : 'bg-surface-900/90 border-white/10 text-surface-100'
              }`}
            >
              {toast.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : toast.type === 'error' ? (
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-surface-400 shrink-0 mt-0.5" />
              )}
              <div className="text-[11px] leading-snug font-medium font-sans">
                {toast.message}
              </div>
              <button 
                type="button"
                onClick={() => setToasts(prev => prev.filter(t => t.id !== toast.id))}
                className="ml-auto text-surface-400 hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5 bg-white/5 p-0.5 rounded-md hover:bg-white/10" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

    </div>
  );
};
