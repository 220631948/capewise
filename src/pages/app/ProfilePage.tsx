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
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/Badge';
import { updateProfile } from 'firebase/auth';
import { useProfile } from '@/contexts/useProfile';
import { useLayerPreferences, type LayerPreferences } from '@/contexts/useLayerPreferences';
import { doc, serverTimestamp } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import { storage, db } from '@/lib/firebase';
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
  ShieldOff,
} from 'lucide-react';
import { downloadBlob } from '@/utils/blobDownload';
import { setAnalyticsConsent } from '@/services/analytics/ga4AnalyticsHelper';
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
}

export const ProfilePage = ({ layerPreferencesOverride }: ProfilePageProps = {}) => {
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

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isSubmittingDeletion, setIsSubmittingDeletion] = useState(false);
  const [deletionActionId, setDeletionActionId] = useState<string | null>(null);
  const [deletionError, setDeletionError] = useState('');

  const [isExportingData, setIsExportingData] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');

  const [processingObjected, setProcessingObjected] = useState<boolean>(
    Boolean((profile as { processingObjection?: boolean } | null)?.processingObjection),
  );
  const [isUpdatingObjection, setIsUpdatingObjection] = useState(false);
  const [objectionStatus, setObjectionStatus] = useState('');
  const [objectionError, setObjectionError] = useState('');

  useEffect(() => {
    let active = true;
    const loadObjectionState = async () => {
      if (!user || typeof user.getIdToken !== 'function') return;
      try {
        const token = await user.getIdToken();
        if (!token || !active) return;
        const response = await fetch('/api/privacy/objection', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok || !active) return;
        const payload = await response.json().catch(() => null);
        if (active && payload && typeof payload.objected === 'boolean') {
          setProcessingObjected(payload.objected);
          if (payload.objected) {
            setAnalyticsConsent(false);
          }
        }
      } catch {
        // Non-blocking: preserve profile-derived or default objection state.
      }
    };
    void loadObjectionState();
    return () => {
      active = false;
    };
  }, [user]);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (user && typeof user.getIdToken === 'function') {
      const token = await user.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
    return headers;
  };

  const handleExportPersonalData = async () => {
    setIsExportingData(true);
    setExportError('');
    setExportStatus('');
    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/privacy/export', {
        method: 'GET',
        headers,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.error || 'Could not export your personal data.');
      }
      const rawJson = await response.text();
      const dateSlug = new Date().toISOString().slice(0, 10);
      const blob = new Blob([rawJson], { type: 'application/json;charset=utf-8' });
      downloadBlob(blob, `capewise-popia-s23-export-${dateSlug}.json`);
      setExportStatus('Your POPIA Section 23 personal data export has been downloaded.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Could not export your personal data.';
      setExportError(
        message === 'Failed to fetch'
          ? 'Could not reach the server. Check your connection and try again.'
          : message,
      );
    } finally {
      setIsExportingData(false);
    }
  };

  const handleToggleProcessingObjection = async (nextObjected: boolean) => {
    setIsUpdatingObjection(true);
    setObjectionError('');
    setObjectionStatus('');
    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/privacy/objection', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ objected: nextObjected }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Could not update processing objection preference.');
      }
      setProcessingObjected(nextObjected);
      if (nextObjected) {
        setAnalyticsConsent(false);
        setObjectionStatus('Processing objection recorded under POPIA Section 11(3). Optional analytics are disabled.');
      } else {
        setObjectionStatus('Processing objection withdrawn. Optional analytics remain off until explicitly enabled.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Could not update processing objection preference.';
      setObjectionError(
        message === 'Failed to fetch'
          ? 'Could not reach the server. Check your connection and try again.'
          : message,
      );
    } finally {
      setIsUpdatingObjection(false);
    }
  };

  const handleConfirmAccountDeletion = async () => {
    if (!user) {
      setDeletionError('You must be signed in to delete your account.');
      setIsDeleteDialogOpen(false);
      return;
    }

    setIsSubmittingDeletion(true);
    setDeletionError('');

    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/account', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ confirm: true }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (payload?.code === 'REAUTHENTICATION_REQUIRED') {
          throw new Error(
            payload.error ||
              'Recent authentication is required to delete your account. Please sign out, sign back in, and retry.',
          );
        }
        throw new Error(payload?.error || 'Could not complete account deletion.');
      }

      setDeletionActionId(String(payload.actionId || 'completed'));
      setIsDeleteDialogOpen(false);
      await logout();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Could not complete account deletion.';
      setDeletionError(
        message === 'Failed to fetch'
          ? 'Could not reach the server. Check your connection and try again.'
          : message,
      );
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
    } catch (err: any) {
       console.error(err);
       setError('Failed to upload avatar: ' + err.message);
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
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to update profile.');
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
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to update map preferences.');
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
                <img src={user.photoURL} alt={user.displayName || 'Avatar'} className="h-20 w-20 rounded-full object-cover border-4 border-white shadow-sm transition-opacity group-hover:opacity-80" />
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
                     <Button variant="ghost" size="icon" aria-label="Edit display name" className="h-6 w-6 rounded-full text-surface-400 hover:text-surface-900" onClick={() => setIsEditing(true)}>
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
                <Badge variant={user?.emailVerified ? 'success' : 'secondary'}>
                   {user?.emailVerified ? 'Email Verified' : 'Unverified'}
                </Badge>
                {profile?.role && (
                  <Badge variant="outline" className="bg-primary-50 text-primary-700 border-primary-200 text-xs font-semibold">
                    {formatRoleLabel(profile.role)}
                  </Badge>
                )}
                {(profile?.tenantName || profile?.tenantId) && (
                  <Badge variant="outline" className="bg-state-warning-bg text-state-warning border-state-warning-border text-xs font-semibold">
                    {formatWorkspaceLabel({ tenantName: profile.tenantName, tenantId: profile.tenantId })}
                  </Badge>
                )}
              </div>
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
                     className="bg-surface-900 text-white hover:bg-surface-800"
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
              <div className="p-2 rounded-full bg-primary-50 text-primary-700 shrink-0">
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
                    ? 'border-primary-500 bg-primary-50/70 text-primary-900 ring-2 ring-primary-500/20 font-bold' 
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
            Privacy Rights &amp; Account Deletion (POPIA)
          </CardTitle>
          <CardDescription className="text-surface-600">
            Exercise your POPIA Section 23 access rights, object to optional processing under Section 11(3), or permanently delete your account.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <p className="text-sm text-surface-700 leading-relaxed">
            Self-service account deletion permanently removes your authentication account, stored map preferences, saved projects, bookmarks, relational records, and uploaded datasets. See{' '}
            <Link
              to="/privacy"
              className="text-primary-600 dark:text-primary-400 hover:underline underline-offset-4 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
            >
              Privacy &amp; Your Data
            </Link>{' '}
            for full details and retention schedules.
          </p>

          {/* POPIA Section 11(3) Processing Objection */}
          <div className="rounded-lg border border-surface-200 bg-surface-100/70 p-4 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <label
                  htmlFor="popia-processing-objection"
                  className="flex items-center gap-2 text-sm font-semibold text-surface-900 cursor-pointer"
                >
                  <ShieldOff className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  Object to optional processing (POPIA Section 11(3))
                </label>
                <p className="text-xs text-surface-600 leading-relaxed">
                  Disables optional analytics and profiling telemetry and records a compliance audit entry.
                </p>
              </div>
              <Checkbox
                id="popia-processing-objection"
                aria-label="Object to optional processing (POPIA Section 11(3))"
                checked={processingObjected}
                disabled={isUpdatingObjection}
                onCheckedChange={(checked) => {
                  void handleToggleProcessingObjection(checked === true);
                }}
              />
            </div>

            {objectionStatus && (
              <p role="status" className="text-xs text-state-success font-medium">
                {objectionStatus}
              </p>
            )}
            {objectionError && (
              <p role="alert" className="text-xs text-state-error font-medium">
                {objectionError}
              </p>
            )}
          </div>

          {exportStatus && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-state-success/40 bg-surface-100 p-4 text-sm text-surface-900"
            >
              <CheckCircle2 className="h-5 w-5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              <span>{exportStatus}</span>
            </div>
          )}

          {exportError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-state-error/50 bg-surface-100 p-4 text-sm text-state-error"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{exportError}</span>
            </div>
          )}

          {deletionActionId && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-state-success/40 bg-surface-100 p-4 text-sm text-surface-900"
            >
              <CheckCircle2 className="h-5 w-5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Account deleted</p>
                <p className="text-surface-700">
                  Confirmation ID:{' '}
                  <span className="font-mono font-semibold text-primary-600 dark:text-primary-400">
                    {deletionActionId}
                  </span>
                </p>
              </div>
            </div>
          )}

          {deletionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-state-error/50 bg-surface-100 p-4 text-sm text-state-error"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{deletionError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={handleExportPersonalData}
              disabled={isExportingData}
              className="min-h-[44px] flex items-center gap-2 cursor-pointer"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              {isExportingData ? 'Preparing Export...' : 'Download My Data (POPIA s23)'}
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
              onClick={() => setIsDeleteDialogOpen(true)}
              disabled={isSubmittingDeletion}
              className="min-h-[44px] flex items-center gap-2 border-state-error/50 text-state-error hover:bg-state-error/10 cursor-pointer"
            >
              <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {isSubmittingDeletion ? 'Deleting Account...' : 'Delete My Account'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={isDeleteDialogOpen}
        onOpenChange={setIsDeleteDialogOpen}
        title="Permanently delete your account?"
        description="This immediately and permanently deletes your authentication account, stored map preferences, saved projects, bookmarks, relational records, and uploaded datasets. This action cannot be undone."
        confirmText="Delete my account"
        cancelText="Cancel"
        variant="destructive"
        isLoading={isSubmittingDeletion}
        onConfirm={handleConfirmAccountDeletion}
      />

      <div className="flex justify-end pt-4 pb-12">
         <Button variant="destructive" onClick={logout} className="min-h-[44px] flex items-center gap-2">
            <LogOut className="h-4 w-4" />
            Sign Out
         </Button>
      </div>

    </div>
  );
};
