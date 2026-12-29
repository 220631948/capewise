/**
 * ============================================================
 * FILE: src/components/dealRooms/DealRoomManagementPanel.tsx
 * PURPOSE:
 *   Tenant workspace panel for managing published client deal rooms,
 *   inspecting viewer engagement telemetry (opens, unique sessions,
 *   last-viewed timestamps, section views), replying to scoped client
 *   Q&A threads, updating permissions/expiry, and revoking links.
 *
 * RESPONSIBILITIES:
 *   - Load tenant-scoped deal rooms via GET /api/deal-rooms
 *   - Surface engagement telemetry metrics and section breakdown
 *   - Expand a room to view and reply to external client Q&A comments
 *   - Toggle Q&A permissions, extend expiry, copy active share links,
 *     and revoke access immediately
 *
 * ARCHITECTURE ROLE:
 *   Embedded inside ProjectDetailPage (Reports & Preflight tab) and
 *   DealsPage (Deal Rooms management dialog).
 *
 * KEY ELEMENTS:
 *   - DealRoomManagementPanel
 *   - DealRoomManagementPanelProps
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/components/ui/Button
 *   - @/components/ui/Card
 *   - @/components/ui/useToast
 *   - @/services/dealRoomsClient
 *   - @/types/dealRoom
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Clock,
  Copy,
  Eye,
  MessageSquare,
  RefreshCw,
  Send,
  Share2,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useToast } from '@/components/ui/useToast';
import {
  DealRoomApiError,
  getDealRoom,
  listDealRooms,
  postTeamDealRoomComment,
  revokeDealRoom,
  updateDealRoom,
} from '@/services/dealRoomsClient';
import type {
  DealRoomComment,
  DealRoomRecord,
  DealRoomSourceType,
} from '@/types/dealRoom';
import { cn } from '@/lib/utils';

export interface DealRoomManagementPanelProps {
  sourceType?: DealRoomSourceType;
  sourceId?: string;
  refreshTrigger?: number;
  onOpenShareDialog?: () => void;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Not viewed yet';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString('en-ZA', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const DealRoomManagementPanel: React.FC<DealRoomManagementPanelProps> = ({
  sourceType,
  sourceId,
  refreshTrigger = 0,
  onOpenShareDialog,
}) => {
  const { toast } = useToast();
  const [rooms, setRooms] = useState<DealRoomRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedRoomId, setExpandedRoomId] = useState<string | null>(null);
  const [commentsByRoom, setCommentsByRoom] = useState<Record<string, DealRoomComment[]>>({});
  const [loadingCommentsFor, setLoadingCommentsFor] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);

  const loadRooms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listDealRooms({
        ...(sourceType ? { sourceType } : {}),
        ...(sourceId ? { sourceId } : {}),
      });
      setRooms(list);
    } catch (err: unknown) {
      setError(
        err instanceof DealRoomApiError
          ? err.message
          : 'Unable to load shared client deal rooms.',
      );
    } finally {
      setLoading(false);
    }
  }, [sourceType, sourceId]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms, refreshTrigger]);

  const handleToggleExpand = async (roomId: string) => {
    if (expandedRoomId === roomId) {
      setExpandedRoomId(null);
      return;
    }
    setExpandedRoomId(roomId);
    setLoadingCommentsFor(roomId);
    try {
      const detail = await getDealRoom(roomId);
      setCommentsByRoom((prev) => ({ ...prev, [roomId]: detail.comments }));
      setRooms((prev) => prev.map((r) => (r.id === roomId ? detail.room : r)));
    } catch (err: unknown) {
      toast({
        title: 'Unable to load room activity',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setLoadingCommentsFor(null);
    }
  };

  const handleCopyLink = async (room: DealRoomRecord) => {
    if (!room.shareToken) return;
    const url = `${window.location.origin}/share/room/${room.shareToken}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: 'Share link copied', description: 'Client deal room URL copied to clipboard.' });
    } catch {
      toast({ title: 'Copy failed', description: url, variant: 'destructive' });
    }
  };

  const handleToggleComments = async (room: DealRoomRecord) => {
    setBusyRoomId(room.id);
    try {
      const result = await updateDealRoom(room.id, { allowComments: !room.allowComments });
      setRooms((prev) => prev.map((r) => (r.id === room.id ? result.room : r)));
      toast({
        title: result.room.allowComments ? 'Client Q&A enabled' : 'Client Q&A paused',
        description: `Updated permissions for "${room.title}".`,
      });
    } catch (err: unknown) {
      toast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to update permissions.',
        variant: 'destructive',
      });
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleExtendExpiry = async (room: DealRoomRecord) => {
    setBusyRoomId(room.id);
    try {
      const result = await updateDealRoom(room.id, { expiresInHours: 24 * 14 });
      setRooms((prev) => prev.map((r) => (r.id === room.id ? result.room : r)));
      toast({
        title: 'Expiry extended by 14 days',
        description: 'A refreshed share link is ready to copy.',
      });
    } catch (err: unknown) {
      toast({
        title: 'Extend failed',
        description: err instanceof Error ? err.message : 'Unable to extend expiry.',
        variant: 'destructive',
      });
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleRevoke = async (room: DealRoomRecord) => {
    setBusyRoomId(room.id);
    try {
      const result = await revokeDealRoom(room.id);
      if (result.room) {
        setRooms((prev) => prev.map((r) => (r.id === room.id ? result.room! : r)));
      }
      toast({
        title: 'Deal room revoked',
        description: `External access to "${room.title}" has been blocked immediately.`,
      });
    } catch (err: unknown) {
      toast({
        title: 'Revoke failed',
        description: err instanceof Error ? err.message : 'Unable to revoke deal room.',
        variant: 'destructive',
      });
    } finally {
      setBusyRoomId(null);
    }
  };

  const handlePostReply = async (roomId: string) => {
    const draft = (replyDrafts[roomId] ?? '').trim();
    if (!draft) return;
    setBusyRoomId(roomId);
    try {
      const result = await postTeamDealRoomComment(roomId, { body: draft, anchorType: 'room' });
      setCommentsByRoom((prev) => ({
        ...prev,
        [roomId]: [...(prev[roomId] ?? []), result.comment],
      }));
      setRooms((prev) =>
        prev.map((r) => (r.id === roomId ? { ...r, commentCount: result.totalCount } : r)),
      );
      setReplyDrafts((prev) => ({ ...prev, [roomId]: '' }));
      toast({ title: 'Reply posted', description: 'Your response is now visible in the client deal room.' });
    } catch (err: unknown) {
      toast({
        title: 'Reply failed',
        description: err instanceof Error ? err.message : 'Unable to post reply.',
        variant: 'destructive',
      });
    } finally {
      setBusyRoomId(null);
    }
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-surface-900 flex items-center gap-2">
            <Share2 className="w-4 h-4 text-primary-500" aria-hidden="true" />
            Client Deal Rooms &amp; Engagement Telemetry
          </h3>
          <p className="text-xs text-surface-600 mt-0.5">
            Track external client opens, answer scoped Q&amp;A questions, and revoke links once a deal closes.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadRooms()}
            disabled={loading}
            className="min-h-[44px] text-xs"
          >
            <RefreshCw className={cn('w-3.5 h-3.5 mr-1.5', loading && 'animate-spin')} aria-hidden="true" />
            Refresh
          </Button>
          {onOpenShareDialog && (
            <Button
              type="button"
              size="sm"
              onClick={onOpenShareDialog}
              className="min-h-[44px] text-xs"
            >
              <Share2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              New Deal Room
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error">
          {error}
        </div>
      )}

      {!loading && rooms.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 bg-surface-100/60 p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-surface-900">No Active Client Deal Rooms</p>
          <p className="text-xs text-surface-600 max-w-md mx-auto">
            Publish a live, branded deal room link so external investors and stakeholders can
            explore your map, parcel comparison, and statutory dossiers without a tenant seat.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {rooms.map((room) => {
            const isActive = room.status === 'active';
            const isExpanded = expandedRoomId === room.id;
            const comments = commentsByRoom[room.id] ?? [];
            const isBusy = busyRoomId === room.id;
            const tabEntries = Object.entries(room.telemetry?.tabViews ?? {});

            return (
              <div
                key={room.id}
                className="rounded-xl border border-surface-200 bg-surface-50 p-4 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-surface-900 truncate">{room.title}</span>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase',
                          room.status === 'active'
                            ? 'bg-state-success/15 text-state-success'
                            : room.status === 'revoked'
                              ? 'bg-state-error/15 text-state-error'
                              : 'bg-state-warning/15 text-state-warning',
                        )}
                      >
                        {room.status || 'active'}
                      </span>
                    </div>
                    <p className="text-xs text-surface-600">
                      {room.parcels.length} parcel{room.parcels.length === 1 ? '' : 's'} ·{' '}
                      {room.drawings.length} drawing{room.drawings.length === 1 ? '' : 's'} ·{' '}
                      {room.dossiers.length} dossier{room.dossiers.length === 1 ? '' : 's'} · Expires{' '}
                      {formatTimestamp(room.expiresAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isActive && room.shareToken && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCopyLink(room)}
                        className="min-h-[44px] text-xs"
                      >
                        <Copy className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                        Copy Link
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleToggleExpand(room.id)}
                      className="min-h-[44px] text-xs"
                    >
                      <MessageSquare className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                      Q&amp;A &amp; Activity ({room.commentCount ?? 0})
                    </Button>
                    {isActive && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleToggleComments(room)}
                          className="min-h-[44px] text-xs"
                        >
                          {room.allowComments ? 'Pause Q&A' : 'Enable Q&A'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleExtendExpiry(room)}
                          className="min-h-[44px] text-xs"
                        >
                          <Clock className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                          +14d
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleRevoke(room)}
                          className="min-h-[44px] text-xs text-state-error border-state-error/30 hover:bg-state-error/10"
                        >
                          <Ban className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                          Revoke
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {/* Telemetry Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-surface-200 text-xs">
                  <div className="rounded-lg bg-surface-100 px-3 py-2">
                    <span className="text-surface-500 flex items-center gap-1">
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" /> Opens
                    </span>
                    <p className="font-mono font-bold text-surface-900 tabular-nums mt-0.5">
                      {room.telemetry?.totalOpens ?? 0}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-100 px-3 py-2">
                    <span className="text-surface-500 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" aria-hidden="true" /> Unique Sessions
                    </span>
                    <p className="font-mono font-bold text-surface-900 tabular-nums mt-0.5">
                      {room.telemetry?.uniqueSessionViews ?? 0}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-100 px-3 py-2">
                    <span className="text-surface-500 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" /> Last Viewed
                    </span>
                    <p className="font-medium text-surface-900 truncate mt-0.5">
                      {formatTimestamp(room.telemetry?.lastViewedAt)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-100 px-3 py-2">
                    <span className="text-surface-500 flex items-center gap-1">
                      <Activity className="w-3.5 h-3.5" aria-hidden="true" /> Section Views
                    </span>
                    <p className="font-mono text-surface-900 truncate mt-0.5">
                      {tabEntries.length > 0
                        ? tabEntries.map(([tab, count]) => `${tab}:${count}`).join(' · ')
                        : 'No tab activity'}
                    </p>
                  </div>
                </div>

                {/* Expanded Q&A Thread & Team Reply Composer */}
                {isExpanded && (
                  <div className="pt-3 border-t border-surface-200 space-y-3">
                    <h4 className="text-xs font-bold text-surface-900">Client Q&amp;A Thread</h4>
                    {loadingCommentsFor === room.id ? (
                      <p className="text-xs text-surface-500">Loading messages…</p>
                    ) : comments.length === 0 ? (
                      <p className="text-xs text-surface-600">No client questions submitted yet.</p>
                    ) : (
                      <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {comments.map((c) => (
                          <li
                            key={c.id}
                            className={cn(
                              'rounded-lg border p-3 text-xs space-y-1',
                              c.authorRole === 'team'
                                ? 'border-primary-500/30 bg-primary-500/5'
                                : 'border-surface-200 bg-surface-100',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-surface-900">
                                {c.authorName} ({c.authorRole === 'team' ? 'Team' : 'Client'})
                                {c.anchorLabel ? ` · ${c.anchorLabel}` : ''}
                              </span>
                              <span className="text-[11px] text-surface-500">
                                {formatTimestamp(c.createdAt)}
                              </span>
                            </div>
                            <p className="text-surface-800 whitespace-pre-wrap">{c.body}</p>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Reply to ${room.title}`}
                        placeholder="Write a reply visible to external viewers in this room..."
                        value={replyDrafts[room.id] ?? ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [room.id]: e.target.value }))
                        }
                        className="flex-1 min-h-[44px] rounded-xl border border-border-control bg-surface-100 px-3 py-2 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={isBusy || !(replyDrafts[room.id] ?? '').trim()}
                        onClick={() => void handlePostReply(room.id)}
                        className="min-h-[44px] text-xs shrink-0"
                      >
                        <Send className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                        Reply
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};
