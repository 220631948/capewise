/**
 * ============================================================
 * FILE: src/components/workspace/PropertyWorkspacePanel.tsx
 * PURPOSE:
 *   Property workspace panel for a selected parcel, providing relational DB
 *   notes, field observations, and CRM leads through /api/db endpoints alongside
 *   user-initiated Google Meet virtual inspection rooms (Meet-only incremental
 *   OAuth consent) and read/unlink access for existing Firestore attachment refs.
 *
 * RESPONSIBILITIES:
 *   - CRUD relational notes, field observations and CRM leads via /api/db
 *   - Provision Google Meet virtual inspection rooms via incremental Meet-only consent
 *   - Display/unlink previously stored Firestore property_attachments references
 *
 * ARCHITECTURE ROLE:
 *   Client-side property workspace orchestrator; bridges Cloud SQL relational
 *   data and user-initiated Google Meet provisioning for the property workflow.
 *
 * KEY ELEMENTS:
 *   - PropertyWorkspacePanel (React.FC component)
 *   - confirmDialog state (ConfirmDialog integration)
 *   - Relational DB fetch/write helpers (fetchDbData and handlers)
 *   - handleCreateInstantMeet (incremental Meet-only OAuth + createGoogleMeetSpace)
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useAuth, googleAccessToken, requestGoogleMeetAccess)
 *   - @/hooks/usePropertyAttachments (existing Firestore attachment records)
 *   - @/services/googleMeetService (createGoogleMeetSpace)
 *   - @/utils/apiConfig (isAbortError)
 *   - @/components/ui (Button, Badge), ConfirmDialog, useToast
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     parcel, valuation, risk, insights (props)
 *   Output:
 *     Rendered workspace panel; relational writes via /api/db; user-initiated
 *     Google Meet space creation via POST https://meet.googleapis.com/v2/spaces
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Mapped Google Meet account mismatch and credential-in-use errors
 *     via formatGoogleMeetAuthError in handleCreateInstantMeet.
 *   - 2026-12-31: Removed all non-Meet Google Workspace integrations (Contacts/People,
 *     Gmail, Chat, Keep, Drive, Docs, Sheets, Slides, Calendar, Tasks, Forms, Picker)
 *     and background harvesting effects; wired Meet creation to incremental Meet-only
 *     OAuth consent.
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
 *   - 2026-12-31: Removed unused legacy Google Keep note creation
 *     handler; manual Google Keep exports use handlePushExistingNoteToKeep.
 *
 * AI AGENT NOTES:
 *   - The property ID used for relational lookups is
 *     parcel.erfNumber || parcel.id || 'unknown'.
 * ============================================================
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { usePropertyAttachments } from '@/hooks/usePropertyAttachments';
import { createGoogleMeetSpace, formatGoogleMeetAuthError } from '@/services/googleMeetService';
import { isAbortError } from '@/utils/apiConfig';
import {
  FileSpreadsheet,
  FileText,
  Presentation,
  Video,
  Loader2,
  ExternalLink,
  Info,
  ClipboardList,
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
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

interface PropertyWorkspacePanelProps {
  parcel: any;
  valuation: any;
  risk: any;
  insights?: string | null;
}

const getErrorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

export const PropertyWorkspacePanel = ({ parcel, valuation, risk, insights }: PropertyWorkspacePanelProps) => {
  void valuation;
  void risk;
  void insights;
  const { user, claims, googleAccessToken, requestGoogleMeetAccess } = useAuth();
  const userId: string | null = user?.uid ?? null;
  const tenantId: string | null = typeof claims?.tenantId === 'string' ? claims.tenantId : null;
  const propId: string | null = parcel ? String(parcel.erfNumber || parcel.id || 'unknown') : null;
  const { attachments: pickerAttachments, removeAttachment: removePickerAttachment } = usePropertyAttachments(propId ?? 'unknown');
  const { toast } = useToast();

  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    isLoading?: boolean;
    title: string;
    description: string;
    confirmText?: string;
    variant?: 'default' | 'destructive';
    onConfirm: () => void | Promise<void>;
    onCloseAutoFocus?: (event: Event) => void;
    fallbackFocusRef?: React.RefObject<HTMLElement | null>;
  }>({ open: false, isLoading: false, title: '', description: '', onConfirm: () => {} });
  
  // Local state
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<Record<string, { url?: string; summary?: string; id?: string } | null>>({});
  const [actionError, setActionError] = useState<Record<string, string | null>>({});

  // ----------------------------------------
  // RELATIONAL DATABASE & CRM LOGIC STATES
  // ----------------------------------------
  const [dbNotes, setDbNotes] = useState<any[]>([]);
  const notesEmptyFallbackRef = useRef<HTMLDivElement | null>(null);
  const noteKeys = React.useMemo(() => dbNotes.map((n) => String(n.id)), [dbNotes]);
  const {
    registerItemRef: registerNoteRef,
    prepareDeleteFocus: prepareNoteDeleteFocus,
    onDialogCloseAutoFocus: handleNoteDialogCloseAutoFocus,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: noteKeys,
    fallbackRef: notesEmptyFallbackRef,
  });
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
      isLoading: false,
      title: 'Delete Intelligence Note',
      description: 'Are you certain you wish to delete this intelligence note record? This action cannot be undone.',
      confirmText: 'Delete',
      variant: 'destructive',
      onCloseAutoFocus: handleNoteDialogCloseAutoFocus,
      fallbackFocusRef: notesEmptyFallbackRef,
      onConfirm: async () => {
        if (inFlight) return;
        inFlight = true;
        setConfirmDialog((prev) => ({ ...prev, isLoading: true }));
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
          prepareNoteDeleteFocus(String(noteId));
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
          setConfirmDialog((prev) => ({ ...prev, open: false, isLoading: false }));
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
    if (!newLeadName.trim() || !newLeadContact.trim()) return;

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
          notes: newLeadNotes.trim() || null
        })
      });

      if (res.ok) {
        setNewLeadName('');
        setNewLeadContact('');
        setNewLeadInterest('cold');
        setNewLeadBudget('');
        setNewLeadNotes('');
        void fetchLeads(propId, { Authorization: `Bearer ${idToken}` }, dbFetchAbortRef.current?.signal);
      }
    } catch (err) {
      console.error('Failed recording CRM pipeline lead:', err);
    }
  };

  const [createdMeet, setCreatedMeet] = useState<{ url: string; code: string } | null>(null);

  // Google Meet Instant Video Room Provisioning (incremental Meet-only OAuth consent)
  const handleCreateInstantMeet = async () => {
    setConfirmDialog({
      open: true,
      title: 'Create Google Meet Room',
      description: `Create a dynamic, secure Google Meet room for ERF ${parcel?.erfNumber || parcel?.id}?`,
      confirmText: 'Create Room',
      onConfirm: async () => {
        setLoadingAction('meet');
        setActionSuccess(prev => ({ ...prev, meet: null }));
        setActionError(prev => ({ ...prev, meet: null }));

        try {
          let activeToken = googleAccessToken;
          if (!activeToken) {
            if (!requestGoogleMeetAccess) {
              throw new Error('Google Meet access is required to create a virtual inspection room.');
            }
            activeToken = await requestGoogleMeetAccess();
            if (!activeToken) {
              throw new Error('Google Meet authorization was not completed. Please authorize Google Meet to create a room.');
            }
          }

          const { meetingUri: url, meetingCode: code } = await createGoogleMeetSpace(activeToken);

          setCreatedMeet({ url, code });

          const idToken = await user?.getIdToken();
          if (idToken) {
            // Log this virtual inspection meeting room to the field observations list
            await fetch(`/api/db/field-observations/${parcel?.erfNumber || parcel?.id || 'unknown'}`, {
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
          setActionError(prev => ({
            ...prev,
            meet: formatGoogleMeetAuthError(err, 'Error creating video room', user?.email),
          }));
        } finally {
          setLoadingAction(null);
        }
      },
    });
  };

  return (
    <div id="workspace-active-panel" className="space-y-6">
      {/* Grid of Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {/* Google Meet Instant Inspection Card */}
        <div id="meet-session-room-card" className="flex flex-col justify-between p-5 bg-canvas border border-border-default hover:border-primary-400 rounded-xl transition-all duration-300 hover:shadow-md">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-state-success/10 rounded-lg text-state-success">
                <Video className="w-6 h-6" />
              </div>
              <Badge variant="outline" className="border-state-success/25 text-state-success bg-state-success/10">Google Meet</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-fg-primary">Virtual Inspection Room</h5>
              <p className="text-xs text-fg-secondary mt-1">
                Launch an instant Google Meet video call with municipal surveyors or parcel owners. Meet-only authorization is requested on demand and revoked on sign-out.
              </p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-border-default space-y-3">
            {actionSuccess.meet && (
              <div className="p-2 bg-state-success/10 text-state-success text-xs rounded border border-state-success/25 space-y-1.5 motion-enter-down">
                <p className="font-bold">Virtual Workspace Room Created</p>
                <div className="flex items-center justify-between gap-2 p-1.5 bg-canvas border border-state-success/25 rounded-lg">
                  <span className="font-mono text-[10px] text-fg-primary select-all font-bold">{createdMeet?.code}</span>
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

        {/* Local Dossier & Retired Workspace Integrations Notice */}
        <div id="workspace-retired-notice-card" className="flex flex-col justify-between p-5 bg-canvas border border-border-default rounded-xl md:col-span-1 lg:col-span-2">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="p-2.5 bg-primary-tint rounded-lg text-fg-primary-tint">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <Badge variant="secondary">Privacy &amp; Least Privilege</Badge>
            </div>
            <div>
              <h5 className="font-semibold text-fg-primary">Local Dossier Export &amp; Workspace Privacy</h5>
              <p className="text-xs text-fg-secondary mt-1 leading-relaxed">
                To protect your account and third-party contact privacy, direct Google Workspace integrations (Gmail, Contacts, Drive, Docs, Sheets, Slides, Calendar, Tasks, Forms, Chat, and Keep) have been retired. Property notes, field observations, and leads save directly to your CapeWise workspace. Use the parcel dossier export or copy controls to share summaries externally.
              </p>
            </div>
            {pickerAttachments && pickerAttachments.length > 0 && (
              <div className="pt-3 border-t border-border-default space-y-1.5">
                <span className="font-bold text-fg-secondary block text-caption uppercase tracking-wider">
                  Previously Linked Documents ({pickerAttachments.length})
                </span>
                <div className="space-y-1.5 max-h-28 overflow-y-auto">
                  {pickerAttachments.map((att) => {
                    const isSheet = att.mimeType.includes('spreadsheet') || att.fileName.endsWith('.xlsx') || att.fileName.endsWith('.csv');
                    const isSlide = att.mimeType.includes('presentation') || att.fileName.endsWith('.pptx');

                    return (
                      <div key={att.id} className="flex items-center justify-between p-1.5 bg-muted/50 rounded border border-border-default">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {isSheet ? (
                            <FileSpreadsheet className="w-3.5 h-3.5 text-state-success shrink-0" />
                          ) : isSlide ? (
                            <Presentation className="w-3.5 h-3.5 text-state-warning shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-fg-primary-tint shrink-0" />
                          )}
                          <a
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] font-medium text-fg-primary hover:underline truncate block max-w-[220px]"
                            title={att.fileName}
                          >
                            {att.fileName}
                          </a>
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
                          className="text-fg-secondary hover:text-state-error shrink-0"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Intelligence & CRM Portal (Cloud SQL / Firebase Sync) */}
        <div id="intelligence-leads-portal-card" className="col-span-1 md:col-span-2 p-6 bg-canvas border border-border-default rounded-xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border-default pb-4">
            <div className="space-y-1">
              <h4 className="font-bold text-fg-primary flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-state-success" />
                Intelligence & CRM Hub
              </h4>
              <p className="text-xs text-fg-secondary">
                Connected to your secure workspace property repository with real-time cloud sync.
              </p>
            </div>
            
            {/* Tab Controls */}
            <div className="flex items-center gap-1 bg-muted p-1 rounded-lg">
              <button
                onClick={() => setActiveRelationalTab('notes')}
                className={`flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md transition-all ${
                  activeRelationalTab === 'notes' ? 'bg-canvas shadow text-fg-primary' : 'text-fg-secondary hover:text-fg-primary'
                }`}
              >
                <StickyNote className="w-3.5 h-3.5" />
                Notes
              </button>
              <button
                onClick={() => setActiveRelationalTab('observations')}
                className={`flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md transition-all ${
                  activeRelationalTab === 'observations' ? 'bg-canvas shadow text-fg-primary' : 'text-fg-secondary hover:text-fg-primary'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                Field Obs
              </button>
              <button
                onClick={() => setActiveRelationalTab('leads')}
                className={`flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md transition-all ${
                  activeRelationalTab === 'leads' ? 'bg-canvas shadow text-fg-primary' : 'text-fg-secondary hover:text-fg-primary'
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
                <form onSubmit={handleAddNote} className="bg-canvas p-4 rounded-lg border border-border-default space-y-3">
                  <h5 className="font-semibold text-xs text-fg-primary uppercase tracking-wider">New Intelligence Note</h5>
                  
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
                    <span className="text-[10px] text-fg-secondary font-medium shrink-0">Card Color:</span>
                    <div className="flex items-center gap-1">
                      {[
                        { name: 'white', class: 'bg-canvas border-border-control' },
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
                    <label htmlFor="pin-note-chk" className="text-[11px] font-medium text-fg-secondary cursor-pointer flex items-center gap-1">
                      <Pin className="w-3 h-3 text-fg-secondary" />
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
                    <h5 className="font-semibold text-xs text-fg-primary uppercase tracking-wider">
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
                    <div className="flex items-center justify-center p-8 text-xs text-fg-secondary gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-600" /> Loading property dossier...
                    </div>
                  ) : dbNotes.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[280px] overflow-y-auto pr-1">
                      {dbNotes.map((note) => {
                        let colorClass = 'bg-canvas border-border-default';
                        if (note.color === 'yellow') colorClass = 'bg-state-warning/10 border-state-warning/30 text-fg-primary';
                        if (note.color === 'blue') colorClass = 'bg-state-info/10 border-state-info/30 text-fg-primary';
                        if (note.color === 'green') colorClass = 'bg-state-success/10 border-state-success/30 text-fg-primary';
                        if (note.color === 'rose') colorClass = 'bg-state-error/10 border-state-error/30 text-fg-primary';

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
                              <p className="text-[11px] text-fg-primary leading-normal line-clamp-4 whitespace-pre-wrap">
                                {note.content}
                              </p>
                            </div>

                            <div className="mt-3 pt-2 border-t border-black/5 flex items-center justify-between text-caption text-fg-secondary font-medium">
                              <span className="truncate max-w-[70%]" title={note.userEmail}>
                                By: {note.userEmail ? note.userEmail.split('@')[0] : 'Analyst'}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <IconButton
                                  ref={registerNoteRef(String(note.id))}
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  icon={Trash2}
                                  label={`Delete note "${note.title}"`}
                                  title="Delete Note"
                                  onClick={() => handleDeleteNote(note.id)}
                                  className="hover:bg-muted text-fg-secondary hover:text-state-error"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      ref={notesEmptyFallbackRef}
                      tabIndex={-1}
                      className="p-8 border border-dashed border-border-default rounded-lg text-center text-xs text-fg-secondary focus:outline-none"
                    >
                      <StickyNote className="w-8 h-8 text-fg-placeholder mx-auto mb-2" />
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
                <form onSubmit={handleAddObservation} className="bg-canvas p-4 rounded-lg border border-border-default space-y-3">
                  <h5 className="font-semibold text-xs text-fg-primary uppercase tracking-wider">Add Land Assessment Log</h5>
                  
                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-fg-secondary block">Observed Intelligence Details</label>
                    <textarea 
                      placeholder="Detail land uses, environmental concerns, illegal occupations, or bylaw violations..." 
                      rows={3}
                      value={newObservationText}
                      onChange={(e) => setNewObservationText(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500 resize-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-fg-secondary block">Risk Matrix Rating</label>
                    <select
                      value={newObservationRisk}
                      onChange={(e) => setNewObservationRisk(e.target.value)}
                      className="w-full text-xs p-1.5 border border-border-control rounded text-fg-primary bg-canvas"
                    >
                      <option value="low">Low Risk - Compliant State</option>
                      <option value="medium">Medium Risk - Requires Verification</option>
                      <option value="high">High Risk - Escalated Status</option>
                    </select>
                  </div>

                  <div className="p-2 bg-canvas border border-border-default rounded text-caption text-fg-secondary flex items-center gap-1.5">
                    <MapPin className="w-3 h-3 text-fg-secondary shrink-0" />
                    <span>Auto-tagging current coordinates: <strong>{parcel?.lat || 'N/A'}, {parcel?.lng || 'N/A'}</strong></span>
                  </div>

                  <Button type="submit" className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1 px-3 justify-center gap-1">
                    <Plus className="w-3.5 h-3.5" />
                    Save Observation
                  </Button>
                </form>

                {/* Observations list */}
                <div className="lg:col-span-2 space-y-2">
                  <h5 className="font-semibold text-xs text-fg-primary uppercase tracking-wider">
                    Assessment Chronicle ({dbObservations.length})
                  </h5>

                  {isLoadingDbData ? (
                    <div className="flex items-center justify-center p-8 text-xs text-fg-secondary gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-600" /> Querying SQL Assessment records...
                    </div>
                  ) : dbObservations.length > 0 ? (
                    <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                      {dbObservations.map((obs) => {
                        let riskBadge = <Badge className="bg-muted text-fg-primary font-bold border border-border-default px-1.5 text-caption">Low Risk</Badge>;
                        if (obs.riskRating === 'medium') {
                          riskBadge = <Badge className="bg-state-warning/15 text-state-warning font-bold border border-state-warning/30 px-1.5 text-caption">Medium Risk</Badge>;
                        } else if (obs.riskRating === 'high') {
                          riskBadge = <Badge className="bg-state-error/10 text-state-error font-bold border border-state-error/25 px-1.5 text-caption">High Risk</Badge>;
                        }

                        return (
                          <div key={obs.id} className="p-3 bg-canvas border border-border-default rounded-lg space-y-1.5 flex flex-col justify-between">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs text-fg-primary leading-normal font-medium flex-1">
                                {obs.observationText}
                              </p>
                              {riskBadge}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-border-default text-[10px] text-fg-secondary">
                              <span className="flex items-center gap-1 font-semibold text-fg-secondary">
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
                    <div className="p-8 border border-dashed border-border-default rounded-lg text-center text-xs text-fg-secondary">
                      <ClipboardList className="w-8 h-8 text-fg-placeholder mx-auto mb-2" />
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
                <form onSubmit={handleAddLead} className="bg-canvas p-4 rounded-lg border border-border-default space-y-3">
                  <h5 className="font-semibold text-xs text-fg-primary uppercase tracking-wider">Register Deal/Lead Link</h5>
                  
                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-fg-secondary block">Investor/Client Name</label>
                    <input 
                      type="text" 
                      autoComplete="off"
                      placeholder="e.g. Redefine Properties Ltd" 
                      value={newLeadName}
                      onChange={(e) => setNewLeadName(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-fg-secondary block">Contact Information</label>
                    <input 
                      type="text" 
                      autoComplete="off"
                      placeholder="e.g. projects@redefine.co.za / +27..." 
                      value={newLeadContact}
                      onChange={(e) => setNewLeadContact(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium text-fg-secondary block">Capital Budget (ZAR)</label>
                      <input 
                        type="number" 
                        placeholder="ZAR Budget" 
                        value={newLeadBudget}
                        onChange={(e) => setNewLeadBudget(e.target.value)}
                        className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500"
                      />
                    </div>
                    
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium text-fg-secondary block">Warmth Status</label>
                      <select
                        value={newLeadInterest}
                        onChange={(e) => setNewLeadInterest(e.target.value)}
                        className="w-full text-xs p-1.5 border border-border-control rounded text-fg-primary bg-canvas"
                      >
                        <option value="cold">Cold Inquiry</option>
                        <option value="warm">Warm Prospect</option>
                        <option value="hot">Hot Developer</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-fg-secondary block">Pipeline Notes</label>
                    <textarea 
                      placeholder="Zoning changes requested by client, financing model state..." 
                      rows={2}
                      value={newLeadNotes}
                      onChange={(e) => setNewLeadNotes(e.target.value)}
                      className="w-full text-xs p-2 border border-border-control rounded focus:outline-primary-500 resize-none"
                    />
                  </div>

                  <Button type="submit" className="w-full bg-primary-600 hover:bg-primary-700 text-white text-xs py-1 px-3 justify-center gap-1">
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
                    <div className="flex items-center justify-center p-8 text-xs text-fg-secondary gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-600" /> Pulling relational pipeline Leads...
                    </div>
                  ) : dbLeads.length > 0 ? (
                    <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                      {dbLeads.map((lead) => {
                        let interestBadge = <Badge className="bg-muted text-fg-primary font-bold border border-border-default px-1.5 text-caption">Cold</Badge>;
                        if (lead.interestLevel === 'warm') {
                          interestBadge = <Badge className="bg-state-warning/15 text-state-warning font-bold border border-state-warning/30 px-1.5 text-caption">Warm</Badge>;
                        } else if (lead.interestLevel === 'hot') {
                          interestBadge = <Badge className="bg-state-error/10 text-state-error font-bold border border-state-error/25 px-1.5 text-caption">Hot Developer</Badge>;
                        }

                        return (
                          <div key={lead.id} className="p-3.5 bg-canvas border border-border-default rounded-lg space-y-2">
                            <div className="flex items-start justify-between gap-1.5">
                              <div>
                                <h6 className="font-bold text-xs text-fg-primary flex items-center gap-1.5">
                                  {lead.clientName}
                                </h6>
                                <p className="text-[10px] text-fg-secondary font-medium">Contact: {lead.clientContact}</p>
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
                              <p className="text-[11px] text-fg-secondary bg-canvas p-2 rounded leading-relaxed border border-border-default">
                                {lead.notes}
                              </p>
                            )}

                            <div className="text-caption text-fg-secondary text-right font-medium">
                              Logged: {new Date(lead.createdAt).toLocaleDateString()} by {lead.userEmail?.split('@')[0]}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-8 border border-dashed border-border-default rounded-lg text-center text-xs text-fg-secondary">
                      <UserPlus className="w-8 h-8 text-fg-placeholder mx-auto mb-2" />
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
      <div className="p-4 bg-canvas border border-border-default rounded-xl flex items-start gap-3">
        <Info className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-primary">Least-Privilege Meet-Only Integration</p>
          <p className="text-[11px] text-fg-secondary leading-normal">
            CapeWise requests Google Meet access only when you explicitly launch a virtual inspection room. Meet OAuth tokens stay strictly in memory and are revoked automatically when you sign out.
          </p>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={(open) => {
          if (!open && confirmDialog.isLoading) return;
          setConfirmDialog(prev => ({ ...prev, open }));
        }}
        isLoading={Boolean(confirmDialog.isLoading)}
        title={confirmDialog.title}
        description={confirmDialog.description}
        confirmText={confirmDialog.confirmText}
        variant={confirmDialog.variant}
        onConfirm={confirmDialog.onConfirm}
        onCloseAutoFocus={confirmDialog.onCloseAutoFocus}
        fallbackFocusRef={confirmDialog.fallbackFocusRef}
      />
    </div>
  );
};
