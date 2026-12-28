/**
 * ============================================================
 * FILE: src/components/due-diligence/DueDiligenceUploadPanel.tsx
 * PURPOSE:
 *   Reusable due-diligence legal document upload and discrepancy matrix
 *   panel for ProjectDetailPage (multi-parcel portfolio mode) and
 *   ParcelDetailPage (single-parcel inspection mode).
 *
 * RESPONSIBILITIES:
 *   - Accept PDF and image uploads (title deeds, Surveyor-General diagrams,
 *     and zoning certificates; max 10 MB per file, max 10 files).
 *   - Trigger extraction and deterministic cadastre cross-checks via
 *     dueDiligenceClient.
 *   - Render field-level Discrepancy Matrix (Erf Number, Registered Extent,
 *     Zoning Code, Servitudes) with MATCH / MISMATCH / UNVERIFIED badges,
 *     exact extent delta, POPIA redaction indicator, and advisory disclaimer.
 *   - Allow saving single-parcel verification results to a project dossier,
 *     and notify parent pages to refresh persisted dossiers and preflight.
 *
 * ARCHITECTURE ROLE:
 *   UI component mounted in ProjectDetailPage (Spatial Findings tab) and
 *   lazy-loaded in ParcelDetailPage (Due Diligence tab). Uses strictly
 *   sanctioned design tokens from src/index.css.
 * ============================================================
 */

import React, { useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  FileText,
  HelpCircle,
  Loader2,
  Save,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { Button, Card, Badge } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useToast } from '@/components/ui/useToast';
import {
  extractAndVerifyDocuments,
  runProjectDueDiligence,
  type DueDiligenceParcelContext,
} from '@/services/dueDiligenceClient';
import { saveStatutoryDossier } from '@/services/statutoryDossierClient';
import { useProjects } from '@/hooks/useProjects';
import type {
  CrossCheckStatus,
  DiscrepancyMatrixRow,
  DocumentVerificationResult,
  DueDiligenceDossierPayload,
} from '@/types/dueDiligence';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 10;

export interface DueDiligenceUploadPanelProps {
  mode: 'project' | 'parcel';
  projectId: string | null;
  parcelContext?: DueDiligenceParcelContext | null;
  portfolioParcels?: DueDiligenceParcelContext[];
  onDossierPersisted?: () => void;
}

function statusBadgeStyles(status: CrossCheckStatus): string {
  if (status === 'MATCH') {
    return 'bg-state-success-bg text-state-success border border-state-success-border';
  }
  if (status === 'MISMATCH') {
    return 'bg-state-error-bg text-state-error border border-state-error-border';
  }
  return 'bg-state-warning-bg text-state-warning border border-state-warning-border';
}

function StatusIcon({ status }: { status: CrossCheckStatus }) {
  if (status === 'MATCH') {
    return <CheckCircle2 className="h-3.5 w-3.5 text-state-success shrink-0" aria-hidden="true" />;
  }
  if (status === 'MISMATCH') {
    return <AlertTriangle className="h-3.5 w-3.5 text-state-error shrink-0" aria-hidden="true" />;
  }
  return <HelpCircle className="h-3.5 w-3.5 text-state-warning shrink-0" aria-hidden="true" />;
}

function formatMatrixValue(value: DiscrepancyMatrixRow['documentValue'], field: DiscrepancyMatrixRow['field']): string {
  if (value === null || value === undefined) return 'Not available';
  if (Array.isArray(value)) {
    return value.length > 0 ? value.join('; ') : 'None listed';
  }
  if (field === 'registeredExtentSqm' && typeof value === 'number') {
    return `${value.toLocaleString('en-ZA')} m²`;
  }
  return String(value);
}

function formatDocTypeLabel(docType: DocumentVerificationResult['extracted']['documentType']): string {
  switch (docType) {
    case 'title_deed':
      return 'Title Deed';
    case 'sg_diagram':
      return 'Surveyor-General Diagram';
    case 'zoning_certificate':
      return 'Zoning Certificate';
    default:
      return 'Legal Document';
  }
}

interface ParcelProjectSaveControlsProps {
  targetProjectId: string;
  onSelectProject: (projectId: string) => void;
  onSave: (resolvedProjectId: string) => void;
  isSaving: boolean;
}

const ParcelProjectSaveControls: React.FC<ParcelProjectSaveControlsProps> = ({
  targetProjectId,
  onSelectProject,
  onSave,
  isSaving,
}) => {
  const projectSelectId = useId();
  const { projects } = useProjects();

  if (projects.length === 0) return null;

  const resolvedProjectId = targetProjectId || projects[0]?.id || '';

  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3 rounded-lg border border-surface-200 bg-surface-100/50">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={projectSelectId} className="text-xs font-medium text-surface-700">
          Save verified result to project:
        </label>
        <select
          id={projectSelectId}
          value={resolvedProjectId}
          onChange={(e) => onSelectProject(e.target.value)}
          className="text-xs rounded border border-border-control bg-surface-50 text-surface-900 px-2.5 py-2 min-h-[44px] focus-ring"
        >
          {projects.map((proj) => (
            <option key={proj.id} value={proj.id}>
              {proj.title}
            </option>
          ))}
        </select>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-[44px] text-xs focus-ring"
        onClick={() => {
          if (resolvedProjectId) onSave(resolvedProjectId);
        }}
        disabled={isSaving || !resolvedProjectId}
      >
        {isSaving ? (
          <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
        ) : (
          <Save className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
        )}
        Save to Project Dossier
      </Button>
    </div>
  );
};

export const DueDiligenceUploadPanel: React.FC<DueDiligenceUploadPanelProps> = ({
  mode,
  projectId,
  parcelContext,
  portfolioParcels,
  onDossierPersisted,
}) => {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isSavingDossier, setIsSavingDossier] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fallbackWarning, setFallbackWarning] = useState<string | null>(null);
  const [results, setResults] = useState<DocumentVerificationResult[]>([]);
  const [advisoryDisclaimer, setAdvisoryDisclaimer] = useState<string | null>(null);
  const [savedDossierMeta, setSavedDossierMeta] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const [targetProjectId, setTargetProjectId] = useState<string>(projectId || '');

  const handleFileSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const incoming = Array.from(event.target.files ?? []);
    if (incoming.length === 0) return;

    setErrorMessage(null);
    const merged = [...selectedFiles, ...incoming].slice(0, MAX_FILES);
    const oversized = merged.find((f) => f.size > MAX_FILE_BYTES);
    if (oversized) {
      setErrorMessage(
        `"${oversized.name}" exceeds the 10 MB per-document size limit. Please upload a smaller PDF or image scan.`
      );
      return;
    }

    setSelectedFiles(merged);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const removeSelectedFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleRunVerification = async () => {
    if (selectedFiles.length === 0 || isRunning) return;
    setIsRunning(true);
    setErrorMessage(null);
    setFallbackWarning(null);
    setSavedDossierMeta(null);

    try {
      if (mode === 'project' && projectId) {
        const parcels =
          portfolioParcels && portfolioParcels.length > 0
            ? portfolioParcels
            : parcelContext
              ? [parcelContext]
              : [];

        const response = await runProjectDueDiligence(projectId, selectedFiles, {
          parcels,
          persistDossier: true,
        });

        setResults(response.documents);
        setAdvisoryDisclaimer(response.advisoryDisclaimer);
        if (response.fallback && response.warning) {
          setFallbackWarning(response.warning);
        }
        if (response.persisted && response.dossierId && response.dossierVersion) {
          setSavedDossierMeta({
            id: response.dossierId,
            version: response.dossierVersion,
          });
          onDossierPersisted?.();
          toast({
            title: 'Due-diligence dossier saved',
            description: `Verified ${response.documents.length} ${response.documents.length === 1 ? 'document' : 'documents'} and persisted version v${response.dossierVersion}.`,
          });
        }
      } else {
        const response = await extractAndVerifyDocuments(selectedFiles, {
          parcel: parcelContext ?? null,
        });
        setResults(response.documents);
        setAdvisoryDisclaimer(response.advisoryDisclaimer);
        if (response.fallback && response.warning) {
          setFallbackWarning(response.warning);
        }
        toast({
          title: 'Document verification complete',
          description: `Processed ${response.documents.length} ${response.documents.length === 1 ? 'document' : 'documents'} against municipal cadastre records.`,
        });
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to verify the uploaded legal documents. Please try again.';
      setErrorMessage(msg);
      toast({
        title: 'Document verification failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleSaveParcelResultToProject = async (resolvedProjectId: string) => {
    if (!resolvedProjectId || results.length === 0 || isSavingDossier) return;

    setIsSavingDossier(true);
    try {
      const primaryDoc = results[0];
      const erfNumber =
        parcelContext?.erfNumber ||
        primaryDoc.cadastreTruth.erfNumber ||
        primaryDoc.extracted.erfNumber ||
        'UNKNOWN';
      const parcelId =
        parcelContext?.parcelId ||
        primaryDoc.cadastreTruth.parcelId ||
        `erf-${erfNumber}`;
      const suburb =
        parcelContext?.suburb ||
        primaryDoc.cadastreTruth.suburb ||
        primaryDoc.extracted.suburb ||
        'Cape Town';

      const payload: DueDiligenceDossierPayload = {
        runMode: results.length > 1 ? 'portfolio' : 'single_parcel',
        parcelsChecked: [
          {
            parcelId,
            erfNumber,
            suburb,
            cadastreSource: primaryDoc.cadastreTruth.source,
          },
        ],
        documents: results,
        overallSummary: {
          totalDocuments: results.length,
          matchCount: results.reduce((acc, d) => acc + d.summary.matchCount, 0),
          mismatchCount: results.reduce((acc, d) => acc + d.summary.mismatchCount, 0),
          unverifiedCount: results.reduce((acc, d) => acc + d.summary.unverifiedCount, 0),
        },
        advisoryDisclaimer: advisoryDisclaimer || primaryDoc.advisoryDisclaimer,
        executedAt: new Date().toISOString(),
      };

      const saved = await saveStatutoryDossier(resolvedProjectId, {
        dossierId: savedDossierMeta?.id ?? null,
        dossierType: 'due_diligence',
        erfNumber,
        parcelId,
        suburb,
        title: `Erf ${erfNumber} Document Due Diligence`,
        provenance: {
          parcelSource:
            primaryDoc.cadastreTruth.source === 'unavailable'
              ? 'DEMO_FIXTURE_CADASTRE'
              : 'live-cadastre',
          heritageSource: null,
          datasetId: 'due-diligence-cross-check',
          retrievedAt: primaryDoc.verifiedAt,
        },
        payload: payload as unknown as Record<string, unknown>,
      });

      setSavedDossierMeta({ id: saved.id, version: saved.version });
      onDossierPersisted?.();
      toast({
        title: 'Saved to project dossier',
        description: `Saved Erf ${erfNumber} verification as due-diligence dossier v${saved.version}.`,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to save due-diligence dossier to project.';
      toast({
        title: 'Save failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSavingDossier(false);
    }
  };

  return (
    <Card className="p-5 space-y-5 border-border-default bg-surface-50">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-surface-900 flex items-center gap-2">
            <FileSearch className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
            {mode === 'project'
              ? 'Legal Document Due Diligence (Multi-Parcel Portfolio)'
              : 'Legal Document Verification'}
          </h3>
          <p className="text-xs text-surface-600">
            Upload title deeds, Surveyor-General diagrams, or zoning certificates (PDF, PNG, JPEG, or WebP, up to 10 MB each) to cross-check erf number, registered extent, zoning, and servitudes against municipal cadastre records.
          </p>
        </div>

        <Badge
          variant="secondary"
          className="bg-state-info-bg text-state-info border border-state-info-border text-[11px] shrink-0 self-start"
        >
          <ShieldCheck className="h-3 w-3 mr-1" aria-hidden="true" />
          POPIA PII Redaction Active
        </Badge>
      </div>

      {/* Upload Drop / Selector Controls */}
      <div className="rounded-lg border border-dashed border-surface-300 bg-surface-100/60 p-4 space-y-3">
        <input
          ref={fileInputRef}
          id={fileInputId}
          type="file"
          multiple={mode === 'project'}
          accept="application/pdf,image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={handleFileSelection}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Upload className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
            <span className="text-xs text-surface-700">
              {selectedFiles.length === 0
                ? mode === 'project'
                  ? 'Select up to 10 legal documents for portfolio cross-checking.'
                  : 'Select a title deed, Surveyor-General diagram, or zoning certificate.'
                : `${selectedFiles.length} ${selectedFiles.length === 1 ? 'document' : 'documents'} ready for verification.`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] text-xs focus-ring"
              onClick={() => fileInputRef.current?.click()}
              disabled={isRunning || selectedFiles.length >= MAX_FILES}
            >
              <FileText className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Select Documents
            </Button>

            <Button
              type="button"
              size="sm"
              className="min-h-[44px] text-xs focus-ring"
              onClick={() => { void handleRunVerification(); }}
              disabled={selectedFiles.length === 0 || isRunning}
            >
              {isRunning ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileSearch className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              )}
              {isRunning
                ? 'Extracting & Cross-Checking…'
                : mode === 'project'
                  ? 'Run Due Diligence & Save'
                  : 'Extract & Cross-Check'}
            </Button>
          </div>
        </div>

        {selectedFiles.length > 0 && (
          <ul className="space-y-1.5 pt-2 border-t border-surface-200">
            {selectedFiles.map((file, idx) => (
              <li
                key={`${file.name}-${file.size}-${idx}`}
                className="flex items-center justify-between gap-2 text-xs bg-surface-50 border border-surface-200 rounded px-3 py-1.5"
              >
                <span className="truncate font-medium text-surface-800">
                  {file.name}{' '}
                  <span className="text-surface-500 font-normal">
                    ({(file.size / 1024).toFixed(0)} KB)
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${file.name}`}
                  className="h-8 w-8 p-0 text-surface-500 hover:text-state-error"
                  onClick={() => removeSelectedFile(idx)}
                  disabled={isRunning}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {errorMessage && (
        <DataStatusBanner
          variant="error"
          title="Document verification could not be completed"
          description={errorMessage}
        />
      )}

      {fallbackWarning && (
        <DataStatusBanner
          variant="warning"
          title="Manual verification required"
          description={fallbackWarning}
        />
      )}

      {savedDossierMeta && (
        <DataStatusBanner
          variant="success"
          title={`Persisted as Due-Diligence Dossier v${savedDossierMeta.version}`}
          description="Structured findings have been saved to the project dossier record and reflected in publication preflight readiness."
        />
      )}

      {/* Results & Discrepancy Matrices */}
      {results.length > 0 && (
        <div className="space-y-4">
          {results.map((doc) => (
            <div
              key={doc.documentId}
              className="rounded-lg border border-surface-200 bg-surface-50 overflow-hidden"
            >
              <div className="px-4 py-3 bg-surface-100 border-b border-surface-200 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-xs font-semibold text-surface-900 truncate">
                      {doc.fileName}
                    </h4>
                    <Badge variant="outline" className="text-[11px] font-medium">
                      {formatDocTypeLabel(doc.extracted.documentType)}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-surface-600 mt-0.5">
                    {doc.summary.matchCount} Match · {doc.summary.mismatchCount} Mismatch ·{' '}
                    {doc.summary.unverifiedCount} Unverified
                    {doc.extracted.piiRedacted ? ' · Personal identifiers scrubbed' : ''}
                  </p>
                </div>

                {doc.cadastreTruth.erfNumber && (
                  <span className="text-[11px] font-mono text-surface-700 bg-surface-50 border border-surface-200 rounded px-2 py-0.5">
                    Cadastre Erf {doc.cadastreTruth.erfNumber}
                    {doc.cadastreTruth.suburb ? ` · ${doc.cadastreTruth.suburb}` : ''}
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <caption className="sr-only">
                    Discrepancy matrix comparing {doc.fileName} against municipal cadastre records
                  </caption>
                  <thead>
                    <tr className="border-b border-surface-200 bg-surface-50 text-surface-600">
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Field
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Document Value
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Municipal Cadastre
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Status
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Advisory Note
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-200">
                    {doc.discrepancyMatrix.map((row) => (
                      <tr key={row.field} className="align-top">
                        <th scope="row" className="py-2.5 px-3 font-medium text-surface-900 whitespace-nowrap">
                          {row.label}
                        </th>
                        <td className="py-2.5 px-3 text-surface-800 font-mono">
                          {formatMatrixValue(row.documentValue, row.field)}
                        </td>
                        <td className="py-2.5 px-3 text-surface-800 font-mono">
                          {formatMatrixValue(row.cadastreValue, row.field)}
                          {row.field === 'registeredExtentSqm' &&
                            row.numericDeltaSqm !== null &&
                            row.numericDeltaSqm !== undefined && (
                              <span className="block text-[11px] text-surface-600 mt-0.5">
                                Delta: {row.numericDeltaSqm >= 0 ? '+' : ''}
                                {row.numericDeltaSqm} m²
                                {row.percentDelta !== null && row.percentDelta !== undefined
                                  ? ` (${row.percentDelta >= 0 ? '+' : ''}${row.percentDelta}%)`
                                  : ''}
                              </span>
                            )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold uppercase ${statusBadgeStyles(row.status)}`}
                          >
                            <StatusIcon status={row.status} />
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-surface-600 leading-relaxed">
                          {row.advisory}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {doc.extracted.restrictiveConditions.length > 0 && (
                <div className="px-4 py-3 border-t border-surface-200 bg-state-warning-bg/40">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-state-warning mb-1">
                    Restrictive Title Conditions Flagged (Advisory)
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-surface-700">
                    {doc.extracted.restrictiveConditions.map((cond, cIdx) => (
                      <li key={cIdx}>{cond}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}

          {/* Single-parcel save to project dossier control */}
          {mode === 'parcel' && (
            <ParcelProjectSaveControls
              targetProjectId={targetProjectId}
              onSelectProject={setTargetProjectId}
              onSave={(resolvedId) => {
                void handleSaveParcelResultToProject(resolvedId);
              }}
              isSaving={isSavingDossier}
            />
          )}

          {advisoryDisclaimer && (
            <DataStatusBanner
              variant="info"
              title="Advisory screening disclaimer"
              description={advisoryDisclaimer}
            />
          )}
        </div>
      )}
    </Card>
  );
};
