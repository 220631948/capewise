/**
 * ============================================================
 * FILE: src/components/survey/FieldCaptureSheet.tsx
 * PURPOSE:
 *   Mobile-first GPS-to-Erf field capture sheet opened from MapPage
 *   Field Capture mode. Collects structured field_inspections checklist
 *   fields and EXIF-stripped camera photos, syncing online or queuing
 *   into the IndexedDB outbox when offline.
 *
 * RESPONSIBILITIES:
 *   - Display snapped Erf metadata or allow manual Parcel/Erf ID entry
 *   - Show inline alerts for Null Island, out-of-Western-Cape, or GPS errors
 *   - Capture structured checklist inputs matching field_inspections columns
 *     (accessStatus, blockageReason, buildingCondition, observedLandUse,
 *      gnssAccuracyM, notes)
 *   - Capture camera photos, strip EXIF/PII metadata on the client via
 *     sanitizeSurveyPhoto, enforce the 10 MB cap, and display SHA-256 hash
 *   - Submit online to POST /api/survey/import-package or enqueue to
 *     surveyOutboxService when offline, with pending sync count and manual sync
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded mobile field capture drawer mounted in MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - FieldCaptureSheet component
 *   - Checklist form with >=44px touch targets
 *   - EXIF-stripped photo capture list
 *   - Offline outbox status & flush controls
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/services/surveyClient
 *   - @/services/surveyOutboxService
 *   - @/utils/exifSanitizer
 *   - @/utils/gpsToErfSnap
 *   - @/components/ui (Button, Badge, DataStatusBanner)
 *
 * DATA FLOW:
 *   Input: GpsToErfSnapResult, gnssAccuracyM, isOpen, onClose, onRecaptureGps
 *   Output: Persisted or outbox-queued MobileFieldCapturePayload
 *
 * AI AGENT NOTES:
 *   - Uses semantic design tokens from src/index.css only.
 *   - All interactive controls meet the 44px minimum touch target size.
 *   - Saved captures are explicitly labeled pending QA review (not verified).
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  MapPin,
  Camera,
  LocateFixed,
  CloudOff,
  CloudUpload,
  CheckCircle2,
  Loader2,
  Trash2,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { Button, Badge } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  ACCESS_STATUS_OPTIONS,
  BLOCKAGE_REASON_OPTIONS,
  BUILDING_CONDITION_OPTIONS,
  OBSERVED_LAND_USE_OPTIONS,
  importSurveyJsonPayload,
  validateWesternCapeLngLat,
  type AccessStatusValue,
  type BuildingConditionValue,
  type MobileFieldCapturePayload,
} from '@/services/surveyClient';
import {
  enqueueFieldCapture,
  flushSurveyOutbox,
  getPendingCaptureCount,
  subscribeOutboxChanges,
} from '@/services/surveyOutboxService';
import { sanitizeSurveyPhoto, type SanitizedPhotoResult } from '@/utils/exifSanitizer';
import type { GpsToErfSnapResult } from '@/utils/gpsToErfSnap';

interface AttachedPhoto {
  localId: string;
  caption: string;
  compassHeadingDeg: number;
  sanitized: SanitizedPhotoResult;
  previewUrl: string;
}

export interface FieldCaptureSheetProps {
  isOpen: boolean;
  onClose: () => void;
  snapResult: GpsToErfSnapResult | null;
  gnssAccuracyM: number | null;
  gpsError: string | null;
  isLocating: boolean;
  onRecaptureGps: () => void;
}

export const FieldCaptureSheet: React.FC<FieldCaptureSheetProps> = ({
  isOpen,
  onClose,
  snapResult,
  gnssAccuracyM,
  gpsError,
  isLocating,
  onRecaptureGps,
}) => {
  const auth = useOptionalAuth();
  const tenantId = typeof auth?.claims?.tenantId === 'string' ? auth.claims.tenantId : undefined;

  const [manualParcelId, setManualParcelId] = useState('');
  const [accessStatus, setAccessStatus] = useState<AccessStatusValue>('full_access');
  const [blockageReason, setBlockageReason] = useState('none');
  const [buildingCondition, setBuildingCondition] = useState<BuildingConditionValue>('fair');
  const [observedLandUse, setObservedLandUse] = useState('single_residential');
  const [notes, setNotes] = useState('');

  const [photoCaption, setPhotoCaption] = useState('');
  const [compassHeading, setCompassHeading] = useState('0');
  const [attachedPhotos, setAttachedPhotos] = useState<AttachedPhoto[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [pendingCount, setPendingCount] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitBanner, setSubmitBanner] = useState<{
    variant: 'success' | 'warning';
    text: string;
  } | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Sync manual parcel ID when a new Erf is snapped
  useEffect(() => {
    if (snapResult?.status === 'matched') {
      setManualParcelId(snapResult.erf.parcelId);
    }
  }, [snapResult]);

  // Track online/offline state and outbox pending count
  useEffect(() => {
    const refreshCount = () => {
      void getPendingCaptureCount(tenantId).then(setPendingCount);
    };
    refreshCount();
    const unsubscribe = subscribeOutboxChanges(refreshCount);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }
    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
    };
  }, [tenantId]);

  // Revoke photo object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of attachedPhotos) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!isOpen) return null;

  const activeCoords =
    snapResult && snapResult.status !== 'invalid' ? snapResult.coordinates : null;
  const resolvedParcelId =
    snapResult?.status === 'matched' ? snapResult.erf.parcelId : manualParcelId.trim();

  const handlePhotoSelected = async (file: File | null | undefined) => {
    if (!file) return;
    setPhotoError(null);

    if (!activeCoords) {
      setPhotoError('Acquire a valid Western Cape GPS fix before attaching a geotagged photo.');
      return;
    }

    setIsProcessingPhoto(true);
    try {
      const headingNum = Number.parseFloat(compassHeading);
      const sanitized = await sanitizeSurveyPhoto(file, {
        lng: activeCoords[0],
        lat: activeCoords[1],
        compassHeadingDeg: Number.isFinite(headingNum) ? headingNum : 0,
      });

      const blobCopy = new Uint8Array(sanitized.sanitizedBytes.byteLength);
      blobCopy.set(sanitized.sanitizedBytes);
      const previewBlob = new Blob([blobCopy.buffer], { type: sanitized.mimeType });
      const previewUrl = URL.createObjectURL(previewBlob);

      setAttachedPhotos((prev) => [
        ...prev,
        {
          localId: globalThis.crypto?.randomUUID?.() ?? `ph_${Date.now()}`,
          caption: photoCaption.trim() || file.name.replace(/\.[^.]+$/, ''),
          compassHeadingDeg: sanitized.metadata.compassHeadingDeg,
          sanitized,
          previewUrl,
        },
      ]);
      setPhotoCaption('');
    } catch (err: unknown) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to process captured photo.');
    } finally {
      setIsProcessingPhoto(false);
      if (photoInputRef.current) {
        photoInputRef.current.value = '';
      }
    }
  };

  const handleRemovePhoto = (localId: string) => {
    setAttachedPhotos((prev) => {
      const target = prev.find((p) => p.localId === localId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  };

  const handleManualSync = async () => {
    setIsSyncingOutbox(true);
    setSubmitError(null);
    try {
      const res = await flushSurveyOutbox({ tenantId });
      if (res.skippedOffline) {
        setSubmitBanner({
          variant: 'warning',
          text: `Device is offline. ${res.remaining} capture(s) queued for automatic sync.`,
        });
      } else if (res.failed > 0) {
        setSubmitError(`Synced ${res.synced}, failed ${res.failed}. Remaining: ${res.remaining}.`);
      } else {
        setSubmitBanner({
          variant: 'success',
          text: `Synced ${res.synced} queued field capture(s) (Pending QA Review).`,
        });
      }
    } finally {
      setIsSyncingOutbox(false);
    }
  };

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitBanner(null);

    if (!activeCoords) {
      setSubmitError('A valid Western Cape GPS reading is required before saving.');
      return;
    }

    const coordCheck = validateWesternCapeLngLat(activeCoords[0], activeCoords[1]);
    if (!coordCheck.valid) {
      setSubmitError(coordCheck.error || 'Invalid GPS coordinates.');
      return;
    }

    if (!resolvedParcelId) {
      setSubmitError('Snap to an Erf polygon or enter a Parcel / Erf ID.');
      return;
    }

    const packageUuid = globalThis.crypto?.randomUUID?.() ?? `mobile_${Date.now()}`;
    const inspectionId = globalThis.crypto?.randomUUID?.() ?? `insp_${Date.now()}`;
    const nowIso = new Date().toISOString();

    const payload: MobileFieldCapturePayload = {
      packageUuid,
      inspections: [
        {
          id: inspectionId,
          parcelId: resolvedParcelId,
          accessStatus,
          blockageReason,
          buildingCondition,
          observedLandUse,
          lat: activeCoords[1],
          lng: activeCoords[0],
          gnssAccuracyM: gnssAccuracyM ?? 0,
          surveyTimestamp: nowIso,
          notes: notes.trim(),
        },
      ],
      photos: attachedPhotos.map((p) => ({
        inspectionId,
        dataBase64: p.sanitized.dataBase64,
        caption: p.caption,
        compassHeadingDeg: p.compassHeadingDeg,
        sha256Hash: p.sanitized.sha256Hash,
        photoTimestamp: p.sanitized.metadata.capturedAt,
      })),
    };

    setIsSubmitting(true);
    try {
      const resetForm = () => {
        setNotes('');
        for (const p of attachedPhotos) {
          URL.revokeObjectURL(p.previewUrl);
        }
        setAttachedPhotos([]);
      };

      if (!isOnline) {
        await enqueueFieldCapture(payload, tenantId);
        resetForm();
        setSubmitBanner({
          variant: 'warning',
          text: 'Saved to offline outbox. Will sync automatically when connectivity returns (Pending QA Review).',
        });
        return;
      }

      try {
        await importSurveyJsonPayload(payload, { tenantId });
        resetForm();
        setSubmitBanner({
          variant: 'success',
          text: `Field inspection saved for ${resolvedParcelId} (Pending QA Review — not verified until approved).`,
        });
      } catch (networkErr: unknown) {
        // Queue into IndexedDB outbox if network failed transiently
        const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
        const isFetchNetworkErr = networkErr instanceof TypeError;
        if (isOfflineNow || isFetchNetworkErr) {
          await enqueueFieldCapture(payload, tenantId);
          resetForm();
          setSubmitBanner({
            variant: 'warning',
            text: 'Connection lost during upload. Capture saved to offline outbox and will retry automatically.',
          });
        } else {
          throw networkErr;
        }
      }
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save field capture.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <aside
      role="dialog"
      aria-label="Mobile Field Capture"
      className="fixed inset-x-0 bottom-0 sm:inset-auto sm:right-4 sm:bottom-4 z-40 w-full sm:w-[420px] max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border-default bg-surface-50 shadow-2xl overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border-default bg-elevated shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-fg-primary truncate">
              Field Capture (GPS-to-Erf)
            </h2>
            <p className="text-[11px] text-surface-500 truncate">
              Captures stay Pending QA Review until admin approval
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!isOnline && (
            <Badge
              variant="secondary"
              className="bg-state-warning-bg text-state-warning border border-state-warning-border text-[11px]"
            >
              <CloudOff className="w-3 h-3 mr-1" aria-hidden="true" />
              Offline
            </Badge>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close field capture sheet"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-surface-500 hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Pending Outbox Banner */}
        {pendingCount > 0 && (
          <div
            role="status"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 flex items-center justify-between gap-2 text-xs text-state-warning"
          >
            <div className="flex items-center gap-2 font-medium">
              <CloudUpload className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{pendingCount} queued offline capture(s) awaiting sync</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] text-xs shrink-0"
              disabled={!isOnline || isSyncingOutbox}
              onClick={() => {
                void handleManualSync();
              }}
            >
              {isSyncingOutbox ? (
                <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
              )}
              Sync now
            </Button>
          </div>
        )}

        {/* Inline GPS / Coordinate Error Alert */}
        {(gpsError || snapResult?.status === 'invalid') && (
          <DataStatusBanner
            variant="error"
            title="GPS coordinate rejected"
            description={
              gpsError ||
              (snapResult?.status === 'invalid' ? snapResult.error : 'Invalid location fix.')
            }
          />
        )}

        {/* Snapped Erf / GPS Fix Card */}
        <div className="rounded-xl border border-border-default bg-elevated p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg-primary">
              {snapResult?.status === 'matched'
                ? `Snapped: Erf ${snapResult.erf.erfNumber} · ${snapResult.erf.suburb}`
                : 'GPS Location & Erf Snap'}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] text-xs"
              disabled={isLocating}
              onClick={onRecaptureGps}
            >
              {isLocating ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />
              ) : (
                <LocateFixed className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              )}
              {isLocating ? 'Locating…' : 'Refresh GPS'}
            </Button>
          </div>

          {activeCoords ? (
            <p className="text-[11px] font-mono text-surface-500">
              EPSG:4326 [{activeCoords[0].toFixed(6)}, {activeCoords[1].toFixed(6)}] · Accuracy ±
              {gnssAccuracyM !== null ? gnssAccuracyM.toFixed(1) : '0.0'} m
            </p>
          ) : (
            <p className="text-xs text-surface-500">
              Tap Refresh GPS to snap your live position to the containing Erf polygon.
            </p>
          )}

          {snapResult?.status === 'matched' ? (
            <p className="text-[11px] text-state-success font-medium">
              Matched via{' '}
              {snapResult.erf.source === 'vector_layer' ? 'loaded map parcels' : 'offline cadastre'}{' '}
              ({snapResult.erf.parcelId})
            </p>
          ) : snapResult?.status === 'unmatched' ? (
            <p className="text-[11px] text-state-warning">{snapResult.reason}</p>
          ) : null}

          {snapResult?.status !== 'matched' && (
            <div className="pt-1">
              <label
                htmlFor="field-capture-parcel-id"
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                Parcel / Erf ID
              </label>
              <input
                id="field-capture-parcel-id"
                type="text"
                value={manualParcelId}
                onChange={(e) => setManualParcelId(e.target.value)}
                placeholder="e.g. cct-14289"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          )}
        </div>

        {/* Structured Checklist Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="fc-access-status"
              className="block text-xs font-medium text-fg-secondary mb-1"
            >
              Access Status
            </label>
            <select
              id="fc-access-status"
              value={accessStatus}
              onChange={(e) => setAccessStatus(e.target.value as AccessStatusValue)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {ACCESS_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="fc-blockage-reason"
              className="block text-xs font-medium text-fg-secondary mb-1"
            >
              Blockage Reason
            </label>
            <select
              id="fc-blockage-reason"
              value={blockageReason}
              onChange={(e) => setBlockageReason(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {BLOCKAGE_REASON_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="fc-building-condition"
              className="block text-xs font-medium text-fg-secondary mb-1"
            >
              Building Condition
            </label>
            <select
              id="fc-building-condition"
              value={buildingCondition}
              onChange={(e) => setBuildingCondition(e.target.value as BuildingConditionValue)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {BUILDING_CONDITION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="fc-land-use"
              className="block text-xs font-medium text-fg-secondary mb-1"
            >
              Observed Land Use
            </label>
            <select
              id="fc-land-use"
              value={observedLandUse}
              onChange={(e) => setObservedLandUse(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {OBSERVED_LAND_USE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="fc-notes" className="block text-xs font-medium text-fg-secondary mb-1">
            Field Notes
          </label>
          <textarea
            id="fc-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Record structural observations, boundary encroachments, or site remarks..."
            className="w-full rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        {/* Camera Photo Capture (EXIF PII Stripped) */}
        <div className="rounded-xl border border-border-default bg-elevated p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-fg-primary block">
                Site Photos (EXIF PII Stripped)
              </span>
              <span className="text-[11px] text-surface-500">
                Personal &amp; device EXIF tags are removed on-device; SHA-256 verified.
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] text-xs shrink-0"
              disabled={isProcessingPhoto || !activeCoords}
              onClick={() => photoInputRef.current?.click()}
            >
              {isProcessingPhoto ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />
              ) : (
                <Camera className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              )}
              Add Photo
            </Button>
          </div>

          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label="Capture site photo"
            onChange={(e) => {
              void handlePhotoSelected(e.target.files?.[0]);
            }}
          />

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label htmlFor="fc-photo-caption" className="block text-[11px] text-surface-500 mb-1">
                Photo caption
              </label>
              <input
                id="fc-photo-caption"
                type="text"
                value={photoCaption}
                onChange={(e) => setPhotoCaption(e.target.value)}
                placeholder="e.g. Front facade"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor="fc-compass-deg" className="block text-[11px] text-surface-500 mb-1">
                Heading (°)
              </label>
              <input
                id="fc-compass-deg"
                type="number"
                min={0}
                max={359}
                value={compassHeading}
                onChange={(e) => setCompassHeading(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-fg-primary font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          {photoError && (
            <DataStatusBanner variant="error" title="Photo error" description={photoError} />
          )}

          {attachedPhotos.length > 0 && (
            <ul className="space-y-2">
              {attachedPhotos.map((photo) => (
                <li
                  key={photo.localId}
                  className="flex items-center gap-2.5 rounded-lg border border-border-default bg-surface-50 p-2"
                >
                  <img
                    src={photo.previewUrl}
                    alt={photo.caption}
                    className="w-12 h-12 rounded object-cover shrink-0 bg-muted"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-fg-primary truncate">{photo.caption}</p>
                    <p className="text-[11px] font-mono text-surface-500 truncate">
                      {photo.compassHeadingDeg}° · SHA {photo.sanitized.sha256Hash.slice(0, 10)}
                    </p>
                    <p className="text-[11px] text-state-success flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                      EXIF stripped ({photo.sanitized.strippedSegments} metadata segments removed)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemovePhoto(photo.localId)}
                    aria-label={`Remove photo ${photo.caption}`}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-surface-500 hover:text-state-error hover:bg-state-error-bg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {submitError && (
          <DataStatusBanner variant="error" title="Save failed" description={submitError} />
        )}

        {submitBanner && (
          <div
            role="status"
            className={`rounded-lg border p-3 text-xs flex items-start gap-2 font-medium ${
              submitBanner.variant === 'success'
                ? 'border-state-success-border bg-state-success-bg text-state-success'
                : 'border-state-warning-border bg-state-warning-bg text-state-warning'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{submitBanner.text}</span>
          </div>
        )}

        <Button
          type="submit"
          className="w-full min-h-[44px] text-xs font-semibold"
          disabled={isSubmitting || !activeCoords}
        >
          {isSubmitting ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
          ) : isOnline ? (
            <CloudUpload className="w-4 h-4 mr-2" aria-hidden="true" />
          ) : (
            <CloudOff className="w-4 h-4 mr-2" aria-hidden="true" />
          )}
          {isSubmitting
            ? 'Saving inspection…'
            : isOnline
              ? 'Save Field Inspection (Pending QA)'
              : 'Queue Offline Inspection'}
        </Button>
      </form>
    </aside>
  );
};
