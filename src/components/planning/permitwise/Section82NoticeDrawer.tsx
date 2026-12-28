/**
 * ============================================================
 * FILE: src/components/planning/permitwise/Section82NoticeDrawer.tsx
 * PURPOSE:
 *   Lazy-loaded MPBL 2015 Section 82 public participation & notification
 *   pack generator. Mounted inside ParcelPlanningTab (map drawer) and
 *   RezoningWizard (statutory rezoning workflow).
 *
 * RESPONSIBILITIES:
 *   - Allow planners to select buffer mode (Abutting 0.5m, Across-Street
 *     25m, 50m Radius, 100m Radius) and inspect affected erven
 *   - Display POPIA-safe affected-parties register table (Erf/SG26,
 *     Street Address, Suburb, Zoning, Relationship, Distance)
 *   - Preview and copy/download pre-filled Section 82 Notice Letter
 *     templates and A1 On-Site Notice Board Specifications
 *   - Export RFC4180 UTF-8 CSV, EPSG:4326 GeoJSON, and A4/A3 Locality
 *     & Buffer Map PDF via Section82NotificationService
 *   - Surface data provenance (DEMO_FIXTURE_CADASTRE / commercial ODP gate)
 *     and mandatory SACPLAN / MPBL statutory advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded UI module (React.lazy + Suspense) keeping pdf-lib and
 *   Section 82 spatial buffer logic out of eager MapPage/PlanningTab chunks.
 *
 * KEY ELEMENTS:
 *   - Section82NoticeDrawer (exported React.FC)
 *   - Section82NoticeDrawerProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/Section82NotificationService
 *   - @/services/permitwise/statutoryDisclaimers
 *   - @/utils/blobDownload (downloadBlob, downloadPdfBytes)
 *   - @/components/ui/Button
 *   - lucide-react
 *
 * AI AGENT NOTES:
 *   - Use semantic tokens from src/index.css only (no raw hex, slate, zinc,
 *     indigo, white, black, or surface-950).
 *   - Maintain 44px minimum touch targets on buttons and selects.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Map as MapIcon,
  MapPin,
  ShieldAlert,
  Signpost,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { downloadBlob, downloadPdfBytes } from '@/utils/blobDownload';
import type { PrintPaperSize } from '@/services/cartographicPrintService';
import {
  SECTION_82_BUFFER_MODES,
  Section82NotificationService,
  type Section82BufferMode,
  type Section82ComputationResult,
  type Section82SubjectParcel,
} from '@/services/permitwise/Section82NotificationService';
import { REZONING_STATUTORY_DISCLAIMER } from '@/services/permitwise/statutoryDisclaimers';

export interface Section82NoticeDrawerProps {
  subject: Section82SubjectParcel;
  /** Optional explicit candidate features (defaults to loaded vector layers + demo fixtures). */
  candidateFeatures?: GeoJSON.Feature[];
  /** Optional initial buffer mode (defaults to 'radius_50m'). */
  initialMode?: Section82BufferMode;
  /** Optional proposed application context for notice templates. */
  applicationType?: string;
  proposedZoning?: string;
  proposedDescription?: string;
  caseReference?: string;
  /** Callback invoked whenever a valid Section 82 buffer computation completes. */
  onPackComputed?: (result: Section82ComputationResult) => void;
}

const BUFFER_MODE_ORDER: Section82BufferMode[] = [
  'abutting',
  'across_street',
  'radius_50m',
  'radius_100m',
];

const RELATIONSHIP_BADGE_CLASSES: Record<string, string> = {
  abutting: 'bg-state-error/15 text-state-error border-state-error/30',
  across_street: 'bg-state-warning/15 text-state-warning border-state-warning/30',
  within_radius: 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/30',
};

const RELATIONSHIP_DISPLAY: Record<string, string> = {
  abutting: 'Abutting',
  across_street: 'Across-Street',
  within_radius: 'Within Radius',
};

export const Section82NoticeDrawer: React.FC<Section82NoticeDrawerProps> = ({
  subject,
  candidateFeatures,
  initialMode = 'radius_50m',
  applicationType,
  proposedZoning,
  proposedDescription,
  caseReference,
  onPackComputed,
}) => {
  const [mode, setMode] = useState<Section82BufferMode>(initialMode);
  const [paperSize, setPaperSize] = useState<PrintPaperSize>('A4');
  const [activeDocPreview, setActiveDocPreview] = useState<'none' | 'letter' | 'board'>('none');
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'letter' | 'board' | null>(null);

  const paperSelectId = useId();
  const caseRefId = useId();
  const [localCaseRef, setLocalCaseRef] = useState(caseReference ?? '');

  useEffect(() => {
    if (caseReference !== undefined) {
      setLocalCaseRef(caseReference);
    }
  }, [caseReference]);

  const computation = useMemo<{
    result: Section82ComputationResult | null;
    error: string | null;
  }>(() => {
    try {
      const result = Section82NotificationService.computeAffectedParties(subject, {
        mode,
        candidateFeatures,
        includeDemoFixtures: true,
      });
      return { result, error: null };
    } catch (err: unknown) {
      return {
        result: null,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to compute MPBL Section 82 notification buffer.',
      };
    }
  }, [subject, mode, candidateFeatures]);

  useEffect(() => {
    if (computation.result && onPackComputed) {
      onPackComputed(computation.result);
    }
  }, [computation.result, onPackComputed]);

  const noticeLetterText = useMemo(() => {
    if (!computation.result) return '';
    return Section82NotificationService.generateNoticeLetter(computation.result, {
      applicationType,
      proposedZoning,
      proposedDescription,
      caseReference: localCaseRef || undefined,
    });
  }, [computation.result, applicationType, proposedZoning, proposedDescription, localCaseRef]);

  const noticeBoardSpec = useMemo(() => {
    if (!computation.result) return null;
    return Section82NotificationService.generateOnSiteNoticeBoardSpec(computation.result, {
      applicationType,
      proposedZoning,
      proposedDescription,
      caseReference: localCaseRef || undefined,
    });
  }, [computation.result, applicationType, proposedZoning, proposedDescription, localCaseRef]);

  const safeErfSlug = (subject.erfNumber || 'parcel').replace(/[^a-zA-Z0-9_-]/g, '_');

  const handleDownloadCsv = () => {
    if (!computation.result) return;
    setExportError(null);
    try {
      const csv = Section82NotificationService.buildCsv(computation.result);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const filename = `capewise_section82_register_erf_${safeErfSlug}_${mode}.csv`;
      downloadBlob(blob, filename);
      setExportStatus(`Downloaded ${filename}`);
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : 'CSV export failed.');
    }
  };

  const handleDownloadGeoJson = () => {
    if (!computation.result) return;
    setExportError(null);
    try {
      const fc = Section82NotificationService.buildGeoJson(computation.result);
      const blob = new Blob([JSON.stringify(fc, null, 2)], {
        type: 'application/geo+json;charset=utf-8;',
      });
      const filename = `capewise_section82_buffer_erf_${safeErfSlug}_${mode}.geojson`;
      downloadBlob(blob, filename);
      setExportStatus(`Downloaded ${filename}`);
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : 'GeoJSON export failed.');
    }
  };

  const handleDownloadTextDoc = (kind: 'letter' | 'board') => {
    if (!computation.result) return;
    setExportError(null);
    const content =
      kind === 'letter' ? noticeLetterText : noticeBoardSpec?.renderedSpecText ?? '';
    if (!content) return;
    const filename =
      kind === 'letter'
        ? `capewise_section82_notice_letter_erf_${safeErfSlug}.txt`
        : `capewise_section82_notice_board_spec_erf_${safeErfSlug}.txt`;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    downloadBlob(blob, filename);
    setExportStatus(`Downloaded ${filename}`);
  };

  const handleCopyDoc = async (kind: 'letter' | 'board') => {
    const content =
      kind === 'letter' ? noticeLetterText : noticeBoardSpec?.renderedSpecText ?? '';
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedTarget(kind);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      setExportError('Clipboard access unavailable in this browser context.');
    }
  };

  const handleExportLocalityPdf = async () => {
    if (!computation.result) return;
    setIsExportingPdf(true);
    setExportError(null);
    setExportStatus(null);
    try {
      const composed = await Section82NotificationService.composeLocalityMapPdf(
        computation.result,
        {
          paperSize,
          orientation: 'landscape',
          applicationType,
          caseReference: localCaseRef || undefined,
        }
      );
      downloadPdfBytes(composed.bytes, composed.filename);
      setExportStatus(`Generated ${paperSize} Locality Map PDF (${composed.filename})`);
    } catch (err: unknown) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to generate Locality & Buffer Map PDF.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const modeSpec = SECTION_82_BUFFER_MODES[mode];

  return (
    <section
      aria-label="MPBL Section 82 Buffer and Notice Pack"
      className="space-y-4 rounded-xl border border-border-default bg-elevated p-4"
    >
      {/* Header & Provenance */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-default pb-3">
        <div>
          <h3 className="text-sm font-bold text-fg-primary flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>MPBL Section 82 Buffer &amp; Notice Pack</span>
          </h3>
          <p className="text-xs text-fg-secondary mt-0.5">
            Erf {subject.erfNumber || 'Unknown'} &bull; {subject.suburb || 'Cape Town'} &bull;{' '}
            {subject.zoningCode || 'Zoning pending'}
          </p>
        </div>

        {computation.result && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                computation.result.provenance === 'DEMO_FIXTURE_CADASTRE'
                  ? 'bg-state-warning/15 text-state-warning border-state-warning/30'
                  : 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/30'
              }`}
            >
              {computation.result.provenance}
            </span>
            <span className="inline-flex items-center rounded-full border border-state-success/30 bg-state-success/15 px-2 py-0.5 text-[11px] font-semibold text-state-success">
              POPIA Scrubbed
            </span>
          </div>
        )}
      </div>

      {/* Mode A Commercial Clearance Notice */}
      {computation.result && !computation.result.commercialOdPReuseAllowed && (
        <div
          role="note"
          className="rounded-lg border border-state-info/30 bg-state-info/10 px-3 py-2 text-xs text-fg-secondary"
        >
          <span className="font-semibold text-fg-primary">Data licensing notice: </span>
          Commercial City of Cape Town open-data parcel redistribution is gated pending municipal
          clearance. Current register uses session layers and clearly labeled{' '}
          <span className="font-mono font-semibold">DEMO_FIXTURE_CADASTRE</span> data.
        </div>
      )}

      {/* Buffer Mode Selector */}
      <div className="space-y-2">
        <span className="block text-xs font-semibold text-fg-secondary">
          Notification Buffer Mode (MPBL 2015 s82)
        </span>
        <div
          role="group"
          aria-label="Section 82 buffer selection modes"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
        >
          {BUFFER_MODE_ORDER.map((m) => {
            const spec = SECTION_82_BUFFER_MODES[m];
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={active}
                className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-ring ${
                  active
                    ? 'bg-primary-600 text-surface-50 border-primary-600'
                    : 'bg-muted text-fg-primary border-border-control hover:bg-elevated'
                }`}
              >
                {spec.shortLabel}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-fg-secondary">{modeSpec.description}</p>
      </div>

      {/* Optional Case Reference Input */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor={caseRefId} className="block text-xs font-semibold text-fg-secondary">
            Municipal Case Reference (optional)
          </label>
          <input
            id={caseRefId}
            type="text"
            value={localCaseRef}
            onChange={(e) => setLocalCaseRef(e.target.value)}
            placeholder="e.g. LUM-70654321"
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-xs text-fg-primary focus-ring"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor={paperSelectId} className="block text-xs font-semibold text-fg-secondary">
            Locality Map PDF Sheet Size
          </label>
          <select
            id={paperSelectId}
            value={paperSize}
            onChange={(e) => setPaperSize(e.target.value as PrintPaperSize)}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-xs text-fg-primary focus-ring"
          >
            <option value="A4">ISO A4 Landscape (297 x 210 mm)</option>
            <option value="A3">ISO A3 Landscape (420 x 297 mm)</option>
          </select>
        </div>
      </div>

      {/* Coordinate / Computation Error State */}
      {computation.error && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-bold">Spatial Validation Error</p>
            <p className="mt-0.5">{computation.error}</p>
          </div>
        </div>
      )}

      {/* Results Summary & Register */}
      {computation.result && (
        <>
          {/* Relationship Breakdown Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-lg border border-border-default bg-muted/60 p-2.5">
              <span className="block text-[11px] text-fg-secondary">Total Affected</span>
              <span className="text-lg font-bold font-mono text-fg-primary">
                {computation.result.counts.total}
              </span>
            </div>
            <div className="rounded-lg border border-border-default bg-muted/60 p-2.5">
              <span className="block text-[11px] text-fg-secondary">Abutting</span>
              <span className="text-lg font-bold font-mono text-state-error">
                {computation.result.counts.abutting}
              </span>
            </div>
            <div className="rounded-lg border border-border-default bg-muted/60 p-2.5">
              <span className="block text-[11px] text-fg-secondary">Across-Street</span>
              <span className="text-lg font-bold font-mono text-state-warning">
                {computation.result.counts.acrossStreet}
              </span>
            </div>
            <div className="rounded-lg border border-border-default bg-muted/60 p-2.5">
              <span className="block text-[11px] text-fg-secondary">Within Radius</span>
              <span className="text-lg font-bold font-mono text-primary-600 dark:text-primary-400">
                {computation.result.counts.withinRadius}
              </span>
            </div>
          </div>

          {/* Affected-Parties Table or Honest Empty State */}
          {computation.result.affectedParcels.length === 0 ? (
            <div
              role="status"
              className="rounded-xl border border-dashed border-border-default bg-muted/40 p-4 text-xs text-fg-secondary"
            >
              No intersecting neighbouring erven were found within the{' '}
              <span className="font-semibold text-fg-primary">
                {computation.result.bufferRadiusMeters}m
              </span>{' '}
              buffer across currently loaded cadastre layers. Pan/zoom the map to hydrate nearby
              erven or select a wider notification radius (50m / 100m). You can still download the
              notice letter template, A1 notice board specification, and Locality Map PDF below.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border-default">
              <table className="w-full text-left text-xs border-collapse">
                <caption className="sr-only">
                  POPIA-safe MPBL Section 82 affected erven register
                </caption>
                <thead className="bg-muted text-fg-secondary border-b border-border-default">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Erf / SG26
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Address &amp; Suburb
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Zoning
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Relationship
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold text-right">
                      Distance
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default bg-elevated">
                  {computation.result.affectedParcels.map((parcel) => (
                    <tr key={parcel.canonicalId}>
                      <td className="px-3 py-2 font-mono font-semibold text-fg-primary whitespace-nowrap">
                        <div>Erf {parcel.erfNumber}</div>
                        {parcel.sg26 && (
                          <div className="text-[10px] font-normal text-fg-secondary">
                            {parcel.sg26}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-fg-primary">
                        <div>{parcel.streetAddress}</div>
                        <div className="text-[11px] text-fg-secondary">{parcel.suburb}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-fg-primary whitespace-nowrap">
                        {parcel.zoningCode}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            RELATIONSHIP_BADGE_CLASSES[parcel.relationship]
                          }`}
                        >
                          {RELATIONSHIP_DISPLAY[parcel.relationship]}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-right text-fg-primary whitespace-nowrap">
                        {parcel.distanceMeters.toFixed(1)} m
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Export Action Bar */}
          <div className="space-y-2 pt-1">
            <span className="block text-xs font-semibold text-fg-secondary">
              Export Notification Pack (POPIA-Safe)
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownloadCsv}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Register CSV
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownloadGeoJson}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <Download className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Buffer GeoJSON
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setActiveDocPreview((prev) => (prev === 'letter' ? 'none' : 'letter'))
                }
                aria-expanded={activeDocPreview === 'letter'}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <FileText className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Notice Letter
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setActiveDocPreview((prev) => (prev === 'board' ? 'none' : 'board'))
                }
                aria-expanded={activeDocPreview === 'board'}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <Signpost className="w-4 h-4 mr-1.5" aria-hidden="true" />
                On-Site Board Spec
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={isExportingPdf}
                onClick={handleExportLocalityPdf}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <MapIcon className="w-4 h-4 mr-1.5" aria-hidden="true" />
                {isExportingPdf ? `Composing ${paperSize} PDF...` : `Locality Map PDF (${paperSize})`}
              </Button>
            </div>
          </div>

          {/* Export Status / Errors */}
          {exportStatus && (
            <p role="status" className="text-xs font-medium text-state-success">
              {exportStatus}
            </p>
          )}
          {exportError && (
            <p role="alert" className="text-xs font-medium text-state-error">
              {exportError}
            </p>
          )}

          {/* Expandable Notice Letter / On-Site Notice Board Spec Preview */}
          {activeDocPreview !== 'none' && (
            <div className="rounded-xl border border-border-default bg-muted/60 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-fg-primary">
                  {activeDocPreview === 'letter'
                    ? 'MPBL Section 82 Notice Letter Template (30-Day Comment Period)'
                    : `On-Site Notice Board Specification (${noticeBoardSpec?.minimumSize ?? 'ISO A1'})`}
                </h4>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleCopyDoc(activeDocPreview)}
                    className="min-h-[44px] text-xs cursor-pointer"
                  >
                    {copiedTarget === activeDocPreview ? (
                      <>
                        <Check className="w-3.5 h-3.5 mr-1" aria-hidden="true" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 mr-1" aria-hidden="true" /> Copy
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleDownloadTextDoc(activeDocPreview)}
                    className="min-h-[44px] text-xs cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 mr-1" aria-hidden="true" /> Download .txt
                  </Button>
                </div>
              </div>
              <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border-default bg-elevated p-3 font-mono text-[11px] text-fg-primary">
                {activeDocPreview === 'letter'
                  ? noticeLetterText
                  : noticeBoardSpec?.renderedSpecText ?? ''}
              </pre>
            </div>
          )}
        </>
      )}

      {/* Statutory Advisory Disclaimer */}
      <div className="rounded-lg border border-border-default bg-muted/50 p-3 text-[11px] text-fg-secondary flex items-start gap-2">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-state-warning" aria-hidden="true" />
        <p>{REZONING_STATUTORY_DISCLAIMER}</p>
      </div>
    </section>
  );
};
