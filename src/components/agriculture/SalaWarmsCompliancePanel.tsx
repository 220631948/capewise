/**
 * ============================================================
 * FILE: src/components/agriculture/SalaWarmsCompliancePanel.tsx
 * PURPOSE:
 *   Interactive Subdivision of Agricultural Land Act 70 of 1970 (SALA)
 *   screening, National Water Act Section 21 / DWS WARMS checklist, and
 *   tenant-isolated Azure Blob evidence upload panel for conveyancers
 *   and rural brokers.
 *
 * RESPONSIBILITIES:
 *   - Allow editing SALA status, subdivision toggle, consent reference,
 *     WARMS status, registration number, annual volume, and Section 21 uses
 *   - Support attaching SALA/WARMS evidence documents via server-minted
 *     tenant-scoped Azure Blob SAS tokens
 *   - Display explicit document verification markers and statutory advisory
 *
 * ARCHITECTURE ROLE:
 *   Compliance workflow panel mounted inside AgriculturePage.
 *
 * KEY ELEMENTS:
 *   - SalaWarmsCompliancePanel
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/agriculture/types
 *   - @/services/dossierStatutoryConstants (AGRI_SALA_WARMS_ADVISORY)
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, ShieldCheck, Upload } from 'lucide-react';
import type {
  AgriculturalEvidenceDocument,
  AgricultureComplianceRecord,
  SalaStatus,
  WarmsStatus,
} from '@/services/agriculture/types';
import { AGRI_SALA_WARMS_ADVISORY } from '@/services/dossierStatutoryConstants';

const SECTION_21_OPTIONS = [
  '21(a) Taking water from a water resource',
  '21(b) Storing water',
  '21(c) Impeding or diverting flow in a watercourse',
  '21(e) Engaging in a controlled activity (irrigation)',
  '21(i) Altering bed, banks, course or characteristics of a watercourse',
] as const;

export interface SalaWarmsCompliancePanelProps {
  compliance: AgricultureComplianceRecord;
  isSaving: boolean;
  isUploading: boolean;
  onSaveCompliance: (patch: Partial<AgricultureComplianceRecord>) => Promise<void>;
  onUploadEvidence: (
    file: File,
    category: AgriculturalEvidenceDocument['category'],
  ) => Promise<void>;
}

export function SalaWarmsCompliancePanel({
  compliance,
  isSaving,
  isUploading,
  onSaveCompliance,
  onUploadEvidence,
}: SalaWarmsCompliancePanelProps) {
  const [salaStatus, setSalaStatus] = useState<SalaStatus>(compliance.salaStatus);
  const [salaSubdivisionProposed, setSalaSubdivisionProposed] = useState(
    compliance.salaSubdivisionProposed,
  );
  const [salaConsentNumber, setSalaConsentNumber] = useState(compliance.salaConsentNumber ?? '');
  const [warmsStatus, setWarmsStatus] = useState<WarmsStatus>(compliance.warmsStatus);
  const [warmsRegistrationNumber, setWarmsRegistrationNumber] = useState(
    compliance.warmsRegistrationNumber ?? '',
  );
  const [warmsVolume, setWarmsVolume] = useState(
    compliance.warmsAnnualVolumeM3 !== null ? String(compliance.warmsAnnualVolumeM3) : '',
  );
  const [selectedUses, setSelectedUses] = useState<string[]>(compliance.warmsSection21Uses);
  const [uploadCategory, setUploadCategory] =
    useState<AgriculturalEvidenceDocument['category']>('sala_consent');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setSalaStatus(compliance.salaStatus);
    setSalaSubdivisionProposed(compliance.salaSubdivisionProposed);
    setSalaConsentNumber(compliance.salaConsentNumber ?? '');
    setWarmsStatus(compliance.warmsStatus);
    setWarmsRegistrationNumber(compliance.warmsRegistrationNumber ?? '');
    setWarmsVolume(
      compliance.warmsAnnualVolumeM3 !== null ? String(compliance.warmsAnnualVolumeM3) : '',
    );
    setSelectedUses(compliance.warmsSection21Uses);
  }, [compliance]);

  const toggleUse = (useLabel: string) => {
    setSelectedUses((prev) =>
      prev.includes(useLabel) ? prev.filter((item) => item !== useLabel) : [...prev, useLabel],
    );
  };

  const handleSave = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatusMessage(null);
    const parsedVolume = warmsVolume.trim() ? Number(warmsVolume.trim()) : null;
    await onSaveCompliance({
      salaStatus,
      salaSubdivisionProposed,
      salaConsentNumber: salaConsentNumber.trim() || null,
      warmsStatus,
      warmsRegistrationNumber: warmsRegistrationNumber.trim() || null,
      warmsAnnualVolumeM3:
        parsedVolume !== null && Number.isFinite(parsedVolume) ? parsedVolume : null,
      warmsSection21Uses: selectedUses,
    });
    setStatusMessage('Compliance checklist saved for your workspace.');
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setStatusMessage(null);
    await onUploadEvidence(file, uploadCategory);
    event.target.value = '';
    setStatusMessage(`Attached ${file.name} to tenant-isolated compliance ledger.`);
  };

  return (
    <section
      aria-labelledby="agri-compliance-heading"
      className="rounded-2xl border border-surface-200 bg-surface-50 p-5"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            id="agri-compliance-heading"
            className="flex items-center gap-2 text-base font-semibold text-surface-900"
          >
            <ShieldCheck className="h-4 w-4 text-primary-600" aria-hidden="true" />
            SALA Act 70 of 1970 &amp; DWS WARMS Section 21 Compliance
          </h2>
          <p className="mt-1 text-xs text-surface-600">{AGRI_SALA_WARMS_ADVISORY}</p>
        </div>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-surface-200 bg-surface-100 p-4">
          <h3 className="text-sm font-semibold text-surface-900">
            Subdivision of Agricultural Land Act 70 of 1970 (SALA)
          </h3>

          <div>
            <label htmlFor="sala-status-select" className="block text-xs font-medium text-surface-700">
              SALA Screening Status
            </label>
            <select
              id="sala-status-select"
              value={salaStatus}
              onChange={(e) => setSalaStatus(e.target.value as SalaStatus)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="screening_required">Screening Required</option>
              <option value="consent_required">Ministerial Consent Required</option>
              <option value="consent_verified">DALRRD Consent Verified</option>
              <option value="exempt">Exempt / Non-Agricultural Holding</option>
            </select>
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-surface-800">
            <input
              type="checkbox"
              checked={salaSubdivisionProposed}
              onChange={(e) => setSalaSubdivisionProposed(e.target.checked)}
              className="h-4 w-4 rounded border-surface-400 text-primary-600 focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            Subdivision, long-term lease (&gt;10 yr), or undivided share proposed
          </label>

          <div>
            <label htmlFor="sala-consent-input" className="block text-xs font-medium text-surface-700">
              DALRRD Consent Reference Number
            </label>
            <input
              id="sala-consent-input"
              type="text"
              value={salaConsentNumber}
              onChange={(e) => setSalaConsentNumber(e.target.value)}
              placeholder="e.g. DALRRD-WC-70/1970-2026-0412"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-surface-200 bg-surface-100 p-4">
          <h3 className="text-sm font-semibold text-surface-900">
            DWS WARMS &amp; National Water Act Section 21
          </h3>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="warms-status-select" className="block text-xs font-medium text-surface-700">
                WARMS Registration Status
              </label>
              <select
                id="warms-status-select"
                value={warmsStatus}
                onChange={(e) => setWarmsStatus(e.target.value as WarmsStatus)}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="unverified">Unverified</option>
                <option value="registered_elu">Existing Lawful Use (ELU)</option>
                <option value="general_authorisation">General Authorisation</option>
                <option value="wul_verified">Water Use Licence Verified</option>
                <option value="non_compliant">Deficiency Flagged</option>
              </select>
            </div>

            <div>
              <label htmlFor="warms-reg-input" className="block text-xs font-medium text-surface-700">
                WARMS Account / Ref No.
              </label>
              <input
                id="warms-reg-input"
                type="text"
                value={warmsRegistrationNumber}
                onChange={(e) => setWarmsRegistrationNumber(e.target.value)}
                placeholder="e.g. 22104892"
                className="mt-1 min-h-11 w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div>
            <label htmlFor="warms-volume-input" className="block text-xs font-medium text-surface-700">
              Registered Annual Allocation (m³/year)
            </label>
            <input
              id="warms-volume-input"
              type="number"
              min="0"
              step="100"
              value={warmsVolume}
              onChange={(e) => setWarmsVolume(e.target.value)}
              placeholder="e.g. 45000"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-xs font-medium text-surface-700">
              Applicable Section 21 Water Uses
            </legend>
            {SECTION_21_OPTIONS.map((useLabel) => (
              <label
                key={useLabel}
                className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-surface-800"
              >
                <input
                  type="checkbox"
                  checked={selectedUses.includes(useLabel)}
                  onChange={() => toggleUse(useLabel)}
                  className="h-4 w-4 rounded border-surface-400 text-primary-600 focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                {useLabel}
              </label>
            ))}
          </fieldset>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 lg:col-span-2">
          {statusMessage ? (
            <p role="status" className="flex items-center gap-1.5 text-xs font-medium text-state-success">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {statusMessage}
            </p>
          ) : (
            <span className="text-xs text-surface-600">
              Changes are tenant-isolated and embedded in sealed due-diligence exports.
            </span>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="min-h-11 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-surface-50 hover:bg-primary-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {isSaving ? 'Saving Checklist...' : 'Save Compliance Checklist'}
          </button>
        </div>
      </form>

      <div className="mt-5 border-t border-surface-200 pt-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-surface-900">
              <FileCheck2 className="h-4 w-4 text-primary-600" aria-hidden="true" />
              Tenant-Isolated Evidence Files ({compliance.evidenceDocuments.length})
            </h3>
            <p className="mt-0.5 text-xs text-surface-600">
              Upload SALA consent letters, WARMS certificates, title deeds, or soil laboratory reports.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="evidence-category-select" className="sr-only">
              Evidence document category
            </label>
            <select
              id="evidence-category-select"
              value={uploadCategory}
              onChange={(e) =>
                setUploadCategory(e.target.value as AgriculturalEvidenceDocument['category'])
              }
              className="min-h-11 rounded-lg border border-border-control bg-surface-100 px-3 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="sala_consent">SALA Consent Certificate</option>
              <option value="warms_certificate">DWS WARMS Certificate</option>
              <option value="title_deed">Deeds Office Title Deed</option>
              <option value="soil_lab_report">Soil Capability Lab Report</option>
              <option value="other">Supporting Evidence</option>
            </select>

            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-primary-400 bg-primary-50 px-4 py-2 text-xs font-semibold text-primary-800 hover:bg-primary-100 focus-within:ring-2 focus-within:ring-focus-ring">
              <Upload className="h-4 w-4" aria-hidden="true" />
              {isUploading ? 'Uploading...' : 'Attach Evidence File'}
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                onChange={handleFileChange}
                disabled={isUploading}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {compliance.evidenceDocuments.length > 0 ? (
          <ul className="mt-3 divide-y divide-surface-200 rounded-xl border border-surface-200 bg-surface-100">
            {compliance.evidenceDocuments.map((doc) => (
              <li
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div>
                  <span className="font-semibold text-surface-900">{doc.fileName}</span>
                  <span className="ml-2 rounded-full bg-surface-200 px-2 py-0.5 text-[11px] text-surface-700">
                    {doc.category.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] text-surface-600">
                  <span>Status: {doc.status}</span>
                  <span>{doc.uploadedAt.slice(0, 10)}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-xs text-surface-600">
            No SALA or WARMS evidence files attached yet for this farm portion.
          </p>
        )}
      </div>
    </section>
  );
}
