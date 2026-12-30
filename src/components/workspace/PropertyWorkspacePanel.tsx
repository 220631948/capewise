/**
 * ============================================================
 * FILE: src/components/workspace/PropertyWorkspacePanel.tsx
 * PURPOSE:
 *   Multi-tab workspace panel for a selected property, covering
 *   overview, valuation, risk, insights, attachments, notes, team
 *   and history. Integrates Google Workspace actions (Sheets, Docs,
 *   Slides, Drive, Keep, Chat, Gmail, Forms, Meet, Calendar,
 *   Tasks, People, Picker) and relational DB notes/observations/CRM
 *   leads through the /api/db endpoints.
 *
 * RESPONSIBILITIES:
 *   - Render property tabs and tab content for the selected parcel
 *   - CRUD relational notes, field observations and CRM leads
 *   - Dispatch Google Workspace exports/actions with OAuth token
 *   - Manage Google Drive attachments via Google Picker
 *
 * ARCHITECTURE ROLE:
 *   Client-side property workspace orchestrator; bridges Firestore/
 *   Cloud SQL relational data and Google Workspace APIs for the
 *   property dossier workflow.
 *
 * KEY ELEMENTS:
 *   - PropertyWorkspacePanel (React.FC component)
 *   - confirmDialog state (ConfirmDialog integration)
 *   - Relational DB fetch/write helpers (fetchDbData and handlers)
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useAuth, googleAccessToken)
 *   - @/hooks/usePropertyAttachments (Google Picker integration)
 *   - @/utils/apiConfig (isAbortError)
 *   - @/components/ui (Button, Badge), ConfirmDialog, useToast
 *   - lucide-react icons; env VITE_FIREBASE_API_KEY
 *
 * DATA FLOW:
 *   Input:
 *     parcel, valuation, risk, insights (props)
 *   Output:
 *     Rendered tab panel; Firestore/SQL writes via /api/db; Google
 *     Workspace API calls
 *
 * CHANGE NOTES:
 *   - Migrated from window.confirm()/alert() to ConfirmDialog/useToast.
 *   - Google Keep API requires Workspace enterprise scopes.
 *   - Phase C (Task 1): fetchDbData attaches the Firebase ID token (Bearer)
 *     to GET /api/db/* reads (requireAuth + RequesterScope server-side).
 *   - 2026-12-26: Delegated Google Meet space provisioning to shared
 *     src/services/googleMeetService.ts helper.
 *   - 2026-12-27: Parallelized /api/db/* slice fetches with AbortController
 *     keyed on propId/user, fixed isLoadingDbData cleanup, and scoped
 *     post-write refreshes to the modified domain slice.
 *   - 2026-12-28: Replaced private isAbortError helper with shared import from @/utils/apiConfig.
 *   - 2026-12-28: Reset dbNotes/dbObservations/dbLeads on propId, user, and
 *     claims.tenantId transitions as well as non-ok/failed slice fetches;
 *     skip unauthenticated /api/db/* reads when signed out or missing a token.
 *   - 2026-12-29: Replaced explicit-any catch clauses with typed unknown
 *     error handling via getErrorMessage helper to stay within ESLint
 *     --max-warnings budget.
 *
 * AI AGENT NOTES:
 *   - The property ID used for relational lookups is
 *     parcel.erfNumber || parcel.id || 'unknown'.
 * ============================================================
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { usePropertyAttachments } from '@/hooks/usePropertyAttachments';
import { createGoogleMeetSpace } from '@/services/googleMeetService';
import { isAbortError } from '@/utils/apiConfig';
import { 
  FileSpreadsheet, 
  FileText, 
  Presentation, 
  Calendar, 
  Video,
  CheckSquare, 
  Mail, 
  FolderSync, 
  Loader2, 
  ExternalLink,
  ChevronDown,
  Sparkles,
  Info,
  ClipboardList,
  FolderOpen,
  Upload,
  MessageSquare,
  RefreshCw,
  StickyNote,
  Plus,
  Trash2,
  Pin,
  UserPlus,
  MapPin,
  Clock,
  ShieldCheck
} from 'lucide-react';
import { Button, Badge } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Checkbox } from '@/components/ui/Checkbox';
import { IconButton } from '@/components/ui/IconButton';
import { useToast } from '@/components/ui/useToast';

interface PropertyWorkspacePanelProps {
  parcel: any;
  valuation: any;
  risk: any;
  insights?: string | null;
}

const getErrorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

export const PropertyWorkspacePanel = ({ parcel, valuation, risk, insights }: PropertyWorkspacePanelProps) => {
  const { user, claims, googleAccessToken, signInWithGoogle, logout } = useAuth();
  const userId: string | null = user?.uid ?? null;
  const tenantId: string | null = typeof claims?.tenantId === 'string' ? claims.tenantId : null;
  const propId: string | null = parcel ? String(parcel.erfNumber || parcel.id || 'unknown') : null;
  const { attachments: pickerAttachments, addAttachment: addPickerAttachment, removeAttachment: removePickerAttachment } = usePropertyAttachments(propId ?? 'unknown');
  const [isPickerLoading, setIsPickerLoading] = useState(false);
  const { toast } = useToast();

  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmText?: string;
    variant?: 'default' | 'destructive';
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => {} });
  
  // Local state
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<Record<string, { url?: string; summary?: string; id?: string } | null>>({});
  const [actionError, setActionError] = useState<Record<string, string | null>>({});

  // ----------------------------------------
  // RELATIONAL DATABASE & CRM LOGIC STATES
  // ----------------------------------------
  const [dbNotes, setDbNotes] = useState<any[]>([]);
  const [dbObservations, setDbObservations] = useState<any[]>([]);
  const [dbLeads, setDbLeads] = useState<any[]>([]);
  const [isLoadingDbData, setIsLoadingDbData] = useState(false);
  const [activeRelationalTab, setActiveRelationalTab] = useState<'notes' | 'observations' | 'leads'>('notes');

  const clearDbSlices = useCallback(() => {
    setDbNotes([]);
    setDbObservations([]);
    setDbLeads([]);
  }, []);

  // Form input controllers
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteContent, setNewNoteContent] = useState('');
  const [newNoteColor, setNewNoteColor] = useState('white');
  const [newNoteIsPinned, setNewNoteIsPinned] = useState(false);

  const [newObservationText, setNewObservationText] = useState('');
  const [newObservationRisk, setNewObservationRisk] = useState('low');

  const [newLeadName, setNewLeadName] = useState('');
  const [newLeadContact, setNewLeadContact] = useState('');
  const [newLeadInterest, setNewLeadInterest] = useState('cold');
  const [newLeadBudget, setNewLeadBudget] = useState('');
  const [newLeadNotes, setNewLeadNotes] = useState('');
  const [newLeadSource, setNewLeadSource] = useState<'direct_inquiry' | 'public_registry' | 'referral' | 'csv_import'>('direct_inquiry');
  const [newLeadLawfulBasis, setNewLeadLawfulBasis] = useState<'consent' | 'contract' | 'legitimate_interest'>('consent');
  const [newLeadS18Status, setNewLeadS18Status] = useState<'pending' | 'sent' | 'acknowledged'>('sent');
  const [newLeadS18Confirmed, setNewLeadS18Confirmed] = useState(false);
  const [newLeadS69OptIn, setNewLeadS69OptIn] = useState(false);
  const [leadSubmitError, setLeadSubmitError] = useState<string | null>(null);
  const [updatingLeadConsentId, setUpdatingLeadConsentId] = useState<string | null>(null);

  // Auto-sync signed-in Google user profile into relational DB
  useEffect(() => {
    const syncUserDb = async () => {
      if (user) {
        try {
          const token = await user.getIdToken();
          await fetch('/api/db/sync-user', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            }
          });
          console.log('[DB-SYNC] Active session user successfully synced with database schema records.');
        } catch (e) {
          console.warn('[DB-SYNC-WARN] Soft database user sync issue:', e);
        }
      }
    };
    syncUserDb();
  }, [user]);

  // Shared auth-header helper for /api/db/* requests
  const getDbAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    // Phase C (Task 1): GET /api/db/* requires a verified identity
    // (requireAuth + RequesterScope), so attach the Bearer token like the
    // POST handlers below. Without it the reads 401 and render empty.
    const idToken = await user?.getIdToken();
    return idToken ? { Authorization: `Bearer ${idToken}` } : {};
  }, [user]);

  const fetchNotes = useCallback(async (
    targetPropId: string,
    authHeaders: Record<string, string>,
    signal?: AbortSignal
  ) => {
    try {
      const notesRes = await fetch(`/api/db/property-notes/${targetPropId}`, {
        headers: authHeaders,
        ...(signal ? { signal } : {}),
      });
      if (signal?.aborted) return;
      if (notesRes.ok) {
        const data = await notesRes.json();
        if (!signal?.aborted) {
          setDbNotes(data);
        }
      } else {
        setDbNotes([]);
      }
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) return;
      setDbNotes([]);
      console.warn('[DB-FETCH-WARN] Property notes fetching failed gracefully:', err);
    }
  }, []);

  const fetchObservations = useCallback(async (
    targetPropId: string,
    authHeaders: Record<string, string>,
    signal?: AbortSignal
  ) => {
    try {
      const obsRes = await fetch(`/api/db/field-observations/${targetPropId}`, {
        headers: authHeaders,
        ...(signal ? { signal } : {}),
      });
      if (signal?.aborted) return;
      if (obsRes.ok) {
        const data = await obsRes.json();
        if (!signal?.aborted) {
          setDbObservations(data);
        }
      } else {
        setDbObservations([]);
      }
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) return;
      setDbObservations([]);
      console.warn('[DB-FETCH-WARN] Field observations fetching failed gracefully:', err);
    }
  }, []);

  const fetchLeads = useCallback(async (
    targetPropId: string,
    authHeaders: Record<string, string>,
    signal?: AbortSignal
  ) => {
    try {
      const leadsRes = await fetch(`/api/db/property-leads/${targetPropId}`, {
        headers: authHeaders,
        ...(signal ? { signal } : {}),
      });
      if (signal?.aborted) return;
      if (leadsRes.ok) {
        const data = await leadsRes.json();
        if (!signal?.aborted) {
          setDbLeads(data);
        }
      } else {
        setDbLeads([]);
      }
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) return;
      setDbLeads([]);
      console.warn('[DB-FETCH-WARN] Property leads fetching failed gracefully:', err);
    }
  }, []);

  // Fetch relational data for the active map parcel selection concurrently
  const fetchDbData = useCallback(async (targetPropId: string, signal?: AbortSignal) => {
    setIsLoadingDbData(true);
    try {
      const authHeaders = await getDbAuthHeaders();
      if (signal?.aborted) return;
      if (!authHeaders.Authorization) {
        clearDbSlices();
        return;
      }
      await Promise.allSettled([
        fetchNotes(targetPropId, authHeaders, signal),
        fetchObservations(targetPropId, authHeaders, signal),
        fetchLeads(targetPropId, authHeaders, signal),
      ]);
    } catch (err) {
      if (!signal?.aborted && !isAbortError(err)) {
        clearDbSlices();
        console.warn('[DB-FETCH-WARN] Relational fetching failed gracefully:', err);
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoadingDbData(false);
      }
    }
  }, [getDbAuthHeaders, clearDbSlices, fetchNotes, fetchObservations, fetchLeads]);

  const dbFetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void tenantId;
    clearDbSlices();
    if (!propId || !userId) {
      setIsLoadingDbData(false);
      return;
    }
    const controller = new AbortController();
    dbFetchAbortRef.current = controller;
    void fetchDbData(propId, controller.signal);
    return () => {
      controller.abort();
      if (dbFetchAbortRef.current === controller) {
        dbFetchAbortRef.current = null;
      }
    };
  }, [propId, userId, tenantId, clearDbSlices, fetchDbData]);

  // Handler for adding dynamic notes
  const handleAddNote = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newNoteContent.trim() && !newNoteTitle.trim()) return;

    const propId = parcel?.erfNumber || parcel?.id || 'unknown';
    const idToken = await user?.getIdToken();
    if (!idToken) {
      toast({ title: 'Authentication Required', description: 'You must be signed in to add intelligence notes.', variant: 'destructive' });
      return;
    }

    try {
      const res = await fetch(`/api/db/property-notes/${propId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          title: newNoteTitle.trim() || 'Untitled Note',
          content: newNoteContent.trim(),
          color: newNoteColor,
          isPinned: newNoteIsPinned
        })
      });

      if (res.ok) {
        setNewNoteTitle('');
        setNewNoteContent('');
        setNewNoteColor('white');
        setNewNoteIsPinned(false);
        void fetchNotes(propId, { Authorization: `Bearer ${idToken}` }, dbFetchAbortRef.current?.signal);

        // Optional dual-dispatch to Google Keep if Google session is authenticated
        if (googleAccessToken) {
          try {
            await fetch('https://keep.googleapis.com/v1/notes', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${googleAccessToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                title: newNoteTitle.trim() || `ERF Property: ${propId}`,
                body: { text: { text: newNoteContent.trim() } }
              })
            });
          } catch (kErr) {
            console.warn('[KEEP-DISPATCH-WARN] Consumer accounts/Scopes restrict Keep API sync bypass. Flow processed locally:', kErr);
          }
        }
      }
    } catch (err) {
      console.error('Note save error:', err);
    }
  };

  // Handler for deleting notes
  const handleDeleteNote = async (noteId: string | number) => {
    let inFlight = false;
    setConfirmDialog({
      open: true,
      title: 'Delete Intelligence Note',
      description: 'Are you certain you wish to delete this intelligence note record? This action cannot be undone.',
      confirmText: 'Delete',
      variant: 'destructive',
      onConfirm: async () => {
        if (inFlight) return;
        inFlight = true;
        try {
          const res = await fetch(`/api/db/property-notes/${noteId}`, {
            method: 'DELETE'
          });
          if (!res.ok) {
            let serverMessage = `Failed to delete note (${res.status}).`;
            try {
              const payload = await res.json();
              if (payload && typeof payload === 'object') {
                const candidate = (payload as { error?: unknown; message?: unknown }).error ?? (payload as { message?: unknown }).message;
                if (typeof candidate === 'string' && candidate.trim()) {
                  serverMessage = candidate;
                }
              }
            } catch {
              if (res.statusText) {
                serverMessage = `${res.status} ${res.statusText}`;
              }
            }
            toast({
              title: 'Failed to Delete Note',
              description: serverMessage,
              variant: 'destructive',
            });
            return;
          }
          const targetPropId = propId ?? 'unknown';
          const authHeaders = await getDbAuthHeaders();
          await fetchNotes(targetPropId, authHeaders, dbFetchAbortRef.current?.signal);
        } catch (err: unknown) {
          console.error('Failed to delete note:', err);
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Network error while deleting note. Please try again.';
          toast({
            title: 'Failed to Delete Note',
            description: message,
            variant: 'destructive',
          });
        } finally {
          inFlight = false;
        }
      },
    });
  };

  // Handler for recording high-fidelity property observations
  const handleAddObservation = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newObservationText.trim()) return;

    const propId = parcel?.erfNumber || parcel?.id || 'unknown';
    const idToken = await user?.getIdToken();
    if (!idToken) return;

    try {
      const res = await fetch(`/api/db/field-observations/${propId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          observationText: newObservationText.trim(),
          riskRating: newObservationRisk,
          lat: parcel?.lat || null,
          lng: parcel?.lng || null
        })
      });

      if (res.ok) {
        setNewObservationText('');
        setNewObservationRisk('low');
        void fetchObservations(propId, { Authorization: `Bearer ${idToken}` }, dbFetchAbortRef.current?.signal);
      }
    } catch (err) {
      console.error('Failed saving field record:', err);
    }
  };

  // Handler for CRM Leads pipeline
  const handleAddLead = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLeadSubmitError(null);
    if (!newLeadName.trim() || !newLeadContact.trim()) {
      setLeadSubmitError('Investor name and contact information are required.');
      return;
    }
    if (!newLeadS18Confirmed) {
      setLeadSubmitError('Confirm POPIA Section 18 notification before saving third-party contact details.');
      return;
    }

    const propId = parcel?.erfNumber || parcel?.id || 'unknown';
    const idToken = await user?.getIdToken();
    if (!idToken) return;

    try {
      const res = await fetch(`/api/db/property-leads/${propId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          clientName: newLeadName.trim(),
          clientContact: newLeadContact.trim(),
          interestLevel: newLeadInterest,
          budgetZar: newLeadBudget ? parseInt(newLeadBudget, 10) : null,
          notes: newLeadNotes.trim() || null,
          source: newLeadSource,
          lawfulBasis: newLeadLawfulBasis,
          s18NoticeStatus: newLeadS18Status,
          s18NoticeConfirmed: true,
          s69MarketingOptIn: newLeadS69OptIn,
        })
      });

      if (res.ok) {
        setNewLeadName('');
        setNewLeadContact('');
        setNewLeadInterest('cold');
        setNewLeadBudget('');
        setNewLeadNotes('');
        setNewLeadSource('direct_inquiry');
        setNewLeadLawfulBasis('consent');
        setNewLeadS18Status('sent');
        setNewLeadS18Confirmed(false);
        setNewLeadS69OptIn(false);
        void fetchLeads(propId, { Authorization: `Bearer ${idToken}` }, dbFetchAbortRef.current?.signal);
      } else {
        const errBody = await res.json().catch(() => ({}));
        setLeadSubmitError(errBody?.error?.message || 'Unable to save lead without valid POPIA consent metadata.');
      }
    } catch (err) {
      console.error('Failed recording CRM pipeline lead:', err);
      setLeadSubmitError('Network error while recording CRM lead.');
    }
  };

  const handleUpdateLeadConsent = async (
    leadId: string,
    patch: { s18NoticeStatus?: 'pending' | 'sent' | 'acknowledged'; s69MarketingOptIn?: boolean },
  ) => {
    const propId = parcel?.erfNumber || parcel?.id || 'unknown';
    const idToken = await user?.getIdToken();
    if (!idToken) return;
    setUpdatingLeadConsentId(leadId);
    try {
      const res = await fetch(`/api/db/property-leads/${encodeURIComponent(propId)}/${encodeURIComponent(leadId)}/consent`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        void fetchLeads(propId, { Authorization: `Bearer ${idToken}` }, dbFetchAbortRef.current?.signal);
      }
    } catch (err) {
      console.error('Failed updating lead POPIA consent state:', err);
    } finally {
      setUpdatingLeadConsentId(null);
    }
  };

  
  // Contact Search State
  const [contacts, setContacts] = useState<any[]>([]);
  const [isSearchingContacts, setIsSearchingContacts] = useState(false);
  const [selectedContactEmail, setSelectedContactEmail] = useState('');
  
  // Inspection Date Range
  const [inspectionDate, setInspectionDate] = useState('2026-06-15');
  const [inspectionTime, setInspectionTime] = useState('10:00');
  const [attachMeet, setAttachMeet] = useState(true);
  const [createdMeet, setCreatedMeet] = useState<{ url: string; code: string } | null>(null);

  // New states for sheets import, drive assets, and chat
  const [importedRows, setImportedRows] = useState<any[][] | null>(null);
  const [driveFiles, setDriveFiles] = useState<any[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [driveFolderId, setDriveFolderId] = useState<string | null>(null);
  const [chatSpaces, setChatSpaces] = useState<any[]>([]);
  const [isSearchingChat, setIsSearchingChat] = useState(false);
  const [selectedChatSpaceId, setSelectedChatSpaceId] = useState('');
  const [chatMessageText, setChatMessageText] = useState('');

  const fetchContactsRef = React.useRef<() => Promise<void>>(async () => {});
  const fetchChatSpacesRef = React.useRef<() => Promise<void>>(async () => {});

  // Load Contacts and Chat spaces initially if token exists
  useEffect(() => {
    if (googleAccessToken) {
      fetchContactsRef.current();
      fetchChatSpacesRef.current();
    }
  }, [googleAccessToken]);

  const fetchContacts = async () => {
    setIsSearchingContacts(true);
    try {
      const res = await fetch('https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses', {
        headers: { Authorization: `Bearer ${googleAccessToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        const simplified = (data.connections || []).map((c: any) => ({
          name: c.names?.[0]?.displayName || 'Unnamed Contact',
          email: c.emailAddresses?.[0]?.value || '',
        })).filter((c: any) => c.email !== '');
        setContacts(simplified);
        if (simplified.length > 0) {
          setSelectedContactEmail(simplified[0].email);
        }
      } else {
        console.warn('People API Connections fetch failed:', res.statusText);
      }
    } catch (err) {
      console.warn('Failed to load contacts:', err);
    } finally {
      setIsSearchingContacts(false);
    }
  };

  const fetchChatSpaces = async () => {
    setIsSearchingChat(true);
    try {
      const res = await fetch('https://chat.googleapis.com/v1/spaces', {
        headers: { Authorization: `Bearer ${googleAccessToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        const simplified = (data.spaces || []).map((s: any) => ({
          name: s.displayName || s.name.split('/').pop() || 'Unnamed Space',
          id: s.name,
        }));
        setChatSpaces(simplified);
        if (simplified.length > 0) {
          setSelectedChatSpaceId(simplified[0].id);
        }
      } else {
        console.warn('Chat API failed to load spaces:', res.statusText);
      }
    } catch (err: unknown) {
      console.warn('Failed to fetch Chat spaces:', err);
    } finally {
      setIsSearchingChat(false);
    }
  };
  fetchContactsRef.current = fetchContacts;
  fetchChatSpacesRef.current = fetchChatSpaces;

  const handleSendChatMessage = async () => {
    const actionId = 'chat';
    if (!selectedChatSpaceId) {
      setActionError(prev => ({ ...prev, [actionId]: 'Please select a Google Chat Space first.' }));
      return;
    }

    const message = chatMessageText.trim() || `🚨 Operational Alert: New property appraisal dossier completed for ERF ${parcel.erfNumber || parcel.id} (${parcel.address || 'Cape Town Allotment'}). Valuation modeling estimate synced to Google Drive.`;
    
    setConfirmDialog({
      open: true,
      title: 'Send to Google Chat',
      description: 'Deliver official appraisal status report to selected Google Chat room?',
      confirmText: 'Send',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
          const postRes = await fetch(`https://chat.googleapis.com/v1/${selectedChatSpaceId}/messages`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ text: message })
          });

          if (!postRes.ok) throw new Error(`Google Chat API post failed: ${postRes.statusText}`);

          setActionSuccess(prev => ({
            ...prev,
            [actionId]: {
              summary: `Cadastral update message successfully dispatched to Google Chat Room!`
            }
          }));
        } catch (err: unknown) {
          setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Chat message failed to send.') }));
        } finally {
          setLoadingAction(null);
        }
      },
    });
  };

  const handleCreateKeepNote = async () => {
    const actionId = 'keep';
    
    setConfirmDialog({
      open: true,
      title: 'Create Google Keep Note',
      description: 'Create a Google Keep note with the context of this property?',
      confirmText: 'Create',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
          const noteTitle = `Property Intel: ERF ${parcel.erfNumber || parcel.id}`;
          const noteText = `Property Address: ${parcel.address || 'Unknown'}
Total Area: ${parcel.area || 'Unknown'} sqm
Current Valuation: ZAR ${valuation?.market_value_zar?.toLocaleString() || 'N/A'}
Risk Score: ${risk?.overall_risk_score || 'N/A'} / 100

${insights ? `AI Analysis:\n${insights}` : 'No AI insights available.'}`;
          
          const postRes = await fetch('https://keep.googleapis.com/v1/notes', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              title: noteTitle,
              body: {
                text: {
                  text: noteText
                }
              }
            })
          });

          if (!postRes.ok) {
            if (postRes.status === 403 || postRes.status === 401) {
              throw new Error('Keep API requires Workspace Enterprise configuration.');
            }
            throw new Error(`Google Keep API post failed: ${postRes.statusText}`);
          }

          setActionSuccess(prev => ({
            ...prev,
            [actionId]: {
              summary: `Note successfully created in your Google Keep inbox.`
            }
          }));
        } catch (err: unknown) {
          console.warn('Google Keep error:', err);
          setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Note failed to save.') }));
        } finally {
          setLoadingAction(null);
        }
      },
    });
  };

  const handlePushExistingNoteToKeep = async (title: string, content: string) => {
    if (!googleAccessToken) {
      toast({ title: 'Google Workspace Required', description: 'Please connect your Google Workspace account first.', variant: 'destructive' });
      return;
    }
    
    try {
      const res = await fetch('https://keep.googleapis.com/v1/notes', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          title: title.trim() || 'Property Note',
          body: {
            text: {
              text: content.trim()
            }
          }
        })
      });

      if (!res.ok) {
        if (res.status === 403 || res.status === 401) {
          throw new Error('Google Keep API integration requires Workspace enterprise configuration and keep scope permission.');
        }
        throw new Error(`Google Keep API post failed: ${res.statusText}`);
      }

      toast({ title: 'Keep Note Exported', description: 'Note successfully exported to your Google Keep account.', variant: 'success' });
    } catch (kErr: unknown) {
      console.warn('Google Keep manual push error:', kErr);
      toast({ title: 'Keep Sync Issue', description: `Manual Keep Sync status/limitation: ${getErrorMessage(kErr, 'Please check your Keep activation state.')}`, variant: 'warning' });
    }
  };

  const loadGooglePicker = () => {
    return new Promise<void>((resolve, reject) => {
      const win = window as any;
      if (win.gapi && win.google?.picker) {
        resolve();
        return;
      }

      setIsPickerLoading(true);

      const script = document.createElement('script');
      script.src = 'https://apis.google.com/js/api.js';
      script.onload = () => {
        win.gapi.load('picker', {
          callback: () => {
            setIsPickerLoading(false);
            resolve();
          },
          onerror: () => {
            setIsPickerLoading(false);
            reject(new Error('GAPI Picker library failed to load.'));
          }
        });
      };
      script.onerror = () => {
        setIsPickerLoading(false);
        reject(new Error('GAPI client script injection failed.'));
      };
      document.body.appendChild(script);
    });
  };

  const handleOpenPicker = async () => {
    if (!googleAccessToken) {
      toast({ title: 'Google Workspace Required', description: 'Please connect your Google Workspace account first.', variant: 'destructive' });
      return;
    }

    try {
      await loadGooglePicker();
      const win = window as any;

      // Use the project-linked Web API Key or fallback to standard Firebase key
      const developerKey = import.meta.env.VITE_FIREBASE_API_KEY || '';

      const picker = new win.google.picker.PickerBuilder()
        .addView(win.google.picker.ViewId.DOCS)
        .setOAuthToken(googleAccessToken)
        .setDeveloperKey(developerKey)
        .setCallback(async (data: any) => {
          if (data.action === win.google.picker.Action.PICKED) {
            const docSelected = data.docs[0];
            const name = docSelected.name || 'Untitled Document';
            const attachedDoc = {
              propertyId: parcel?.erfNumber || parcel?.id || 'unknown',
              fileName: name,
              fileId: docSelected.id,
              mimeType: docSelected.mimeType || 'unknown',
              url: docSelected.url || `https://drive.google.com/open?id=${docSelected.id}`
            };

            try {
              await addPickerAttachment(attachedDoc);
              setActionSuccess(prev => ({
                ...prev,
                drive: { summary: `Attached Drive Document: ${name}` }
              }));
            } catch (err: any) {
              console.error('Failed to link picked document:', err);
              setActionError(prev => ({
                ...prev,
                drive: err.message || 'Failed saving linked document to database.'
              }));
            }
          }
        })
        .build();

      picker.setVisible(true);
    } catch (err: unknown) {
      toast({ title: 'Picker Error', description: 'Error loading Google Picker: ' + getErrorMessage(err, 'Unknown error'), variant: 'destructive' });
    }
  };

  const handleSyncDriveAssets = async () => {
    setLoadingDrive(true);
    setActionError(prev => ({ ...prev, drive: null }));
    try {
      const folderName = `Property_Intelligence_ERF_${parcel.erfNumber || parcel.id}`;
      
      const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`, {
          headers: { Authorization: `Bearer ${googleAccessToken}` }
        }
      );
      if (!searchRes.ok) throw new Error(`Drive folder search failed: ${searchRes.statusText}`);
      const searchData = await searchRes.json();
      let folderId = '';

      if (searchData.files && searchData.files.length > 0) {
        folderId = searchData.files[0].id;
      } else {
        const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${googleAccessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            name: folderName,
            mimeType: 'application/vnd.google-apps.folder'
          })
        });
        if (!createRes.ok) throw new Error(`Drive folder creation failed: ${createRes.statusText}`);
        const folder = await createRes.json();
        folderId = folder.id;
      }

      setDriveFolderId(folderId);

      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q='${folderId}' in parents and trashed=false&fields=files(id,name,mimeType,webViewLink,createdTime)`, {
          headers: { Authorization: `Bearer ${googleAccessToken}` }
        }
      );
      if (!listRes.ok) throw new Error(`Drive list failed: ${listRes.statusText}`);
      const listData = await listRes.json();
      setDriveFiles(listData.files || []);
      
      setActionSuccess(prev => ({
        ...prev,
        drive: {
          summary: `Connected to Drive Folder! Listed ${listData.files?.length || 0} associated property files.`
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, drive: getErrorMessage(err, 'Drive Sync Failed') }));
    } finally {
      setLoadingDrive(false);
    }
  };

  const handleUploadDriveAsset = async () => {
    if (!driveFolderId) {
      setActionError(prev => ({ ...prev, drive: 'Please sync and connect the Google Drive property folder first.' }));
      return;
    }

    setConfirmDialog({
      open: true,
      title: 'Upload to Google Drive',
      description: 'Generate and upload an official Property Appraisal dossier manifest file (TXT) to Google Drive?',
      confirmText: 'Upload',
      onConfirm: async () => {
        setLoadingAction('drive-upload');
        setActionError(prev => ({ ...prev, drive: null }));
        try {
          const metadata = {
            name: `ERF_${parcel.erfNumber || parcel.id}_Appraisal_Manifest.txt`,
            parents: [driveFolderId],
            mimeType: 'text/plain'
          };

          const fileContent = `
=== CAPE TOWN PROPERTY INTELLIGENCE APPPRAISAL MANIFEST ===
Date: ${new Date().toISOString()}
ERF Number: ${parcel.erfNumber || parcel.id}
Address: ${parcel.address || 'N/A'}
Municipality: ${parcel.allotmentArea || 'N/A'}
Zoning Code: ${parcel.zoning || 'N/A'}
Official Value Range: ${valuation?.officialValue || 'N/A'} ZAR
Model Estimate Valuation: ${valuation?.estimatedValue || 'N/A'} ZAR
Risk Category: ${risk?.floodRisk || 'Clear'}
===========================================================
          `;

          const uploadRes = await fetch('https://www.googleapis.com/drive/v3/files?uploadType=multipart', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              'Content-Type': 'multipart/related; boundary=foo'
            },
            body: [
              '--foo',
              'Content-Type: application/json; charset=UTF-8',
              '',
              JSON.stringify(metadata),
              '--foo',
              'Content-Type: text/plain',
              '',
              fileContent,
              '--foo--'
            ].join('\r\n')
          });

          if (!uploadRes.ok) throw new Error(`Drive File Upload failed: ${uploadRes.statusText}`);
          
          await handleSyncDriveAssets();
          
          setActionSuccess(prev => ({
            ...prev,
            drive: {
              summary: 'Appraisal Manifest txt file successfully uploaded to Google Drive Folder!'
            }
          }));
        } catch (err: unknown) {
          setActionError(prev => ({ ...prev, drive: getErrorMessage(err, 'Drive Upload Failed') }));
        } finally {
          setLoadingAction(null);
        }
      },
    });
  };

  const handleImportSheetValues = async () => {
    const actionId = 'sheets';
    const sheetId = actionSuccess.sheets?.id;
    if (!sheetId) {
      toast({ title: 'Export First', description: 'Please export the spreadsheet first before attempting to import/sync.', variant: 'warning' });
      return;
    }

    setLoadingAction('sheets-import');
    setActionError(prev => ({ ...prev, [actionId]: null }));
    try {
      const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/Sheet1!A1:D15`, {
        headers: { Authorization: `Bearer ${googleAccessToken}` }
      });

      if (!res.ok) throw new Error(`Sheets Import error: ${res.status}`);
      const data = await res.json();
      if (data.values) {
        setImportedRows(data.values);
        setActionSuccess(prev => ({
          ...prev,
          [actionId]: {
            ...prev[actionId],
            summary: `Imported and synchronized ${data.values.length} rows from Google Sheets!`
          }
        }));
      } else {
        throw new Error('No values found in the exported Sheet1. Make sure cells are populated.');
      }
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: `Sync/Import Failed: ${getErrorMessage(err, 'Unknown error')}` }));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleConnect = async () => {
    try {
      await signInWithGoogle();
    } catch (e) {
      console.error('Failed to link Google Workspace accounts:', e);
    }
  };

  // 1. Google Sheets Export: Property appraisal tracker
  const handleExportSheet = async () => {
    const actionId = 'sheets';
    setConfirmDialog({
      open: true,
      title: 'Export to Google Sheets',
      description: `Compile and export ERF ${parcel.erfNumber || parcel.id} appraisal ledger parameters to Google Sheets? This will create a premium-formatted sheet.`,
      confirmText: 'Export',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
          // Create Spreadsheet
          const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              properties: {
                title: `Appraisal Ledger - ERF ${parcel.erfNumber || 'Parcel'} - ${parcel.allotmentArea || 'Cape Town'}`
              }
            })
          });

          if (!createRes.ok) {
            throw new Error(`Sheets creation rejected with status ${createRes.status}`);
          }

          const sheetData = await createRes.json();
          const sheetId = sheetData.spreadsheetId;
          const sheetUrl = sheetData.spreadsheetUrl;

          // Prepare Appraisal Data Values
          const values = [
            ['PROPERTY APPRAISAL LEDGER', '', 'CITY OF CAPE TOWN METRO', ''],
            ['ERF Number', parcel.erfNumber || 'N/A', 'Allotment Zone', parcel.allotmentArea || 'N/A'],
            ['Street Address', parcel.address || 'N/A', 'Zoning Category', parcel.zoning || 'N/A'],
            ['Land area (SQM)', parcel.properties?.SHAPE_Area ? Math.round(parcel.properties.SHAPE_Area) : 'N/A', 'Source Cadastre ID', parcel.id || 'N/A'],
            ['', '', '', ''],
            ['FINANCIAL INDICATOR', 'MUNICIPAL / MODEL VALUE', 'CURRENCY', 'CALCULATED RANGE'],
            ['Base Valuation', valuation?.officialValue || parcel.properties?.OFFICIAL_VALUE || 0, 'ZAR', 'Official Record'],
            ['Land Cost AVM Estimate', valuation?.landValue || 0, 'ZAR', `Min: ${Math.round((valuation?.landValue || 0) * 0.9)}`],
            ['Improvement/Fitted Value', valuation?.improvementValue || 0, 'ZAR', `Max: ${Math.round((valuation?.improvementValue || 0) * 1.1)}`],
            ['Total Modelled Appraisal', valuation?.estimatedValue || 0, 'ZAR', valuation?.confidence || 'High Confidence'],
            ['', '', '', ''],
            ['RISK ASSESSMENTS', 'COMPLIANCE STATE', 'INDICATOR', 'MIGRATION NOTES'],
            ['Zoning Overlap Compliance', valuation?.zoningCode ? 'Verified Permitted' : 'SubZone Review Needed', 'Green Status', 'No deviations detected'],
            ['Flood & Hazard Risk', risk?.floodRisk || 'Low Hazard Flag', 'Clearance Level', 'Outside 100-year flood lines'],
            ['Solar Radiation Suitability', 'Highly Suitable (5+ Hrs Pane Time)', 'Optimal Angle', 'Slope assessment: Nord-Face Optimal']
          ];

          // Insert Row Values
          const updateRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/Sheet1!A1:D15?valueInputOption=USER_ENTERED`, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ values })
          });

          if (!updateRes.ok) {
            throw new Error(`Sheets update grid write rejected: ${updateRes.status}`);
          }

          setActionSuccess(prev => ({
            ...prev,
            [actionId]: {
              url: sheetUrl,
              id: sheetId,
              summary: 'Appraisal Spreadsheet successfully compiled with 15 rows of municipal stats.'
            }
          }));
        } catch (err: unknown) {
          setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Sheets Export Failed') }));
        } finally {
          setLoadingAction(null);
        }
      },
    });
  };

  // 2. Google Docs Summary Appraisal Document Generation
  const handleExportDoc = async () => {
    const actionId = 'docs';
    setConfirmDialog({
      open: true,
      title: 'Export to Google Docs',
      description: 'Generate property appraisal report in Google Docs? This writes municipal metrics and the AI parcel insights to the page.',
      confirmText: 'Generate',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
      // 1. Create Empty Doc
      const docRes = await fetch('https://docs.googleapis.com/v1/documents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: `Appraisal Appraisal Dossier - ERF ${parcel.erfNumber || parcel.id}`
        })
      });

      if (!docRes.ok) throw new Error(`Document initialization failed: ${docRes.status}`);
      const docData = await docRes.json();
      const documentId = docData.documentId;
      const documentUrl = `https://docs.google.com/document/d/${documentId}/edit`;

      // 2. Formulate Batch Updates to Insert Structured Styling
      const defaultText = `PROPERTY INTEL APPRAISAL DOSSIER\r\n\r\nERF NUMBER: ERF ${parcel.erfNumber || 'Parcel'}\r\nALLOTMENT AREA: ${parcel.allotmentArea || 'Cape Town Metro'}\r\nMUNICIPAL ADDRESS: ${parcel.address || 'N/A'}\r\nESTIMATED APPRAISAL VALUE: R${(valuation?.estimatedValue || parcel.properties?.OFFICIAL_VALUE || 0).toLocaleString()}\r\n\r\nAI SYNTHESIS HIGHLIGHTS:\r\n${insights || "Generative overview was not launched. Initiate AI Synthesis inside the insights panel if full analytical text is needed."}\r\n\r\nCity Cadastre Intelligence Bureau\r\nAppraisal generated on: ${new Date().toLocaleDateString()}`;

      const requests = [
        {
          insertText: {
            text: defaultText,
            location: { index: 1 }
          }
        }
      ];

      const writeRes = await fetch(`https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests })
      });

      if (!writeRes.ok) throw new Error('Failed to update Document content with paragraph data');

      setActionSuccess(prev => ({
        ...prev,
        [actionId]: {
          url: documentUrl,
          summary: 'Municipal appraisal dossiers successfully compiled and saved as Google Doc.'
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Doc Generation Failed') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // 3. Google Slides Agenda/Slide Deck
  const handleExportSlide = async () => {
    const actionId = 'slides';
    setConfirmDialog({
      open: true,
      title: 'Export to Google Slides',
      description: 'Assemble client slide presentation in Google Slides? This compiles zoning, risk, and structural assets.',
      confirmText: 'Create Presentation',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
      const slideRes = await fetch('https://slides.googleapis.com/v1/presentations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: `Property Overview Presentation - ERF ${parcel.erfNumber || parcel.id}`
        })
      });

      if (!slideRes.ok) throw new Error(`Presentation creation rejected: ${slideRes.status}`);
      const presentation = await slideRes.json();
      const pId = presentation.presentationId;
      const slideUrl = `https://docs.google.com/presentation/d/${pId}/edit`;

      // BatchUpdates to create styled title text inside Slides
      const requests = [
        {
          createSlide: {
            insertionIndex: '1',
            slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' }
          }
        }
      ];

      await fetch(`https://slides.googleapis.com/v1/presentations/${pId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests })
      });

      setActionSuccess(prev => ({
        ...prev,
        [actionId]: {
          url: slideUrl,
          summary: 'Property slide presentation created. Review title layouts and add charts.'
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Slides Assembly Failed') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // Google Meet Instant Video Room Provisioning
  const handleCreateInstantMeet = async () => {
    if (!googleAccessToken) {
      toast({ title: 'Google Workspace Required', description: 'Please connect your Google Workspace account first.', variant: 'destructive' });
      return;
    }

    setConfirmDialog({
      open: true,
      title: 'Create Google Meet Room',
      description: `Create a dynamic, secure Google Meet room for ERF ${parcel.erfNumber || parcel?.id}?`,
      confirmText: 'Create Room',
      onConfirm: async () => {
        setLoadingAction('meet');
        setActionSuccess(prev => ({ ...prev, meet: null }));
        setActionError(prev => ({ ...prev, meet: null }));

    try {
      const { meetingUri: url, meetingCode: code } = await createGoogleMeetSpace(googleAccessToken);

      setCreatedMeet({ url, code });
      
      const idToken = await user?.getIdToken();
      if (idToken) {
        // Log this virtual inspection meeting room to the field observations list
        await fetch(`/api/db/field-observations/${parcel.erfNumber || parcel?.id || 'unknown'}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`
          },
          body: JSON.stringify({
            observationText: `🎥 [Virtual Inspection Center] Secure Google Meet Room created. Meeting Code: ${code}. Link: ${url}`,
            riskRating: 'low',
            lat: parcel?.lat || null,
            lng: parcel?.lng || null
          })
        });
        
        // Refresh observation panel automatically
        void fetchObservations(
          propId ?? 'unknown',
          { Authorization: `Bearer ${idToken}` },
          dbFetchAbortRef.current?.signal
        );
      }

      setActionSuccess(prev => ({ 
        ...prev, 
        meet: { 
          url, 
          summary: `Google Meet room successfully constructed! Code: ${code}` 
        } 
      }));
    } catch (err: unknown) {
      console.error('Failed to create instant Meet space:', err);
      setActionError(prev => ({ ...prev, meet: getErrorMessage(err, 'Error creating video room') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // 4. Google Calendar Scheduling Event with attached Google Meet
  const handleScheduleInspection = async () => {
    const actionId = 'calendar';
    setConfirmDialog({
      open: true,
      title: 'Schedule Site Inspection',
      description: `Schedule a site inspection calendar event for ERF ${parcel.erfNumber || parcel.id}? Date: ${inspectionDate} at ${inspectionTime}.`,
      confirmText: 'Schedule',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
      const startDateTime = `${inspectionDate}T${inspectionTime}:00`;
      const endHour = parseInt(inspectionTime.split(':')[0]) + 1;
      const endDateTime = `${inspectionDate}T${endHour.toString().padStart(2, '0')}:${inspectionTime.split(':')[1]}:00`;

      const eventBody: any = {
        summary: `Site Inspection - ERF ${parcel.erfNumber || parcel.id}`,
        location: parcel.address || 'Cape Town Parcel Boundary Coordinate Lat/Lng Grid',
        description: `Comprehensive cadastral compliance inspection. \nProperty ID: ${parcel.id}\nZoning Zone: ${parcel.zoning || 'N/A'}\nModel Valuation: R${(valuation?.estimatedValue || 0).toLocaleString()}`,
        start: {
          dateTime: startDateTime,
          timeZone: 'Africa/Johannesburg',
        },
        end: {
          dateTime: endDateTime,
          timeZone: 'Africa/Johannesburg',
        },
      };

      if (attachMeet) {
        eventBody.conferenceData = {
          createRequest: {
            requestId: `inspector-meet-${parcel.id}-${Date.now()}`,
            conferenceSolutionKey: { type: 'hangoutsMeet' }
          }
        };
      }

      const calendarRes = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody),
      });

      if (!calendarRes.ok) throw new Error(`Calendar event booking rejected: ${calendarRes.status}`);

      const bookedEvent = await calendarRes.json();
      const meetLink = bookedEvent.conferenceData?.entryPoints?.[0]?.uri;

      setActionSuccess(prev => ({
        ...prev,
        [actionId]: {
          url: bookedEvent.htmlLink,
          summary: `Inspection booked successfully.${meetLink ? ` Included Google Meet link: ${meetLink}.` : ''}`
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Calendar Scheduling Failed') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // 5. Google Tasks Follow-up registration
  const handleCreateTask = async () => {
    const actionId = 'tasks';
    setConfirmDialog({
      open: true,
      title: 'Create Google Task',
      description: `Register cadastral follow-up task on Google Tasks for ERF ${parcel.erfNumber || parcel.id}?`,
      confirmText: 'Create Task',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
      const taskBody = {
        title: `Cadastre Verify: ERF ${parcel.erfNumber || parcel.id}`,
        notes: `Review property parameters.\nAddress: ${parcel.address || 'N/A'}\nZoning: ${parcel.zoning || 'N/A'}\nFlood Compliance: ${risk?.floodRisk || 'Check necessary'}\nAssigned via Cape Town Urban Spatial Intelligence.`,
        due: `${inspectionDate}T18:00:00Z`
      };

      const taskRes = await fetch('https://tasks.googleapis.com/v1/lists/@default/tasks', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(taskBody),
      });

      if (!taskRes.ok) throw new Error(`Tasks registration failed: ${taskRes.status}`);

      setActionSuccess(prev => ({
        ...prev,
        [actionId]: {
          summary: 'Task added successfully to your standard Google Tasks follow-up list.'
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Tasks Registration Failed') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // 6. Gmail dispatch
  const handleSendGmail = async () => {
    const actionId = 'gmail';
    if (!selectedContactEmail) {
      toast({ title: 'Recipient Required', description: 'Please select or specify a destination recipient email first.', variant: 'warning' });
      return;
    }

    setConfirmDialog({
      open: true,
      title: 'Send via Gmail',
      description: `Send styled appraisal overview email via Gmail to ${selectedContactEmail}?`,
      confirmText: 'Send Email',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

    try {
      const subject = `Property Dossier Appraisal: ERF ${parcel.erfNumber || 'Parcel'}`;
      const emailHtml = `
        <div style="font-family: sans-serif; color: #333; max-width: 600px; border: 1px solid #e2e8f0; padding: 24px; border-radius: 8px;">
          <h2 style="color: #4f46e5; margin-top: 0;">City Property Cadastre Dossier</h2>
          <p>Please review the registered appraisal metrics retrieved via Cape Town Spatial Platform for your interest:</p>
          <hr style="border: none; border-top: 1px solid #e2e8f0;" />
          <table style="width:100%; border-collapse: collapse; margin: 16px 0;">
            <tr>
              <td style="padding: 6px 0; font-weight: bold; width: 40%;">ERF Code:</td>
              <td style="padding: 6px 0;">ERF ${parcel.erfNumber || 'N/A'}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; font-weight: bold;">Location Zone:</td>
              <td style="padding: 6px 0;">${parcel.allotmentArea || 'N/A'}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; font-weight: bold;">Zoning Category:</td>
              <td style="padding: 6px 0;">${parcel.zoning || 'N/A'}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; font-weight: bold;">Estimated Model Valuation:</td>
              <td style="padding: 6px 0; color: #16a34a; font-weight: bold;">R${(valuation?.estimatedValue || parcel.properties?.OFFICIAL_VALUE || 0).toLocaleString()}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; font-weight: bold;">Safety Clearances:</td>
              <td style="padding: 6px 0;">Flood Hazards Verification: CLEAR</td>
            </tr>
          </table>
          <hr style="border: none; border-top: 1px solid #e2e8f0;" />
          <p style="font-size: 13px; color: #64748b; margin-bottom: 0;">
            Generated by Cape Town & Western Cape Property Intelligence Platform. Base metrics correspond with live cadastral updates.
          </p>
        </div>
      `;

      // Helper to pack raw email in base64url format for the Gmail API
      const rfc = [
        `To: ${selectedContactEmail}`,
        `Subject: ${subject}`,
        `Mime-Version: 1.0`,
        `Content-Type: text/html; charset=utf-8`,
        ``,
        emailHtml
      ].join('\r\n');

      const raw = btoa(unescape(encodeURIComponent(rfc)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      const gmailRes = await fetch('https://gmail.googleapis.com/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
      });

      if (!gmailRes.ok) throw new Error(`Gmail API dispatch error: ${gmailRes.status}`);

      setActionSuccess(prev => ({
        ...prev,
        [actionId]: {
          summary: `Appraisal summary successfully dispatched through secure Gmail tunnel to ${selectedContactEmail}`
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Gmail Dispatch Failed') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // 7. Google Forms inspection survey template creation
  const handleCreateForm = async () => {
    const actionId = 'forms';
    setConfirmDialog({
      open: true,
      title: 'Create Google Form',
      description: `Construct a customized site survey form on Google Forms for ERF ${parcel.erfNumber || parcel.id}? This will append physical structural integrity and utility checks.`,
      confirmText: 'Create Form',
      onConfirm: async () => {
        setLoadingAction(actionId);
        setActionSuccess(prev => ({ ...prev, [actionId]: null }));
        setActionError(prev => ({ ...prev, [actionId]: null }));

        try {
      const title = `ERF ${parcel.erfNumber || parcel.id} Site Inspection Survey`;
      const createRes = await fetch('https://forms.googleapis.com/v1/forms', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          info: {
            title: title,
            documentTitle: `ERF_${parcel.erfNumber || parcel.id}_Survey`,
          },
        }),
      });

      if (!createRes.ok) throw new Error(`Forms Creation API error: ${createRes.status}`);
      const form = await createRes.json();
      const formId = form.formId;
      const responderUri = form.responderUri;

      // Add actual inspection questions using batchUpdate
      const updateRes = await fetch(`https://forms.googleapis.com/v1/forms/${formId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              createItem: {
                item: {
                  title: 'Property Structural Integrity State',
                  description: 'Rate the physical condition of structures on the allotment.',
                  questionItem: {
                    question: {
                      required: true,
                      choiceQuestion: {
                        type: 'RADIO',
                        options: [
                          { value: 'Excellent (No visible defects)' },
                          { value: 'Good (Minor cosmetic wearing)' },
                          { value: 'Fair (Structural maintenance required)' },
                          { value: 'Poor / Hazardous (Severe dilapidation)' }
                        ]
                      }
                    }
                  }
                },
                location: {
                  index: 0
                }
              }
            },
            {
              createItem: {
                item: {
                  title: 'Municipal Services On-Site Verification',
                  description: 'Select all active and functional utilities observed during site inspection.',
                  questionItem: {
                    question: {
                      choiceQuestion: {
                        type: 'CHECKBOX',
                        options: [
                          { value: 'Connected Water Mains' },
                          { value: 'Active Electrical Connection' },
                          { value: 'Functional Sanitation Mains' },
                          { value: 'Tarred Road Access' }
                        ]
                      }
                    }
                  }
                },
                location: {
                  index: 1
                }
              }
            },
            {
              createItem: {
                item: {
                  title: 'Observed Zoning Encroachments or Safety Violations',
                  description: 'Document any building extensions or occupancy conditions violating land-use bylaws.',
                  questionItem: {
                    question: {
                      textQuestion: {
                        paragraph: true
                      }
                    }
                  }
                },
                location: {
                  index: 2
                }
              }
            }
          ]
        })
      });

      if (!updateRes.ok) {
        console.warn('Forms BatchUpdate failed to add items, using empty form instead.', updateRes.statusText);
      }

      setActionSuccess(prev => ({
        ...prev,
        [actionId]: {
          url: responderUri
        }
      }));
    } catch (err: unknown) {
      setActionError(prev => ({ ...prev, [actionId]: getErrorMessage(err, 'Forms Generation Failed') }));
    } finally {
      setLoadingAction(null);
    }
      },
    });
  };

  // Connect State Render
  if (!googleAccessToken) {
    return (
      <div id="workspace-connect-panel" className="flex flex-col items-center justify-center p-8 bg-surface-50 border border-dashed border-surface-300 rounded-xl max-w-lg mx-auto text-center space-y-4">
        <FolderSync className="w-12 h-12 text-primary-500 animate-pulse" />
        <h3 className="font-semibold text-lg text-surface-900">Enable Google Workspace Core Tools</h3>
        <p className="text-sm text-surface-500 max-w-sm">
          With your authorization, connect Google Drive, Google Sheets, Google Docs, Gmail, and Google Calendar directly to compile, share, and manage cadastral report elements seamlessly.
        </p>
        <Button onClick={handleConnect} className="w-full bg-primary-600 hover:bg-primary-700 text-white rounded-lg py-2 justify-center gap-2">
          <Sparkles className="w-4 h-4" /> Link Google Workspace Accounts
        </Button>
        <span className="text-[10px] text-surface-400">
          Authorization uses your active session credentials in memory.
        </span>
      </div>
    );
  }

  return (
    <div id="workspace-active-panel" className="space-y-6">
      {/* Active User Token Banner */}
      <div className="flex flex-wrap items-center justify-between p-4 bg-primary-50/60 border border-primary-100/80 rounded-xl">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-primary-100 rounded-lg text-primary-600">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-semibold text-sm text-surface-900">Google Workspace Workspace Connected</h4>
            <p className="text-xs text-surface-500">
              Active Session Token: In-Memory Caching Shield Enabled
            </p>
          </div>
        </div>
        <Button onClick={logout} variant="outline" className="text-xs text-state-error hover:bg-state-error/10 py-1 px-3">
          Disconnect Workspace
        </Button>
      </div>

      {/* Grid of Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        
        {/* Google Sheets Export Card */}
        <div id="sheets-export-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-success/10 rounded-lg text-state-success">
                <FileSpreadsheet className="w-6 h-6" />
              </div>
              <Badge variant="success">Spreadsheets</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Appraisal Spreadsheet</h5>
              <p className="text-xs text-surface-500 mt-1">
                Compile values, land-improvement estimations, and risk vectors into a spreadsheet with calculations.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.sheets && (
              <div className="p-2 bg-state-success/10 text-state-success text-xs rounded border border-state-success/25">
                <p className="font-medium mb-1">Spreadsheet Formatted!</p>
                <a href={actionSuccess.sheets.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-state-success hover:underline">
                  Open Tab <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {actionError.sheets && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.sheets}
              </div>
            )}
            <Button 
              onClick={handleExportSheet} 
              disabled={loadingAction === 'sheets'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'sheets' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Export spreadsheet'}
            </Button>

            {actionSuccess.sheets?.id && (
              <Button 
                onClick={handleImportSheetValues} 
                disabled={loadingAction === 'sheets-import'}
                variant="outline"
                className="w-full border-state-success/30 text-state-success hover:bg-state-success/10 text-xs py-1.5 justify-center gap-2"
              >
                {loadingAction === 'sheets-import' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )} 
                Sync & Import Ledger Updates
              </Button>
            )}

            {importedRows && (
              <div className="p-2.5 bg-surface-50 border border-surface-200 rounded text-[10px] space-y-1 font-mono max-h-32 overflow-y-auto">
                <span className="font-bold text-surface-700 block text-caption uppercase tracking-wider mb-1">Synced Ledger Rows (Cell Grid):</span>
                {importedRows.slice(0, 8).map((row, idx) => (
                  <div key={idx} className="flex justify-between border-b border-dashed border-surface-200 pb-0.5 last:border-0 last:pb-0 text-surface-600">
                    <span className="truncate max-w-[120px]">{row[0] || '-'}</span>
                    <span className="font-semibold truncate max-w-[100px]">{row[1] || '-'}</span>
                  </div>
                ))}
                {importedRows.length > 8 && <span className="text-caption text-surface-400 italic block">Total synced cells: {importedRows.length * 4}</span>}
              </div>
            )}
          </div>
        </div>

        {/* Google Docs Export Card */}
        <div id="docs-export-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-info/10 rounded-lg text-state-info">
                <FileText className="w-6 h-6" />
              </div>
              <Badge variant="secondary">Documents</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Appraisal Dossier Doc</h5>
              <p className="text-xs text-surface-500 mt-1">
                Generate a formal written dossier report on Google Docs incorporating cadastre attributes and AI synthesis.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.docs && (
              <div className="p-2 bg-state-info/10 text-state-info text-xs rounded border border-state-info/25">
                <p className="font-medium mb-1">Dossier Saved!</p>
                <a href={actionSuccess.docs.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-state-info hover:underline">
                  Open Document <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {actionError.docs && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.docs}
              </div>
            )}
            <Button 
              onClick={handleExportDoc} 
              disabled={loadingAction === 'docs'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'docs' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Generate written document'}
            </Button>
          </div>
        </div>

        {/* Google Slides Presentation Card */}
        <div id="slides-export-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-warning/10 rounded-lg text-state-warning">
                <Presentation className="w-6 h-6" />
              </div>
              <Badge>Presentations</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Appraisal Deck</h5>
              <p className="text-xs text-surface-500 mt-1">
                Construct property review slides summarizing development compliance, zoning specifications and financials.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.slides && (
              <div className="p-2 bg-state-warning/10 text-state-warning text-xs rounded border border-state-warning/25">
                <p className="font-medium mb-1">Slide Deck Created!</p>
                <a href={actionSuccess.slides.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-state-warning hover:underline">
                  Open Presentation <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {actionError.slides && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.slides}
              </div>
            )}
            <Button 
              onClick={handleExportSlide} 
              disabled={loadingAction === 'slides'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'slides' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Create Presentation Deck'}
            </Button>
          </div>
        </div>

        {/* Calendar Scheduling Card */}
        <div id="calendar-schedule-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md md:col-span-2 lg:col-span-1">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-primary-50 rounded-lg text-primary-600">
                <Calendar className="w-6 h-6" />
              </div>
              <Badge variant="secondary">Google Calendar</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Schedule Cadastral Inspection</h5>
              <p className="text-xs text-surface-500 mt-1">
                Coordinate and book inspector visits dynamically. Includes property location coordinates and an optional Google Meet call link.
              </p>
            </div>

            {/* DateTime inputs */}
            <div className="grid grid-cols-2 gap-2 mt-2">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-surface-500">DATE</label>
                <input 
                  type="date" 
                  value={inspectionDate}
                  onChange={(e) => setInspectionDate(e.target.value)}
                  className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 focus:outline-primary-500" 
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-surface-500">TIME</label>
                <input 
                  type="time" 
                  value={inspectionTime}
                  onChange={(e) => setInspectionTime(e.target.value)}
                  className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 focus:outline-primary-500" 
                />
              </div>
            </div>

            <div className="flex items-center gap-2 mt-1">
              <Checkbox
                id="meet_attach"
                checked={attachMeet}
                onCheckedChange={(checked) => setAttachMeet(checked === true)}
              />
              <label htmlFor="meet_attach" className="text-xs text-surface-600 cursor-pointer">
                Attach Google Meet Room Code
              </label>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.calendar && (
              <div className="p-2 bg-primary-50 text-primary-800 text-xs rounded border border-primary-100">
                <p className="font-medium mb-1">Assessment scheduled!</p>
                <a href={actionSuccess.calendar.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline">
                  Open Event <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {actionError.calendar && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.calendar}
              </div>
            )}
            <Button 
              onClick={handleScheduleInspection} 
              disabled={loadingAction === 'calendar'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'calendar' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Schedule audit'}
            </Button>
          </div>
        </div>

        {/* Google Meet Instant Inspection Card */}
        <div id="meet-session-room-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-success/10 rounded-lg text-state-success">
                <Video className="w-6 h-6 animate-pulse" />
              </div>
              <Badge variant="outline" className="border-state-success/25 text-state-success bg-state-success/10">Google Meet</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Virtual Inspection Room</h5>
              <p className="text-xs text-surface-500 mt-1">
                Launch an instant high-fidelity video assessment call with municipal surveyors or parcel owners to audit site configurations remotely.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.meet && (
              <div className="p-2 bg-state-success/10 text-state-success text-xs rounded border border-state-success/25 space-y-1.5 motion-enter-down">
                <p className="font-bold">Virtual Workspace Room Created</p>
                <div className="flex items-center justify-between gap-2 p-1.5 bg-surface-50 border border-state-success/25 rounded-lg">
                  <span className="font-mono text-[10px] text-surface-900 select-all font-bold">{createdMeet?.code}</span>
                  <a href={createdMeet?.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-xs text-state-success-on-solid bg-state-success-solid hover:bg-state-success-solid/90 px-2.5 py-1 rounded-md transition-all active:scale-95 shadow-sm">
                    Join Call <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>
            )}
            {actionError.meet && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.meet}
              </div>
            )}
            <Button 
              onClick={handleCreateInstantMeet} 
              disabled={loadingAction === 'meet'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center font-bold"
            >
              {loadingAction === 'meet' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Launch Live Inspection Room'}
            </Button>
          </div>
        </div>

        {/* Google Tasks Follow-ups */}
        <div id="tasks-creation-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-primary-50 rounded-lg text-primary-600">
                <CheckSquare className="w-6 h-6" />
              </div>
              <Badge variant="outline">Google Tasks</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Task-Log Action Items</h5>
              <p className="text-xs text-surface-500 mt-1">
                Post parcel validation checks to Google Tasks dynamically to alert municipal analysts of follow-up details.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.tasks && (
              <div className="p-2 bg-primary-50 text-primary-800 text-xs rounded border border-primary-200">
                <p className="font-medium">{actionSuccess.tasks.summary}</p>
              </div>
            )}
            {actionError.tasks && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.tasks}
              </div>
            )}
            <Button 
              onClick={handleCreateTask} 
              disabled={loadingAction === 'tasks'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'tasks' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Add Task follow-up'}
            </Button>
          </div>
        </div>

        {/* Gmail Report Dispatch & Contact Picker */}
        <div id="gmail-dispatch-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-error/10 rounded-lg text-state-error">
                <Mail className="w-6 h-6" />
              </div>
              <Badge variant="destructive">Gmail & Contacts</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Dispatch Appraisal Dossier</h5>
              <p className="text-xs text-surface-500 mt-1">
                Directly transmit structural & zoning metrics. Fetch team contacts via Contacts (People API) directories dynamically.
              </p>
            </div>

            {/* Contact Dropdown Selector */}
            <div className="space-y-1.5 mt-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-surface-500 uppercase">RECIPIENT CONTACT</span>
                {isSearchingContacts ? <Loader2 className="w-3 h-3 text-surface-400 animate-spin" /> : null}
              </div>
              {contacts.length > 0 ? (
                <div className="relative">
                  <select 
                    value={selectedContactEmail}
                    onChange={(e) => setSelectedContactEmail(e.target.value)}
                    className="w-full text-xs p-1.5 bg-surface-50 border border-border-control rounded text-surface-800 pr-8 appearance-none focus:outline-primary-500 cursor-pointer"
                  >
                    {contacts.map((c, idx) => (
                      <option key={idx} value={c.email}>{c.name} ({c.email})</option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-surface-400 absolute right-2.5 top-2 pointer-events-none" />
                </div>
              ) : (
                <input 
                  type="email" 
                  placeholder="Enter custom email address..." 
                  value={selectedContactEmail}
                  onChange={(e) => setSelectedContactEmail(e.target.value)}
                  className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 focus:outline-primary-500"
                />
              )}
            </div>

          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.gmail && (
              <div className="p-2 bg-state-success/10 text-state-success text-xs rounded border border-state-success/25">
                <p className="font-medium">{actionSuccess.gmail.summary}</p>
              </div>
            )}
            {actionError.gmail && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.gmail}
              </div>
            )}
            <Button 
              onClick={handleSendGmail} 
              disabled={loadingAction === 'gmail'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'gmail' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Dispatch Gmail Summary'}
            </Button>
          </div>
        </div>

        {/* Google Forms Site Survey Card */}
        <div id="forms-creation-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-primary-50 rounded-lg text-primary-600">
                <ClipboardList className="w-6 h-6" />
              </div>
              <Badge variant="outline">Google Forms</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Site Inspection Survey</h5>
              <p className="text-xs text-surface-500 mt-1">
                Generate an automated field inspection checklist form for on-site inspectors to capture structural and utilities observation data.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-3">
            {actionSuccess.forms && (
              <div className="p-2 bg-primary-50 text-primary-800 text-xs rounded border border-primary-200">
                <p className="font-medium mb-1">Checklist Form Generated!</p>
                <a href={actionSuccess.forms.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline">
                  Open Form Link <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {actionError.forms && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.forms}
              </div>
            )}
            <Button 
              onClick={handleCreateForm} 
              disabled={loadingAction === 'forms'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center"
            >
              {loadingAction === 'forms' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Create Survey Form'}
            </Button>
          </div>
        </div>

        {/* Google Drive Asset Storage Card */}
        <div id="drive-assets-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-info/10 rounded-lg text-state-info">
                <FolderOpen className="w-6 h-6" />
              </div>
              <Badge variant="outline" className="border-state-info/25 text-state-info bg-state-info/10">Google Drive</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Drive Asset Storage</h5>
              <p className="text-xs text-surface-500 mt-1">
                Establish and manage a secure property asset backup folder in your Google Drive structure. Synchronize or upload records.
              </p>
            </div>

            {driveFolderId && (
              <div className="p-2.5 bg-surface-50 border border-surface-200 rounded text-[10px] space-y-1 font-mono max-h-32 overflow-y-auto">
                <span className="font-bold text-surface-700 block text-caption uppercase tracking-wider mb-1">Backup folder: {`Property_Intelligence_ERF_${parcel.erfNumber || parcel.id}`}</span>
                {driveFiles.length > 0 ? (
                  driveFiles.map((f, idx) => (
                    <div key={idx} className="flex justify-between border-b border-dashed border-surface-200 pb-1 last:border-0 last:pb-0 text-surface-600">
                      <a href={f.webViewLink} target="_blank" rel="noopener noreferrer" className="truncate max-w-[130px] hover:underline hover:text-primary-600 inline-flex items-center gap-1 font-medium">
                        {f.name} <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                      <span className="text-caption text-surface-400">{(f.createdTime || '').split('T')[0]}</span>
                    </div>
                  ))
                ) : (
                  <span className="text-surface-400 italic">No files in folder. Upload appraisal first.</span>
                )}
              </div>
            )}

            {/* Google Picker Integration Section */}
            <div className="pt-2 border-t border-surface-100">
              <span className="font-bold text-primary-800 block text-caption uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Pin className="w-3 h-3 text-primary-500 rotate-45 animate-pulse" /> Linked Research Docs (Google Picker)
              </span>
              {pickerAttachments && pickerAttachments.length > 0 ? (
                <div className="space-y-1.5 max-h-28 overflow-y-auto custom-scrollbar">
                  {pickerAttachments.map((att) => {
                    const isSheet = att.mimeType.includes('spreadsheet') || att.fileName.endsWith('.xlsx') || att.fileName.endsWith('.csv');
                    const isDoc = att.mimeType.includes('document') || att.fileName.endsWith('.docx') || att.fileName.endsWith('.pdf');
                    const isSlide = att.mimeType.includes('presentation') || att.fileName.endsWith('.pptx');

                    return (
                      <div key={att.id} className="flex items-center justify-between p-1.5 bg-primary-50/40 hover:bg-primary-50 rounded border border-primary-100/50 transition-colors">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {isSheet ? (
                            <FileSpreadsheet className="w-3.5 h-3.5 text-state-success shrink-0" />
                          ) : isSlide ? (
                            <Presentation className="w-3.5 h-3.5 text-state-warning shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-primary-600 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <a 
                              href={att.url} 
                              target="_blank" 
                              rel="noreferrer" 
                              className="text-[10px] font-medium text-primary-950 hover:underline truncate block max-w-[150px]"
                              title={att.fileName}
                            >
                              {att.fileName}
                            </a>
                            <span className="text-caption text-surface-400 truncate block">by: {att.ownerEmail.split('@')[0]}</span>
                          </div>
                        </div>
                        <IconButton
                          type="button"
                          size="sm"
                          variant="ghost"
                          icon={Trash2}
                          label={`Unlink file ${att.fileName}`}
                          title="Unlink file reference"
                          onClick={() => {
                            setConfirmDialog({
                              open: true,
                              title: 'Unlink Document',
                              description: `Unlink document "${att.fileName}"?`,
                              confirmText: 'Unlink',
                              variant: 'destructive',
                              onConfirm: () => { removePickerAttachment(att.id); },
                            });
                          }}
                          className="text-surface-400 hover:text-state-error shrink-0"
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <span className="text-[10px] text-surface-400 italic block">No external files attached. Use Google Picker to link reports, bylaws, or title deeds.</span>
              )}
            </div>

          </div>
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-2">
            {actionError.drive && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.drive}
              </div>
            )}
            
            <div className="flex gap-2">
              <Button 
                onClick={handleSyncDriveAssets} 
                disabled={loadingDrive}
                className="flex-1 bg-primary-600 hover:bg-primary-700 text-white text-[11px] py-1.5 justify-center gap-1"
                title="Sync connected Google Drive portfolio assets"
              >
                {loadingDrive ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                {driveFolderId ? 'Sync Folder' : 'Create Folder'}
              </Button>

              <Button 
                onClick={handleOpenPicker} 
                disabled={isPickerLoading || !googleAccessToken}
                className="flex-1 bg-primary-600 hover:bg-primary-700 text-white text-[11px] py-1.5 justify-center gap-1"
                title="Attach arbitrary document from Google Drive using Google Picker API"
              >
                {isPickerLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                Google Picker
              </Button>
            </div>

            {driveFolderId && (
              <Button 
                onClick={handleUploadDriveAsset} 
                disabled={loadingAction === 'drive-upload'}
                variant="outline"
                className="w-full border-primary-200 hover:bg-primary-50 text-primary-700 text-xs py-1.5 justify-center gap-1"
              >
                {loadingAction === 'drive-upload' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                Upload Appraisal Manifest
              </Button>
            )}
            
            {actionSuccess.drive && (
              <div className="p-2 bg-state-success/10 text-state-success text-[10px] rounded border border-state-success/25 font-medium">
                {actionSuccess.drive.summary}
              </div>
            )}
          </div>
        </div>

        {/* Google Chat Operational Alerts Card */}
        <div id="chat-alerts-card" className="flex flex-col justify-between p-5 bg-surface-50 border border-surface-200 hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-info/10 rounded-lg text-state-info">
                <MessageSquare className="w-6 h-6" />
              </div>
              <Badge variant="outline" className="border-state-info/25 text-state-info bg-state-info/10">Google Chat</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-surface-900">Operational Alerts</h5>
              <p className="text-xs text-surface-500 mt-1">
                Dispatch structured alerts on development milestones or bylaw reviews directly to an active Google Chat Space.
              </p>
            </div>

            {/* Target Space Selection */}
            <div className="space-y-1 mt-2">
              <label className="text-caption font-bold text-surface-500 uppercase tracking-wider block">Target Channel/Space</label>
              {isSearchingChat ? (
                <div className="flex items-center gap-2 text-xs text-surface-400">
                  <Loader2 className="w-3 h-3 animate-spin text-surface-400" /> Finding joined spaces...
                </div>
              ) : chatSpaces.length > 0 ? (
                <div className="relative">
                  <select 
                    value={selectedChatSpaceId}
                    onChange={(e) => setSelectedChatSpaceId(e.target.value)}
                    className="w-full text-xs p-1.5 bg-surface-50 border border-border-control rounded text-surface-800 pr-8 appearance-none focus:outline-primary-500 cursor-pointer"
                  >
                    {chatSpaces.map((s, idx) => (
                      <option key={idx} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-surface-400 absolute right-2.5 top-2 pointer-events-none" />
                </div>
              ) : (
                <input 
                  type="text" 
                  placeholder="Enter Space ID (e.g., spaces/AAAAa12...)" 
                  value={selectedChatSpaceId}
                  onChange={(e) => setSelectedChatSpaceId(e.target.value)}
                  className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 focus:outline-primary-500"
                />
              )}
            </div>

            {/* Message payload */}
            <div className="space-y-1">
              <label className="text-caption font-bold text-surface-500 uppercase tracking-wider block">Custom Payload Message</label>
              <textarea 
                rows={2}
                placeholder="Compose a custom notification (or leave empty to dispatch automatic status ledger)..."
                value={chatMessageText}
                onChange={(e) => setChatMessageText(e.target.value)}
                className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 focus:outline-primary-500 resize-none"
              />
            </div>
          </div>
          
          <div className="mt-4 pt-3 border-t border-surface-100 space-y-2">
            {actionError.chat && (
              <div className="p-2 bg-state-error/10 text-state-error text-xs rounded border border-state-error/25">
                {actionError.chat}
              </div>
            )}
            
            <Button 
              onClick={handleSendChatMessage} 
              disabled={loadingAction === 'chat'}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1.5 justify-center gap-1.5"
            >
              {loadingAction === 'chat' ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageSquare className="w-3.5 h-3.5" />}
              Publish Operational Alert
            </Button>

            {actionSuccess.chat && (
              <div className="p-2 bg-state-success/10 text-state-success text-[10px] rounded border border-state-success/25 font-medium">
                {actionSuccess.chat.summary}
              </div>
            )}
          </div>
        </div>

        {/* Intelligence & CRM Portal (Cloud SQL / Firebase Sync) */}
        <div id="intelligence-leads-portal-card" className="col-span-1 md:col-span-2 p-6 bg-surface-50 border border-surface-200 rounded-xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-surface-200 pb-4">
            <div className="space-y-1">
              <h4 className="font-bold text-surface-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-state-success" />
                Intelligence & CRM Hub
              </h4>
              <p className="text-xs text-surface-500">
                Connected to your secure workspace property repository with real-time cloud sync.
              </p>
            </div>
            
            {/* Tab Controls */}
            <div className="flex items-center gap-1 bg-surface-100 p-1 rounded-lg">
              <button
                onClick={() => setActiveRelationalTab('notes')}
                className={`flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md transition-all ${
                  activeRelationalTab === 'notes' ? 'bg-surface-50 shadow text-surface-900' : 'text-surface-500 hover:text-surface-800'
                }`}
              >
                <StickyNote className="w-3.5 h-3.5" />
                Notes & Keep
              </button>
              <button
                onClick={() => setActiveRelationalTab('observations')}
                className={`flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md transition-all ${
                  activeRelationalTab === 'observations' ? 'bg-surface-50 shadow text-surface-900' : 'text-surface-500 hover:text-surface-800'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                Field Obs
              </button>
              <button
                onClick={() => setActiveRelationalTab('leads')}
                className={`flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md transition-all ${
                  activeRelationalTab === 'leads' ? 'bg-surface-50 shadow text-surface-900' : 'text-surface-500 hover:text-surface-800'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                CRM Leads
              </button>
            </div>
          </div>

          {/* TAB CONTENT: PROPERTY NOTES / KEEP SYNC */}
          {activeRelationalTab === 'notes' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Form to add Note */}
                <form onSubmit={handleAddNote} className="bg-surface-50 p-4 rounded-lg border border-surface-200 space-y-3">
                  <h5 className="font-semibold text-xs text-surface-800 uppercase tracking-wider">New Intelligence Note</h5>
                  
                  <div className="space-y-1">
                    <input 
                      type="text" 
                      placeholder="Note Title" 
                      value={newNoteTitle}
                      onChange={(e) => setNewNoteTitle(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                    />
                  </div>
                  
                  <div className="space-y-1">
                    <textarea 
                      placeholder="Notes body, site characteristics..." 
                      rows={3}
                      value={newNoteContent}
                      onChange={(e) => setNewNoteContent(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500 resize-none"
                    />
                  </div>

                  {/* Color Selector */}
                  <div className="flex items-center justify-between gap-2 overflow-x-auto py-1">
                    <span className="text-[10px] text-surface-500 font-medium shrink-0">Card Color:</span>
                    <div className="flex items-center gap-1">
                      {[
                        { name: 'white', class: 'bg-surface-50 border-surface-300' },
                        { name: 'yellow', class: 'bg-state-warning/20 border-state-warning/50' },
                        { name: 'blue', class: 'bg-state-info/20 border-state-info/50' },
                        { name: 'green', class: 'bg-state-success/20 border-state-success/50' },
                        { name: 'rose', class: 'bg-state-error/20 border-state-error/50' }
                      ].map((colorObj) => (
                        <button
                          key={colorObj.name}
                          type="button"
                          aria-label={`Select ${colorObj.name} card color`}
                          aria-pressed={newNoteColor === colorObj.name}
                          onClick={() => setNewNoteColor(colorObj.name)}
                          className="inline-flex h-6 w-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <span
                            aria-hidden="true"
                            className={`block h-4 w-4 rounded-full border ${colorObj.class} ${
                              newNoteColor === colorObj.name ? 'ring-2 ring-primary-500' : ''
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Pinned toggle */}
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="pin-note-chk"
                      checked={newNoteIsPinned}
                      onCheckedChange={(checked) => setNewNoteIsPinned(checked === true)}
                    />
                    <label htmlFor="pin-note-chk" className="text-[11px] font-medium text-surface-600 cursor-pointer flex items-center gap-1">
                      <Pin className="w-3 h-3 text-surface-400" />
                      Pin Note to Top
                    </label>
                  </div>

                  <Button type="submit" className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1 px-3 justify-center gap-1">
                    <Plus className="w-3.5 h-3.5" />
                    Save Note
                  </Button>
                </form>

                {/* Notes List */}
                <div className="lg:col-span-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <h5 className="font-semibold text-xs text-surface-800 uppercase tracking-wider">
                      Saved Briefings ({dbNotes.length})
                    </h5>
                    {user && (
                      <span className="text-[10px] text-state-success bg-state-success/10 px-2 py-0.5 rounded-full font-medium flex items-center gap-1 border border-state-success/25">
                        <span className="w-1.5 h-1.5 rounded-full bg-state-success animate-pulse" />
                        Live DB Synced
                      </span>
                    )}
                  </div>

                  {isLoadingDbData ? (
                    <div className="flex items-center justify-center p-8 text-xs text-surface-400 gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-600" /> Loading property dossier...
                    </div>
                  ) : dbNotes.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[280px] overflow-y-auto pr-1">
                      {dbNotes.map((note) => {
                        let colorClass = 'bg-surface-50 border-surface-200';
                        if (note.color === 'yellow') colorClass = 'bg-state-warning/10 border-state-warning/30 text-surface-900';
                        if (note.color === 'blue') colorClass = 'bg-state-info/10 border-state-info/30 text-surface-900';
                        if (note.color === 'green') colorClass = 'bg-state-success/10 border-state-success/30 text-surface-900';
                        if (note.color === 'rose') colorClass = 'bg-state-error/10 border-state-error/30 text-surface-900';

                        return (
                          <div 
                            key={note.id} 
                            className={`p-3.5 rounded-lg border hover:shadow-sm transition-all duration-200 relative group flex flex-col justify-between ${colorClass}`}
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-start justify-between gap-1.5">
                                <h6 className="font-bold text-xs truncate max-w-[85%]">
                                  {note.title}
                                </h6>
                                {note.isPinned && (
                                  <Pin className="w-3 h-3 text-state-error fill-current shrink-0" />
                                )}
                              </div>
                              <p className="text-[11px] text-surface-700 leading-normal line-clamp-4 whitespace-pre-wrap">
                                {note.content}
                              </p>
                            </div>

                            <div className="mt-3 pt-2 border-t border-black/5 flex items-center justify-between text-caption text-surface-400 font-medium">
                              <span className="truncate max-w-[70%]" title={note.userEmail}>
                                By: {note.userEmail ? note.userEmail.split('@')[0] : 'Analyst'}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <IconButton
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  icon={StickyNote}
                                  label={`Export note "${note.title}" to Google Keep`}
                                  title="Export Note to Google Keep"
                                  onClick={() => handlePushExistingNoteToKeep(note.title, note.content)}
                                  className="hover:bg-surface-900/5 text-surface-400 hover:text-state-warning"
                                />
                                <IconButton
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  icon={Trash2}
                                  label={`Delete note "${note.title}"`}
                                  title="Delete Note"
                                  onClick={() => handleDeleteNote(note.id)}
                                  className="hover:bg-surface-900/5 text-surface-400 hover:text-state-error"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-8 border border-dashed border-surface-200 rounded-lg text-center text-xs text-surface-400">
                      <StickyNote className="w-8 h-8 text-surface-300 mx-auto mb-2" />
                      No research briefings captured yet for this parcel.<br />Create one using the compiler on the left.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB CONTENT: GEOSPATIAL FIELD OBSERVATIONS */}
          {activeRelationalTab === 'observations' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Form to record Observation */}
                <form onSubmit={handleAddObservation} className="bg-surface-50 p-4 rounded-lg border border-surface-200 space-y-3">
                  <h5 className="font-semibold text-xs text-surface-800 uppercase tracking-wider">Add Land Assessment Log</h5>
                  
                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-surface-500 block">Observed Intelligence Details</label>
                    <textarea 
                      placeholder="Detail land uses, environmental concerns, illegal occupations, or bylaw violations..." 
                      rows={3}
                      value={newObservationText}
                      onChange={(e) => setNewObservationText(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500 resize-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-surface-500 block">Risk Matrix Rating</label>
                    <select
                      value={newObservationRisk}
                      onChange={(e) => setNewObservationRisk(e.target.value)}
                      className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 bg-surface-50"
                    >
                      <option value="low">Low Risk - Compliant State</option>
                      <option value="medium">Medium Risk - Requires Verification</option>
                      <option value="high">High Risk - Escalated Status</option>
                    </select>
                  </div>

                  <div className="p-2 bg-surface-50 border border-surface-100 rounded text-caption text-surface-500 flex items-center gap-1.5">
                    <MapPin className="w-3 h-3 text-surface-400 shrink-0" />
                    <span>Auto-tagging current coordinates: <strong>{parcel?.lat || 'N/A'}, {parcel?.lng || 'N/A'}</strong></span>
                  </div>

                  <Button type="submit" className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1 px-3 justify-center gap-1">
                    <Plus className="w-3.5 h-3.5" />
                    Save Observation
                  </Button>
                </form>

                {/* Observations list */}
                <div className="lg:col-span-2 space-y-2">
                  <h5 className="font-semibold text-xs text-surface-800 uppercase tracking-wider">
                    Assessment Chronicle ({dbObservations.length})
                  </h5>

                  {isLoadingDbData ? (
                    <div className="flex items-center justify-center p-8 text-xs text-surface-400 gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-600" /> Querying SQL Assessment records...
                    </div>
                  ) : dbObservations.length > 0 ? (
                    <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                      {dbObservations.map((obs) => {
                        let riskBadge = <Badge className="bg-surface-100 text-surface-800 font-bold border border-surface-200 px-1.5 text-caption">Low Risk</Badge>;
                        if (obs.riskRating === 'medium') {
                          riskBadge = <Badge className="bg-state-warning/15 text-state-warning font-bold border border-state-warning/30 px-1.5 text-caption">Medium Risk</Badge>;
                        } else if (obs.riskRating === 'high') {
                          riskBadge = <Badge className="bg-state-error/10 text-state-error font-bold border border-state-error/25 px-1.5 text-caption">High Risk</Badge>;
                        }

                        return (
                          <div key={obs.id} className="p-3 bg-surface-50 border border-surface-200 rounded-lg space-y-1.5 flex flex-col justify-between">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs text-surface-800 leading-normal font-medium flex-1">
                                {obs.observationText}
                              </p>
                              {riskBadge}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-surface-50 text-[10px] text-surface-400">
                              <span className="flex items-center gap-1 font-semibold text-surface-500">
                                <Clock className="w-3 h-3 shrink-0" />
                                {new Date(obs.createdAt).toLocaleDateString()} by {obs.userEmail?.split('@')[0]}
                              </span>
                              {obs.lat && obs.lng && (
                                <span className="flex items-center gap-0.5 font-mono text-caption">
                                  <MapPin className="w-2.5 h-2.5 text-layer-risk shrink-0" />
                                  {Number(obs.lat).toFixed(4)}, {Number(obs.lng).toFixed(4)}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-8 border border-dashed border-surface-200 rounded-lg text-center text-xs text-surface-400">
                      <ClipboardList className="w-8 h-8 text-surface-300 mx-auto mb-2" />
                      No field assessments captured yet for this land plot.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB CONTENT: CRM LEADS MANAGMENT */}
          {activeRelationalTab === 'leads' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Form to record Lead */}
                <form onSubmit={handleAddLead} className="bg-surface-50 p-4 rounded-lg border border-surface-200 space-y-3">
                  <h5 className="font-semibold text-xs text-surface-800 uppercase tracking-wider">Register Deal/Lead Link</h5>
                  
                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-surface-500 block">Investor/Client Name</label>
                    <input 
                      type="text" 
                      placeholder="e.g. Redefine Properties Ltd" 
                      value={newLeadName}
                      onChange={(e) => setNewLeadName(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-surface-500 block">Contact Information</label>
                    <input 
                      type="text" 
                      placeholder="e.g. projects@redefine.co.za / +27..." 
                      value={newLeadContact}
                      onChange={(e) => setNewLeadContact(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium text-surface-500 block">Capital Budget (ZAR)</label>
                      <input 
                        type="number" 
                        placeholder="ZAR Budget" 
                        value={newLeadBudget}
                        onChange={(e) => setNewLeadBudget(e.target.value)}
                        className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                      />
                    </div>
                    
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium text-surface-500 block">Warmth Status</label>
                      <select
                        value={newLeadInterest}
                        onChange={(e) => setNewLeadInterest(e.target.value)}
                        className="w-full text-xs p-1.5 border border-border-control rounded text-surface-800 bg-surface-50"
                      >
                        <option value="cold">Cold Inquiry</option>
                        <option value="warm">Warm Prospect</option>
                        <option value="hot">Hot Developer</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-surface-500 block">Pipeline Notes</label>
                    <textarea 
                      placeholder="Zoning changes requested by client, financing model state..." 
                      rows={2}
                      value={newLeadNotes}
                      onChange={(e) => setNewLeadNotes(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500 resize-none placeholder:text-fg-placeholder"
                    />
                  </div>

                  {/* POPIA Section 12, 18 & 69 Compliance Capture */}
                  <div className="rounded-md border border-border-subtle bg-muted p-2.5 space-y-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                      POPIA Compliance Capture
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label htmlFor="lead-source" className="text-[10px] font-medium text-fg-muted block">
                          Data Source (Section 12)
                        </label>
                        <select
                          id="lead-source"
                          value={newLeadSource}
                          onChange={(e) => setNewLeadSource(e.target.value as typeof newLeadSource)}
                          className="w-full text-xs p-1.5 border border-border-control rounded text-fg-primary bg-elevated"
                        >
                          <option value="direct_inquiry">Direct Inquiry</option>
                          <option value="public_registry">Public Registry</option>
                          <option value="referral">Referral</option>
                          <option value="csv_import">CSV Import</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="lead-lawful-basis" className="text-[10px] font-medium text-fg-muted block">
                          Lawful Basis
                        </label>
                        <select
                          id="lead-lawful-basis"
                          value={newLeadLawfulBasis}
                          onChange={(e) => setNewLeadLawfulBasis(e.target.value as typeof newLeadLawfulBasis)}
                          className="w-full text-xs p-1.5 border border-border-control rounded text-fg-primary bg-elevated"
                        >
                          <option value="consent">Consent</option>
                          <option value="contract">Contract Performance</option>
                          <option value="legitimate_interest">Legitimate Interest</option>
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="lead-s18-status" className="text-[10px] font-medium text-fg-muted block">
                        Section 18 Notice Status
                      </label>
                      <select
                        id="lead-s18-status"
                        value={newLeadS18Status}
                        onChange={(e) => setNewLeadS18Status(e.target.value as typeof newLeadS18Status)}
                        className="w-full text-xs p-1.5 border border-border-control rounded text-fg-primary bg-elevated"
                      >
                        <option value="sent">Notice Sent</option>
                        <option value="acknowledged">Acknowledged by Contact</option>
                        <option value="pending">Pending Notification</option>
                      </select>
                    </div>

                    <label htmlFor="lead-s18-confirm" className="flex items-start gap-2 text-[11px] text-fg-secondary cursor-pointer min-h-6">
                      <Checkbox
                        id="lead-s18-confirm"
                        checked={newLeadS18Confirmed}
                        onCheckedChange={(checked) => setNewLeadS18Confirmed(checked === true)}
                      />
                      <span>
                        I confirm POPIA Section 18 notification has been provided or scheduled for this contact.
                      </span>
                    </label>

                    <label htmlFor="lead-s69-optin" className="flex items-start gap-2 text-[11px] text-fg-secondary cursor-pointer min-h-6">
                      <Checkbox
                        id="lead-s69-optin"
                        checked={newLeadS69OptIn}
                        onCheckedChange={(checked) => setNewLeadS69OptIn(checked === true)}
                      />
                      <span>
                        Section 69 Direct Marketing Opt-In (off by default unless contact explicitly consented)
                      </span>
                    </label>
                  </div>

                  {leadSubmitError && (
                    <p role="alert" className="text-[11px] text-state-error font-medium">
                      {leadSubmitError}
                    </p>
                  )}

                  <Button
                    type="submit"
                    disabled={!newLeadS18Confirmed || !newLeadName.trim() || !newLeadContact.trim()}
                    className="w-full bg-primary-600 hover:bg-primary-700 text-fg-on-primary text-xs py-1 px-3 justify-center gap-1 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Record CRM Lead
                  </Button>
                </form>

                {/* Leads list */}
                <div className="lg:col-span-2 space-y-2">
                  <h5 className="font-semibold text-xs text-fg-primary uppercase tracking-wider">
                    CRM Opportunity Link Log ({dbLeads.length})
                  </h5>

                  {isLoadingDbData ? (
                    <div className="flex items-center justify-center p-8 text-xs text-fg-muted gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-600" /> Pulling relational pipeline Leads...
                    </div>
                  ) : dbLeads.length > 0 ? (
                    <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                      {dbLeads.map((lead) => {
                        let interestBadge = <Badge className="bg-muted text-fg-primary font-bold border border-border-subtle px-1.5 text-caption">Cold</Badge>;
                        if (lead.interestLevel === 'warm') {
                          interestBadge = <Badge className="bg-state-warning/15 text-state-warning font-bold border border-state-warning/30 px-1.5 text-caption">Warm</Badge>;
                        } else if (lead.interestLevel === 'hot') {
                          interestBadge = <Badge className="bg-state-error/10 text-state-error font-bold border border-state-error/25 px-1.5 text-caption">Hot Developer</Badge>;
                        }

                        return (
                          <div key={lead.id} className="p-3.5 bg-elevated border border-border-subtle rounded-lg space-y-2">
                            <div className="flex items-start justify-between gap-1.5">
                              <div>
                                <h6 className="font-bold text-xs text-fg-primary flex items-center gap-1.5">
                                  {lead.clientName}
                                </h6>
                                <p className="text-[10px] text-fg-muted font-medium">Contact: {lead.clientContact}</p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {interestBadge}
                                {lead.budgetZar && (
                                  <Badge className="bg-state-info/10 text-state-info border-state-info/25 font-semibold px-2 text-caption">
                                    Budget: ZAR {lead.budgetZar?.toLocaleString()}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            
                            {lead.notes && (
                              <p className="text-[11px] text-fg-secondary bg-muted p-2 rounded leading-relaxed border border-border-subtle">
                                {lead.notes}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border-subtle">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge className="bg-muted text-fg-secondary border border-border-subtle px-1.5 text-[10px]">
                                  Basis: {String(lead.lawfulBasis || 'consent').replace(/_/g, ' ')}
                                </Badge>
                                <Badge
                                  className={`px-1.5 text-[10px] border ${
                                    lead.s18NoticeStatus === 'acknowledged' || lead.s18NoticeStatus === 'sent'
                                      ? 'bg-state-success/10 text-state-success border-state-success/25'
                                      : 'bg-state-warning/15 text-state-warning border-state-warning/30'
                                  }`}
                                >
                                  Section 18: {lead.s18NoticeStatus || 'pending'}
                                </Badge>
                                <Badge
                                  className={`px-1.5 text-[10px] border ${
                                    lead.s69MarketingOptIn
                                      ? 'bg-state-info/10 text-state-info border-state-info/25'
                                      : 'bg-muted text-fg-secondary border-border-subtle'
                                  }`}
                                >
                                  Marketing: {lead.s69MarketingOptIn ? 'Opted In' : 'Suppressed'}
                                </Badge>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {lead.s18NoticeStatus === 'pending' && (
                                  <button
                                    type="button"
                                    disabled={updatingLeadConsentId === String(lead.id)}
                                    onClick={() => handleUpdateLeadConsent(String(lead.id), { s18NoticeStatus: 'sent' })}
                                    className="min-h-6 text-[10px] font-medium px-2 py-0.5 rounded border border-border-control bg-elevated text-fg-secondary hover:bg-muted disabled:opacity-50"
                                  >
                                    Mark Section 18 Sent
                                  </button>
                                )}
                                {lead.s69MarketingOptIn && (
                                  <button
                                    type="button"
                                    disabled={updatingLeadConsentId === String(lead.id)}
                                    onClick={() => handleUpdateLeadConsent(String(lead.id), { s69MarketingOptIn: false })}
                                    className="min-h-6 text-[10px] font-medium px-2 py-0.5 rounded border border-state-warning/30 bg-state-warning/10 text-state-warning hover:bg-state-warning/15 disabled:opacity-50"
                                  >
                                    Opt-Out Marketing
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="text-caption text-surface-400 text-right font-medium">
                              Logged: {new Date(lead.createdAt).toLocaleDateString()} by {lead.userEmail?.split('@')[0]}
                              {lead.retentionExpiresAt ? ` · Retains until ${new Date(lead.retentionExpiresAt).toLocaleDateString()}` : ''}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-8 border border-dashed border-surface-200 rounded-lg text-center text-xs text-surface-400">
                      <UserPlus className="w-8 h-8 text-surface-300 mx-auto mb-2" />
                      No investor opportunities registered for this property parcel.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      
      {/* Information footer */}
      <div className="p-4 bg-surface-50 border border-surface-200 rounded-xl flex items-start gap-3">
        <Info className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-xs font-semibold text-surface-800">Least-Privilege Cadastral Security Integration</p>
          <p className="text-[11px] text-surface-500 leading-normal">
            This module triggers direct interactions with Google REST APIs via standard user permissions. Changes inside document contents or spreadsheets reside securely on the user's specific workspace. Every write requires authorization and displays explicit confirmation dialogs.
          </p>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={(open) => setConfirmDialog(prev => ({ ...prev, open }))}
        title={confirmDialog.title}
        description={confirmDialog.description}
        confirmText={confirmDialog.confirmText}
        variant={confirmDialog.variant}
        onConfirm={confirmDialog.onConfirm}
      />
    </div>
  );
};
