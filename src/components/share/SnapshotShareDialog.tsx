/**
 * ============================================================
 * FILE: src/components/share/SnapshotShareDialog.tsx
 * PURPOSE:
 *   Accessible modal dialog for creating expiring, read-only tokenized
 *   snapshot share links (/share/compare/:token and /share/map/:token),
 *   copying generated links, and revoking active tenant links on demand.
 *
 * RESPONSIBILITIES:
 *   - Let creators choose an expiry duration (24 hours to 30 days)
 *   - Mint signed snapshot links carrying frozen comparison or map state
 *   - Copy generated link to clipboard with inline and toast feedback
 *   - List active links for the current snapshot kind and revoke on demand
 *
 * ARCHITECTURE ROLE:
 *   Shared Radix Dialog component mounted by ComparePage and SavedMapsPage.
 *
 * KEY ELEMENTS:
 *   - SnapshotShareDialogProps
 *   - SnapshotShareDialog (named export)
 *
 * DEPENDENCIES:
 *   - @/components/ui (Dialog*, Button, Input, Label, InlineAlert, useToast)
 *   - @/services/share/snapshotShareClient
 *   - @/services/share/snapshotShareTypes
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial dialog for creating and revoking read-only snapshot links.
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock, Copy, Link2, Loader2, ShieldOff } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useToast,
} from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import {
  createSnapshotShareLink,
  listSnapshotShareLinks,
  revokeSnapshotShareLink,
  type CreatedShareLinkResult,
} from '@/services/share/snapshotShareClient';
import {
  DEFAULT_SNAPSHOT_EXPIRY_HOURS,
  SNAPSHOT_EXPIRY_PRESETS,
  type CreateSnapshotInput,
  type SnapshotKind,
  type SnapshotSummary,
} from '@/services/share/snapshotShareTypes';

export interface SnapshotShareDialogProps {
  open: boolean;
  onClose: () => void;
  kind: SnapshotKind;
  heading: string;
  description: string;
  buildRequest: (expiresInHours: number) => CreateSnapshotInput;
  createSnapshotFn?: typeof createSnapshotShareLink;
  listSnapshotsFn?: typeof listSnapshotShareLinks;
  revokeSnapshotFn?: typeof revokeSnapshotShareLink;
}

function formatExpiryDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unknown expiry';
  return new Date(ms).toLocaleString();
}

export const SnapshotShareDialog: React.FC<SnapshotShareDialogProps> = ({
  open,
  onClose,
  kind,
  heading,
  description,
  buildRequest,
  createSnapshotFn = createSnapshotShareLink,
  listSnapshotsFn = listSnapshotShareLinks,
  revokeSnapshotFn = revokeSnapshotShareLink,
}) => {
  const { toast } = useToast();
  const [expiresInHours, setExpiresInHours] = useState<number>(DEFAULT_SNAPSHOT_EXPIRY_HOURS);
  const [isCreating, setIsCreating] = useState(false);
  const [createdLink, setCreatedLink] = useState<CreatedShareLinkResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeLinks, setActiveLinks] = useState<SnapshotSummary[]>([]);
  const [isLoadingLinks, setIsLoadingLinks] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadActiveLinks = useCallback(async () => {
    setIsLoadingLinks(true);
    try {
      const items = await listSnapshotsFn(kind);
      setActiveLinks(items.filter((item) => item.status === 'active').slice(0, 6));
    } catch {
      // Non-fatal: link creation remains available even if listing fails
      setActiveLinks([]);
    } finally {
      setIsLoadingLinks(false);
    }
  }, [kind, listSnapshotsFn]);

  useEffect(() => {
    if (!open) {
      setCreatedLink(null);
      setCopied(false);
      setErrorMessage(null);
      return;
    }
    void loadActiveLinks();
  }, [open, loadActiveLinks]);

  const copyUrlToClipboard = useCallback(
    async (url: string) => {
      try {
        if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
          throw new Error('Clipboard access is unavailable in this browser.');
        }
        await navigator.clipboard.writeText(url);
        setCopied(true);
        toast({
          title: 'Read-only share link copied',
          description: 'External recipients can open this link without signing in.',
          variant: 'success',
        });
      } catch {
        setCopied(false);
        toast({
          title: 'Could not copy link automatically',
          description: url,
          variant: 'destructive',
        });
      }
    },
    [toast]
  );

  const handleCreateLink = async () => {
    if (isCreating) return;
    setIsCreating(true);
    setErrorMessage(null);
    setCopied(false);

    try {
      const request = buildRequest(expiresInHours);
      const result = await createSnapshotFn(request);
      setCreatedLink(result);
      await copyUrlToClipboard(result.shareUrl);
      void loadActiveLinks();
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not generate a snapshot share link.';
      setErrorMessage(message);
      toast({
        title: 'Share link generation failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleRevoke = async (snapshotId: string) => {
    if (revokingId) return;
    setRevokingId(snapshotId);
    setErrorMessage(null);
    try {
      await revokeSnapshotFn(snapshotId);
      setActiveLinks((prev) => prev.filter((item) => item.id !== snapshotId));
      if (createdLink?.snapshotId === snapshotId) {
        setCreatedLink(null);
      }
      toast({
        title: 'Snapshot link revoked',
        description: 'External viewers can no longer open that link.',
        variant: 'success',
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message ? err.message : 'Failed to revoke snapshot link.';
      setErrorMessage(message);
      toast({
        title: 'Revocation failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isCreating) onClose();
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>{heading}</span>
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="snapshot-expiry-select">Link expiry window</Label>
            <select
              id="snapshot-expiry-select"
              name="expiresInHours"
              value={String(expiresInHours)}
              onChange={(e) => setExpiresInHours(Number(e.target.value))}
              disabled={isCreating}
              className="flex min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0"
            >
              {SNAPSHOT_EXPIRY_PRESETS.map((preset) => (
                <option key={preset.hours} value={String(preset.hours)}>
                  Expires in {preset.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-surface-500">
              Recipients view a frozen, read-only snapshot under your organization branding without signing in.
            </p>
          </div>

          {errorMessage && (
            <InlineAlert variant="error" className="text-xs">
              {errorMessage}
            </InlineAlert>
          )}

          {createdLink && (
            <div className="space-y-2 rounded-lg border border-state-success-border bg-state-success-bg p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-state-success">
                  Read-only link ready
                </span>
                <span className="flex items-center gap-1 text-xs text-surface-600">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Expires {formatExpiryDate(createdLink.expiresAt)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="generated-snapshot-url" className="sr-only">
                  Generated share link
                </Label>
                <Input
                  id="generated-snapshot-url"
                  name="generatedSnapshotUrl"
                  type="text"
                  readOnly
                  value={createdLink.shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] shrink-0"
                  onClick={() => void copyUrlToClipboard(createdLink.shareUrl)}
                  aria-label="Copy generated share link"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 mr-1.5 text-state-success" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4 mr-1.5" aria-hidden="true" />
                      Copy
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-2 border-t border-surface-200 pt-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                Active {kind === 'compare' ? 'comparison' : 'map'} links
              </h3>
              {isLoadingLinks && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-surface-400" aria-hidden="true" />
              )}
            </div>
            {activeLinks.length === 0 ? (
              <p className="text-xs text-surface-500">
                {isLoadingLinks
                  ? 'Checking active share links…'
                  : 'No active share links yet.'}
              </p>
            ) : (
              <ul className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {activeLinks.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-surface-900 truncate" title={item.title}>
                        {item.title}
                      </p>
                      <p className="text-surface-500">
                        Expires {formatExpiryDate(item.expiresAt)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={revokingId === item.id}
                      onClick={() => void handleRevoke(item.id)}
                      className="min-h-[44px] shrink-0 text-state-error hover:text-state-error hover:bg-state-error/15"
                      aria-label={`Revoke share link ${item.title}`}
                    >
                      <ShieldOff className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                      {revokingId === item.id ? 'Revoking…' : 'Revoke'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isCreating}>
            Close
          </Button>
          <Button type="button" onClick={() => void handleCreateLink()} disabled={isCreating}>
            {isCreating ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                Generating…
              </>
            ) : (
              <>
                <Link2 className="h-4 w-4 mr-2" aria-hidden="true" />
                Generate & Copy Link
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
