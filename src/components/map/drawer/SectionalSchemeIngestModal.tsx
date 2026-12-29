/**
 * ============================================================
 * FILE: src/components/map/drawer/SectionalSchemeIngestModal.tsx
 * PURPOSE:
 *   Role-gated (tenant_admin and super_admin only) modal for ingesting
 *   real sectional title scheme schedules via POST /api/schemes/ingest.
 *   Supports pasting a SectionalTitleIngestPayload JSON document or
 *   uploading a CSV unit schedule, and surfaces server validation codes
 *   (INVALID_SCHEME_NUMBER_FORMAT, PQ_SUM_INTEGRITY_VIOLATION,
 *   TENANT_MISMATCH) and PQ rounding warnings directly to the user.
 *
 * RESPONSIBILITIES:
 *   - Enforce client-side role gate (tenant_admin / super_admin only)
 *   - Support JSON paste and CSV upload workflows
 *   - Submit authenticated payload to POST /api/schemes/ingest
 *   - Display server errors, pqSum violations, and rounding warnings
 *   - Display operational note that schemes reside in server memory until
 *     PostgreSQL persistence ships
 *   - Maintain WCAG AA keyboard navigation and semantic design tokens
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded modal mounted from RightDetailDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - SectionalSchemeIngestModal
 *   - buildDefaultIngestJsonTemplate()
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Dialog, @/components/ui/Button
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/services/property/sectionalTitleClient
 *   - @/types/sectionalTitle
 *
 * DATA FLOW:
 *   Input: isOpen, onClose, parentErfId, tenantId, onIngestSuccess
 *   Output: POST /api/schemes/ingest -> refreshes drawer unit roster
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for live sectional API wiring.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, FileSpreadsheet, FileText, Info, Upload } from 'lucide-react';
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
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  ingestSectionalScheme,
  parseSectionalCsvToPayload,
  type SectionalTitleClientDeps,
} from '@/services/property/sectionalTitleClient';
import type {
  SchemeStatus,
  SectionalSchemeIngestResponse,
  SectionalTitleIngestPayload,
} from '@/types/sectionalTitle';

export interface SectionalSchemeIngestModalProps {
  isOpen: boolean;
  onClose: () => void;
  parentErfId: string;
  tenantId?: string | null;
  onIngestSuccess?: (result: SectionalSchemeIngestResponse) => void;
  clientDeps?: SectionalTitleClientDeps;
}

type InputMode = 'json' | 'csv';

const ADMIN_ROLES = new Set(['tenant_admin', 'super_admin']);

export function isSectionalIngestRoleAllowed(role: string | null | undefined): boolean {
  return Boolean(role && ADMIN_ROLES.has(role));
}

export function buildDefaultIngestJsonTemplate(
  parentErfId: string,
  tenantId: string,
): string {
  const cleanErf = parentErfId.trim() || 'WCPTC016000000000930000111';
  const cleanTenant = tenantId.trim() || 'tenant-default';
  const sample: SectionalTitleIngestPayload = {
    schemeNumber: 'SS 124/2025',
    parentErfId: cleanErf,
    tenantId: cleanTenant,
    idempotencyKey: `ingest-${cleanErf}-ss-124-2025`,
    provenance: 'DEEDS_OFFICE_OFFICIAL',
    dataPayload: {
      scheme: {
        schemeNumber: 'SS 124/2025',
        name: 'SAMPLE SECTIONAL SCHEME',
        parentErfId: cleanErf,
        totalSections: 2,
        totalFloorAreaSqm: 200,
        registrationDate: '2025-01-15',
        status: 'REGISTERED',
      },
      sections: [
        {
          sectionNumber: 1,
          doorNumber: '101',
          floorAreaM2: 100,
          participationQuota: 0.5,
          floorLevel: '1',
          useType: 'residential',
          exclusiveUseAreas: [
            {
              euaType: 'parking',
              euaIdentifier: 'P1',
              floorAreaM2: 15,
              statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
            },
          ],
        },
        {
          sectionNumber: 2,
          doorNumber: '102',
          floorAreaM2: 100,
          participationQuota: 0.5,
          floorLevel: '2',
          useType: 'residential',
          exclusiveUseAreas: [
            {
              euaType: 'storeroom',
              euaIdentifier: 'S2',
              floorAreaM2: 6,
              statutoryOrigin: 'BODY_CORPORATE_RULE_UNRECORDED',
            },
          ],
        },
      ],
    },
  };
  return JSON.stringify(sample, null, 2);
}

function formatErrorHeading(code: string): string {
  switch (code) {
    case 'PQ_SUM_INTEGRITY_VIOLATION':
      return 'Participation Quota Integrity Violation (PQ_SUM_INTEGRITY_VIOLATION)';
    case 'INVALID_SCHEME_NUMBER_FORMAT':
      return 'Invalid Scheme Number Format (INVALID_SCHEME_NUMBER_FORMAT)';
    case 'TENANT_MISMATCH':
      return 'Tenant Isolation Violation (TENANT_MISMATCH)';
    case 'INVALID_PAYLOAD':
      return 'Invalid Ingestion Payload (INVALID_PAYLOAD)';
    default:
      return `Ingestion Error (${code})`;
  }
}

export const SectionalSchemeIngestModal: React.FC<SectionalSchemeIngestModalProps> = ({
  isOpen,
  onClose,
  parentErfId,
  tenantId: propTenantId,
  onIngestSuccess,
  clientDeps,
}) => {
  const auth = useOptionalAuth();
  const role = auth?.role ?? 'standard_user';
  const effectiveTenantId =
    propTenantId ??
    auth?.claims?.tenantId ??
    '';

  const allowed = isSectionalIngestRoleAllowed(role);

  const [mode, setMode] = useState<InputMode>('json');
  const [jsonInput, setJsonInput] = useState<string>(() =>
    buildDefaultIngestJsonTemplate(parentErfId, String(effectiveTenantId)),
  );
  const [csvText, setCsvText] = useState<string>('');
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvSchemeNumber, setCsvSchemeNumber] = useState<string>('SS 124/2025');
  const [csvSchemeName, setCsvSchemeName] = useState<string>('');
  const [csvRegistrationDate, setCsvRegistrationDate] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [csvStatus, setCsvStatus] = useState<SchemeStatus>('REGISTERED');

  const [submitting, setSubmitting] = useState(false);
  const [errorState, setErrorState] = useState<{
    code: string;
    message: string;
    pqSum?: number;
  } | null>(null);
  const [successResult, setSuccessResult] = useState<SectionalSchemeIngestResponse | null>(null);

  const jsonInputId = useId();
  const csvFileId = useId();
  const csvSchemeNumId = useId();
  const csvSchemeNameId = useId();
  const csvRegDateId = useId();
  const csvStatusId = useId();

  useEffect(() => {
    if (!isOpen) return;
    setErrorState(null);
    setSuccessResult(null);
    setJsonInput(buildDefaultIngestJsonTemplate(parentErfId, String(effectiveTenantId)));
  }, [isOpen, parentErfId, effectiveTenantId]);

  const csvSampleHint = useMemo(
    () =>
      'sectionNumber,doorNumber,floorAreaM2,participationQuota,floorLevel,useType,valuationZar,euaIdentifier,euaType,euaFloorAreaM2,euaStatutoryOrigin',
    [],
  );

  if (!allowed) {
    return null;
  }

  const handleCsvFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setErrorState(null);
    const file = event.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    try {
      const text = await file.text();
      setCsvText(text);
    } catch {
      setErrorState({
        code: 'CSV_READ_ERROR',
        message: 'Could not read the selected CSV file.',
      });
    }
  };

  const handleSubmit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorState(null);
    setSuccessResult(null);

    let payload: SectionalTitleIngestPayload;
    try {
      if (mode === 'json') {
        const parsed = JSON.parse(jsonInput) as SectionalTitleIngestPayload;
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('JSON must be a SectionalTitleIngestPayload object.');
        }
        payload = {
          ...parsed,
          parentErfId: parsed.parentErfId || parentErfId,
          tenantId: parsed.tenantId || String(effectiveTenantId),
        };
      } else {
        if (!csvText.trim()) {
          throw new Error('Upload a CSV file or paste CSV rows before submitting.');
        }
        payload = parseSectionalCsvToPayload(csvText, {
          schemeNumber: csvSchemeNumber,
          name: csvSchemeName || csvSchemeNumber,
          parentErfId,
          tenantId: String(effectiveTenantId),
          registrationDate: csvRegistrationDate,
          status: csvStatus,
        });
      }
    } catch (parseErr) {
      setErrorState({
        code: 'INVALID_PAYLOAD',
        message:
          parseErr instanceof Error
            ? parseErr.message
            : 'Unable to parse sectional title ingest payload.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const result = await ingestSectionalScheme(payload, { deps: clientDeps });
      if (result.kind === 'ok') {
        setSuccessResult(result.data);
        onIngestSuccess?.(result.data);
      } else {
        setErrorState({
          code: result.code,
          message: result.message,
          pqSum: result.pqSum,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="2xl" className="bg-elevated border border-border-default text-fg-primary">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-fg-primary">
            Ingest Sectional Title Scheme
          </DialogTitle>
          <DialogDescription className="text-xs text-fg-secondary">
            Register a sectional scheme schedule for parent parcel{' '}
            <span className="font-mono tabular-nums text-fg-primary">{parentErfId || '—'}</span> via{' '}
            <span className="font-mono">POST /api/schemes/ingest</span>.
          </DialogDescription>
        </DialogHeader>

        <div
          role="note"
          className="flex items-start gap-2 rounded-lg border border-state-warning-border bg-state-warning-bg px-3 py-2 text-[11px] text-state-warning"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Operational note: ingested sectional schemes are currently stored in server memory and
            reload on server restart until PostgreSQL persistence ships.
          </span>
        </div>

        <div className="flex items-center gap-2" role="tablist" aria-label="Ingest input format">
          <Button
            type="button"
            role="tab"
            aria-selected={mode === 'json'}
            variant={mode === 'json' ? 'default' : 'outline'}
            size="sm"
            onClick={() => {
              setMode('json');
              setErrorState(null);
            }}
            className="min-h-[44px] text-xs font-semibold gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Paste JSON</span>
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={mode === 'csv'}
            variant={mode === 'csv' ? 'default' : 'outline'}
            size="sm"
            onClick={() => {
              setMode('csv');
              setErrorState(null);
            }}
            className="min-h-[44px] text-xs font-semibold gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Upload CSV</span>
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'json' ? (
            <div className="space-y-1.5">
              <label
                htmlFor={jsonInputId}
                className="block text-xs font-semibold text-fg-primary"
              >
                SectionalTitleIngestPayload JSON
              </label>
              <textarea
                id={jsonInputId}
                value={jsonInput}
                onChange={(e) => setJsonInput(e.target.value)}
                rows={12}
                placeholder='{"schemeNumber": "SS 124/2025", ...}'
                className="w-full rounded-lg border border-border-control bg-muted p-3 font-mono text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor={csvSchemeNumId}
                    className="block text-[11px] font-semibold text-fg-primary"
                  >
                    Scheme Number (e.g. SS 124/2025)
                  </label>
                  <input
                    id={csvSchemeNumId}
                    type="text"
                    required
                    value={csvSchemeNumber}
                    onChange={(e) => setCsvSchemeNumber(e.target.value)}
                    placeholder="SS 124/2025"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 text-xs font-mono text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={csvSchemeNameId}
                    className="block text-[11px] font-semibold text-fg-primary"
                  >
                    Scheme Name
                  </label>
                  <input
                    id={csvSchemeNameId}
                    type="text"
                    required
                    value={csvSchemeName}
                    onChange={(e) => setCsvSchemeName(e.target.value)}
                    placeholder="THE VERGE"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={csvRegDateId}
                    className="block text-[11px] font-semibold text-fg-primary"
                  >
                    Registration Date
                  </label>
                  <input
                    id={csvRegDateId}
                    type="date"
                    value={csvRegistrationDate}
                    onChange={(e) => setCsvRegistrationDate(e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 text-xs font-mono text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={csvStatusId}
                    className="block text-[11px] font-semibold text-fg-primary"
                  >
                    Scheme Status
                  </label>
                  <select
                    id={csvStatusId}
                    value={csvStatus}
                    onChange={(e) => setCsvStatus(e.target.value as SchemeStatus)}
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <option value="REGISTERED">REGISTERED</option>
                    <option value="AMENDED">AMENDED</option>
                    <option value="DRAFT">DRAFT</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={csvFileId}
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Unit Schedule CSV File
                </label>
                <input
                  id={csvFileId}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFileChange}
                  placeholder="Select CSV file"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                {csvFileName && (
                  <p className="text-[11px] font-mono text-fg-secondary">
                    Loaded: {csvFileName}
                  </p>
                )}
                <p className="text-[11px] text-fg-secondary break-all">
                  Expected columns: <span className="font-mono">{csvSampleHint}</span>
                </p>
              </div>
            </div>
          )}

          {errorState && (
            <div
              role="alert"
              className="rounded-lg border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error space-y-1"
            >
              <div className="flex items-center gap-2 font-bold">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formatErrorHeading(errorState.code)}</span>
              </div>
              <p className="leading-relaxed">{errorState.message}</p>
              {typeof errorState.pqSum === 'number' && (
                <p className="font-mono tabular-nums text-[11px]">
                  Computed PQ sum: {(errorState.pqSum * 100).toFixed(2)}% ({errorState.pqSum.toFixed(4)})
                </p>
              )}
            </div>
          )}

          {successResult && (
            <div
              role="status"
              className="rounded-lg border border-state-success-border bg-state-success-bg p-3 text-xs text-state-success space-y-1.5"
            >
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Ingested {successResult.schemeNumber} ({successResult.sectionsCount} sections)
                </span>
              </div>
              <p className="font-mono tabular-nums text-[11px]">
                Total PQ: {(successResult.pqSum * 100).toFixed(2)}% • Status:{' '}
                {successResult.pqIntegrityStatus}
              </p>
              {successResult.warnings && successResult.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-[11px] text-state-warning space-y-0.5">
                  {successResult.warnings.map((warning, idx) => (
                    <li key={idx}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="min-h-[44px] text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {successResult ? 'Done' : 'Cancel'}
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className={cn(
                'min-h-[44px] text-xs font-semibold gap-1.5 bg-primary-600 hover:bg-primary-700 text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              )}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? 'Ingesting…' : 'Ingest Scheme'}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
