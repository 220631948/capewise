/**
 * ============================================================
 * FILE: src/components/map/drawer/SchemeIngestModal.tsx
 * PURPOSE:
 *   Accessible modal workbench for tenant_admin and super_admin users
 *   to upload or paste CSV/JSON Sectional Title Participation Quota
 *   (PQ) schedules, preview POPIA-scrubbed validation results, and
 *   persist schemes via POST /api/schemes/ingest.
 *
 * RESPONSIBILITIES:
 *   - Parse CSV and JSON schedules client-side via parseSectionalScheduleInput()
 *   - Scrub all PII fields via scrubSectionalTitleFeed() before preview or submit
 *   - Validate SCHEME_NUMBER_REGEX and PQ tolerance window [0.9990, 1.0010]
 *   - Submit validated schedules to POST /api/schemes/ingest with Bearer auth
 *   - Dispatch CAPEWISE_SECTIONAL_SCHEME_INGESTED_EVENT on success so MapPage refreshes
 *   - Enforce WCAG AA keyboard navigation, semantic design tokens, and >=44px targets
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded modal invoked from SectionalUnitsTab and RightDetailDrawer
 *   for administrative roles (tenant_admin, super_admin).
 *
 * KEY ELEMENTS:
 *   - SchemeIngestModal (component)
 *   - SchemeIngestModalProps
 *
 * DEPENDENCIES:
 *   - @/components/ui/Dialog, @/components/ui/Button
 *   - @/services/property/sectionalTitleParser
 *   - @/services/property/sectionalTitleApi
 *   - @/types/sectionalTitle
 *
 * DATA FLOW:
 *   Input:  open, onOpenChange, defaultParentErfId, defaultSchemeNumber, defaultSchemeName, tenantId
 *   Output: POST /api/schemes/ingest; onIngested callback + window refresh event
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for live Strata Due-Diligence Workbench.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, ShieldCheck, Upload } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { PqIntegrityStatus, SchemeStatus } from '@/types/sectionalTitle';
import { parseSectionalScheduleInput } from '@/services/property/sectionalTitleParser';
import {
  CAPEWISE_SECTIONAL_SCHEME_INGESTED_EVENT,
  ingestSectionalScheme,
  type IngestSchemeApiSuccess,
} from '@/services/property/sectionalTitleApi';

export interface SchemeIngestModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultParentErfId: string;
  defaultSchemeNumber?: string;
  defaultSchemeName?: string;
  tenantId?: string;
  onIngested?: (result: IngestSchemeApiSuccess) => void;
}

const SAMPLE_CSV = `sectionNumber,doorNumber,floorAreaM2,participationQuota,floorLevel,useType,valuationZar,euaIdentifier,euaType,euaFloorAreaM2,euaStatutoryOrigin
1,Unit 101,85,0.5000,1st Floor,residential,2800000,P1,parking,14,NOTARIAL_DEED_OF_CESSION
2,Unit 102,85,0.5000,1st Floor,residential,2850000,P2,parking,14,BODY_CORPORATE_RULE_UNRECORDED`;

function pqBadgeClasses(status: PqIntegrityStatus): string {
  switch (status) {
    case 'BALANCED':
      return 'bg-state-success/10 text-state-success border-state-success/30';
    case 'PQ_ROUNDING_DISCREPANCY':
      return 'bg-state-warning/10 text-state-warning border-state-warning/30';
    case 'PQ_SUM_INTEGRITY_VIOLATION':
    default:
      return 'bg-state-error/10 text-state-error border-state-error/30';
  }
}

function pqBadgeLabel(status: PqIntegrityStatus): string {
  switch (status) {
    case 'BALANCED':
      return 'BALANCED';
    case 'PQ_ROUNDING_DISCREPANCY':
      return 'PQ_ROUNDING_DISCREPANCY';
    case 'PQ_SUM_INTEGRITY_VIOLATION':
    default:
      return 'PQ_SUM_INTEGRITY_VIOLATION';
  }
}

export const SchemeIngestModal: React.FC<SchemeIngestModalProps> = ({
  open,
  onOpenChange,
  defaultParentErfId,
  defaultSchemeNumber = '',
  defaultSchemeName = '',
  tenantId = '',
  onIngested,
}) => {
  const [schemeNumber, setSchemeNumber] = useState(defaultSchemeNumber);
  const [schemeName, setSchemeName] = useState(defaultSchemeName);
  const [parentErfId, setParentErfId] = useState(defaultParentErfId);
  const [registrationDate, setRegistrationDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [status, setStatus] = useState<SchemeStatus>('REGISTERED');
  const [rawSchedule, setRawSchedule] = useState('');
  const [fileFormat, setFileFormat] = useState<'csv' | 'json' | undefined>(undefined);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<IngestSchemeApiSuccess | null>(null);

  const preview = useMemo(() => {
    if (!rawSchedule.trim()) return null;
    return parseSectionalScheduleInput(
      rawSchedule,
      {
        schemeNumber,
        name: schemeName,
        parentErfId,
        registrationDate,
        status,
        provenance: 'DEEDS_OFFICE_OFFICIAL',
        tenantId,
      },
      fileFormat,
    );
  }, [rawSchedule, schemeNumber, schemeName, parentErfId, registrationDate, status, tenantId, fileFormat]);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSubmitError(null);
    setSubmitSuccess(null);
    setFileName(file.name);
    const lower = file.name.toLowerCase();
    setFileFormat(lower.endsWith('.json') ? 'json' : lower.endsWith('.csv') ? 'csv' : undefined);
    const text = await file.text();
    setRawSchedule(text);
  };

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!preview || !preview.valid || !preview.payload) return;

    setIsSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const result = await ingestSectionalScheme(preview.payload);
      if ('error' in result) {
        setSubmitError(result.error);
        return;
      }

      setSubmitSuccess(result);
      onIngested?.(result);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(CAPEWISE_SECTIONAL_SCHEME_INGESTED_EVENT, {
            detail: { schemeId: result.schemeId, parentErfId },
          }),
        );
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to save sectional plan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-h-[90vh] overflow-y-auto bg-elevated text-fg-primary border-border-default">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-fg-primary">
            Upload Sectional Title Schedule
          </DialogTitle>
          <DialogDescription className="text-xs text-fg-secondary">
            Import a CSV or JSON Participation Quota schedule for this parent erf. Personal identifying columns are automatically removed before preview for POPIA compliance.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ingest-scheme-number" className="block text-[11px] font-semibold text-fg-secondary mb-1">
                Scheme Number (SS #/YYYY)
              </label>
              <input
                id="ingest-scheme-number"
                type="text"
                required
                value={schemeNumber}
                onChange={(e) => setSchemeNumber(e.target.value)}
                placeholder="SS 124/2018"
                className="w-full min-h-[44px] px-3 text-xs font-mono bg-muted border border-border-control rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor="ingest-scheme-name" className="block text-[11px] font-semibold text-fg-secondary mb-1">
                Scheme Name
              </label>
              <input
                id="ingest-scheme-name"
                type="text"
                required
                value={schemeName}
                onChange={(e) => setSchemeName(e.target.value)}
                placeholder="e.g. THE VERGE"
                className="w-full min-h-[44px] px-3 text-xs bg-muted border border-border-control rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor="ingest-parent-erf" className="block text-[11px] font-semibold text-fg-secondary mb-1">
                Parent Erf / SG26 Code
              </label>
              <input
                id="ingest-parent-erf"
                type="text"
                required
                value={parentErfId}
                onChange={(e) => setParentErfId(e.target.value)}
                className="w-full min-h-[44px] px-3 text-xs font-mono bg-muted border border-border-control rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="ingest-reg-date" className="block text-[11px] font-semibold text-fg-secondary mb-1">
                  Registration Date
                </label>
                <input
                  id="ingest-reg-date"
                  type="date"
                  value={registrationDate}
                  onChange={(e) => setRegistrationDate(e.target.value)}
                  className="w-full min-h-[44px] px-2.5 text-xs font-mono bg-muted border border-border-control rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div>
                <label htmlFor="ingest-status" className="block text-[11px] font-semibold text-fg-secondary mb-1">
                  Scheme Status
                </label>
                <select
                  id="ingest-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as SchemeStatus)}
                  className="w-full min-h-[44px] px-2.5 text-xs bg-muted border border-border-control rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="REGISTERED">REGISTERED</option>
                  <option value="AMENDED">AMENDED</option>
                  <option value="DRAFT">DRAFT</option>
                </select>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="ingest-schedule-file" className="text-[11px] font-semibold text-fg-secondary">
                PQ Schedule File (CSV or JSON)
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setFileFormat('csv');
                  setFileName('sample-pq-schedule.csv');
                  setRawSchedule(SAMPLE_CSV);
                  if (!schemeNumber) setSchemeNumber('SS 210/2024');
                  if (!schemeName) setSchemeName('ATLANTIC TERRACES');
                }}
                className="min-h-[44px] text-xs"
              >
                Load Sample CSV
              </Button>
            </div>
            <label
              htmlFor="ingest-schedule-file"
              className="flex items-center justify-center gap-2 min-h-[56px] px-4 py-3 rounded-lg border border-dashed border-border-control bg-muted/50 hover:bg-muted cursor-pointer text-xs text-fg-secondary focus-within:ring-2 focus-within:ring-focus-ring"
            >
              <FileUp className="h-4 w-4 text-primary-500" aria-hidden="true" />
              <span>{fileName ? `Loaded: ${fileName}` : 'Choose a .csv or .json PQ schedule file'}</span>
              <input
                id="ingest-schedule-file"
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            <label htmlFor="ingest-schedule-text" className="block text-[11px] font-semibold text-fg-secondary">
              Or paste CSV / JSON schedule text
            </label>
            <textarea
              id="ingest-schedule-text"
              rows={5}
              value={rawSchedule}
              onChange={(e) => {
                setRawSchedule(e.target.value);
                setFileFormat(undefined);
                setSubmitError(null);
                setSubmitSuccess(null);
              }}
              placeholder="sectionNumber,doorNumber,floorAreaM2,participationQuota,useType,valuationZar,euaIdentifier,euaType,euaStatutoryOrigin"
              className="w-full p-3 text-xs font-mono bg-muted border border-border-control rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          {preview && (
            <div className="rounded-lg border border-border-default bg-muted/40 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg-primary">
                  Validation Preview ({preview.format.toUpperCase()})
                </span>
                <span
                  className={cn(
                    'inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold',
                    pqBadgeClasses(preview.pqIntegrityStatus),
                  )}
                >
                  PQ {(preview.pqSum * 100).toFixed(4)}% • {pqBadgeLabel(preview.pqIntegrityStatus)}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded bg-elevated p-2 border border-border-default/60">
                  <span className="text-[10px] text-fg-secondary block">Sections</span>
                  <span className="font-mono font-semibold text-fg-primary">{preview.sectionsCount}</span>
                </div>
                <div className="rounded bg-elevated p-2 border border-border-default/60">
                  <span className="text-[10px] text-fg-secondary block">Floor Area</span>
                  <span className="font-mono font-semibold text-fg-primary">{preview.totalFloorAreaSqm} m²</span>
                </div>
                <div className="rounded bg-elevated p-2 border border-border-default/60">
                  <span className="text-[10px] text-fg-secondary block">EUAs Detected</span>
                  <span className="font-mono font-semibold text-fg-primary">{preview.euaCount}</span>
                </div>
                <div className="rounded bg-elevated p-2 border border-border-default/60">
                  <span className="text-[10px] text-fg-secondary block">Unrecorded Rules</span>
                  <span className="font-mono font-semibold text-state-warning">{preview.unrecordedEuaCount}</span>
                </div>
              </div>

              {preview.scrubbedPiiFieldCount > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-state-info/30 bg-state-info/10 px-3 py-2 text-[11px] text-state-info">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    POPIA privacy filter stripped {preview.scrubbedPiiFieldCount} personal identifying field(s) prior to preview.
                  </span>
                </div>
              )}

              {preview.warnings.length > 0 && (
                <ul className="space-y-1 text-[11px] text-state-warning">
                  {preview.warnings.map((w, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              )}

              {preview.errors.length > 0 && (
                <ul
                  role="alert"
                  className="space-y-1 rounded-lg border border-state-error/30 bg-state-error/10 p-2.5 text-[11px] text-state-error"
                >
                  {preview.errors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="rounded-lg border border-state-error/30 bg-state-error/10 px-3 py-2 text-xs font-medium text-state-error"
            >
              {submitError}
            </div>
          )}

          {submitSuccess && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-state-success/30 bg-state-success/10 px-3 py-2 text-xs font-medium text-state-success"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Saved {submitSuccess.schemeNumber} ({submitSuccess.sectionsCount} sections, PQ {(submitSuccess.pqSum * 100).toFixed(4)}%).
              </span>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="min-h-[44px]"
            >
              Close
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || !preview?.valid}
              className="min-h-[44px] bg-primary-600 hover:bg-primary-700 text-fg-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Upload className="h-4 w-4 mr-1.5" aria-hidden="true" />
              {isSubmitting ? 'Saving Plan…' : 'Save Sectional Plan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
