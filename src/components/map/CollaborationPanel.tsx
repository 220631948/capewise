/**
 * ============================================================
 * FILE: src/components/map/CollaborationPanel.tsx
 * PURPOSE:
 *   Panel for starting real Google Meet spatial review meetings and sharing
 *   canonical map view links (viewport, zoom, basemap, active layers) from
 *   the map toolbar.
 *
 * RESPONSIBILITIES:
 *   - Provision real Google Meet rooms via createGoogleMeetSpace using AuthContext.googleAccessToken
 *   - Request incremental Meet-only OAuth consent via requestGoogleMeetAccess when OAuth access is missing or expired
 *   - Surface inline error feedback and retry controls on Meet API failures
 *   - Copy standalone Meet links, combined Meet + map view invites, and canonical map share links
 *
 * ARCHITECTURE ROLE:
 *   Map toolbar collaboration popover rendered by MapPage when Spatial Meet is toggled.
 *
 * KEY ELEMENTS:
 *   - CollaborationPanel component
 *   - CollaborationPanelProps (onClose, getShareUrl, onShareMapLink)
 *   - Google Meet provisioning + Share Current Map View controls
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - @/contexts/AuthContext (useAuth)
 *   - @/services/googleMeetService (createGoogleMeetSpace, buildSpatialReviewInviteText, GoogleMeetSpaceError)
 *   - @/components/ui/Button, @/components/ui/InlineAlert
 *
 * DATA FLOW:
 *   Input:
 *     onClose, getShareUrl, onShareMapLink callbacks from MapPage; googleAccessToken and requestGoogleMeetAccess from AuthContext.
 *   Output:
 *     POST https://meet.googleapis.com/v2/spaces requests; clipboard copy actions; external Meet join links.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Mapped Google Meet account mismatch and credential-in-use errors
 *     via formatGoogleMeetAuthError so users receive actionable account guidance.
 *   - 2026-12-28: Wired shared useFocusRestoration hook ('collaboration-panel')
 *     for synchronous keyboard focus restoration on close and Escape dismissal.
 *   - 2026-12-26: Replaced simulated setTimeout/Math.random Meet URL generator with real
 *     Google Meet REST API provisioning via googleMeetService; replaced unclickable
 *     Team Workspace card with interactive Share Current Map View controls and combined
 *     Meet + map invite copying.
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog, modal={false},
 *     portal={false}, showOverlay={false}) with NonModalDrawerTitle for WCAG 2.2
 *     SC 2.1.1 Escape dismissal and SC 2.4.3 focus restoration.
 *
 * AI AGENT NOTES:
 *   - Never fall back to synthetic or randomly generated meet.google.com URLs.
 *   - Keep 44px minimum touch targets and semantic design tokens throughout.
 * ============================================================
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Video,
  Users,
  Link as LinkIcon,
  Plus,
  Copy,
  Check,
  ExternalLink,
  X,
  RefreshCw,
  LogIn,
  Share2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import {
  buildSpatialReviewInviteText,
  createGoogleMeetSpace,
  formatGoogleMeetAuthError,
  GoogleMeetSpaceError,
} from '@/services/googleMeetService';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';

const COLLABORATION_TRIGGER_FALLBACK =
  'button[aria-label="Map utilities — Spatial Meet and Rates Calculator"]';

export interface CollaborationPanelProps {
  open?: boolean;
  onClose?: () => void;
  getShareUrl?: () => string;
  onShareMapLink?: () => Promise<boolean | void> | boolean | void;
  className?: string;
  fallbackFocusSelector?: string;
}

type CopiedTarget = 'meet' | 'invite' | 'map' | null;

export const CollaborationPanel: React.FC<CollaborationPanelProps> = ({
  open = true,
  onClose,
  getShareUrl,
  onShareMapLink,
  className,
  fallbackFocusSelector,
}) => {
  const { user, googleAccessToken, requestGoogleMeetAccess } = useAuth();

  const [meetingUrl, setMeetingUrl] = useState<string | null>(null);
  const [meetingCode, setMeetingCode] = useState<string | null>(null);
  const [isCreatingMeeting, setIsCreatingMeeting] = useState(false);
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [meetError, setMeetError] = useState<GoogleMeetSpaceError | null>(null);
  const [authConnectError, setAuthConnectError] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<CopiedTarget>(null);
  const [clipboardError, setClipboardError] = useState<string | null>(null);

  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const { restoreFocus } = useFocusRestoration({
    isOpen: Boolean(open && onClose),
    overlayId: 'collaboration-panel',
    containerRef,
    initialFocusRef: headingRef,
    focusOnOpen: 'when-unanchored',
    fallbackFocus: fallbackFocusSelector ?? COLLABORATION_TRIGGER_FALLBACK,
  });

  const handleClose = useCallback(() => {
    restoreFocus();
    onClose?.();
  }, [restoreFocus, onClose]);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (googleAccessToken) {
      setAuthConnectError(null);
      setMeetError((prev) => (prev?.requiresGoogleAuth ? null : prev));
    }
  }, [googleAccessToken]);

  const markCopied = useCallback((target: Exclude<CopiedTarget, null>) => {
    setCopiedTarget(target);
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = setTimeout(() => {
      setCopiedTarget(null);
      copyResetTimerRef.current = null;
    }, 2000);
  }, []);

  const copyTextToClipboard = useCallback(
    async (text: string, target: Exclude<CopiedTarget, null>) => {
      setClipboardError(null);
      try {
        if (!navigator?.clipboard?.writeText) {
          throw new Error('Clipboard access is unavailable in this browser.');
        }
        await navigator.clipboard.writeText(text);
        markCopied(target);
      } catch {
        setClipboardError('Could not copy to your clipboard. Please copy the link manually.');
      }
    },
    [markCopied]
  );

  const handleCreateMeeting = useCallback(async () => {
    setClipboardError(null);
    setAuthConnectError(null);

    let activeToken = googleAccessToken;
    if (!activeToken) {
      if (!requestGoogleMeetAccess) {
        setMeetError(
          new GoogleMeetSpaceError(
            'Google Meet access is required to create a Google Meet room.',
            {
              code: 'missing_token',
              status: null,
              retryable: false,
              requiresGoogleAuth: true,
            }
          )
        );
        return;
      }

      setIsConnectingGoogle(true);
      try {
        activeToken = await requestGoogleMeetAccess();
      } catch (err) {
        const message = formatGoogleMeetAuthError(
          err,
          'Could not connect Google Meet. Please try again.',
          user?.email
        );
        setAuthConnectError(message);
        setMeetError(
          new GoogleMeetSpaceError(
            'Google Meet access is required to create a Google Meet room.',
            {
              code: 'missing_token',
              status: null,
              retryable: false,
              requiresGoogleAuth: true,
            }
          )
        );
        return;
      } finally {
        setIsConnectingGoogle(false);
      }

      if (!activeToken) {
        setMeetError(
          new GoogleMeetSpaceError(
            'Google Meet access is required to create a Google Meet room.',
            {
              code: 'missing_token',
              status: null,
              retryable: false,
              requiresGoogleAuth: true,
            }
          )
        );
        return;
      }
    }

    setIsCreatingMeeting(true);
    setMeetError(null);

    try {
      const space = await createGoogleMeetSpace(activeToken);
      setMeetingUrl(space.meetingUri);
      setMeetingCode(space.meetingCode);
    } catch (err) {
      if (err instanceof GoogleMeetSpaceError) {
        setMeetError(err);
      } else {
        setMeetError(
          new GoogleMeetSpaceError(
            'Could not create a Google Meet room. Please try again.',
            {
              code: 'api_error',
              status: null,
              retryable: true,
              requiresGoogleAuth: false,
              cause: err,
            }
          )
        );
      }
    } finally {
      setIsCreatingMeeting(false);
    }
  }, [googleAccessToken, requestGoogleMeetAccess, user?.email]);

  const handleConnectGoogle = useCallback(async () => {
    if (!requestGoogleMeetAccess) {
      setAuthConnectError('Google Meet authorization is unavailable right now. Please try again.');
      return;
    }
    setIsConnectingGoogle(true);
    setAuthConnectError(null);
    try {
      await requestGoogleMeetAccess();
    } catch (err) {
      const message = formatGoogleMeetAuthError(
        err,
        'Could not connect Google Meet. Please try again.',
        user?.email
      );
      setAuthConnectError(message);
    } finally {
      setIsConnectingGoogle(false);
    }
  }, [requestGoogleMeetAccess, user?.email]);

  const handleCopyMeetLink = useCallback(async () => {
    if (!meetingUrl) return;
    await copyTextToClipboard(meetingUrl, 'meet');
  }, [meetingUrl, copyTextToClipboard]);

  const handleCopyCombinedInvite = useCallback(async () => {
    if (!meetingUrl) return;
    const shareUrl = getShareUrl ? getShareUrl() : null;
    const inviteText = buildSpatialReviewInviteText(meetingUrl, shareUrl);
    await copyTextToClipboard(inviteText, 'invite');
  }, [meetingUrl, getShareUrl, copyTextToClipboard]);

  const handleCopyMapLink = useCallback(async () => {
    setClipboardError(null);
    if (onShareMapLink) {
      try {
        const result = await onShareMapLink();
        if (result === false) {
          setClipboardError('Could not copy the map link. Please try again.');
          return;
        }
        markCopied('map');
      } catch {
        setClipboardError('Could not copy the map link. Please try again.');
      }
      return;
    }

    if (getShareUrl) {
      const shareUrl = getShareUrl();
      await copyTextToClipboard(shareUrl, 'map');
    }
  }, [onShareMapLink, getShareUrl, markCopied, copyTextToClipboard]);

  const handleResetMeeting = useCallback(() => {
    setMeetingUrl(null);
    setMeetingCode(null);
    setMeetError(null);
    setClipboardError(null);
  }, []);

  const showGoogleAuthPrompt = !meetingUrl && (!googleAccessToken || Boolean(meetError?.requiresGoogleAuth));
  const canShareMapView = Boolean(onShareMapLink || getShareUrl);

  return (
    <NonModalDrawer
      ref={containerRef}
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      portal={false}
      showOverlay={false}
      fallbackFocusSelector={fallbackFocusSelector ?? COLLABORATION_TRIGGER_FALLBACK}
      className={cn('flex flex-col h-full bg-surface-50 rounded-2xl overflow-hidden', className)}
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-surface-200">
        <div className="flex items-center gap-2 text-surface-900">
          <Users className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
          <NonModalDrawerTitle asChild>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="font-bold text-sm outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
            >
              Spatial Meet &amp; Share
            </h2>
          </NonModalDrawerTitle>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close collaboration panel"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="p-4 flex-1 overflow-y-auto space-y-5">
        <section
          aria-labelledby="collaboration-meet-heading"
          className="bg-primary-tint border border-primary-tint rounded-xl p-4 space-y-3"
        >
          <div className="text-center">
            <div className="w-11 h-11 bg-primary-tint-strong rounded-full flex items-center justify-center mx-auto mb-2.5">
              <Video className="w-5 h-5 text-fg-primary-tint" aria-hidden="true" />
            </div>
            <h3 id="collaboration-meet-heading" className="font-bold text-sm text-surface-900 mb-1">
              Google Meet Session
            </h3>
            <p className="text-xs text-surface-600 px-1">
              Start a live Google Meet video call and share this exact map view with colleagues.
            </p>
          </div>

          {!meetingUrl ? (
            <div className="space-y-3">
              <Button
                type="button"
                variant="primary"
                onClick={handleCreateMeeting}
                disabled={isCreatingMeeting || isConnectingGoogle}
                loading={isCreatingMeeting}
                className="w-full min-h-[44px] font-semibold"
              >
                {!isCreatingMeeting && <Plus className="w-4 h-4" aria-hidden="true" />}
                {isCreatingMeeting ? 'Creating Meeting...' : 'Create Video Meeting'}
              </Button>

              {showGoogleAuthPrompt && (
                <InlineAlert
                  variant="warning"
                  title="Google Meet access required"
                  className="text-left"
                >
                  <p>
                    {meetError?.requiresGoogleAuth
                      ? meetError.message
                      : 'Authorize Google Meet (Meet-only scope) to create a meeting room without leaving the map.'}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleConnectGoogle}
                      disabled={isConnectingGoogle || isCreatingMeeting}
                      loading={isConnectingGoogle}
                      className="flex-1 min-h-[44px] text-xs font-semibold"
                    >
                      {!isConnectingGoogle && <LogIn className="w-3.5 h-3.5" aria-hidden="true" />}
                      Connect Google Meet
                    </Button>
                    {meetError?.retryable && googleAccessToken && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={handleCreateMeeting}
                        disabled={isCreatingMeeting}
                        className="min-h-[44px] px-3 text-xs font-semibold"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Retry
                      </Button>
                    )}
                  </div>
                </InlineAlert>
              )}

              {meetError && !meetError.requiresGoogleAuth && (
                <InlineAlert
                  variant="error"
                  title="Could not create meeting"
                  className="text-left"
                >
                  <p>{meetError.message}</p>
                  {meetError.retryable && (
                    <div className="pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleCreateMeeting}
                        disabled={isCreatingMeeting}
                        className="w-full min-h-[44px] text-xs font-semibold"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Retry
                      </Button>
                    </div>
                  )}
                </InlineAlert>
              )}

              {authConnectError && (
                <InlineAlert
                  variant="error"
                  title="Google Meet sign-in failed"
                  className="text-left"
                >
                  <p>{authConnectError}</p>
                </InlineAlert>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="bg-surface-50 border border-surface-200 rounded-lg pl-3 pr-1.5 py-1.5 flex justify-between items-center gap-2 text-sm">
                <div className="min-w-0 flex-1 text-left">
                  <span className="block text-surface-800 font-mono text-xs truncate" title={meetingUrl}>
                    {meetingUrl}
                  </span>
                  {meetingCode && (
                    <span className="block text-[11px] text-surface-500">
                      Room code: {meetingCode}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCopyMeetLink}
                  aria-label={
                    copiedTarget === 'meet'
                      ? 'Meeting link copied to clipboard'
                      : 'Copy meeting link to clipboard'
                  }
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-surface-600 hover:bg-surface-100 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 transition-colors cursor-pointer"
                  title="Copy Meet link"
                >
                  {copiedTarget === 'meet' ? (
                    <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              <div className="flex gap-2">
                <a
                  href={meetingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary px-4 py-2 rounded-lg font-semibold text-sm transition-colors shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50"
                >
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  Join Now
                </a>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleResetMeeting}
                  className="min-h-[44px] px-3"
                >
                  Reset
                </Button>
              </div>

              {getShareUrl && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleCopyCombinedInvite}
                  className="w-full min-h-[44px] text-xs font-semibold"
                >
                  {copiedTarget === 'invite' ? (
                    <>
                      <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                      Invite Copied
                    </>
                  ) : (
                    <>
                      <Share2 className="w-4 h-4" aria-hidden="true" />
                      Copy Invite + Map Link
                    </>
                  )}
                </Button>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="collaboration-share-map-heading">
          <h4
            id="collaboration-share-map-heading"
            className="text-xs font-bold uppercase tracking-widest text-surface-500 mb-2.5 ml-1"
          >
            Share Current Map View
          </h4>
          <div className="bg-surface-100/70 border border-surface-200 rounded-xl p-3.5 space-y-3">
            <div className="flex items-start gap-2.5">
              <LinkIcon className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-xs text-surface-600 leading-relaxed">
                Copy a direct link to this exact map viewport, zoom level, basemap, and active layers.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handleCopyMapLink}
              disabled={!canShareMapView}
              className="w-full min-h-[44px] text-xs font-semibold"
            >
              {copiedTarget === 'map' ? (
                <>
                  <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                  Map Link Copied
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" aria-hidden="true" />
                  Copy Map Link
                </>
              )}
            </Button>
          </div>
        </section>

        {clipboardError && (
          <InlineAlert variant="error" title="Clipboard unavailable">
            <p>{clipboardError}</p>
          </InlineAlert>
        )}
      </div>
    </NonModalDrawer>
  );
};
