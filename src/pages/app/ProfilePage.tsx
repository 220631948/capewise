/**
 * ============================================================
 * FILE: src/pages/app/ProfilePage.tsx
 * PURPOSE:
 *   User profile management page. Edits Firebase Auth identity (display name,
 *   avatar photo), updates the users Firestore document, manages default map
 *   preferences and capped startup layers, links to Watchlists for alerts, and
 *   switches app theme.
 *
 * RESPONSIBILITIES:
 *   - Edit and persist display name and avatar (Firebase Auth + Storage upload)
 *   - Update users Firestore doc with serverTimestamp
 *   - Manage default map center/zoom and preferred startup layers (max 5)
 *   - Clear remembered map viewState when saving map defaults
 *   - Link to /app/watchlists for alert management and toggle app theme
 *   - Support sign-out
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app; coordinates Auth, Firestore, Storage, and
 *   preference contexts.
 *
 * KEY ELEMENTS:
 *   - ProfilePage component (named export)
 *   - handleAvatarSelect (Storage upload + Auth photoURL + Firestore update)
 *   - handleSaveIdentity (Auth updateProfile + Firestore update)
 *   - handleSavePrefs (profile + layerPrefs update with viewState reset)
 *   - map preference editor, read-only Notifications card, and theme switcher
 *
 * DEPENDENCIES:
 *   - firebase/auth (updateProfile), firebase/storage (ref, uploadBytes, getDownloadURL)
 *   - @/lib/firebase (db, storage), @/lib/safeFirestore (updateDoc)
 *   - @/contexts/AuthContext, useProfile, useLayerPreferences, ThemeContext
 *   - @/hooks/useSourceCatalog (VERIFIED_SOURCES)
 *   - @/utils/mapPreferences (CRITICAL_LAYER_COUNT, zoom & layer helpers)
 *   - @/components/ui (Card, Button, Input, Badge, InlineAlert)
 *
 * DATA FLOW:
 *   Input:
 *     User form inputs; avatar file selection
 *   Output:
 *     Auth profile updates; Firestore user doc writes; Storage uploads; UI state
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added self-serve email verification resend and status refresh
 *     controls beside the Unverified badge in the profile header and synced
 *     refreshed verification status with AccountSecurityCard.
 *   - 2026-12-31: Added GET /api/account/deletion-preflight check on delete dialog
 *     open, guided offboarding links to /app/services/billing and /app/team, and
 *     in-dialog HTTP 409 blocker handling without fallback support tickets.
 *   - 2026-12-31: Added autoComplete="name" to the display name input (#profile-display-name-input) for WCAG 2.2 SC 1.3.5.
 *   - 2026-12-30: Added AccountSecurityCard (password rotation & MFA), self-serve
 *     POPIA Export My Data (GET /api/account/export), and re-authenticated
 *     DELETE /api/account flow with fallback support ticket only on partial failure.
 *   - Avatar upload validated to image type and 2MB size
 *   - 2026-09-07: Upgraded appearance theme switcher cards with surface-* tokens,
 *     accessible aria-pressed attributes, and high contrast active/hover states.
 *   - 2026-12-26: Replaced unbacked notification toggles with a direct link to
 *     /app/watchlists; cleared layerPrefs.viewState to null on map default save;
 *     enforced shared CRITICAL_LAYER_COUNT (5) startup layer cap with counter
 *     and legacy warning; rendered friendly VERIFIED_SOURCES layer names.
 *
 * AI AGENT NOTES:
 *   - Firestore writes use safeFirestore wrapper for updateDoc
 * ============================================================
 */
import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/Dialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/Badge';
import { updateProfile } from 'firebase/auth';
import { useProfile } from '@/contexts/useProfile';
import { useLayerPreferences, type LayerPreferences } from '@/contexts/useLayerPreferences';
import { doc, serverTimestamp } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import {
  storage,
  db,
  isPasswordAuthUser,
  reauthenticateCurrentUser,
  sendCurrentUserVerificationEmail,
  reloadCurrentUserVerification,
} from '@/lib/firebase';
import { AccountSecurityCard, type AccountSecurityActions } from '@/components/profile/AccountSecurityCard';
import { downloadBlob } from '@/utils/blobDownload';
import {
  Edit2,
  Map,
  Layers,
  Bell,
  ArrowRight,
  LogOut,
  Moon,
  Sun,
  Monitor,
  HelpCircle,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Download,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { VERIFIED_SOURCES } from '@/hooks/useSourceCatalog';
import {
  CRITICAL_LAYER_COUNT,
  MIN_DEFAULT_ZOOM,
  MAX_DEFAULT_ZOOM,
  parseDefaultZoomInput,
  resolvePreferredLayers,
  formatLayerDisplayName,
} from '@/utils/mapPreferences';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { useTheme } from '@/contexts/ThemeContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { formatRoleLabel, formatWorkspaceLabel } from '@/utils/displayCopy';

export interface ProfilePageProps {
  layerPreferencesOverride?: {
    preferences: LayerPreferences | null;
    updatePreferences: (updates: Partial<LayerPreferences>) => Promise<void>;
  };
  securityActionsOverride?: AccountSecurityActions;
  downloadBlobOverride?: (blob: Blob, filename: string) => void;
}

interface DeletionPreflightBlocker {
  code: 'SOLE_WORKSPACE_ADMIN' | 'ACTIVE_PAID_SUBSCRIPTION' | string;
  title: string;
  message: string;
  remediationPath: string;
  remediationLabel: string;
  planId?: string;
  planName?: string;
  billingCycle?: string;
}

type DeletionPreflightStatus = 'idle' | 'loading' | 'ready' | 'error';

export const ProfilePage = ({
  layerPreferencesOverride,
  securityActionsOverride,
  downloadBlobOverride,
}: ProfilePageProps = {}) => {
  useRouteMeta({ title: 'Profile & Settings — CapeWise GIS' });
  const { user, logout } = useAuth();
  const { profile, updateProfile: updateFirestoreProfile } = useProfile();
  const liveLayerPrefs = useLayerPreferences(!layerPreferencesOverride);
  const layerPrefs = layerPreferencesOverride ? layerPreferencesOverride.preferences : liveLayerPrefs.preferences;
  const updateLayerPrefs = layerPreferencesOverride ? layerPreferencesOverride.updatePreferences : liveLayerPrefs.updatePreferences;
  const { theme, setTheme } = useTheme();
  
  const [isEditing, setIsEditing] = useState(false);
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  
  const effectivePreferredLayers = useMemo(
    () => resolvePreferredLayers(layerPrefs?.defaultViews, profile?.preferredLayers),
    [layerPrefs?.defaultViews, profile?.preferredLayers],
  );

  const [isEditingPrefs, setIsEditingPrefs] = useState(false);
  const [defaultLat, setDefaultLat] = useState(profile?.defaultMapCenter?.lat.toString() || '-33.9249');
  const [defaultLng, setDefaultLng] = useState(profile?.defaultMapCenter?.lng.toString() || '18.4241');
  const [defaultZoom, setDefaultZoom] = useState(profile?.defaultZoom?.toString() || '12');
  const [preferredLayers, setPreferredLayers] = useState<string[]>(effectivePreferredLayers);

  const legacyExtraLayers = useMemo(
    () => preferredLayers.filter((id) => !VERIFIED_SOURCES.some((source) => source.sourceId === id)),
    [preferredLayers],
  );

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [isExportingData, setIsExportingData] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportSuccess, setExportSuccess] = useState('');

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [deleteReauthPassword, setDeleteReauthPassword] = useState('');
  const [deleteDialogError, setDeleteDialogError] = useState('');
  const [isSubmittingDeletion, setIsSubmittingDeletion] = useState(false);
  const [deletionTicketId, setDeletionTicketId] = useState<string | null>(null);
  const [deletionError, setDeletionError] = useState('');
  const [preflightStatus, setPreflightStatus] = useState<DeletionPreflightStatus>('idle');
  const [preflightBlockers, setPreflightBlockers] = useState<DeletionPreflightBlocker[]>([]);
  const [preflightError, setPreflightError] = useState('');
  const [preflightReloadNonce, setPreflightReloadNonce] = useState(0);

  const [isEmailVerified, setIsEmailVerified] = useState<boolean>(() => Boolean(user?.emailVerified));
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [isRefreshingVerification, setIsRefreshingVerification] = useState(false);
  const [verificationError, setVerificationError] = useState('');
  const [verificationInfo, setVerificationInfo] = useState('');
  const [verificationSuccess, setVerificationSuccess] = useState('');

  useEffect(() => {
    setIsEmailVerified(Boolean(user?.emailVerified));
  }, [user, user?.emailVerified]);

  const hasPasswordProvider = isPasswordAuthUser(user);
  const reauthFn = securityActionsOverride?.reauthenticate ?? reauthenticateCurrentUser;
  const sendVerificationFn = securityActionsOverride?.sendVerificationEmail ?? sendCurrentUserVerificationEmail;
  const reloadVerificationFn = securityActionsOverride?.reloadVerificationStatus ?? reloadCurrentUserVerification;
  const isVerificationBusy = isSendingVerification || isRefreshingVerification;
  const triggerBlobDownload = downloadBlobOverride ?? downloadBlob;
  const hasDeletionBlockers = preflightBlockers.length > 0;
  const isDeletionSubmitDisabled =
    isSubmittingDeletion || preflightStatus !== 'ready' || hasDeletionBlockers;

  useEffect(() => {
    if (!isDeleteDialogOpen || !user) return;
    let cancelled = false;

    const runPreflight = async () => {
      setPreflightStatus('loading');
      setPreflightError('');
      setPreflightBlockers([]);

      try {
        const token = typeof user.getIdToken === 'function' ? await user.getIdToken() : '';
        if (!token) {
          throw new Error('Could not verify your sign-in session. Please sign in again.');
        }

        const response = await fetch('/api/account/deletion-preflight', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        });

        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(
            payload?.error || 'Could not verify billing and workspace requirements right now.',
          );
        }

        if (cancelled) return;
        const blockers = Array.isArray(payload?.blockers)
          ? (payload.blockers as DeletionPreflightBlocker[])
          : [];
        setPreflightBlockers(blockers);
        setPreflightStatus('ready');
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        setPreflightError(
          msg === 'Failed to fetch'
            ? 'Could not reach the server to verify billing and workspace requirements. Check your connection and try again.'
            : msg || 'Could not verify billing and workspace requirements right now.',
        );
        setPreflightStatus('error');
      }
    };

    void runPreflight();

    return () => {
      cancelled = true;
    };
  }, [isDeleteDialogOpen, user, preflightReloadNonce]);

  const formatVerificationError = (err: unknown, fallback: string): string => {
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
    if (code === 'auth/too-many-requests') {
      return 'Too many verification requests were sent recently. Please wait a few minutes and try again.';
    }
    if (code === 'auth/network-request-failed') {
      return 'Could not reach the authentication service. Check your connection and try again.';
    }
    return err instanceof Error && err.message.trim() ? err.message : fallback;
  };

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
        formatVerificationError(err, 'Could not send a verification email right now. Please try again shortly.'),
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
      setIsEmailVerified(verified);
      if (verified) {
        setVerificationSuccess('Your email address is now verified.');
      } else {
        setVerificationInfo('Your email is still unverified. Open the link in your inbox, then refresh again.');
      }
    } catch (err: unknown) {
      setVerificationError(
        formatVerificationError(err, 'Could not refresh your verification status. Please try again.'),
      );
    } finally {
      setIsRefreshingVerification(false);
    }
  };

  const handleExportMyData = async () => {
    if (!user) return;
    setIsExportingData(true);
    setExportError('');
    setExportSuccess('');

    try {
      const token = typeof user.getIdToken === 'function' ? await user.getIdToken() : '';
      if (!token) {
        throw new Error('Could not verify your sign-in session. Please sign in again.');
      }

      const response = await fetch('/api/account/export', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.error || 'Could not export your account data.');
      }

      const jsonText = await response.text();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const dateSlug = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(blob, `capewise-data-export-${dateSlug}.json`);
      setExportSuccess('Your personal data archive has been downloaded.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      setExportError(
        msg === 'Failed to fetch'
          ? 'Could not reach the server. Check your connection and try again.'
          : msg || 'Could not export your account data.',
      );
    } finally {
      setIsExportingData(false);
    }
  };

  const logFallbackDeletionTicket = async (token: string, failedSteps?: string[]): Promise<string | null> => {
    const accountEmail = user?.email?.trim();
    if (!accountEmail) return null;
    try {
      const response = await fetch('/api/support/tickets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          email: accountEmail,
          category: 'account_deletion',
          message: failedSteps && failedSteps.length > 0
            ? `Automated self-serve account deletion partially failed (${failedSteps.join(', ')}). Please complete remaining cleanup.`
            : 'Automated self-serve account deletion partially failed. Please complete remaining cleanup.',
          source: 'profile_settings_fallback',
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.ok) {
        return String(payload.referenceId || payload.id || '') || null;
      }
    } catch {
      // Best-effort fallback ticket only.
    }
    return null;
  };

  const handleConfirmAccountDeletion = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user || preflightStatus !== 'ready' || hasDeletionBlockers) return;

    if (hasPasswordProvider && !deleteReauthPassword) {
      setDeleteDialogError('Enter your current password to confirm account deletion.');
      return;
    }

    setIsSubmittingDeletion(true);
    setDeleteDialogError('');
    setDeletionError('');

    let freshToken = '';
    try {
      freshToken = await reauthFn(
        user,
        hasPasswordProvider ? { currentPassword: deleteReauthPassword } : {},
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not verify your identity.';
      setDeleteDialogError(msg);
      setIsSubmittingDeletion(false);
      return;
    }

    try {
      const response = await fetch('/api/account', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${freshToken}`,
        },
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) {
          const responseBlockers = Array.isArray(payload?.blockers)
            ? (payload.blockers as DeletionPreflightBlocker[])
            : [];
          if (responseBlockers.length > 0) {
            setPreflightBlockers(responseBlockers);
            setPreflightStatus('ready');
          }
          setDeleteDialogError(
            payload?.error || 'Resolve the billing or workspace requirements below before deleting your account.',
          );
          setDeleteReauthPassword('');
          setIsSubmittingDeletion(false);
          return;
        }

        if (response.status === 403 && payload?.code === 'REAUTH_REQUIRED') {
          setDeleteDialogError(payload?.error || 'Recent sign-in required. Please re-authenticate and try again.');
          setIsSubmittingDeletion(false);
          return;
        }

        if (payload?.code === 'PARTIAL_CLEANUP_FAILURE' || response.status >= 500) {
          const fallbackRef = await logFallbackDeletionTicket(
            freshToken,
            Array.isArray(payload?.failedSteps) ? payload.failedSteps : undefined,
          );
          if (fallbackRef) {
            setDeletionTicketId(fallbackRef);
          }
          setDeletionError(
            payload?.error ||
              'Automated deletion encountered a partial cleanup error. A support ticket has been logged to finish cleanup.',
          );
          setDeleteReauthPassword('');
          setIsDeleteDialogOpen(false);
          return;
        }

        throw new Error(payload?.error || 'Could not delete your account.');
      }

      setDeleteReauthPassword('');
      setIsDeleteDialogOpen(false);
      await logout();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      setDeletionError(
        msg === 'Failed to fetch'
          ? 'Could not reach the server. Check your connection and try again.'
          : msg || 'Could not delete your account.',
      );
      setDeleteReauthPassword('');
      setIsDeleteDialogOpen(false);
    } finally {
      setIsSubmittingDeletion(false);
    }
  };

  useEffect(() => {
    if (user && !isEditing) {
      setDisplayName(user.displayName || '');
    }
  }, [user, isEditing]);

  useEffect(() => {
    if (profile && !isEditingPrefs) {
      setDefaultLat(profile.defaultMapCenter?.lat.toString() || '-33.9249');
      setDefaultLng(profile.defaultMapCenter?.lng.toString() || '18.4241');
      setDefaultZoom(profile.defaultZoom?.toString() || '12');
    }
  }, [profile, isEditingPrefs]);

  useEffect(() => {
    if (!isEditingPrefs) {
      setPreferredLayers(effectivePreferredLayers);
    }
  }, [effectivePreferredLayers, isEditingPrefs]);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    
    // Quick validation
    if (!file.type.startsWith('image/')) {
       setError('Please select a valid image file');
       return;
    }
    if (file.size > 2 * 1024 * 1024) {
       setError('Image must be less than 2MB');
       return;
    }

    setIsSaving(true);
    setError('');
    
    try {
       const fileRef = ref(storage, `avatars/${user.uid}/${Date.now()}_${file.name}`);
       await uploadBytes(fileRef, file);
       const url = await getDownloadURL(fileRef);
       
       await updateProfile(user, { photoURL: url });
       
       // Update profile doc
       await updateFirestoreProfile({ photoURL: url } as any);
       
       setSuccess('Avatar updated successfully');
    } catch (err: unknown) {
       console.error(err);
       setError('Failed to upload avatar: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
       setIsSaving(false);
       if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveIdentity = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;
    
    setIsSaving(true);
    setError('');
    setSuccess('');
    
    try {
      // 1. Update Firebase Auth Profile
      await updateProfile(user, { displayName });
      
      // 2. Update users collection
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, { 
        displayName,
        updatedAt: serverTimestamp()
      });
      
      // 3. Update user_profiles collection
      await updateFirestoreProfile({ fullName: displayName });
      
      setSuccess('Profile updated successfully.');
      setIsEditing(false);
    } catch (err: unknown) {
      console.error(err);
      setError((err instanceof Error ? err.message : '') || 'Failed to update profile.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSavePrefs = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;

    const parsedZoom = parseDefaultZoomInput(defaultZoom);
    if (parsedZoom === null) {
      setError(`Zoom level must be a whole number between ${MIN_DEFAULT_ZOOM} and ${MAX_DEFAULT_ZOOM}.`);
      setSuccess('');
      return;
    }

    if (preferredLayers.length > CRITICAL_LAYER_COUNT) {
      setError(`Please select ${CRITICAL_LAYER_COUNT} or fewer startup layers before saving.`);
      setSuccess('');
      return;
    }

    const parsedLat = Number.parseFloat(defaultLat);
    const parsedLng = Number.parseFloat(defaultLng);
    const lat = Number.isFinite(parsedLat) ? parsedLat : -33.9249;
    const lng = Number.isFinite(parsedLng) ? parsedLng : 18.4241;

    setIsSaving(true);
    setError('');
    setSuccess('');

    try {
      await updateFirestoreProfile({
        defaultMapCenter: { lat, lng },
        defaultZoom: parsedZoom,
        preferredLayers // legacy
      });
      
      await updateLayerPrefs({
        defaultViews: preferredLayers,
        viewState: null
      });
      
      setSuccess('Map preferences updated successfully.');
      setIsEditingPrefs(false);
    } catch (err: unknown) {
      console.error(err);
      setError((err instanceof Error ? err.message : '') || 'Failed to update map preferences.');
    } finally {
      setIsSaving(false);
    }
  };

  const toggleLayerPreference = (layerId: string) => {
    setPreferredLayers((prev) => {
      if (prev.includes(layerId)) {
        return prev.filter((l) => l !== layerId);
      }
      if (prev.length >= CRITICAL_LAYER_COUNT) {
        return prev;
      }
      return [...prev, layerId];
    });
  };

  return (
    <div className="p-6 md:p-8 max-w-3xl mx-auto w-full space-y-8">
      <div className="mb-4">
        <h1 className="text-2xl font-bold tracking-tight text-surface-900">Profile & Settings</h1>
        <p className="text-surface-600">Manage your personal information and map workspace defaults.</p>
      </div>

      {error && <InlineAlert variant="error" className="text-sm rounded-md">{error}</InlineAlert>}
      {success && <InlineAlert variant="success" className="text-sm rounded-md">{success}</InlineAlert>}

      <Card>
        <CardHeader>
          <CardTitle>Account Details</CardTitle>
          <CardDescription className="text-surface-600">Manage your CapeWise account details and workspace membership.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="p-6 bg-surface-50 border border-surface-200 rounded-xl flex flex-col md:flex-row gap-6 items-start md:items-center">
            <label
              htmlFor="profile-avatar-file-input"
              className="relative group cursor-pointer shrink-0 rounded-full focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-offset-2"
            >
              {user?.photoURL ? (
                <img src={user.photoURL} alt={user.displayName || 'Avatar'} className="h-20 w-20 rounded-full object-cover border-4 border-elevated shadow-sm transition-opacity group-hover:opacity-80" />
              ) : (
                <div className="h-20 w-20 rounded-full bg-surface-700 text-white flex items-center justify-center text-2xl font-bold shadow-sm transition-opacity group-hover:opacity-80">
                  {user?.displayName?.charAt(0) || user?.email?.charAt(0) || 'U'}
                </div>
              )}
              <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                <Edit2 className="h-5 w-5 text-white" aria-hidden="true" />
              </div>
              <span className="sr-only">Upload Avatar Photo</span>
              <input 
                 id="profile-avatar-file-input"
                 name="profileAvatarFile"
                 type="file" 
                 ref={fileInputRef} 
                 onChange={handleAvatarSelect} 
                 accept="image/*" 
                 disabled={isSaving}
                 className="sr-only" 
              />
            </label>
            
            <div className="flex-1 space-y-3 w-full">
              {!isEditing ? (
                <div>
                  <div className="flex items-center gap-2 mb-1">
                     <h2 className="font-semibold text-xl text-surface-900">{user?.displayName || 'Unknown User'}</h2>
                     <Button variant="ghost" size="icon" aria-label="Edit display name" className="h-6 w-6 rounded-full text-fg-secondary hover:text-surface-900" onClick={() => setIsEditing(true)}>
                        <Edit2 className="h-3 w-3" />
                     </Button>
                  </div>
                  <p className="text-surface-600">{user?.email}</p>
                </div>
              ) : (
                <form onSubmit={handleSaveIdentity} className="space-y-3 w-full max-w-sm">
                  <div className="space-y-1">
                    <label htmlFor="profile-display-name-input" className="text-xs font-medium text-surface-700">Display Name</label>
                    <Input 
                      id="profile-display-name-input"
                      name="profileDisplayName"
                      purpose="name"
                      value={displayName} 
                      onChange={(e) => setDisplayName(e.target.value)} 
                      placeholder="Jane Doe" 
                      maxLength={128}
                      aria-label="Display Name"
                      disabled={isSaving}
                      required
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={isSaving}>
                      {isSaving ? 'Saving...' : 'Save'}
                    </Button>
                    <Button type="button" variant="outline" size="sm" disabled={isSaving} onClick={() => {
                      setIsEditing(false);
                      setDisplayName(user?.displayName || '');
                    }}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
              
              <div className="flex items-center gap-2 pt-2 border-t border-surface-200 flex-wrap">
                <Badge variant={isEmailVerified ? 'success' : 'secondary'}>
                   {isEmailVerified ? 'Email Verified' : 'Unverified'}
                </Badge>
                {user && !isEmailVerified && (
                  <>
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
                  </>
                )}
                {profile?.role && (
                  <Badge variant="outline" className="bg-primary-tint text-fg-primary-tint border-primary-tint text-xs font-semibold">
                    {formatRoleLabel(profile.role)}
                  </Badge>
                )}
                {(profile?.tenantName || profile?.tenantId) && (
                  <Badge variant="outline" className="bg-state-warning-bg text-state-warning border-state-warning-border text-xs font-semibold">
                    {formatWorkspaceLabel({ tenantName: profile.tenantName, tenantId: profile.tenantId })}
                  </Badge>
                )}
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
              {(profile?.tenantId || user?.uid) && (
                <details className="mt-2 rounded-lg border border-surface-200 bg-surface-100/70 px-3 py-2 text-xs text-surface-600">
                  <summary className="cursor-pointer font-medium text-surface-700 select-none">
                    Account &amp; support IDs
                  </summary>
                  <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
                    {profile?.tenantId && (
                      <div>
                        <dt className="text-surface-500">Workspace ID</dt>
                        <dd className="text-surface-800 break-all">{profile.tenantId}</dd>
                      </div>
                    )}
                    {user?.uid && (
                      <div>
                        <dt className="text-surface-500">Account ID</dt>
                        <dd className="text-surface-800 break-all">{user.uid}</dd>
                      </div>
                    )}
                  </dl>
                </details>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <AccountSecurityCard
        user={user}
        actionsOverride={securityActionsOverride}
        emailVerified={isEmailVerified}
        onEmailVerifiedChange={setIsEmailVerified}
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4 border-b border-surface-100">
          <div>
            <CardTitle>Map Preferences</CardTitle>
            <CardDescription className="mt-1">Configure your default workspace initialization.</CardDescription>
          </div>
          {!isEditingPrefs && (
             <Button variant="outline" size="sm" onClick={() => setIsEditingPrefs(true)}>
                <Edit2 className="h-3 w-3 mr-2" /> Edit
             </Button>
          )}
        </CardHeader>
        <CardContent className="pt-6">
          {!isEditingPrefs ? (
             <div className="space-y-8">
               <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600 mb-1 flex items-center gap-2">
                       <Map className="h-3.5 w-3.5" /> Default Focus
                    </h3>
                    <p className="text-surface-900 font-medium">
                       {profile?.defaultMapCenter?.lat.toFixed(4) || '-33.9249'}, {profile?.defaultMapCenter?.lng.toFixed(4) || '18.4241'}
                    </p>
                  </div>
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600 mb-1">Zoom Level</h3>
                    <p className="text-surface-900 font-medium">{profile?.defaultZoom ?? 12}</p>
                  </div>
               </div>

               <div className="space-y-3">
                 <div className="flex items-center justify-between gap-2">
                   <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" /> Preferred Layers On Startup
                   </h3>
                   <span className="text-xs font-medium text-surface-600">
                     {effectivePreferredLayers.length} / {CRITICAL_LAYER_COUNT} selected
                   </span>
                 </div>
                 {effectivePreferredLayers.length > CRITICAL_LAYER_COUNT && (
                   <InlineAlert variant="warning" className="text-xs">
                     You currently have {effectivePreferredLayers.length} preferred layers saved, which exceeds the {CRITICAL_LAYER_COUNT}-layer startup limit. Only the first {CRITICAL_LAYER_COUNT} load when the map opens. Click Edit to trim your selection to {CRITICAL_LAYER_COUNT} or fewer.
                   </InlineAlert>
                 )}
                 {effectivePreferredLayers.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                       {effectivePreferredLayers.map(layer => (
                          <span key={layer} className="px-2.5 py-1 bg-surface-100 text-surface-700 text-xs rounded-md font-medium border border-surface-200">
                             {formatLayerDisplayName(layer, VERIFIED_SOURCES)}
                          </span>
                       ))}
                    </div>
                 ) : (
                    <p className="text-sm text-surface-600 italic">No preferred layers selected. Map will load with default base layers only.</p>
                 )}
               </div>
             </div>
          ) : (
             <form onSubmit={handleSavePrefs} className="space-y-6">
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                     <div className="space-y-1.5">
                        <label htmlFor="profile-map-lat" className="text-xs font-medium text-surface-700">Latitude</label>
                        <Input 
                          id="profile-map-lat"
                          name="profileMapLat"
                          type="number" 
                          step="0.0001" 
                          value={defaultLat} 
                          onChange={e => setDefaultLat(e.target.value)} 
                          aria-label="Default Latitude"
                          disabled={isSaving} 
                          required 
                        />
                     </div>
                     <div className="space-y-1.5">
                        <label htmlFor="profile-map-lng" className="text-xs font-medium text-surface-700">Longitude</label>
                        <Input 
                          id="profile-map-lng"
                          name="profileMapLng"
                          type="number" 
                          step="0.0001" 
                          value={defaultLng} 
                          onChange={e => setDefaultLng(e.target.value)} 
                          aria-label="Default Longitude"
                          disabled={isSaving} 
                          required 
                        />
                     </div>
                     <div className="space-y-1.5">
                        <label htmlFor="profile-map-zoom" className="text-xs font-medium text-surface-700">Zoom Level ({MIN_DEFAULT_ZOOM}-{MAX_DEFAULT_ZOOM})</label>
                        <Input 
                          id="profile-map-zoom"
                          name="profileMapZoom"
                          type="number" 
                          min={MIN_DEFAULT_ZOOM}
                          max={MAX_DEFAULT_ZOOM}
                          step="1"
                          value={defaultZoom} 
                          onChange={e => setDefaultZoom(e.target.value)} 
                          aria-label="Default Zoom Level"
                          disabled={isSaving} 
                          required 
                        />
                     </div>
                  </div>
                  <p className="text-xs text-surface-600">
                    Saving defaults resets your remembered last map viewport so the map opens here next time. Panning or zooming the map saves your current view between sessions.
                  </p>
                </div>

                <div className="space-y-3">
                   <div className="flex items-center justify-between gap-2">
                     <span className="text-xs font-medium text-surface-700">Preferred Layers On Startup</span>
                     <span
                       aria-live="polite"
                       className={`text-xs font-semibold ${
                         preferredLayers.length > CRITICAL_LAYER_COUNT
                           ? 'text-state-warning'
                           : 'text-surface-600'
                       }`}
                     >
                       {preferredLayers.length} / {CRITICAL_LAYER_COUNT} selected
                     </span>
                   </div>
                   <p className="text-xs text-surface-600">
                     Choose up to {CRITICAL_LAYER_COUNT} layers to load when the map opens. Limiting startup layers keeps initial map loading fast.
                   </p>
                   {preferredLayers.length > CRITICAL_LAYER_COUNT && (
                     <InlineAlert variant="warning" className="text-xs">
                       You have {preferredLayers.length} layers selected, which exceeds the {CRITICAL_LAYER_COUNT}-layer startup limit. Uncheck at least {preferredLayers.length - CRITICAL_LAYER_COUNT} {preferredLayers.length - CRITICAL_LAYER_COUNT === 1 ? 'layer' : 'layers'} before saving.
                     </InlineAlert>
                   )}
                   <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-surface-50 rounded-xl border border-surface-200">
                      {VERIFIED_SOURCES.map(source => {
                         const isSelected = preferredLayers.includes(source.sourceId);
                         const isDisabled = isSaving || (!isSelected && preferredLayers.length >= CRITICAL_LAYER_COUNT);
                         return (
                           <div
                             key={source.sourceId}
                             className={`flex min-h-6 items-center gap-3 ${isDisabled && !isSelected ? 'cursor-not-allowed opacity-60' : ''}`}
                           >
                              <Checkbox
                                 id={`layer-pref-${source.sourceId}`}
                                 name={`layerPref_${source.sourceId}`}
                                 checked={isSelected}
                                 onCheckedChange={() => toggleLayerPreference(source.sourceId)}
                                 aria-label={source.name}
                                 disabled={isDisabled}
                              />
                              <label
                                htmlFor={`layer-pref-${source.sourceId}`}
                                className={`min-h-6 inline-flex items-center text-sm font-medium text-surface-900 ${isDisabled && !isSelected ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                              >
                                {source.name}
                              </label>
                           </div>
                         );
                      })}
                      {legacyExtraLayers.map(layerId => (
                         <div key={layerId} className="flex min-h-6 items-center gap-3">
                            <Checkbox
                               id={`layer-pref-${layerId}`}
                               name={`layerPref_${layerId}`}
                               checked
                               onCheckedChange={() => toggleLayerPreference(layerId)}
                               aria-label={layerId}
                               disabled={isSaving}
                            />
                            <label
                              htmlFor={`layer-pref-${layerId}`}
                              className="min-h-6 inline-flex items-center text-sm font-medium text-surface-900 cursor-pointer"
                            >
                              {layerId}
                            </label>
                         </div>
                      ))}
                   </div>
                </div>

                <div className="flex gap-2 justify-end pt-4 border-t border-surface-100">
                   <Button
                     type="button"
                     variant="outline"
                     onClick={() => {
                       setIsEditingPrefs(false);
                       setDefaultLat(profile?.defaultMapCenter?.lat.toString() || '-33.9249');
                       setDefaultLng(profile?.defaultMapCenter?.lng.toString() || '18.4241');
                       setDefaultZoom(profile?.defaultZoom?.toString() || '12');
                       setPreferredLayers(effectivePreferredLayers);
                       setError('');
                     }}
                     disabled={isSaving}
                   >
                     Cancel
                   </Button>
                   <Button
                     type="submit"
                     disabled={isSaving || preferredLayers.length > CRITICAL_LAYER_COUNT}
                     className="bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover"
                   >
                      {isSaving ? 'Saving...' : 'Save Preferences'}
                   </Button>
                </div>
             </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-4 border-b border-surface-100">
          <CardTitle>Notifications</CardTitle>
          <CardDescription className="mt-1 text-surface-600">
            Property and area alerts are managed per watchlist.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-surface-50 border border-surface-200">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-full bg-primary-tint text-fg-primary-tint shrink-0">
                <Bell className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-surface-900">Watchlist Alerts</p>
                <p className="text-xs text-surface-600 leading-relaxed">
                  Control which property and area alerts you receive directly on each watchlist.
                </p>
              </div>
            </div>
            <Link
              to="/app/watchlists"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border border-surface-300 bg-surface-100 px-4 py-2 text-sm font-medium text-surface-900 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Manage Watchlists
              <ArrowRight className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            </Link>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
           <CardTitle>Appearance</CardTitle>
           <CardDescription className="text-surface-600">Customize the interface theme.</CardDescription>
        </CardHeader>
        <CardContent>
           <div className="flex flex-col sm:flex-row gap-4" role="radiogroup" aria-label="Select appearance theme">
              <button 
                type="button"
                role="radio"
                aria-checked={theme === 'light'}
                aria-label="Light mode"
                onClick={() => setTheme('light')}
                className={`flex-1 flex flex-col items-center justify-center p-6 border rounded-xl transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  theme === 'light' 
                    ? 'border-primary-500 bg-primary-tint text-fg-primary-tint ring-2 ring-primary-500/20 font-bold' 
                    : 'border-surface-200 bg-surface-50 text-surface-600 hover:text-surface-900 hover:bg-surface-100'
                }`}
              >
                <Sun className="h-6 w-6 mb-2 text-state-warning" />
                <span className="text-sm font-medium">Light</span>
              </button>
              <button 
                type="button"
                role="radio"
                aria-checked={theme === 'dark'}
                aria-label="Dark mode"
                onClick={() => setTheme('dark')}
                className={`flex-1 flex flex-col items-center justify-center p-6 border rounded-xl transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  theme === 'dark' 
                    ? 'border-primary-500 bg-primary-500/15 text-primary-400 ring-2 ring-primary-500/30 font-bold' 
                    : 'border-surface-200 bg-surface-50 text-surface-600 hover:text-surface-900 hover:bg-surface-100'
                }`}
              >
                <Moon className="h-6 w-6 mb-2 text-primary-400" />
                <span className="text-sm font-medium">Dark</span>
              </button>
              <button 
                type="button"
                role="radio"
                aria-checked={theme === 'system'}
                aria-label="System default theme"
                onClick={() => setTheme('system')}
                className={`flex-1 flex flex-col items-center justify-center p-6 border rounded-xl transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  theme === 'system' 
                    ? 'border-state-success bg-state-success/15 text-state-success ring-2 ring-state-success/20 font-bold' 
                    : 'border-surface-200 bg-surface-50 text-surface-600 hover:text-surface-900 hover:bg-surface-100'
                }`}
              >
                <Monitor className="h-6 w-6 mb-2 text-state-success" />
                <span className="text-sm font-medium">System</span>
              </button>
           </div>
        </CardContent>
      </Card>

      <Card className="border-surface-200 bg-surface-50 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-surface-900">
            <HelpCircle className="h-5 w-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Data Privacy, Export &amp; Support
          </CardTitle>
          <CardDescription className="text-surface-600">
            Download a portable copy of your personal data under POPIA, contact support, or permanently delete your account.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-surface-700 leading-relaxed">
            Account deletion immediately removes your sign-in account, profile, stored map preferences, saved projects, bookmarks, watchlists, and uploaded datasets. See{' '}
            <Link
              to="/privacy"
              className="text-primary-600 dark:text-primary-400 hover:underline underline-offset-4 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
            >
              Privacy &amp; Your Data
            </Link>{' '}
            for full details.
          </p>

          {exportSuccess && (
            <InlineAlert variant="success" className="text-sm rounded-md">
              {exportSuccess}
            </InlineAlert>
          )}
          {exportError && (
            <InlineAlert variant="error" className="text-sm rounded-md">
              {exportError}
            </InlineAlert>
          )}

          {deletionTicketId && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-state-warning/50 bg-muted p-4 text-sm text-fg-primary"
            >
              <CheckCircle2 className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Fallback cleanup ticket logged</p>
                <p className="text-fg-secondary">
                  Reference ID:{' '}
                  <span className="font-mono font-semibold text-primary-600 dark:text-primary-400">
                    {deletionTicketId}
                  </span>
                </p>
              </div>
            </div>
          )}

          {deletionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-state-error/50 bg-muted p-4 text-sm text-state-error"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{deletionError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleExportMyData()}
              disabled={isExportingData}
              className="min-h-[44px] flex items-center gap-2 cursor-pointer"
            >
              <Download className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              {isExportingData ? 'Preparing Data Export…' : 'Export My Data'}
            </Button>

            <Link
              to="/support"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-surface-300 bg-surface-100 px-4 py-2 text-sm font-medium text-surface-900 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <HelpCircle className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Help &amp; Support
            </Link>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteDialogError('');
                setDeleteReauthPassword('');
                setIsDeleteDialogOpen(true);
              }}
              disabled={isSubmittingDeletion}
              className="min-h-[44px] flex items-center gap-2 border-state-error/50 text-state-error hover:bg-state-error/10 cursor-pointer"
            >
              <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Delete Account
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={isDeleteDialogOpen}
        onOpenChange={(open) => {
          if (!open && isSubmittingDeletion) return;
          setIsDeleteDialogOpen(open);
          if (!open) {
            setDeleteReauthPassword('');
            setDeleteDialogError('');
            setPreflightStatus('idle');
            setPreflightBlockers([]);
            setPreflightError('');
          }
        }}
      >
        <DialogContent className="bg-elevated border-border-default text-fg-primary">
          <form onSubmit={handleConfirmAccountDeletion} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="text-fg-primary">Delete account permanently?</DialogTitle>
              <DialogDescription className="text-fg-secondary">
                This permanently removes your sign-in credentials, profile, map preferences, saved projects, bookmarks, watchlists, and uploaded files. This action cannot be undone.
              </DialogDescription>
            </DialogHeader>

            {preflightStatus === 'loading' && (
              <div
                role="status"
                className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary"
              >
                Checking active billing and workspace admin status…
              </div>
            )}

            {preflightStatus === 'error' && preflightError && (
              <InlineAlert variant="error" className="text-xs rounded-md">
                <div className="space-y-2">
                  <p>{preflightError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPreflightReloadNonce((n) => n + 1)}
                    className="min-h-[36px]"
                  >
                    Retry Check
                  </Button>
                </div>
              </InlineAlert>
            )}

            {hasDeletionBlockers && (
              <div className="space-y-2.5" data-testid="account-deletion-blockers">
                {preflightBlockers.map((blocker) => (
                  <InlineAlert
                    key={blocker.code}
                    variant="warning"
                    title={blocker.title}
                    className="text-xs rounded-md"
                  >
                    <div className="space-y-2.5 mt-1">
                      <p>{blocker.message}</p>
                      {blocker.planName && (
                        <p className="font-medium">
                          Active plan: {blocker.planName}
                        </p>
                      )}
                      <div>
                        <Link
                          to={blocker.remediationPath}
                          onClick={() => setIsDeleteDialogOpen(false)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-state-warning-border bg-surface-50 px-3 py-2 text-xs font-medium text-fg-primary hover:bg-surface-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <span>{blocker.remediationLabel}</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </InlineAlert>
                ))}
              </div>
            )}

            {deleteDialogError && (
              <InlineAlert variant="error" className="text-xs rounded-md">
                {deleteDialogError}
              </InlineAlert>
            )}

            {preflightStatus === 'ready' && !hasDeletionBlockers && (
              hasPasswordProvider ? (
                <div className="space-y-1.5">
                  <label htmlFor="delete-account-password" className="text-xs font-medium text-fg-primary">
                    Confirm your current password to continue
                  </label>
                  <Input
                    id="delete-account-password"
                    name="deleteAccountPassword"
                    type="password"
                    autoComplete="current-password"
                    value={deleteReauthPassword}
                    onChange={(e) => setDeleteReauthPassword(e.target.value)}
                    disabled={isSubmittingDeletion}
                    required
                  />
                </div>
              ) : (
                <p className="text-xs text-fg-secondary rounded-lg bg-muted border border-border-default p-3">
                  You will be asked to verify your sign-in with Google before your account is permanently deleted.
                </p>
              )
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmittingDeletion}
                onClick={() => setIsDeleteDialogOpen(false)}
                className="min-h-[44px]"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={isDeletionSubmitDisabled}
                className="min-h-[44px]"
              >
                {isSubmittingDeletion ? 'Deleting Account…' : 'Delete Account Permanently'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <div className="flex justify-end pt-4 pb-12">
         <Button variant="destructive" onClick={logout} className="min-h-[44px] flex items-center gap-2">
            <LogOut className="h-4 w-4" />
            Sign Out
         </Button>
      </div>

    </div>
  );
};
