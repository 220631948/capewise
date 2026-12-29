/**
 * ============================================================
 * FILE: src/pages/SharedDealRoomPage.tsx
 * PURPOSE:
 *   Public tokenized client deal room portal mounted at /share/room/:token
 *   outside TenantAuthGuard and RequireAuth. Hydrates agency branding from
 *   the validated room token and renders an interactive read-only spatial
 *   map, parcel comparison matrix, attached statutory dossiers, and scoped
 *   client Q&A thread with privacy-safe viewer telemetry.
 *
 * RESPONSIBILITIES:
 *   - Fetch scoped room payload via GET /api/share/rooms/:token without
 *     requiring Firebase Auth or redirecting to /sign-in
 *   - Inject <meta name="robots" content="noindex, nofollow" /> for search
 *     engine exclusion
 *   - Render agency logo, name, accent bar, and statutory disclaimer from
 *     the validated room payload
 *   - Fail closed on 401/410 with an accessible expired/invalid notice and
 *     zero leaked tenant data (showing opt-in agency contact fallback only
 *     when explicitly permitted by the expired room)
 *   - Record privacy-safe engagement telemetry (room_open, tab_view,
 *     dossier_view) using an ephemeral sessionStorage identifier
 *   - Support scoped external client Q&A comments anchored to the room,
 *     a parcel, or a drawing when commenting is enabled
 *
 * ARCHITECTURE ROLE:
 *   Standalone public client portal route mounted in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - SharedDealRoomPage (named & default export)
 *   - SharedDealRoomPageProps (supports dependency injection for unit tests)
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - lucide-react
 *   - @/services/dealRoomsClient
 *   - @/components/dealRooms/DealRoomMap
 *   - @/types/dealRoom
 *   - @/utils/formatters (formatZar)
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  ExternalLink,
  FileCheck2,
  Layers,
  Lock,
  Mail,
  Map as MapIcon,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import {
  DealRoomApiError,
  fetchPublicDealRoom,
  postClientDealRoomComment,
  recordDealRoomTelemetry,
} from '@/services/dealRoomsClient';
import { DealRoomMap } from '@/components/dealRooms/DealRoomMap';
import type {
  DealRoomComment,
  DealRoomCommentAnchorType,
  DealRoomContactFallback,
  DealRoomParcelSnapshot,
  PublicDealRoomPayload,
} from '@/types/dealRoom';
import { formatZar } from '@/utils/formatters';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { cn } from '@/lib/utils';

type PortalTab = 'map' | 'comparison' | 'dossiers' | 'qa';

export interface SharedDealRoomPageProps {
  fetchRoomFn?: typeof fetchPublicDealRoom;
  postCommentFn?: typeof postClientDealRoomComment;
  recordTelemetryFn?: typeof recordDealRoomTelemetry;
  disableMap?: boolean;
}

function createEphemeralViewerSessionId(): string {
  if (typeof globalThis.crypto !== 'undefined') {
    if (typeof globalThis.crypto.randomUUID === 'function') {
      return `sess_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
    if (typeof globalThis.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(8);
      globalThis.crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `sess_${hex}`;
    }
  }
  return `sess_${Date.now().toString(36)}`;
}

function getOrCreateViewerSessionId(roomToken: string): string {
  const storageKey = `cw_deal_room_session_${roomToken.slice(0, 16)}`;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing && existing.length >= 6) return existing;
    const generated = createEphemeralViewerSessionId();
    window.sessionStorage.setItem(storageKey, generated);
    return generated;
  } catch {
    return createEphemeralViewerSessionId();
  }
}

function formatDateTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString('en-ZA', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const SharedDealRoomPage: React.FC<SharedDealRoomPageProps> = ({
  fetchRoomFn = fetchPublicDealRoom,
  postCommentFn = postClientDealRoomComment,
  recordTelemetryFn = recordDealRoomTelemetry,
  disableMap = false,
}) => {
  const { token = '' } = useParams<{ token: string }>();

  const [room, setRoom] = useState<PublicDealRoomPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{
    status: number;
    code?: string;
    message: string;
    contactFallback?: DealRoomContactFallback;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<PortalTab>('map');
  const [selectedParcelId, setSelectedParcelId] = useState<string | null>(null);
  const [comments, setComments] = useState<DealRoomComment[]>([]);

  // Q&A composer state
  const [authorName, setAuthorName] = useState('');
  const [authorEmail, setAuthorEmail] = useState('');
  const [anchorType, setAnchorType] = useState<DealRoomCommentAnchorType>('room');
  const [anchorId, setAnchorId] = useState<string>('');
  const [commentBody, setCommentBody] = useState('');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentSuccess, setCommentSuccess] = useState<string | null>(null);

  useRouteMeta({
    title: room
      ? `${room.title} — ${room.branding.agencyName}`
      : 'Client Deal Room — CapeWise',
    description: 'Private client deal room for property review, spatial inspection, and Q&A.',
  });

  // Enforce noindex, nofollow meta tag on client deal rooms
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let meta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const existed = Boolean(meta);
    const previousContent = meta?.getAttribute('content') ?? null;

    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'noindex, nofollow');

    return () => {
      if (!meta) return;
      if (existed && previousContent !== null) {
        meta.setAttribute('content', previousContent);
      } else if (!existed && meta.parentNode) {
        meta.parentNode.removeChild(meta);
      }
    };
  }, []);

  const sessionId = useMemo(() => (token ? getOrCreateViewerSessionId(token) : 'sess_anon'), [token]);

  const loadRoom = useCallback(async () => {
    if (!token.trim()) {
      setLoading(false);
      setRoom(null);
      setErrorState({
        status: 401,
        code: 'INVALID_TOKEN',
        message: 'This deal room link is missing or malformed.',
      });
      return;
    }

    setLoading(true);
    setErrorState(null);
    try {
      const payload = await fetchRoomFn(token);
      setRoom(payload);
      setComments(payload.comments ?? []);
      setSelectedParcelId(payload.parcels[0]?.parcelId ?? null);
      void recordTelemetryFn(token, {
        sessionId,
        eventType: 'room_open',
        target: 'portal',
      });
    } catch (err: unknown) {
      setRoom(null);
      if (err instanceof DealRoomApiError) {
        setErrorState({
          status: err.status,
          code: err.code,
          message: err.message,
          contactFallback: err.contactFallback,
        });
      } else {
        setErrorState({
          status: 500,
          message: 'Unable to reach the deal room service. Please check your connection and try again.',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [fetchRoomFn, recordTelemetryFn, sessionId, token]);

  useEffect(() => {
    void loadRoom();
  }, [loadRoom]);

  const handleTabChange = (nextTab: PortalTab) => {
    setActiveTab(nextTab);
    if (token && room) {
      void recordTelemetryFn(token, {
        sessionId,
        eventType: 'tab_view',
        target: nextTab,
      });
    }
  };

  const handleDossierInspect = (dossierId: string) => {
    if (token && room) {
      void recordTelemetryFn(token, {
        sessionId,
        eventType: 'dossier_view',
        target: dossierId,
      });
    }
  };

  const handleAskAboutParcel = (parcel: DealRoomParcelSnapshot) => {
    setAnchorType('parcel');
    setAnchorId(parcel.parcelId);
    handleTabChange('qa');
  };

  const handleSubmitComment = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !room || !room.allowComments || isSubmittingComment) return;

    setCommentError(null);
    setCommentSuccess(null);

    if (authorName.trim().length < 2) {
      setCommentError('Please enter your name before posting.');
      return;
    }
    if (commentBody.trim().length < 2) {
      setCommentError('Please enter your question or note.');
      return;
    }
    if (anchorType !== 'room' && !anchorId) {
      setCommentError(`Please select a ${anchorType} to anchor your question.`);
      return;
    }

    setIsSubmittingComment(true);
    try {
      const created = await postCommentFn(token, {
        authorName: authorName.trim(),
        ...(authorEmail.trim() ? { authorEmail: authorEmail.trim() } : {}),
        body: commentBody.trim(),
        anchorType,
        ...(anchorType !== 'room' ? { anchorId } : {}),
      });
      setComments((prev) => [...prev, created]);
      setCommentBody('');
      setCommentSuccess('Your question has been shared with the advisory team.');
    } catch (err: unknown) {
      if (err instanceof DealRoomApiError) {
        setCommentError(err.message);
      } else {
        setCommentError('Unable to submit your question right now. Please try again.');
      }
    } finally {
      setIsSubmittingComment(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-surface-50 text-surface-900 flex items-center justify-center p-6">
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-500" aria-hidden="true" />
          <p className="text-sm font-semibold text-surface-900">Opening secure deal room…</p>
          <p className="text-xs text-surface-600">Verifying access link and loading proposal assets.</p>
        </div>
      </div>
    );
  }

  if (errorState || !room) {
    const isExpiredOrRevoked = errorState?.status === 410;
    const isInvalid = errorState?.status === 401;
    const fallback = errorState?.contactFallback;

    return (
      <div className="min-h-screen bg-surface-50 text-surface-900 flex items-center justify-center p-6">
        <section
          aria-labelledby="deal-room-unavailable-heading"
          className="max-w-lg w-full rounded-2xl border border-surface-200 bg-surface-100 p-6 sm:p-8 shadow-sm space-y-5"
        >
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-state-warning/15 text-state-warning shrink-0">
              {isExpiredOrRevoked || isInvalid ? (
                <Lock className="w-5 h-5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h1 id="deal-room-unavailable-heading" className="text-lg font-bold text-surface-900">
                {errorState?.code === 'ROOM_REVOKED'
                  ? 'Deal Room Access Revoked'
                  : isExpiredOrRevoked
                    ? 'Deal Room Link Expired'
                    : isInvalid
                      ? 'Invalid Deal Room Link'
                      : 'Unable to Open Deal Room'}
              </h1>
              <p className="text-sm text-surface-700 mt-1">
                {errorState?.message || 'This proposal link is no longer accessible.'}
              </p>
            </div>
          </div>

          {fallback && (
            <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                Request an Updated Link
              </p>
              <p className="text-sm font-bold text-surface-900">{fallback.agencyName}</p>
              <div className="flex flex-wrap gap-3 text-xs text-surface-700">
                {fallback.contactEmail && (
                  <a
                    href={`mailto:${fallback.contactEmail}`}
                    className="inline-flex items-center gap-1.5 text-primary-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    {fallback.contactEmail}
                  </a>
                )}
                {fallback.contactPhone && (
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                    {fallback.contactPhone}
                  </span>
                )}
              </div>
            </div>
          )}

          {!isExpiredOrRevoked && !isInvalid && (
            <button
              type="button"
              onClick={() => void loadRoom()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Try Again
            </button>
          )}
        </section>
      </div>
    );
  }

  const accentHex = room.branding.primaryColorHex || '#0e98d9';

  return (
    <div className="min-h-screen bg-surface-50 text-surface-900 flex flex-col">
      {/* Branded Accent Top Bar */}
      <div className="h-1.5 w-full" style={{ backgroundColor: accentHex }} aria-hidden="true" />

      {/* Agency-Branded Header */}
      <header className="border-b border-surface-200 bg-surface-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            {room.branding.logoUrl ? (
              <img
                src={room.branding.logoUrl}
                alt={`${room.branding.agencyName} logo`}
                className="h-11 w-11 rounded-xl object-contain bg-surface-50 border border-surface-200 p-1 shrink-0"
              />
            ) : (
              <div
                className="h-11 w-11 rounded-xl flex items-center justify-center bg-primary-600 text-surface-50 shrink-0"
                style={{ backgroundColor: accentHex }}
                aria-hidden="true"
              >
                <Building2 className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-surface-600 truncate">
                {room.branding.agencyName} · Client Deal Room
              </p>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-surface-900 truncate">
                {room.title}
              </h1>
              {room.summary && (
                <p className="text-xs sm:text-sm text-surface-700 mt-0.5 line-clamp-2">
                  {room.summary}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-50 px-3 py-1.5 text-xs font-medium text-surface-700">
              <CalendarClock className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
              Valid until {formatDateTime(room.expiresAt)}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-state-success/30 bg-state-success/10 px-3 py-1.5 text-xs font-semibold text-state-success">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {room.parcels.length} Parcel{room.parcels.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav aria-label="Deal room sections" className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-wrap gap-2 pb-3">
          {(
            [
              { id: 'map', label: 'Spatial Map & Drawings', icon: MapIcon, count: room.parcels.length + room.drawings.length },
              { id: 'comparison', label: 'Parcel Comparison', icon: Table2, count: room.parcels.length },
              { id: 'dossiers', label: 'Statutory Dossiers', icon: FileCheck2, count: room.dossiers.length },
              { id: 'qa', label: 'Client Q&A', icon: MessageSquare, count: comments.length },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleTabChange(tab.id)}
                className={cn(
                  'min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isActive
                    ? 'bg-primary-600 border-primary-600 text-surface-50 shadow-sm'
                    : 'bg-surface-50 border-surface-200 text-surface-700 hover:bg-surface-200/70',
                )}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'px-1.5 py-0.5 rounded-md text-[11px] font-mono tabular-nums',
                    isActive ? 'bg-surface-50/20 text-surface-50' : 'bg-surface-200 text-surface-700',
                  )}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {activeTab === 'map' && (
          <section aria-labelledby="tab-map-heading" className="space-y-4">
            <h2 id="tab-map-heading" className="sr-only">
              Spatial Map and Drawings
            </h2>
            {disableMap ? (
              <div className="rounded-2xl border border-surface-200 bg-surface-100 p-6 text-sm text-surface-700">
                Spatial map preview ({room.parcels.length} parcels, {room.drawings.length} drawings)
              </div>
            ) : (
              <DealRoomMap
                camera={room.camera}
                parcels={room.parcels}
                drawings={room.drawings}
                selectedParcelId={selectedParcelId}
                onSelectParcel={setSelectedParcelId}
                onAskAboutParcel={room.allowComments ? handleAskAboutParcel : undefined}
                accentColor={accentHex}
              />
            )}
          </section>
        )}

        {activeTab === 'comparison' && (
          <section aria-labelledby="tab-comparison-heading" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 id="tab-comparison-heading" className="text-base font-bold text-surface-900">
                  Side-by-Side Parcel Comparison
                </h2>
                <p className="text-xs text-surface-600">
                  Snapshot of the {room.parcels.length} parcel{room.parcels.length === 1 ? '' : 's'} packaged in this proposal.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-surface-200 bg-surface-100 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <caption className="sr-only">
                  Side-by-side comparison of included parcels in {room.title}
                </caption>
                <thead className="bg-surface-200/70 text-surface-700 border-b border-surface-200">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Property / Erf</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Suburb / Address</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Zoning</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-right">Extent (m²)</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-right">Valuation (ZAR)</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-right">Est. Monthly Rates</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Stage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-200 bg-surface-50">
                  {room.parcels.map((parcel) => (
                    <tr key={parcel.parcelId} className="hover:bg-surface-100/80 transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-surface-900">{parcel.title}</p>
                        <p className="font-mono text-[11px] text-primary-600">Erf {parcel.erfNumber}</p>
                      </td>
                      <td className="px-4 py-3 text-surface-700">
                        {parcel.address || parcel.suburb || 'Cape Town'}
                      </td>
                      <td className="px-4 py-3 font-mono text-surface-800">
                        {parcel.zoning || 'Not specified'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-surface-800">
                        {parcel.areaSqm ? parcel.areaSqm.toLocaleString() : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-surface-900">
                        {parcel.valuationZar ? formatZar(parcel.valuationZar) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-surface-800">
                        {parcel.monthlyRatesZar ? formatZar(parcel.monthlyRatesZar) : '—'}
                      </td>
                      <td className="px-4 py-3 text-surface-700">
                        {parcel.stage || 'Proposal'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {activeTab === 'dossiers' && (
          <section aria-labelledby="tab-dossiers-heading" className="space-y-4">
            <div>
              <h2 id="tab-dossiers-heading" className="text-base font-bold text-surface-900">
                Attached Statutory Dossiers
              </h2>
              <p className="text-xs text-surface-600">
                Sealed planning, heritage, and valuation records attached to this client room.
              </p>
            </div>

            {room.dossiers.length === 0 ? (
              <div className="rounded-2xl border border-surface-200 bg-surface-100 p-8 text-center">
                <Layers className="w-7 h-7 text-surface-500 mx-auto mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-surface-900">No Statutory Dossiers Attached</p>
                <p className="text-xs text-surface-600 mt-1">
                  The advisory team has not attached external statutory dossiers to this room yet.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {room.dossiers.map((dossier) => {
                  const verifyTarget =
                    dossier.verifyUrl || (dossier.sealId ? `/verify/${encodeURIComponent(dossier.sealId)}` : null);
                  return (
                    <article
                      key={dossier.id}
                      className="rounded-2xl border border-surface-200 bg-surface-100 p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-2.5 py-0.5 rounded-md bg-primary-500/15 text-primary-600 text-[11px] font-mono font-semibold uppercase">
                            {dossier.dossierType.replace(/_/g, ' ')}
                          </span>
                          {dossier.status && (
                            <span className="text-[11px] font-mono text-surface-600">{dossier.status}</span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-surface-900">{dossier.title}</h3>
                        {dossier.erfNumber && (
                          <p className="text-xs font-mono text-surface-600">Erf {dossier.erfNumber}</p>
                        )}
                        {dossier.summary && (
                          <p className="text-xs text-surface-700">{dossier.summary}</p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-surface-200">
                        <span className="text-[11px] text-surface-600">
                          {dossier.updatedAt ? `Updated ${formatDateTime(dossier.updatedAt)}` : 'Attached record'}
                        </span>
                        {verifyTarget ? (
                          <Link
                            to={verifyTarget}
                            onClick={() => handleDossierInspect(dossier.id)}
                            className="min-h-[44px] px-3 py-2 rounded-lg bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Verify Seal
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDossierInspect(dossier.id)}
                            className="min-h-[44px] px-3 py-2 rounded-lg border border-surface-300 bg-surface-50 hover:bg-surface-200 text-surface-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Log Review
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeTab === 'qa' && (
          <section aria-labelledby="tab-qa-heading" className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              <div>
                <h2 id="tab-qa-heading" className="text-base font-bold text-surface-900">
                  Client Q&amp;A Thread
                </h2>
                <p className="text-xs text-surface-600">
                  Questions posted here are scoped exclusively to this deal room and visible to the advisory team.
                </p>
              </div>

              {comments.length === 0 ? (
                <div className="rounded-2xl border border-surface-200 bg-surface-100 p-8 text-center">
                  <MessageSquare className="w-7 h-7 text-surface-500 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm font-semibold text-surface-900">No Questions Yet</p>
                  <p className="text-xs text-surface-600 mt-1">
                    {room.allowComments
                      ? 'Submit a question on the right to start a scoped discussion with the advisory team.'
                      : 'Questions and comments are currently read-only for this room.'}
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {comments.map((comment) => (
                    <li
                      key={comment.id}
                      className={cn(
                        'rounded-2xl border p-4 space-y-2',
                        comment.authorRole === 'team'
                          ? 'border-primary-500/30 bg-primary-500/5'
                          : 'border-surface-200 bg-surface-100',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-surface-900">{comment.authorName}</span>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[11px] font-semibold',
                              comment.authorRole === 'team'
                                ? 'bg-primary-500/15 text-primary-600'
                                : 'bg-surface-200 text-surface-700',
                            )}
                          >
                            {comment.authorRole === 'team' ? room.branding.agencyName : 'External Reviewer'}
                          </span>
                          {comment.anchorType !== 'room' && comment.anchorLabel && (
                            <span className="px-2 py-0.5 rounded-md bg-surface-200 text-surface-700 text-[11px] font-mono">
                              {comment.anchorType === 'parcel' ? 'Parcel' : 'Drawing'}: {comment.anchorLabel}
                            </span>
                          )}
                        </div>
                        <time className="text-[11px] text-surface-500">
                          {formatDateTime(comment.createdAt)}
                        </time>
                      </div>
                      <p className="text-sm text-surface-800 whitespace-pre-wrap">{comment.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Q&A Submission Form */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100 p-5 h-fit space-y-4">
              <h3 className="text-sm font-bold text-surface-900">Ask a Question</h3>

              {!room.allowComments ? (
                <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 text-xs text-surface-700">
                  Client Q&amp;A submissions are disabled for this deal room. Contact{' '}
                  <span className="font-semibold">{room.branding.agencyName}</span> directly for
                  follow-up inquiries.
                </div>
              ) : (
                <form onSubmit={handleSubmitComment} className="space-y-3" noValidate>
                  <div>
                    <label htmlFor="deal-room-qa-name" className="block text-xs font-semibold text-surface-700 mb-1">
                      Your Name
                    </label>
                    <input
                      id="deal-room-qa-name"
                      type="text"
                      required
                      maxLength={80}
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="e.g. Jordan Naidoo"
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>

                  <div>
                    <label htmlFor="deal-room-qa-email" className="block text-xs font-semibold text-surface-700 mb-1">
                      Email (optional)
                    </label>
                    <input
                      id="deal-room-qa-email"
                      type="email"
                      maxLength={120}
                      value={authorEmail}
                      onChange={(e) => setAuthorEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>

                  <div>
                    <label htmlFor="deal-room-qa-anchor-type" className="block text-xs font-semibold text-surface-700 mb-1">
                      Topic Scope
                    </label>
                    <select
                      id="deal-room-qa-anchor-type"
                      value={anchorType}
                      onChange={(e) => {
                        const next = e.target.value as DealRoomCommentAnchorType;
                        setAnchorType(next);
                        if (next === 'parcel') setAnchorId(room.parcels[0]?.parcelId ?? '');
                        else if (next === 'drawing') setAnchorId(room.drawings[0]?.id ?? '');
                        else setAnchorId('');
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <option value="room">General Proposal</option>
                      {room.parcels.length > 0 && <option value="parcel">Specific Parcel</option>}
                      {room.drawings.length > 0 && <option value="drawing">Specific Drawing</option>}
                    </select>
                  </div>

                  {anchorType === 'parcel' && room.parcels.length > 0 && (
                    <div>
                      <label htmlFor="deal-room-qa-parcel" className="block text-xs font-semibold text-surface-700 mb-1">
                        Select Parcel
                      </label>
                      <select
                        id="deal-room-qa-parcel"
                        value={anchorId}
                        onChange={(e) => setAnchorId(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {room.parcels.map((p) => (
                          <option key={p.parcelId} value={p.parcelId}>
                            {p.title} (Erf {p.erfNumber})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {anchorType === 'drawing' && room.drawings.length > 0 && (
                    <div>
                      <label htmlFor="deal-room-qa-drawing" className="block text-xs font-semibold text-surface-700 mb-1">
                        Select Drawing
                      </label>
                      <select
                        id="deal-room-qa-drawing"
                        value={anchorId}
                        onChange={(e) => setAnchorId(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {room.drawings.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label htmlFor="deal-room-qa-body" className="block text-xs font-semibold text-surface-700 mb-1">
                      Question or Comment
                    </label>
                    <textarea
                      id="deal-room-qa-body"
                      required
                      rows={4}
                      maxLength={2000}
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Ask about zoning conditions, bulk rights, rates, or timelines..."
                      className="w-full rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>

                  {commentError && (
                    <p role="alert" className="text-xs font-medium text-state-error">
                      {commentError}
                    </p>
                  )}
                  {commentSuccess && (
                    <p role="status" className="text-xs font-medium text-state-success">
                      {commentSuccess}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmittingComment}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-50 text-surface-50 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    {isSubmittingComment ? 'Posting…' : 'Post Question'}
                  </button>
                </form>
              )}
            </div>
          </section>
        )}
      </div>

      {/* Statutory Advisory Disclaimer Footer */}
      <footer className="border-t border-surface-200 bg-surface-100 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-surface-600">
          <p className="max-w-3xl">
            {room.branding.customDisclaimer ||
              'Statutory advisory notice: Property intelligence compiled from municipal open datasets and advisory records.'}
          </p>
          {!room.branding.whiteLabeling && (
            <span className="font-semibold text-surface-700 shrink-0">
              Powered by CapeWise
            </span>
          )}
        </div>
      </footer>
    </div>
  );
};

export default SharedDealRoomPage;
