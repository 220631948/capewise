/**
 * ============================================================
 * FILE: src/pages/app/ProfilePage.tsx
 * PURPOSE:
 *   User profile management page. Edits Firebase Auth identity (display name,
 *   avatar photo), updates the users Firestore document, and manages default
 *   map preferences, preferred layers, notification settings, and theme.
 *
 * RESPONSIBILITIES:
 *   - Edit and persist display name and avatar (Firebase Auth + Storage upload)
 *   - Update users Firestore doc with serverTimestamp
 *   - Manage default map center/zoom and preferred layers
 *   - Toggle notification preferences and app theme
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
 *   - layer/notification/theme preference editors
 *
 * DEPENDENCIES:
 *   - firebase/auth (updateProfile), firebase/storage (ref, uploadBytes, getDownloadURL)
 *   - @/lib/firebase (db, storage), @/lib/safeFirestore (updateDoc)
 *   - @/contexts/AuthContext, useProfile, useLayerPreferences, ThemeContext
 *   - @/hooks/useSourceCatalog (VERIFIED_SOURCES)
 *   - @/components/ui (Card, Button, Input, Badge)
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
 *
 * AI AGENT NOTES:
 *   - Firestore writes use safeFirestore wrapper for updateDoc
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/Badge';
import { updateProfile } from 'firebase/auth';
import { useProfile } from '@/contexts/useProfile';
import { useLayerPreferences } from '@/contexts/useLayerPreferences';
import { doc, serverTimestamp } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import { storage, db } from '@/lib/firebase';
import {
  Edit2,
  Map,
  Layers,
  Bell,
  LogOut,
  Moon,
  Sun,
  Monitor,
  HelpCircle,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Mail,
  Clock,
} from 'lucide-react';
import {
  getSupportCategoryLabel,
  getSupportStatusLabel,
  type SupportTicketSummary,
} from '@/lib/supportTickets';
import { VERIFIED_SOURCES } from '@/hooks/useSourceCatalog';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { useTheme } from '@/contexts/ThemeContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { formatRoleLabel, formatWorkspaceLabel } from '@/utils/displayCopy';

export const ProfilePage = () => {
  useRouteMeta({ title: 'Profile & Settings — CapeWise GIS' });
  const { user, logout } = useAuth();
  const { profile, updateProfile: updateFirestoreProfile } = useProfile();
  const { preferences: layerPrefs, updatePreferences: updateLayerPrefs } = useLayerPreferences();
  const { theme, setTheme } = useTheme();
  
  const [isEditing, setIsEditing] = useState(false);
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  
  const [isEditingPrefs, setIsEditingPrefs] = useState(false);
  const [defaultLat, setDefaultLat] = useState(profile?.defaultMapCenter?.lat.toString() || '-33.9249');
  const [defaultLng, setDefaultLng] = useState(profile?.defaultMapCenter?.lng.toString() || '18.4241');
  const [defaultZoom, setDefaultZoom] = useState(profile?.defaultZoom?.toString() || '12');
  const [preferredLayers, setPreferredLayers] = useState<string[]>(layerPrefs?.defaultViews || profile?.preferredLayers || []);

  const [isEditingNotif, setIsEditingNotif] = useState(false);
  const [emailAlerts, setEmailAlerts] = useState(profile?.notificationPreferences?.emailAlerts ?? true);
  const [productUpdates, setProductUpdates] = useState(profile?.notificationPreferences?.productUpdates ?? false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isSubmittingDeletion, setIsSubmittingDeletion] = useState(false);
  const [deletionTicketId, setDeletionTicketId] = useState<string | null>(null);
  const [deletionReceiptSent, setDeletionReceiptSent] = useState<boolean | null>(null);
  const [deletionError, setDeletionError] = useState('');
  const [supportTickets, setSupportTickets] = useState<SupportTicketSummary[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketsError, setTicketsError] = useState('');

  useEffect(() => {
    if (!user || typeof user.getIdToken !== 'function') {
      setSupportTickets([]);
      setTicketsLoading(false);
      setTicketsError('');
      return;
    }

    let cancelled = false;
    setTicketsLoading(true);
    setTicketsError('');

    const loadSupportTickets = async () => {
      try {
        const token = await user.getIdToken();
        if (!token || cancelled) {
          if (!cancelled) setTicketsLoading(false);
          return;
        }
        const response = await fetch('/api/support/tickets', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        const payload = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) {
          throw new Error(payload?.error || 'Could not load recent support requests.');
        }
        setSupportTickets(Array.isArray(payload?.tickets) ? payload.tickets : []);
      } catch (err: any) {
        if (!cancelled) {
          setTicketsError(
            err?.message === 'Failed to fetch'
              ? 'Could not reach the server to load your support requests.'
              : err?.message || 'Could not load recent support requests.',
          );
        }
      } finally {
        if (!cancelled) {
          setTicketsLoading(false);
        }
      }
    };

    void loadSupportTickets();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const latestDeletionTicket =
    supportTickets.find((ticket) => ticket.category === 'account_deletion') ?? null;
  const activeDeletionTicketId = deletionTicketId || latestDeletionTicket?.referenceId || null;
  const activeDeletionStatus = latestDeletionTicket
    ? getSupportStatusLabel(latestDeletionTicket.status)
    : 'Open';
  const activeDeletionReceiptSent =
    deletionTicketId !== null
      ? deletionReceiptSent
      : latestDeletionTicket
        ? latestDeletionTicket.receiptSent
        : null;

  const handleConfirmAccountDeletion = async () => {
    const accountEmail = user?.email?.trim();
    if (!accountEmail) {
      setDeletionError('Your account does not have an email address on file. Use the support page instead.');
      setIsDeleteDialogOpen(false);
      return;
    }

    setIsSubmittingDeletion(true);
    setDeletionError('');

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (user && typeof user.getIdToken === 'function') {
        try {
          const token = await user.getIdToken();
          if (token) {
            headers.Authorization = `Bearer ${token}`;
          }
        } catch {
          // Continue with email-identified ticket if token refresh fails.
        }
      }

      const response = await fetch('/api/support/tickets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: accountEmail,
          category: 'account_deletion',
          message: 'Account deletion request submitted from profile settings.',
          source: 'profile_settings',
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Could not submit account deletion request.');
      }

      const newRefId = String(payload.referenceId || payload.id || '');
      const didSendReceipt = Boolean(payload.receiptSent);
      setDeletionTicketId(newRefId);
      setDeletionReceiptSent(didSendReceipt);
      if (newRefId) {
        const createdTicket: SupportTicketSummary = {
          id: newRefId,
          referenceId: newRefId,
          category: 'account_deletion',
          status: 'open',
          erfNumber: null,
          suburb: null,
          source: 'profile_settings',
          receiptSent: didSendReceipt,
          createdAt: new Date().toISOString(),
        };
        setSupportTickets((prev) => [createdTicket, ...prev.filter((item) => item.id !== newRefId)]);
      }
      setIsDeleteDialogOpen(false);
    } catch (err: any) {
      setDeletionError(
        err?.message === 'Failed to fetch'
          ? 'Could not reach the server. Check your connection and try again.'
          : err?.message || 'Could not submit account deletion request.',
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
    if (profile && !isEditingPrefs && !isEditingNotif) {
      setDefaultLat(profile.defaultMapCenter?.lat.toString() || '-33.9249');
      setDefaultLng(profile.defaultMapCenter?.lng.toString() || '18.4241');
      setDefaultZoom(profile.defaultZoom?.toString() || '12');
      
      setEmailAlerts(profile.notificationPreferences?.emailAlerts ?? true);
      setProductUpdates(profile.notificationPreferences?.productUpdates ?? false);
    }
  }, [profile, isEditingPrefs, isEditingNotif]);

  useEffect(() => {
    if ((layerPrefs || profile) && !isEditingPrefs) {
      setPreferredLayers(layerPrefs?.defaultViews || profile?.preferredLayers || []);
    }
  }, [layerPrefs, profile, isEditingPrefs]);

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
    
    setIsSaving(true);
    setError('');
    setSuccess('');

    try {
      await updateFirestoreProfile({
        defaultMapCenter: {
          lat: parseFloat(defaultLat) || -33.9249,
          lng: parseFloat(defaultLng) || 18.4241
        },
        defaultZoom: parseInt(defaultZoom, 10) || 12,
        preferredLayers // legacy
      });
      
      await updateLayerPrefs({
        defaultViews: preferredLayers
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

  const handleSaveNotifs = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;
    
    setIsSaving(true);
    setError('');
    setSuccess('');

    try {
      await updateFirestoreProfile({
        notificationPreferences: {
           emailAlerts,
           productUpdates
        }
      });
      
      setSuccess('Notification preferences updated successfully.');
      setIsEditingNotif(false);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to update notification preferences.');
    } finally {
      setIsSaving(false);
    }
  };

  const toggleLayerPreference = (layerId: string) => {
    setPreferredLayers(prev => 
      prev.includes(layerId) 
        ? prev.filter(l => l !== layerId)
        : [...prev, layerId]
    );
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
                    <p className="text-surface-900 font-medium">{profile?.defaultZoom || 12}</p>
                  </div>
               </div>

               <div>
                 <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600 mb-2 flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5" /> Preferred Layers On Startup
                 </h3>
                 {profile?.preferredLayers && profile.preferredLayers.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                       {profile.preferredLayers.map(layer => (
                          <span key={layer} className="px-2.5 py-1 bg-surface-100 text-surface-700 text-xs rounded-md font-medium border border-surface-200">
                             {layer}
                          </span>
                       ))}
                    </div>
                 ) : (
                    <p className="text-sm text-surface-600 italic">No preferred layers selected. Map will load empty context.</p>
                 )}
               </div>
             </div>
          ) : (
             <form onSubmit={handleSavePrefs} className="space-y-6">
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
                      <label htmlFor="profile-map-zoom" className="text-xs font-medium text-surface-700">Zoom Level (1-20)</label>
                      <Input 
                        id="profile-map-zoom"
                        name="profileMapZoom"
                        type="number" 
                        min="1" 
                        max="20" 
                        value={defaultZoom} 
                        onChange={e => setDefaultZoom(e.target.value)} 
                        aria-label="Default Zoom Level"
                        disabled={isSaving} 
                        required 
                      />
                   </div>
                </div>

                <div className="space-y-3">
                   <label className="text-xs font-medium text-surface-700">Preferred Layers On Startup</label>
                   <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-surface-50 rounded-xl border border-surface-200">
                      {VERIFIED_SOURCES.map(source => (
                         <label key={source.sourceId} className="flex items-center gap-3 cursor-pointer">
                            <input 
                               id={`layer-pref-${source.sourceId}`}
                               name={`layerPref_${source.sourceId}`}
                               type="checkbox" 
                               checked={preferredLayers.includes(source.sourceId)} 
                               onChange={() => toggleLayerPreference(source.sourceId)}
                               aria-label={source.name}
                               className="rounded border-surface-300 text-state-error focus:ring-state-error"
                               disabled={isSaving}
                            />
                            <span className="text-sm font-medium text-surface-900">{source.name}</span>
                         </label>
                      ))}
                   </div>
                </div>

                <div className="flex gap-2 justify-end pt-4 border-t border-surface-100">
                   <Button type="button" variant="outline" onClick={() => setIsEditingPrefs(false)} disabled={isSaving}>Cancel</Button>
                   <Button type="submit" disabled={isSaving} className="bg-surface-900 text-white hover:bg-surface-800">
                      {isSaving ? 'Saving...' : 'Save Preferences'}
                   </Button>
                </div>
             </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4 border-b border-surface-100">
          <div>
            <CardTitle>Notifications</CardTitle>
            <CardDescription className="mt-1 text-surface-600">Manage what alerts you receive.</CardDescription>
          </div>
          {!isEditingNotif && (
             <Button variant="outline" size="sm" onClick={() => setIsEditingNotif(true)}>
                <Edit2 className="h-3 w-3 mr-2" /> Edit
             </Button>
          )}
        </CardHeader>
        <CardContent className="pt-6">
           {!isEditingNotif ? (
              <div className="space-y-4">
                 <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-full ${profile?.notificationPreferences?.emailAlerts ?? true ? 'bg-state-success-bg text-state-success' : 'bg-surface-100 text-surface-400'}`}>
                       <Bell className="h-4 w-4" />
                    </div>
                    <div>
                       <p className="text-sm font-medium text-surface-900">Email Alerts</p>
                       <p className="text-xs text-surface-600">{(profile?.notificationPreferences?.emailAlerts ?? true) ? 'Enabled' : 'Disabled'}</p>
                    </div>
                 </div>
                 <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-full ${profile?.notificationPreferences?.productUpdates ?? false ? 'bg-primary-100 text-primary-700' : 'bg-surface-100 text-surface-400'}`}>
                       <Bell className="h-4 w-4" />
                    </div>
                    <div>
                       <p className="text-sm font-medium text-surface-900">Product Updates</p>
                       <p className="text-xs text-surface-600">{(profile?.notificationPreferences?.productUpdates ?? false) ? 'Enabled' : 'Disabled'}</p>
                    </div>
                 </div>
              </div>
           ) : (
              <form onSubmit={handleSaveNotifs} className="space-y-4">
                 <label htmlFor="notif-email-alerts" className="flex items-center justify-between p-4 bg-surface-50 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-100 transition-colors">
                    <div>
                       <p className="text-sm font-medium text-surface-900">Important Email Alerts</p>
                       <p className="text-xs text-surface-600">Project sharing, mentions, and system alerts.</p>
                    </div>
                    <input 
                      id="notif-email-alerts"
                      name="notifEmailAlerts"
                      type="checkbox" 
                      className="rounded text-primary-600 focus:ring-primary-500 w-5 h-5 border-surface-300"
                      checked={emailAlerts}
                      onChange={e => setEmailAlerts(e.target.checked)}
                      aria-label="Important Email Alerts"
                      disabled={isSaving}
                    />
                 </label>
                 
                 <label htmlFor="notif-product-updates" className="flex items-center justify-between p-4 bg-surface-50 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-100 transition-colors">
                    <div>
                       <p className="text-sm font-medium text-surface-900">Product Updates</p>
                       <p className="text-xs text-surface-500">News about new data sources and features.</p>
                    </div>
                    <input 
                      id="notif-product-updates"
                      name="notifProductUpdates"
                      type="checkbox" 
                      className="rounded text-primary-600 focus:ring-primary-500 w-5 h-5 border-surface-300"
                      checked={productUpdates}
                      onChange={e => setProductUpdates(e.target.checked)}
                      aria-label="Product Updates"
                      disabled={isSaving}
                    />
                 </label>

                 <div className="flex gap-2 justify-end pt-4 border-t border-surface-100">
                    <Button type="button" variant="outline" onClick={() => setIsEditingNotif(false)} disabled={isSaving}>Cancel</Button>
                    <Button type="submit" disabled={isSaving} className="bg-surface-900 text-white hover:bg-surface-800">
                       {isSaving ? 'Saving...' : 'Save Preferences'}
                    </Button>
                 </div>
              </form>
           )}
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
            Support &amp; Data Requests
          </CardTitle>
          <CardDescription className="text-surface-600">
            Contact CapeWise support, report parcel data issues, or submit a POPIA, PAIA, or account deletion request.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-surface-700 leading-relaxed">
            Account deletion removes your account profile, stored map preferences, saved projects, bookmarks, and uploaded datasets. See{' '}
            <Link
              to="/privacy"
              className="text-primary-600 dark:text-primary-400 hover:underline underline-offset-4 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
            >
              Privacy &amp; Your Data
            </Link>{' '}
            for full details.
          </p>

          {activeDeletionTicketId && (
            <div
              role="status"
              data-testid="profile-deletion-banner"
              className="flex items-start gap-2.5 rounded-lg border border-state-success/40 bg-surface-100 p-4 text-sm text-surface-900"
            >
              <CheckCircle2 className="h-5 w-5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">Account deletion request recorded</p>
                  <Badge variant="outline" className="text-xs">
                    {activeDeletionStatus}
                  </Badge>
                </div>
                <p className="text-surface-700">
                  Reference ID:{' '}
                  <span className="font-mono font-semibold text-primary-600 dark:text-primary-400 break-all">
                    {activeDeletionTicketId}
                  </span>
                </p>
                {activeDeletionReceiptSent !== null && (
                  <p className="text-xs text-surface-600 flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {activeDeletionReceiptSent
                      ? 'Confirmation email sent to your account email address.'
                      : 'Request queued; save your reference ID for your records.'}
                  </p>
                )}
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

          {ticketsLoading ? (
            <p className="text-xs text-surface-600">Loading recent support requests…</p>
          ) : ticketsError ? (
            <p role="alert" className="text-xs text-state-error">
              {ticketsError}
            </p>
          ) : supportTickets.length > 0 ? (
            <div className="space-y-2 pt-1">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                Recent support &amp; data requests
              </h4>
              <ul className="space-y-2" data-testid="profile-support-history">
                {supportTickets.slice(0, 5).map((ticket) => {
                  const formattedDate = ticket.createdAt
                    ? new Date(ticket.createdAt).toLocaleDateString('en-ZA', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })
                    : null;
                  return (
                    <li
                      key={ticket.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-surface-200 bg-surface-100 px-3 py-2.5 text-xs text-surface-800"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-primary-600 dark:text-primary-400 break-all">
                            {ticket.referenceId}
                          </span>
                          <span className="font-medium text-surface-900">
                            {getSupportCategoryLabel(ticket.category)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-surface-600">
                          {formattedDate && (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              {formattedDate}
                            </span>
                          )}
                          <span>{ticket.receiptSent ? 'Email receipt sent' : 'Queued'}</span>
                        </div>
                      </div>
                      <Badge variant="outline" className="text-xs shrink-0">
                        {getSupportStatusLabel(ticket.status)}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-1">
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
              Request Account Deletion
            </Button>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={isDeleteDialogOpen}
        onOpenChange={setIsDeleteDialogOpen}
        title="Request account deletion?"
        description="This submits an account deletion request for your signed-in email address to remove your account profile, stored map preferences, saved projects, bookmarks, and uploaded datasets."
        confirmText="Submit deletion request"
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
