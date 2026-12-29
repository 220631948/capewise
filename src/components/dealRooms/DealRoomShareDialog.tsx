/**
 * ============================================================
 * FILE: src/components/dealRooms/DealRoomShareDialog.tsx
 * PURPOSE:
 *   Accessible modal dialog allowing authenticated tenant users to package
 *   project or deal parcels, drawings, and statutory dossiers into an
 *   expiring, agency-branded external client deal room (/share/room/:token).
 *
 * RESPONSIBILITIES:
 *   - Let users select which parcels, drawings, and dossiers to include
 *   - Configure expiry window (24 hours to 30 days), Q&A permission, and
 *     optional expired-link agency contact fallback
 *   - Call POST /api/deal-rooms and present the shareable URL with 1-click
 *     copy and open-in-new-tab actions
 *
 * ARCHITECTURE ROLE:
 *   Shared modal mounted in ProjectDetailPage, DealsPage, and DealDossierDrawer.
 *
 * KEY ELEMENTS:
 *   - DealRoomShareDialog
 *   - DealRoomShareDialogProps
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/components/ui/Dialog
 *   - @/components/ui/Button
 *   - @/components/ui/useToast
 *   - @/services/dealRoomsClient (createDealRoom, DealRoomApiError)
 *   - @/types/dealRoom
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { useToast } from '@/components/ui/useToast';
import { createDealRoom, DealRoomApiError } from '@/services/dealRoomsClient';
import type {
  DealRoomCameraBounds,
  DealRoomDossierSnapshot,
  DealRoomDrawingSnapshot,
  DealRoomParcelSnapshot,
  DealRoomRecord,
  DealRoomSourceType,
} from '@/types/dealRoom';

export interface DealRoomShareDialogProps {
  isOpen: boolean;
  onClose: () => void;
  sourceType: DealRoomSourceType;
  sourceId: string;
  defaultTitle: string;
  defaultSummary?: string;
  availableParcels: DealRoomParcelSnapshot[];
  availableDrawings?: DealRoomDrawingSnapshot[];
  availableDossiers?: DealRoomDossierSnapshot[];
  camera?: DealRoomCameraBounds;
  onCreated?: (room: DealRoomRecord, sharePath: string) => void;
}

const EXPIRY_OPTIONS = [
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 24 * 7 },
  { label: '14 days (Recommended)', hours: 24 * 14 },
  { label: '30 days', hours: 24 * 30 },
];

export const DealRoomShareDialog: React.FC<DealRoomShareDialogProps> = ({
  isOpen,
  onClose,
  sourceType,
  sourceId,
  defaultTitle,
  defaultSummary = '',
  availableParcels,
  availableDrawings = [],
  availableDossiers = [],
  camera,
  onCreated,
}) => {
  const { toast } = useToast();
  const [title, setTitle] = useState(defaultTitle);
  const [summary, setSummary] = useState(defaultSummary);
  const [selectedParcelIds, setSelectedParcelIds] = useState<Set<string>>(new Set());
  const [selectedDrawingIds, setSelectedDrawingIds] = useState<Set<string>>(new Set());
  const [selectedDossierIds, setSelectedDossierIds] = useState<Set<string>>(new Set());
  const [expiresInHours, setExpiresInHours] = useState<number>(24 * 14);
  const [allowComments, setAllowComments] = useState(true);
  const [allowExpiredContactFallback, setAllowExpiredContactFallback] = useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [createdShareUrl, setCreatedShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(defaultTitle);
    setSummary(defaultSummary);
    setSelectedParcelIds(new Set(availableParcels.map((p) => p.parcelId)));
    setSelectedDrawingIds(new Set(availableDrawings.map((d) => d.id)));
    setSelectedDossierIds(new Set(availableDossiers.map((d) => d.id)));
    setExpiresInHours(24 * 14);
    setAllowComments(true);
    setAllowExpiredContactFallback(true);
    setErrorMessage(null);
    setCreatedShareUrl(null);
    setCopied(false);
  }, [isOpen, defaultTitle, defaultSummary, availableParcels, availableDrawings, availableDossiers]);

  const toggleId = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);

    const includedParcels = availableParcels.filter((p) => selectedParcelIds.has(p.parcelId));
    if (includedParcels.length === 0) {
      setErrorMessage('Select at least one parcel to publish in the deal room.');
      return;
    }
    if (!title.trim()) {
      setErrorMessage('Enter a title for this client deal room.');
      return;
    }

    const includedDrawings = availableDrawings.filter((d) => selectedDrawingIds.has(d.id));
    const includedDossiers = availableDossiers.filter((d) => selectedDossierIds.has(d.id));

    setIsSubmitting(true);
    try {
      const result = await createDealRoom({
        sourceType,
        sourceId,
        title: title.trim(),
        ...(summary.trim() ? { summary: summary.trim() } : {}),
        parcels: includedParcels,
        drawings: includedDrawings,
        dossiers: includedDossiers,
        ...(camera ? { camera } : {}),
        expiresInHours,
        allowComments,
        allowExpiredContactFallback,
      });

      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const fullUrl = `${origin}${result.sharePath}`;
      setCreatedShareUrl(fullUrl);
      onCreated?.(result.room, result.sharePath);
      toast({
        title: 'Client deal room published',
        description: 'Copy the expiring link below to share with external stakeholders.',
      });
    } catch (err: unknown) {
      const message =
        err instanceof DealRoomApiError
          ? err.message
          : 'Unable to publish deal room. Please try again.';
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!createdShareUrl) return;
    try {
      await navigator.clipboard.writeText(createdShareUrl);
      setCopied(true);
      toast({ title: 'Link copied', description: 'Deal room URL copied to clipboard.' });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast({
        title: 'Copy unavailable',
        description: 'Select and copy the URL directly from the field.',
        variant: 'destructive',
      });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto bg-surface-50 border border-surface-200 text-surface-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-surface-900">
            <Share2 className="w-4 h-4 text-primary-500" aria-hidden="true" />
            Share Branded Client Deal Room
          </DialogTitle>
          <DialogDescription className="text-xs text-surface-600">
            Publish a live, agency-branded proposal link for external buyers, lenders, or planning
            committees without requiring a tenant account.
          </DialogDescription>
        </DialogHeader>

        {createdShareUrl ? (
          <div className="space-y-4 pt-2">
            <div className="rounded-xl border border-state-success/30 bg-state-success/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-state-success">
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                Expiring Deal Room Link Ready
              </div>
              <p className="text-xs text-surface-700">
                Recipients can explore the read-only spatial map, parcel comparison, and attached
                dossiers. You can track views, answer questions, or revoke access at any time.
              </p>
            </div>

            <div>
              <label htmlFor="created-deal-room-url" className="block text-xs font-semibold text-surface-700 mb-1">
                Shareable Client Link
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="created-deal-room-url"
                  type="text"
                  readOnly
                  value={createdShareUrl}
                  className="flex-1 min-h-[44px] rounded-xl border border-border-control bg-surface-100 px-3 py-2 text-xs font-mono text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <Button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="min-h-[44px] px-3.5 text-xs shrink-0"
                >
                  {copied ? <Check className="w-4 h-4 mr-1.5" aria-hidden="true" /> : <Copy className="w-4 h-4 mr-1.5" aria-hidden="true" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-surface-200">
              <a
                href={createdShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3 py-2 rounded-xl border border-surface-300 bg-surface-100 hover:bg-surface-200 text-xs font-semibold text-surface-800 inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                Open Client Preview
              </a>
              <Button type="button" variant="outline" onClick={onClose} className="min-h-[44px] text-xs">
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreate} className="space-y-4 pt-2">
            <div>
              <label htmlFor="deal-room-title" className="block text-xs font-semibold text-surface-700 mb-1">
                Proposal Title
              </label>
              <input
                id="deal-room-title"
                type="text"
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-100 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div>
              <label htmlFor="deal-room-summary" className="block text-xs font-semibold text-surface-700 mb-1">
                Client Welcome Note (optional)
              </label>
              <textarea
                id="deal-room-summary"
                rows={2}
                maxLength={600}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Brief context for your investor or committee..."
                className="w-full rounded-xl border border-border-control bg-surface-100 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            {/* Included Parcels */}
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-surface-700">
                Included Parcels ({selectedParcelIds.size} of {availableParcels.length})
              </legend>
              {availableParcels.length === 0 ? (
                <p className="text-xs text-state-warning bg-state-warning/10 border border-state-warning/30 rounded-xl p-3">
                  Link at least one parcel to this project or select a deal before publishing.
                </p>
              ) : (
                <div className="max-h-36 overflow-y-auto space-y-1.5 rounded-xl border border-surface-200 bg-surface-100 p-2.5">
                  {availableParcels.map((parcel) => (
                    <label
                      key={parcel.parcelId}
                      className="flex items-center gap-2.5 text-xs text-surface-800 cursor-pointer py-1"
                    >
                      <Checkbox
                        checked={selectedParcelIds.has(parcel.parcelId)}
                        onCheckedChange={() => toggleId(setSelectedParcelIds, parcel.parcelId)}
                      />
                      <span className="font-semibold truncate">{parcel.title}</span>
                      <span className="font-mono text-[11px] text-surface-500 ml-auto shrink-0">
                        Erf {parcel.erfNumber}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            {/* Included Drawings */}
            {availableDrawings.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-surface-700">
                  Included Drawings ({selectedDrawingIds.size} of {availableDrawings.length})
                </legend>
                <div className="max-h-28 overflow-y-auto space-y-1.5 rounded-xl border border-surface-200 bg-surface-100 p-2.5">
                  {availableDrawings.map((drawing) => (
                    <label
                      key={drawing.id}
                      className="flex items-center gap-2.5 text-xs text-surface-800 cursor-pointer py-1"
                    >
                      <Checkbox
                        checked={selectedDrawingIds.has(drawing.id)}
                        onCheckedChange={() => toggleId(setSelectedDrawingIds, drawing.id)}
                      />
                      <span className="truncate">{drawing.title}</span>
                      <span className="font-mono text-[11px] text-surface-500 ml-auto shrink-0">
                        {drawing.geometryType}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {/* Included Dossiers */}
            {availableDossiers.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-surface-700">
                  Attached Statutory Dossiers ({selectedDossierIds.size} of {availableDossiers.length})
                </legend>
                <div className="max-h-28 overflow-y-auto space-y-1.5 rounded-xl border border-surface-200 bg-surface-100 p-2.5">
                  {availableDossiers.map((dossier) => (
                    <label
                      key={dossier.id}
                      className="flex items-center gap-2.5 text-xs text-surface-800 cursor-pointer py-1"
                    >
                      <Checkbox
                        checked={selectedDossierIds.has(dossier.id)}
                        onCheckedChange={() => toggleId(setSelectedDossierIds, dossier.id)}
                      />
                      <span className="truncate">{dossier.title}</span>
                      <span className="font-mono text-[11px] text-surface-500 ml-auto shrink-0">
                        {dossier.dossierType}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {/* Expiry & Permissions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label htmlFor="deal-room-expiry" className="block text-xs font-semibold text-surface-700 mb-1">
                  Link Expiry Window
                </label>
                <select
                  id="deal-room-expiry"
                  value={expiresInHours}
                  onChange={(e) => setExpiresInHours(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-100 px-3 py-2 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {EXPIRY_OPTIONS.map((opt) => (
                    <option key={opt.hours} value={opt.hours}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col justify-center gap-2 pt-2 sm:pt-4">
                <div className="flex items-center gap-2 text-xs text-surface-800">
                  <Checkbox
                    id="deal-room-allow-comments"
                    checked={allowComments}
                    onCheckedChange={(checked) => setAllowComments(checked === true)}
                  />
                  <label htmlFor="deal-room-allow-comments" className="cursor-pointer">
                    Enable scoped client Q&amp;A
                  </label>
                </div>
                <div className="flex items-center gap-2 text-xs text-surface-800">
                  <Checkbox
                    id="deal-room-expired-contact"
                    checked={allowExpiredContactFallback}
                    onCheckedChange={(checked) => setAllowExpiredContactFallback(checked === true)}
                  />
                  <label htmlFor="deal-room-expired-contact" className="cursor-pointer">
                    Show agency contact if link expires
                  </label>
                </div>
              </div>
            </div>

            {errorMessage && (
              <p role="alert" className="text-xs font-medium text-state-error">
                {errorMessage}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-surface-200">
              <Button type="button" variant="outline" onClick={onClose} className="min-h-[44px] text-xs">
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || selectedParcelIds.size === 0}
                className="min-h-[44px] text-xs inline-flex items-center gap-1.5"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="w-4 h-4" aria-hidden="true" />
                )}
                {isSubmitting ? 'Publishing…' : 'Generate Expiring Link'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
