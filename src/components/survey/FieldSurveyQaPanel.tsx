/**
 * ============================================================
 * FILE: src/components/survey/FieldSurveyQaPanel.tsx
 * PURPOSE:
 *   QField survey package import dropzone, per-parcel field inspection
 *   history viewer, and role-gated QA review approval panel for
 *   ParcelDetailPage and ProjectDetailPage.
 *
 * RESPONSIBILITIES:
 *   - Upload QField .zip packages to POST /api/survey/import-package
 *     via fetchWithAuthRetry with the active x-tenant-id header
 *   - Display batch import summary counts and inline validation errors
 *   - Fetch and render per-parcel field inspections from
 *     GET /api/survey/inspections/:parcelId (access status, blockage reason,
 *     building condition, observed land use, GNSS accuracy, notes, photos, QA state)
 *   - Gate QA approval and rejection controls to tenant_admin and super_admin
 *     roles, calling POST /api/survey/inspections/:id/qa-review and surfacing
 *     minted immutable evidence IDs (EVID_FIELD_<id>)
 *   - Maintain strict truth hygiene: unreviewed observations remain explicitly
 *     labeled pending review and not verified until approved by an admin
 *
 * ARCHITECTURE ROLE:
 *   Shared field-survey QA workbench mounted in ParcelDetailPage ("Field Survey & QA"
 *   tab) and ProjectDetailPage (Evidence Workbench tab).
 *
 * KEY ELEMENTS:
 *   - FieldSurveyQaPanel component
 *   - QField ZIP upload dropzone
 *   - Authenticated photo thumbnail loader
 *   - Role-gated QA approve/reject workflow
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/services/surveyClient
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/components/ui (Button, Badge, Card, Skeleton, CollectionStateView, DataStatusBanner)
 *
 * DATA FLOW:
 *   Input: parcelId, optional parcelLabel, active auth role and tenantId
 *   Output: Uploaded survey batches, hydrated inspections, and QA approval transitions
 *
 * AI AGENT NOTES:
 *   - Uses semantic design tokens from src/index.css only.
 *   - All interactive controls meet the 44px minimum touch target size.
 *   - QA approval never modifies base cadastral records.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Upload,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Clock,
  Camera,
  MapPin,
  RefreshCw,
  Loader2,
  FileArchive,
  AlertTriangle,
} from 'lucide-react';
import { Button, Badge, Card, Skeleton, CollectionStateView } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  canPerformSurveyQaReview,
  fetchParcelInspections,
  importSurveyZipPackage,
  resolveSurveyPhotoApiUrl,
  submitInspectionQaReview,
  type FieldInspectionRecord,
  type InspectionPhotoRecord,
  type SurveyImportResponse,
} from '@/services/surveyClient';

export interface FieldSurveyQaPanelProps {
  parcelId?: string | null;
  parcelLabel?: string;
  className?: string;
}

function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return 'Not recorded';
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatTimestamp(value: string | Date | null | undefined): string {
  if (!value) return 'Unknown date';
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Unknown date';
  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const AuthenticatedSurveyPhotoThumb: React.FC<{
  photo: InspectionPhotoRecord;
  tenantId?: string | null;
}> = ({ photo, tenantId }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const apiUrl = resolveSurveyPhotoApiUrl(photo.blobPath);
    if (!apiUrl) {
      setLoadFailed(true);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    const load = async () => {
      try {
        const headers: Record<string, string> = {};
        if (tenantId) headers['x-tenant-id'] = tenantId;
        const res = await fetchWithAuthRetry(apiUrl, { method: 'GET', headers });
        if (!res.ok) {
          if (!cancelled) setLoadFailed(true);
          return;
        }
        const blob = await res.blob();
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [photo.blobPath, tenantId]);

  return (
    <div className="rounded-lg border border-border-default bg-surface-100 overflow-hidden flex flex-col">
      <div className="aspect-video bg-muted flex items-center justify-center overflow-hidden">
        {objectUrl && !loadFailed ? (
          <img
            src={objectUrl}
            alt={photo.caption || 'Field inspection photo'}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 p-2 text-surface-500">
            <Camera className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px]">Photo archived</span>
          </div>
        )}
      </div>
      <div className="p-2 space-y-0.5 text-[11px]">
        <p className="font-medium text-fg-primary truncate">
          {photo.caption || 'Site photo'}
        </p>
        <div className="flex items-center justify-between gap-2 text-surface-500 font-mono">
          <span>{photo.compassHeadingDeg ? `${photo.compassHeadingDeg}°` : '0°'}</span>
          {photo.sha256Hash && (
            <span title={`SHA-256: ${photo.sha256Hash}`}>
              SHA {photo.sha256Hash.slice(0, 8)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export const FieldSurveyQaPanel: React.FC<FieldSurveyQaPanelProps> = ({
  parcelId,
  parcelLabel,
  className = '',
}) => {
  const auth = useOptionalAuth();
  const role = auth?.role ?? null;
  const claims = auth?.claims ?? null;
  const tenantId = typeof claims?.tenantId === 'string' ? claims.tenantId : undefined;
  const isQaReviewer = canPerformSurveyQaReview(role);

  const [inspections, setInspections] = useState<FieldInspectionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [lastImport, setLastImport] = useState<SurveyImportResponse | null>(null);

  const [qaNotesById, setQaNotesById] = useState<Record<string, string>>({});
  const [submittingQaId, setSubmittingQaId] = useState<string | null>(null);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaSuccessMessage, setQaSuccessMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadInspections = useCallback(async () => {
    const cleanParcelId = parcelId?.trim();
    if (!cleanParcelId) {
      setInspections([]);
      setLoadError(null);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await fetchParcelInspections(cleanParcelId, { tenantId });
      setInspections(response.inspections ?? []);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load parcel inspections.');
    } finally {
      setIsLoading(false);
    }
  }, [parcelId, tenantId]);

  useEffect(() => {
    void loadInspections();
  }, [loadInspections]);

  const handleZipFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      if (!file.name.toLowerCase().endsWith('.zip')) {
        setImportError('Please select a valid QField survey archive (.zip).');
        return;
      }

      setIsImporting(true);
      setImportError(null);
      setLastImport(null);
      try {
        const result = await importSurveyZipPackage(file, { tenantId });
        setLastImport(result);
        if (parcelId?.trim()) {
          await loadInspections();
        }
      } catch (err: unknown) {
        setImportError(err instanceof Error ? err.message : 'Failed to import QField package.');
      } finally {
        setIsImporting(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    },
    [tenantId, parcelId, loadInspections]
  );

  const handleQaDecision = async (inspectionId: string, decision: 'approved' | 'rejected') => {
    if (!isQaReviewer) return;
    setSubmittingQaId(inspectionId);
    setQaError(null);
    setQaSuccessMessage(null);
    try {
      const notes = qaNotesById[inspectionId] ?? '';
      const result = await submitInspectionQaReview(inspectionId, decision, notes, { tenantId });
      setInspections((prev) =>
        prev.map((item) =>
          item.id === inspectionId
            ? {
                ...item,
                qaStatus: result.qaStatus,
                qaNotes: notes.trim() || item.qaNotes,
                qaReviewedBy: result.reviewedBy,
                qaReviewedAt: new Date().toISOString(),
                evidenceId: result.evidenceId ?? item.evidenceId,
              }
            : item
        )
      );
      if (decision === 'approved' && result.evidenceId) {
        setQaSuccessMessage(
          `Inspection approved. Immutable verified evidence minted: ${result.evidenceId}.`
        );
      } else {
        setQaSuccessMessage('Inspection marked as rejected.');
      }
    } catch (err: unknown) {
      setQaError(err instanceof Error ? err.message : 'Failed to submit QA review.');
    } finally {
      setSubmittingQaId(null);
    }
  };

  return (
    <div className={`space-y-6 ${className}`}>
      <DataStatusBanner
        variant="info"
        title="Field survey truth hygiene"
        description="Imported QField packages and mobile field captures remain pending review and are not verified property evidence until a Tenant Admin or Super Admin approves them. Approval mints an additive verified evidence record without altering municipal cadastral data."
      />

      {/* QField Package Upload Dropzone */}
      <Card className="p-5 space-y-4 border-border-default bg-surface-50">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-fg-primary flex items-center gap-2">
              <FileArchive className="w-4 h-4 text-primary-600" aria-hidden="true" />
              Import QField Survey Package (.zip)
            </h3>
            <p className="text-xs text-fg-secondary mt-0.5">
              Upload a completed QField archive containing manifest.json, survey_data.gpkg, and optional DCIM photos.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px] text-xs shrink-0"
            disabled={isImporting}
            onClick={() => fileInputRef.current?.click()}
          >
            {isImporting ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="w-4 h-4 mr-1.5" aria-hidden="true" />
            )}
            {isImporting ? 'Importing package…' : 'Select QField ZIP'}
          </Button>
        </div>

        <input
          ref={fileInputRef}
          id="qfield-zip-upload-input"
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          aria-label="Upload QField ZIP survey package"
          onChange={(e) => {
            void handleZipFile(e.target.files?.[0]);
          }}
        />

        <div
          role="region"
          aria-label="QField ZIP upload dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            void handleZipFile(dropped);
          }}
          className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
            isDragging
              ? 'border-primary-500 bg-primary-500/10'
              : 'border-border-default bg-elevated'
          }`}
        >
          <Upload className="w-5 h-5 mx-auto text-surface-500 mb-2" aria-hidden="true" />
          <p className="text-xs font-medium text-fg-primary">
            Drag and drop a QField <span className="font-mono">.zip</span> archive here, or use the button above.
          </p>
          <p className="text-[11px] text-surface-500 mt-1">
            Coordinates are validated against Western Cape EPSG:4326 bounds and Null Island checks. Max 10 MB per photo.
          </p>
        </div>

        {importError && (
          <DataStatusBanner
            variant="error"
            title="QField package import failed"
            description={importError}
          />
        )}

        {lastImport && (
          <div
            role="status"
            className="rounded-lg border border-state-success-border bg-state-success-bg p-3 text-xs text-state-success flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Imported {lastImport.importedInspections}{' '}
                {lastImport.importedInspections === 1 ? 'inspection' : 'inspections'} and{' '}
                {lastImport.importedPhotos}{' '}
                {lastImport.importedPhotos === 1 ? 'photo' : 'photos'} (Pending QA Review).
              </span>
            </div>
            <span className="font-mono text-[11px]">Batch {lastImport.batchId.slice(0, 8)}</span>
          </div>
        )}
      </Card>

      {/* Per-Parcel Inspection History & QA Review */}
      <Card className="p-5 space-y-4 border-border-default bg-surface-50">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-fg-primary flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-primary-600" aria-hidden="true" />
              Field Inspections & QA Review
              {parcelLabel ? (
                <span className="text-xs font-mono text-surface-500">({parcelLabel})</span>
              ) : null}
            </h3>
            <p className="text-xs text-fg-secondary mt-0.5">
              {isQaReviewer
                ? 'You have QA reviewer permissions to approve or reject pending observations.'
                : 'Read-only view. Only Tenant Admin or Super Admin reviewers may approve observations.'}
            </p>
          </div>
          {parcelId?.trim() && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] text-xs shrink-0"
              disabled={isLoading}
              onClick={() => {
                void loadInspections();
              }}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          )}
        </div>

        {qaError && (
          <DataStatusBanner
            variant="error"
            title="QA review error"
            description={qaError}
          />
        )}

        {qaSuccessMessage && (
          <div
            role="status"
            className="rounded-lg border border-state-success-border bg-state-success-bg p-3 text-xs text-state-success flex items-center gap-2 font-medium"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{qaSuccessMessage}</span>
          </div>
        )}

        {!parcelId?.trim() ? (
          <div className="rounded-lg border border-border-default bg-elevated p-5 text-center space-y-1">
            <AlertTriangle className="w-5 h-5 mx-auto text-state-warning" aria-hidden="true" />
            <p className="text-xs font-medium text-fg-primary">No parcel linked yet</p>
            <p className="text-xs text-surface-500">
              Link a Cape Town parcel to this project to inspect per-parcel field observations and run QA approval.
            </p>
          </div>
        ) : (
          <CollectionStateView
            isLoading={isLoading}
            error={loadError}
            isEmpty={inspections.length === 0}
            onRetry={() => {
              void loadInspections();
            }}
            errorTitle="Could not load field inspections"
            loadingFallback={
              <div className="space-y-3">
                <Skeleton className="h-28 w-full rounded-lg" />
                <Skeleton className="h-28 w-full rounded-lg" />
              </div>
            }
            emptyFallback={
              <div className="rounded-lg border border-border-default bg-elevated p-6 text-center">
                <p className="text-xs font-medium text-fg-primary">
                  No field inspections recorded for this parcel yet.
                </p>
                <p className="text-xs text-surface-500 mt-1">
                  Import a QField ZIP package above or capture a mobile GPS inspection from the Map workspace.
                </p>
              </div>
            }
          >
            <div className="space-y-4">
              {inspections.map((insp) => {
                const isPending = insp.qaStatus === 'pending_review';
                const isApproved = insp.qaStatus === 'approved';
                const isRejected = insp.qaStatus === 'rejected';
                const isBusy = submittingQaId === insp.id;
                const notesInputId = `qa-notes-${insp.id}`;

                return (
                  <article
                    key={insp.id}
                    className="rounded-xl border border-border-default bg-elevated p-4 space-y-3 shadow-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isApproved ? (
                            <Badge
                              variant="secondary"
                              className="bg-state-success-bg text-state-success border border-state-success-border text-[11px] font-semibold"
                            >
                              <CheckCircle2 className="w-3 h-3 mr-1" aria-hidden="true" />
                              Verified Field Evidence
                            </Badge>
                          ) : isRejected ? (
                            <Badge
                              variant="secondary"
                              className="bg-state-error-bg text-state-error border border-state-error-border text-[11px] font-semibold"
                            >
                              <XCircle className="w-3 h-3 mr-1" aria-hidden="true" />
                              Rejected
                            </Badge>
                          ) : (
                            <Badge
                              variant="secondary"
                              className="bg-state-warning-bg text-state-warning border border-state-warning-border text-[11px] font-semibold"
                            >
                              <Clock className="w-3 h-3 mr-1" aria-hidden="true" />
                              Pending Review · Not Verified
                            </Badge>
                          )}

                          {insp.evidenceId && (
                            <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-state-success-bg text-state-success border border-state-success-border">
                              {insp.evidenceId}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-surface-500 font-mono">
                          Captured {formatTimestamp(insp.surveyTimestamp || insp.createdAt)} · GNSS ±
                          {insp.gnssAccuracyM || '0.0'} m · [{insp.lng}, {insp.lat}]
                        </p>
                      </div>

                      <span className="text-[11px] font-mono text-surface-500 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-primary-500" aria-hidden="true" />
                        {insp.parcelId}
                      </span>
                    </div>

                    {/* Structured Checklist Grid */}
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-border-default">
                      <div>
                        <dt className="text-[11px] text-surface-500">Access Status</dt>
                        <dd className="font-medium text-fg-primary">
                          {formatEnumLabel(insp.accessStatus)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-surface-500">Blockage Reason</dt>
                        <dd className="font-medium text-fg-primary">
                          {formatEnumLabel(insp.blockageReason)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-surface-500">Building Condition</dt>
                        <dd className="font-medium text-fg-primary">
                          {formatEnumLabel(insp.buildingCondition)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-surface-500">Observed Land Use</dt>
                        <dd className="font-medium text-fg-primary">
                          {formatEnumLabel(insp.observedLandUse)}
                        </dd>
                      </div>
                    </dl>

                    {insp.notes && (
                      <div className="rounded-lg bg-surface-100 px-3 py-2 text-xs text-fg-primary">
                        <span className="text-[11px] font-semibold text-surface-500 block mb-0.5">
                          Surveyor Notes
                        </span>
                        {insp.notes}
                      </div>
                    )}

                    {/* Attached Photos */}
                    {insp.photos && insp.photos.length > 0 && (
                      <div className="space-y-1.5">
                        <span className="text-[11px] font-semibold text-surface-500 block">
                          Geotagged Site Photos ({insp.photos.length})
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {insp.photos.map((photo) => (
                            <AuthenticatedSurveyPhotoThumb
                              key={photo.id}
                              photo={photo}
                              tenantId={tenantId}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {insp.qaNotes && !isPending && (
                      <div className="rounded-lg border border-border-default bg-surface-50 px-3 py-2 text-xs">
                        <span className="text-[11px] font-semibold text-surface-500 block mb-0.5">
                          QA Reviewer Notes
                        </span>
                        <p className="text-fg-primary">{insp.qaNotes}</p>
                      </div>
                    )}

                    {/* RBAC-gated QA Review Controls */}
                    {isPending && isQaReviewer && (
                      <div className="pt-3 border-t border-border-default space-y-2.5">
                        <div>
                          <label
                            htmlFor={notesInputId}
                            className="block text-xs font-medium text-fg-secondary mb-1"
                          >
                            QA review notes (optional)
                          </label>
                          <textarea
                            id={notesInputId}
                            rows={2}
                            value={qaNotesById[insp.id] ?? ''}
                            onChange={(e) =>
                              setQaNotesById((prev) => ({ ...prev, [insp.id]: e.target.value }))
                            }
                            placeholder="Verify site access, GNSS precision, and photo consistency..."
                            className="w-full rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            className="min-h-[44px] text-xs bg-state-success-solid hover:opacity-90 text-state-success-on-solid"
                            disabled={isBusy}
                            onClick={() => {
                              void handleQaDecision(insp.id, 'approved');
                            }}
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                            )}
                            Approve &amp; Mint Evidence
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] text-xs text-state-error border-state-error-border hover:bg-state-error-bg"
                            disabled={isBusy}
                            onClick={() => {
                              void handleQaDecision(insp.id, 'rejected');
                            }}
                          >
                            <XCircle className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </CollectionStateView>
        )}
      </Card>
    </div>
  );
};
