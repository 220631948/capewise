/**
 * ============================================================
 * FILE: src/components/map/CollaborationPanel.tsx
 * PURPOSE:
 *   Share and Collaborate hub for managing persistent shared map workspaces,
 *   role-based collaborator access (View, Comment, Edit), revocable shareable
 *   links, location-pinned spatial comment threads, and real Google Meet
 *   room provisioning via the Google Meet REST API.
 *
 * RESPONSIBILITIES:
 *   - Create, select, and manage shared map workspaces and share links
 *   - Display live team roster with member roles and pending email invites
 *   - Support dropping location-pinned comments, replying, resolving, and
 *     flying the map to any saved comment viewport and layer stack
 *   - Provision valid Google Meet rooms via POST https://meet.googleapis.com/v2/spaces
 *     using googleAccessToken with clear connect/retry recovery prompts
 *
 * ARCHITECTURE ROLE:
 *   Workspace-level collaboration UI mounted over MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - CollaborationPanel component
 *   - CollaborationPanelProps interface
 *   - Workspace & Share tab, Comments tab, Video Meet tab
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/Button
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/pages/app/map/useMapSessionBinding (buildMapShareUrl)
 *   - @/services/mapWorkspacesService
 *
 * DATA FLOW:
 *   Input: Current viewport snapshot, active workspace, spatial comments, and
 *          callbacks from MapPage.tsx.
 *   Output: Workspace mutations, comment mutations, map fly-to callbacks, and
 *           Google Meet space links logged to the workspace activity feed.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced simulated random Meet link generator and
 *     static Team Workspace placeholder with live shared workspaces, RBAC
 *     roster/invites, spatial comments, and real Google Meet API integration.
 *
 * AI AGENT NOTES:
 *   - Never fabricate Google Meet URLs when googleAccessToken is missing or
 *     when the Meet API fails.
 *   - Use semantic design tokens (surface-*, primary-*, state-*, focus-ring)
 *     and 44px minimum touch targets throughout.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Link2Off,
  Loader2,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { buildMapShareUrl } from '@/pages/app/map/useMapSessionBinding';
import { buildSpatialReviewInviteText } from '@/services/googleMeetService';
import {
  createGoogleMeetSpace,
  createSharedMapWorkspace,
  createWorkspaceComment,
  inviteWorkspaceCollaborator,
  logWorkspaceActivity,
  replyToWorkspaceComment,
  revokeWorkspaceInvite,
  setWorkspaceCommentStatus,
  updateSharedMapWorkspace,
  updateWorkspaceMember,
  WorkspaceApiError,
  type ClientSharedMapWorkspace,
  type ClientSpatialComment,
  type ProvisionedMeetSpace,
  type WorkspaceRole,
  type WorkspaceViewportSnapshot,
} from '@/services/mapWorkspacesService';

export type CollaborationTab = 'workspace' | 'comments' | 'meet';

export interface CollaborationPanelProps {
  onClose?: () => void;
  getShareUrl?: () => string;
  onShareMapLink?: () => Promise<boolean | void> | boolean | void;
  currentViewport?: WorkspaceViewportSnapshot;
  activeWorkspace?: ClientSharedMapWorkspace | null;
  activeShareToken?: string | null;
  workspaces?: ClientSharedMapWorkspace[];
  workspacesLoading?: boolean;
  workspacesError?: string | null;
  onRefreshWorkspaces?: () => Promise<void> | void;
  onSelectWorkspace?: (workspace: ClientSharedMapWorkspace | null) => void;
  onWorkspaceUpdated?: (workspace: ClientSharedMapWorkspace) => void;
  comments?: ClientSpatialComment[];
  commentsLoading?: boolean;
  selectedCommentId?: string | null;
  isPlacingCommentPin?: boolean;
  pendingCommentCoords?: { lat: number; lng: number } | null;
  onTogglePinPlacement?: () => void;
  onCancelPinPlacement?: () => void;
  onFocusComment?: (comment: ClientSpatialComment) => void;
  onCommentsChanged?: (comments: ClientSpatialComment[]) => void;
  initialTab?: CollaborationTab;
}

const DEFAULT_VIEWPORT: WorkspaceViewportSnapshot = {
  lat: -33.9249,
  lng: 18.4241,
  zoom: 13,
  activeLayers: ['erf_boundaries', 'zoning_dms'],
  baseMap: 'roadmap',
};

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  view: 'View',
  comment: 'Comment',
  edit: 'Edit',
};

function formatShortTime(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CollaborationPanel: React.FC<CollaborationPanelProps> = ({
  onClose,
  getShareUrl,
  onShareMapLink,
  currentViewport = DEFAULT_VIEWPORT,
  activeWorkspace = null,
  activeShareToken = null,
  workspaces = [],
  workspacesLoading = false,
  workspacesError = null,
  onRefreshWorkspaces,
  onSelectWorkspace,
  onWorkspaceUpdated,
  comments = [],
  commentsLoading = false,
  selectedCommentId = null,
  isPlacingCommentPin = false,
  pendingCommentCoords = null,
  onTogglePinPlacement,
  onCancelPinPlacement,
  onFocusComment,
  onCommentsChanged,
  initialTab = 'workspace',
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const googleAccessToken = auth?.googleAccessToken ?? null;
  const signInWithGoogle = auth?.signInWithGoogle;

  const [activeTab, setActiveTab] = useState<CollaborationTab>(initialTab);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Workspace creation & invite state
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [isCreatingWorkspace, setIsCreatingWorkspace] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('comment');
  const [isInviting, setIsInviting] = useState(false);
  const [isUpdatingShare, setIsUpdatingShare] = useState(false);
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  // Spatial comments state
  const [commentFilter, setCommentFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [newCommentBody, setNewCommentBody] = useState('');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyCommentId, setBusyCommentId] = useState<string | null>(null);

  // Google Meet state
  const [meetSpace, setMeetSpace] = useState<ProvisionedMeetSpace | null>(null);
  const [isProvisioningMeet, setIsProvisioningMeet] = useState(false);
  const [meetError, setMeetError] = useState<string | null>(null);
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [copiedMeetLink, setCopiedMeetLink] = useState(false);
  const [copiedCombinedInvite, setCopiedCombinedInvite] = useState(false);
  const [copiedQuickMapLink, setCopiedQuickMapLink] = useState(false);

  // Automatically switch to Comments tab when user drops a pin or clicks a map pin
  useEffect(() => {
    if (pendingCommentCoords || selectedCommentId) {
      setActiveTab('comments');
    }
  }, [pendingCommentCoords, selectedCommentId]);

  const effectiveRole: WorkspaceRole = activeWorkspace?.effectiveRole ?? 'view';
  const canComment = Boolean(activeWorkspace) && (effectiveRole === 'comment' || effectiveRole === 'edit');
  const canEdit = Boolean(activeWorkspace) && effectiveRole === 'edit';

  const shareUrl = useMemo(() => {
    if (!activeWorkspace || !activeWorkspace.shareToken) return null;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://capewise.app';
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/app/map';
    const vp = activeWorkspace.viewport || currentViewport;
    return buildMapShareUrl(origin, pathname, new URLSearchParams(), {
      lat: vp.lat,
      lng: vp.lng,
      zoom: vp.zoom,
      activeLayers: vp.activeLayers,
      baseMap: vp.baseMap,
      workspace: activeWorkspace.id,
      shareToken: activeWorkspace.shareToken,
    });
  }, [activeWorkspace, currentViewport]);

  const filteredComments = useMemo(() => {
    if (commentFilter === 'all') return comments;
    return comments.filter((c) => c.status === commentFilter);
  }, [comments, commentFilter]);

  const openCount = useMemo(() => comments.filter((c) => c.status === 'open').length, [comments]);
  const resolvedCount = useMemo(() => comments.filter((c) => c.status === 'resolved').length, [comments]);

  const memberList = useMemo(() => {
    if (!activeWorkspace) return [];
    return Object.values(activeWorkspace.members || {}).sort((a, b) => {
      if (a.uid === activeWorkspace.ownerUid) return -1;
      if (b.uid === activeWorkspace.ownerUid) return 1;
      return a.email.localeCompare(b.email);
    });
  }, [activeWorkspace]);

  const pendingInvites = useMemo(() => {
    if (!activeWorkspace) return [];
    return (activeWorkspace.invites || []).filter((inv) => inv.status === 'pending');
  }, [activeWorkspace]);

  const getIdToken = async (): Promise<string> => {
    if (!user) {
      throw new WorkspaceApiError('Sign in to manage shared map workspaces.', 401, 'UNAUTHENTICATED');
    }
    return user.getIdToken();
  };

  const handleCreateWorkspace = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = newWorkspaceName.trim();
    if (!trimmed) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsCreatingWorkspace(true);
    try {
      const idToken = await getIdToken();
      const created = await createSharedMapWorkspace(idToken, {
        name: trimmed,
        viewport: currentViewport,
        shareRole: 'view',
      });
      setNewWorkspaceName('');
      onWorkspaceUpdated?.(created);
      onSelectWorkspace?.(created);
      await onRefreshWorkspaces?.();
      setStatusMessage(`Created shared workspace "${created.name}".`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to create workspace.');
    } finally {
      setIsCreatingWorkspace(false);
    }
  };

  const handleCopyShareLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShareLink(true);
      setTimeout(() => setCopiedShareLink(false), 2000);
    } catch {
      setErrorMessage('Unable to copy link to clipboard.');
    }
  };

  const handleShareSettingsUpdate = async (patch: {
    shareRole?: WorkspaceRole;
    regenerateShareToken?: boolean;
    revokeShareLink?: boolean;
    viewport?: WorkspaceViewportSnapshot;
  }) => {
    if (!activeWorkspace || !canEdit) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsUpdatingShare(true);
    try {
      const idToken = await getIdToken();
      const updated = await updateSharedMapWorkspace(
        idToken,
        activeWorkspace.id,
        patch,
        activeShareToken,
      );
      onWorkspaceUpdated?.(updated);
      if (patch.revokeShareLink) {
        setStatusMessage('Shareable link revoked.');
      } else if (patch.regenerateShareToken) {
        setStatusMessage('New shareable link generated.');
      } else if (patch.viewport) {
        setStatusMessage('Saved current map viewport and layers to workspace.');
      } else if (patch.shareRole) {
        setStatusMessage(`Share link role updated to ${ROLE_LABELS[patch.shareRole]}.`);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update share settings.');
    } finally {
      setIsUpdatingShare(false);
    }
  };

  const handleInviteSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeWorkspace || !canEdit) return;
    const trimmedEmail = inviteEmail.trim();
    if (!trimmedEmail) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsInviting(true);
    try {
      const idToken = await getIdToken();
      const updated = await inviteWorkspaceCollaborator(
        idToken,
        activeWorkspace.id,
        { email: trimmedEmail, role: inviteRole },
        activeShareToken,
      );
      setInviteEmail('');
      onWorkspaceUpdated?.(updated);
      setStatusMessage(`Invited ${trimmedEmail} with ${ROLE_LABELS[inviteRole]} access.`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to send invite.');
    } finally {
      setIsInviting(false);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!activeWorkspace || !canEdit) return;
    setErrorMessage(null);
    try {
      const idToken = await getIdToken();
      const updated = await revokeWorkspaceInvite(
        idToken,
        activeWorkspace.id,
        inviteId,
        activeShareToken,
      );
      onWorkspaceUpdated?.(updated);
      setStatusMessage('Pending invite revoked.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to revoke invite.');
    }
  };

  const handleUpdateMemberRole = async (memberUid: string, role: WorkspaceRole) => {
    if (!activeWorkspace || !canEdit) return;
    setErrorMessage(null);
    try {
      const idToken = await getIdToken();
      const updated = await updateWorkspaceMember(
        idToken,
        activeWorkspace.id,
        memberUid,
        { role },
        activeShareToken,
      );
      onWorkspaceUpdated?.(updated);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update member role.');
    }
  };

  const handleRemoveMember = async (memberUid: string) => {
    if (!activeWorkspace || !canEdit) return;
    setErrorMessage(null);
    try {
      const idToken = await getIdToken();
      const updated = await updateWorkspaceMember(
        idToken,
        activeWorkspace.id,
        memberUid,
        { remove: true },
        activeShareToken,
      );
      onWorkspaceUpdated?.(updated);
      setStatusMessage('Collaborator removed.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to remove collaborator.');
    }
  };

  const handleCreateComment = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeWorkspace || !canComment || !pendingCommentCoords) return;
    const trimmed = newCommentBody.trim();
    if (!trimmed) return;
    setErrorMessage(null);
    setIsSubmittingComment(true);
    try {
      const idToken = await getIdToken();
      const created = await createWorkspaceComment(
        idToken,
        activeWorkspace.id,
        {
          body: trimmed,
          lat: pendingCommentCoords.lat,
          lng: pendingCommentCoords.lng,
          viewport: {
            ...currentViewport,
            lat: pendingCommentCoords.lat,
            lng: pendingCommentCoords.lng,
          },
        },
        activeShareToken,
      );
      setNewCommentBody('');
      onCancelPinPlacement?.();
      onCommentsChanged?.([created, ...comments]);
      setStatusMessage('Pinned comment saved.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to post pinned comment.');
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleReplySubmit = async (commentId: string) => {
    if (!activeWorkspace || !canComment) return;
    const text = (replyDrafts[commentId] || '').trim();
    if (!text) return;
    setErrorMessage(null);
    setBusyCommentId(commentId);
    try {
      const idToken = await getIdToken();
      const updated = await replyToWorkspaceComment(
        idToken,
        activeWorkspace.id,
        commentId,
        text,
        activeShareToken,
      );
      setReplyDrafts((prev) => ({ ...prev, [commentId]: '' }));
      onCommentsChanged?.(comments.map((c) => (c.id === commentId ? updated : c)));
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to post reply.');
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleToggleResolve = async (comment: ClientSpatialComment) => {
    if (!activeWorkspace || !canComment) return;
    const nextStatus = comment.status === 'open' ? 'resolved' : 'open';
    setErrorMessage(null);
    setBusyCommentId(comment.id);
    try {
      const idToken = await getIdToken();
      const updated = await setWorkspaceCommentStatus(
        idToken,
        activeWorkspace.id,
        comment.id,
        nextStatus,
        activeShareToken,
      );
      onCommentsChanged?.(comments.map((c) => (c.id === comment.id ? updated : c)));
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update comment status.');
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleConnectGoogleWorkspace = async () => {
    if (!signInWithGoogle) {
      setMeetError('Google sign-in is unavailable in this session.');
      return;
    }
    setMeetError(null);
    setIsConnectingGoogle(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setMeetError(err instanceof Error ? err.message : 'Failed to connect Google Workspace.');
    } finally {
      setIsConnectingGoogle(false);
    }
  };

  const handleCreateVideoMeeting = async () => {
    setMeetError(null);
    setIsProvisioningMeet(true);
    try {
      const space = await createGoogleMeetSpace(googleAccessToken);
      setMeetSpace(space);

      if (activeWorkspace && canComment && user) {
        try {
          const idToken = await user.getIdToken();
          const updated = await logWorkspaceActivity(
            idToken,
            activeWorkspace.id,
            {
              message: `Started Google Meet spatial review (${space.meetingCode || 'Live Room'}).`,
              url: space.meetingUri,
            },
            activeShareToken,
          );
          onWorkspaceUpdated?.(updated);
        } catch {
          // Meeting is already created; do not fail the Meet card if activity log fails
        }
      }
    } catch (err: unknown) {
      setMeetError(
        err instanceof Error
          ? err.message
          : 'Unable to provision Google Meet room. Please reconnect Google Workspace or retry.',
      );
    } finally {
      setIsProvisioningMeet(false);
    }
  };

  const handleCopyMeetLink = async () => {
    if (!meetSpace?.meetingUri) return;
    try {
      await navigator.clipboard.writeText(meetSpace.meetingUri);
      setCopiedMeetLink(true);
      setTimeout(() => setCopiedMeetLink(false), 2000);
    } catch {
      setMeetError('Unable to copy meeting link to clipboard.');
    }
  };

  const handleCopyCombinedInvite = async () => {
    if (!meetSpace?.meetingUri) return;
    try {
      const mapUrl = shareUrl || (getShareUrl ? getShareUrl() : null);
      const inviteText = buildSpatialReviewInviteText(meetSpace.meetingUri, mapUrl);
      await navigator.clipboard.writeText(inviteText);
      setCopiedCombinedInvite(true);
      setTimeout(() => setCopiedCombinedInvite(false), 2000);
    } catch {
      setMeetError('Unable to copy invite to clipboard.');
    }
  };

  const handleCopyQuickMapLink = async () => {
    setErrorMessage(null);
    if (onShareMapLink) {
      try {
        const result = await onShareMapLink();
        if (result === false) {
          setErrorMessage('Could not copy the map link. Please try again.');
          return;
        }
        setCopiedQuickMapLink(true);
        setTimeout(() => setCopiedQuickMapLink(false), 2000);
      } catch {
        setErrorMessage('Could not copy the map link. Please try again.');
      }
      return;
    }

    if (getShareUrl) {
      try {
        await navigator.clipboard.writeText(getShareUrl());
        setCopiedQuickMapLink(true);
        setTimeout(() => setCopiedQuickMapLink(false), 2000);
      } catch {
        setErrorMessage('Could not copy the map link. Please try again.');
      }
    }
  };

  return (
    <div className="flex flex-col max-h-[82vh] bg-surface-50 text-surface-900 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-surface-200 bg-surface-50">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="font-bold text-sm text-surface-900 truncate">Share &amp; Collaborate</h2>
            {activeWorkspace && (
              <p className="text-[11px] text-surface-500 truncate">
                {activeWorkspace.name} · {ROLE_LABELS[effectiveRole]}
              </p>
            )}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close collaboration panel"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-surface-500 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Collaboration sections"
        className="grid grid-cols-3 gap-1 p-1.5 border-b border-surface-200 bg-surface-100"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'workspace'}
          onClick={() => setActiveTab('workspace')}
          className={`min-h-[44px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer ${
            activeTab === 'workspace'
              ? 'bg-surface-50 text-primary-700 shadow-sm border border-surface-200'
              : 'text-surface-600 hover:text-surface-900'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Workspace</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'comments'}
          onClick={() => setActiveTab('comments')}
          className={`min-h-[44px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer ${
            activeTab === 'comments'
              ? 'bg-surface-50 text-primary-700 shadow-sm border border-surface-200'
              : 'text-surface-600 hover:text-surface-900'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Comments</span>
          {openCount > 0 && (
            <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-primary-100 text-primary-700 font-bold">
              {openCount}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'meet'}
          onClick={() => setActiveTab('meet')}
          className={`min-h-[44px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer ${
            activeTab === 'meet'
              ? 'bg-surface-50 text-primary-700 shadow-sm border border-surface-200'
              : 'text-surface-600 hover:text-surface-900'
          }`}
        >
          <Video className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Meet</span>
        </button>
      </div>

      {/* Global feedback banners */}
      {(errorMessage || workspacesError) && (
        <div
          role="alert"
          className="mx-4 mt-3 px-3 py-2 rounded-lg bg-state-error-bg border border-state-error/30 text-state-error text-xs flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1">{errorMessage || workspacesError}</span>
        </div>
      )}
      {statusMessage && (
        <div
          role="status"
          className="mx-4 mt-3 px-3 py-2 rounded-lg bg-state-success-bg border border-state-success/30 text-state-success text-xs flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1">{statusMessage}</span>
        </div>
      )}

      {/* Tab Body */}
      <div className="p-4 flex-1 overflow-y-auto space-y-5">
        {activeTab === 'workspace' && (
          <>
            {/* Workspace Selector & Creator */}
            <section className="space-y-2.5" aria-label="Shared map workspaces">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-surface-500">
                  Map Workspace
                </h3>
                {onRefreshWorkspaces && (
                  <button
                    type="button"
                    onClick={() => void onRefreshWorkspaces()}
                    aria-label="Refresh workspaces"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-surface-500 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${workspacesLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  </button>
                )}
              </div>

              {!user ? (
                <div className="rounded-xl border border-surface-200 bg-surface-100 p-3 text-xs text-surface-600">
                  Sign in to create shared map workspaces, invite teammates, and leave pinned comments.
                </div>
              ) : (
                <>
                  {workspaces.length > 0 && (
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-surface-600">Active workspace</span>
                      <select
                        aria-label="Select shared map workspace"
                        value={activeWorkspace?.id ?? ''}
                        onChange={(e) => {
                          const selected = workspaces.find((ws) => ws.id === e.target.value) || null;
                          onSelectWorkspace?.(selected);
                        }}
                        className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <option value="">Solo Map Session (no shared workspace)</option>
                        {workspaces.map((ws) => (
                          <option key={ws.id} value={ws.id}>
                            {ws.name} ({ROLE_LABELS[ws.effectiveRole]})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <form onSubmit={handleCreateWorkspace} className="flex gap-2">
                    <input
                      type="text"
                      value={newWorkspaceName}
                      onChange={(e) => setNewWorkspaceName(e.target.value)}
                      placeholder="New shared map name..."
                      aria-label="New shared map workspace name"
                      maxLength={120}
                      className="flex-1 min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                    <Button
                      type="submit"
                      disabled={isCreatingWorkspace || !newWorkspaceName.trim()}
                      className="min-h-[44px] shrink-0"
                    >
                      {isCreatingWorkspace ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <>
                          <Plus className="w-4 h-4 mr-1" aria-hidden="true" />
                          Save
                        </>
                      )}
                    </Button>
                  </form>
                </>
              )}

              {!activeWorkspace && (onShareMapLink || getShareUrl) && (
                <div className="rounded-xl border border-surface-200 bg-surface-100/70 p-3 space-y-2">
                  <p className="text-xs text-surface-600">
                    Or copy a direct link to this exact map viewport, zoom level, and active layers.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleCopyQuickMapLink()}
                    className="w-full min-h-[44px] text-xs font-semibold"
                  >
                    {copiedQuickMapLink ? (
                      <>
                        <Check className="w-4 h-4 mr-1.5 text-state-success" aria-hidden="true" />
                        Map Link Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 mr-1.5" aria-hidden="true" />
                        Copy Map Link
                      </>
                    )}
                  </Button>
                </div>
              )}
            </section>

            {/* Shareable Link Controls */}
            {activeWorkspace && (
              <section className="space-y-3 rounded-xl border border-surface-200 bg-surface-100/60 p-3" aria-label="Shareable map link">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Link2 className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
                    <h4 className="text-xs font-bold text-surface-900">Shareable Link</h4>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary-100 px-2 py-0.5 text-[10px] font-semibold text-primary-700">
                    <Shield className="w-3 h-3" aria-hidden="true" />
                    {ROLE_LABELS[effectiveRole]}
                  </span>
                </div>

                {canEdit ? (
                  <>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-surface-600 shrink-0" htmlFor="share-link-role">
                        Link access:
                      </label>
                      <select
                        id="share-link-role"
                        value={activeWorkspace.shareRole}
                        disabled={isUpdatingShare}
                        onChange={(e) =>
                          void handleShareSettingsUpdate({
                            shareRole: e.target.value as WorkspaceRole,
                          })
                        }
                        className="flex-1 min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-2.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <option value="view">View only</option>
                        <option value="comment">Can comment</option>
                        <option value="edit">Can edit</option>
                      </select>
                    </div>

                    {shareUrl ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-2">
                          <span className="text-[11px] font-mono text-surface-700 truncate flex-1">
                            {shareUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyShareLink()}
                            aria-label={copiedShareLink ? 'Share link copied' : 'Copy share link'}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md text-surface-600 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                          >
                            {copiedShareLink ? (
                              <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                            ) : (
                              <Copy className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isUpdatingShare}
                            onClick={() => void handleShareSettingsUpdate({ viewport: currentViewport })}
                            className="flex-1 min-h-[44px] text-xs"
                          >
                            Update Snapshot
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isUpdatingShare}
                            onClick={() => void handleShareSettingsUpdate({ revokeShareLink: true })}
                            className="min-h-[44px] text-xs text-state-error border-state-error/30"
                          >
                            <Link2Off className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                            Revoke
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-[11px] text-surface-500">
                          Share link is currently revoked. Only invited members can open this workspace.
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isUpdatingShare}
                          onClick={() => void handleShareSettingsUpdate({ regenerateShareToken: true })}
                          className="w-full min-h-[44px] text-xs"
                        >
                          <Link2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                          Generate Share Link
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-[11px] text-surface-600">
                    You have <strong>{ROLE_LABELS[effectiveRole]}</strong> access to this workspace. Ask an editor to update share links or invite members.
                  </p>
                )}
              </section>
            )}

            {/* Live Team Workspace Roster & Invites */}
            {activeWorkspace && (
              <section className="space-y-3" aria-label="Team workspace roster">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-surface-500">
                    Team Roster ({memberList.length})
                  </h4>
                  {pendingInvites.length > 0 && (
                    <span className="text-[11px] text-surface-500">
                      {pendingInvites.length} pending
                    </span>
                  )}
                </div>

                {canEdit && (
                  <form onSubmit={handleInviteSubmit} className="space-y-2">
                    <div className="flex gap-1.5">
                      <input
                        type="email"
                        required
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="colleague@company.co.za"
                        aria-label="Collaborator email address"
                        className="flex-1 min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <select
                        aria-label="Collaborator role"
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                        className="min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-2 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <option value="view">View</option>
                        <option value="comment">Comment</option>
                        <option value="edit">Edit</option>
                      </select>
                    </div>
                    <Button
                      type="submit"
                      disabled={isInviting || !inviteEmail.trim()}
                      className="w-full min-h-[44px] text-xs"
                    >
                      {isInviting ? (
                        <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserPlus className="w-4 h-4 mr-1.5" aria-hidden="true" />
                      )}
                      Invite Collaborator
                    </Button>
                  </form>
                )}

                <ul className="space-y-2">
                  {memberList.map((member) => {
                    const isOwner = member.uid === activeWorkspace.ownerUid;
                    return (
                      <li
                        key={member.uid}
                        className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 bg-surface-50 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-surface-900 truncate">
                            {member.email || member.uid}
                          </p>
                          <p className="text-[11px] text-surface-500">
                            {isOwner ? 'Owner' : ROLE_LABELS[member.role]}
                          </p>
                        </div>
                        {canEdit && !isOwner ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <select
                              aria-label={`Change role for ${member.email || member.uid}`}
                              value={member.role}
                              onChange={(e) =>
                                void handleUpdateMemberRole(member.uid, e.target.value as WorkspaceRole)
                              }
                              className="min-h-[44px] rounded-md border border-border-control bg-surface-50 px-1.5 text-[11px] text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              <option value="view">View</option>
                              <option value="comment">Comment</option>
                              <option value="edit">Edit</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(member.uid)}
                              aria-label={`Remove ${member.email || member.uid}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md text-state-error hover:bg-state-error-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <span className="rounded-full bg-surface-100 border border-surface-200 px-2 py-0.5 text-[10px] font-semibold text-surface-600">
                            {isOwner ? 'Owner' : ROLE_LABELS[member.role]}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>

                {pendingInvites.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <h5 className="text-[11px] font-semibold text-surface-500">Pending Invites</h5>
                    <ul className="space-y-1.5">
                      {pendingInvites.map((inv) => (
                        <li
                          key={inv.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 bg-surface-100/60 px-3 py-1.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-surface-800 truncate">{inv.email}</p>
                            <p className="text-[10px] text-surface-500">
                              Pending · {ROLE_LABELS[inv.role]}
                            </p>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeInvite(inv.id)}
                              aria-label={`Revoke invite for ${inv.email}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md text-state-error hover:bg-state-error-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {activeTab === 'comments' && (
          <section className="space-y-4" aria-label="Pinned spatial comments">
            {!activeWorkspace ? (
              <div className="rounded-xl border border-surface-200 bg-surface-100 p-4 text-center space-y-2">
                <MapPin className="w-6 h-6 text-primary-600 mx-auto" aria-hidden="true" />
                <p className="text-xs font-semibold text-surface-900">Select or save a map workspace</p>
                <p className="text-[11px] text-surface-600">
                  Spatial comments stay scoped to a shared workspace so solo map sessions stay fast and uncluttered.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveTab('workspace')}
                  className="min-h-[44px] text-xs"
                >
                  Open Workspace Tab
                </Button>
              </div>
            ) : (
              <>
                {/* Pin Drop Action */}
                {canComment ? (
                  <div className="space-y-2">
                    <Button
                      type="button"
                      variant={isPlacingCommentPin ? 'secondary' : 'default'}
                      onClick={() => onTogglePinPlacement?.()}
                      className="w-full min-h-[44px] text-xs"
                    >
                      <MapPin className="w-4 h-4 mr-1.5" aria-hidden="true" />
                      {isPlacingCommentPin
                        ? 'Click anywhere on map to place pin (Cancel)'
                        : 'Drop Comment Pin on Map'}
                    </Button>

                    {pendingCommentCoords && (
                      <form
                        onSubmit={handleCreateComment}
                        className="rounded-xl border border-primary-300 bg-primary-50/60 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between text-[11px] text-primary-700 font-mono">
                          <span>
                            Pin: {pendingCommentCoords.lat.toFixed(5)}, {pendingCommentCoords.lng.toFixed(5)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onCancelPinPlacement?.()}
                            aria-label="Cancel comment pin"
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md text-surface-600 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          required
                          value={newCommentBody}
                          onChange={(e) => setNewCommentBody(e.target.value)}
                          placeholder="Leave feedback for this parcel or intersection..."
                          aria-label="New pinned comment"
                          className="w-full rounded-lg border border-border-control bg-surface-50 p-2 text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                        <p className="text-[10px] text-surface-500">
                          Saves current zoom ({currentViewport.zoom.toFixed(1)}) and {currentViewport.activeLayers.length} active layers.
                        </p>
                        <Button
                          type="submit"
                          disabled={isSubmittingComment || !newCommentBody.trim()}
                          className="w-full min-h-[44px] text-xs"
                        >
                          {isSubmittingComment ? (
                            <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Send className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                          )}
                          Post Pinned Comment
                        </Button>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-surface-200 bg-surface-100 px-3 py-2 text-[11px] text-surface-600">
                    View-only access: you can inspect comment pins and fly to locations, but cannot post or resolve threads.
                  </div>
                )}

                {/* Open / Resolved Filter */}
                <div className="flex gap-1 rounded-lg bg-surface-100 p-1">
                  {(['open', 'resolved', 'all'] as const).map((filterKey) => (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setCommentFilter(filterKey)}
                      className={`flex-1 min-h-[44px] rounded-md text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer ${
                        commentFilter === filterKey
                          ? 'bg-surface-50 text-primary-700 shadow-sm border border-surface-200'
                          : 'text-surface-600 hover:text-surface-900'
                      }`}
                    >
                      {filterKey === 'open' && `Open (${openCount})`}
                      {filterKey === 'resolved' && `Resolved (${resolvedCount})`}
                      {filterKey === 'all' && `All (${comments.length})`}
                    </button>
                  ))}
                </div>

                {/* Comment Threads List */}
                {commentsLoading ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-surface-500">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Loading comment threads...</span>
                  </div>
                ) : filteredComments.length === 0 ? (
                  <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 text-center text-xs text-surface-500">
                    No {commentFilter === 'all' ? '' : `${commentFilter} `}spatial comments yet.
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {filteredComments.map((comment) => {
                      const isSelected = selectedCommentId === comment.id;
                      const isBusy = busyCommentId === comment.id;
                      return (
                        <li
                          key={comment.id}
                          className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                            isSelected
                              ? 'border-primary-500 bg-primary-50/50'
                              : 'border-surface-200 bg-surface-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onFocusComment?.(comment)}
                              className="text-left flex-1 min-h-[44px] rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-surface-900">
                                <MapPin
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    comment.status === 'resolved' ? 'text-state-success' : 'text-primary-600'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{comment.authorEmail || 'Collaborator'}</span>
                              </div>
                              <p className="text-xs text-surface-800 mt-1 whitespace-pre-wrap">
                                {comment.body}
                              </p>
                              <p className="text-[10px] font-mono text-surface-500 mt-1">
                                {comment.lat.toFixed(4)}, {comment.lng.toFixed(4)} · z{comment.viewport.zoom.toFixed(1)} · {formatShortTime(comment.createdAt)}
                              </p>
                            </button>

                            {canComment && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleResolve(comment)}
                                aria-label={
                                  comment.status === 'open'
                                    ? 'Resolve comment thread'
                                    : 'Reopen comment thread'
                                }
                                title={comment.status === 'open' ? 'Resolve' : 'Reopen'}
                                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-surface-200 text-surface-600 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
                              >
                                {comment.status === 'open' ? (
                                  <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                                ) : (
                                  <RotateCcw className="w-4 h-4 text-primary-600" aria-hidden="true" />
                                )}
                              </button>
                            )}
                          </div>

                          {/* Replies */}
                          {comment.replies.length > 0 && (
                            <ul className="pl-3 border-l-2 border-surface-200 space-y-1.5">
                              {comment.replies.map((reply) => (
                                <li key={reply.id} className="text-[11px]">
                                  <span className="font-semibold text-surface-800">
                                    {reply.authorEmail || 'Collaborator'}:{' '}
                                  </span>
                                  <span className="text-surface-700">{reply.body}</span>
                                </li>
                              ))}
                            </ul>
                          )}

                          {/* Reply Input */}
                          {canComment && (
                            <div className="flex gap-1.5">
                              <input
                                type="text"
                                value={replyDrafts[comment.id] || ''}
                                onChange={(e) =>
                                  setReplyDrafts((prev) => ({ ...prev, [comment.id]: e.target.value }))
                                }
                                placeholder="Write a reply..."
                                aria-label="Reply to comment thread"
                                className="flex-1 min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-2.5 text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                              />
                              <button
                                type="button"
                                disabled={isBusy || !(replyDrafts[comment.id] || '').trim()}
                                onClick={() => void handleReplySubmit(comment.id)}
                                aria-label="Send reply"
                                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-primary-600 text-surface-50 hover:bg-primary-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>
        )}

        {activeTab === 'meet' && (
          <section className="space-y-4" aria-label="Google Meet spatial review">
            <div className="bg-primary-50 border border-primary-100 rounded-xl p-4 text-center space-y-3">
              <div className="w-12 h-12 bg-primary-100 rounded-full flex items-center justify-center mx-auto">
                <Video className="w-6 h-6 text-primary-600" aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-surface-900">Google Meet Spatial Review</h3>
                <p className="text-xs text-surface-600 mt-1">
                  Provision a live Google Meet room via the Google Meet API and post it to your workspace activity feed.
                </p>
              </div>

              {meetError && (
                <div
                  role="alert"
                  className="rounded-lg bg-state-error-bg border border-state-error/30 px-3 py-2 text-left text-xs text-state-error"
                >
                  {meetError}
                </div>
              )}

              {!googleAccessToken ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-surface-700">
                    Connect your Google Workspace account to create real Google Meet rooms.
                  </p>
                  <Button
                    type="button"
                    disabled={isConnectingGoogle}
                    onClick={() => void handleConnectGoogleWorkspace()}
                    className="w-full min-h-[44px] font-semibold"
                  >
                    {isConnectingGoogle ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                        Connecting Google Workspace...
                      </>
                    ) : (
                      <>
                        <Video className="w-4 h-4 mr-2" aria-hidden="true" />
                        Connect Google Workspace
                      </>
                    )}
                  </Button>
                </div>
              ) : !meetSpace ? (
                <Button
                  type="button"
                  onClick={() => void handleCreateVideoMeeting()}
                  disabled={isProvisioningMeet}
                  className="w-full min-h-[44px] font-semibold"
                >
                  {isProvisioningMeet ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                      Provisioning Meet Room...
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 mr-2" aria-hidden="true" />
                      Create Video Meeting
                    </>
                  )}
                </Button>
              ) : (
                <div className="space-y-3 text-left">
                  <div className="bg-surface-50 border border-surface-200 rounded-lg px-3 py-2 flex justify-between items-center gap-2 text-xs">
                    <span className="text-surface-800 font-mono truncate">{meetSpace.meetingUri}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyMeetLink()}
                      aria-label={copiedMeetLink ? 'Meeting link copied to clipboard' : 'Copy meeting link to clipboard'}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md text-surface-600 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                    >
                      {copiedMeetLink ? (
                        <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                      ) : (
                        <Copy className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <a
                      href={meetSpace.meetingUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-h-[44px] flex items-center justify-center gap-2 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary px-4 py-2 rounded-lg font-semibold text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <ExternalLink className="w-4 h-4" aria-hidden="true" />
                      Join Meet
                    </a>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setMeetSpace(null)}
                      className="min-h-[44px] px-3 text-xs"
                    >
                      New Room
                    </Button>
                  </div>

                  {(shareUrl || getShareUrl) && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleCopyCombinedInvite()}
                      className="w-full min-h-[44px] text-xs font-semibold"
                    >
                      {copiedCombinedInvite ? (
                        <>
                          <Check className="w-4 h-4 mr-1.5 text-state-success" aria-hidden="true" />
                          Invite Copied
                        </>
                      ) : (
                        <>
                          <Share2 className="w-4 h-4 mr-1.5" aria-hidden="true" />
                          Copy Invite + Map Link
                        </>
                      )}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Workspace Activity Feed */}
            {activeWorkspace && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-surface-500">
                  Workspace Activity
                </h4>
                {activeWorkspace.activity.length === 0 ? (
                  <p className="text-xs text-surface-500 rounded-lg border border-surface-200 bg-surface-50 p-3">
                    No activity recorded yet. Start a Meet call or invite collaborators to populate this feed.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {activeWorkspace.activity.slice(0, 10).map((item) => (
                      <li
                        key={item.id}
                        className="rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-xs space-y-1"
                      >
                        <p className="text-surface-800">{item.message}</p>
                        {item.url && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-600 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            Open Meeting Link
                          </a>
                        )}
                        <p className="text-[10px] text-surface-500">
                          {item.actorEmail || 'Member'} · {formatShortTime(item.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
