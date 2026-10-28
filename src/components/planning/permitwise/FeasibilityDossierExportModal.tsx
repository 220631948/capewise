/**
 * ============================================================
 * FILE: src/components/planning/permitwise/FeasibilityDossierExportModal.tsx
 * PURPOSE:
 *   Modal and printable view for the Immutable Feasibility Dossier (FEAT-PERM-004).
 *   Renders institutional CapeWise planning report with cryptographic seal,
 *   statutory zoning rights, departure deltas, and opportunity scores.
 *
 * RESPONSIBILITIES:
 *   - Display complete statutory feasibility dossier in modal
 *   - Provide 1-click Browser Print / Save as PDF button
 *   - Display verifiable cryptographic SHA-256 seal & legal disclaimer
 *   - Register the dossier seal in the server ledger (PBI-032) so
 *     /api/reports/verify/:sealId resolves the CW- short code
 *   - Support closing modal and navigating back to interactive planning views
 *
 * ARCHITECTURE ROLE:
 *   UI component consumed by ParcelPlanningTab.tsx.
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/FeasibilityDossierService
 *   - @/utils/apiConfig (resolveApiUrl for authenticated /api calls)
 *   - lucide-react, @/components/ui/Button
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { ErfRecord } from '@/types/spatial';
import { FeasibilityDossierService, FeasibilityDossierPayload } from '@/services/permitwise/FeasibilityDossierService';
import { resolveApiUrl } from '@/utils/apiConfig';
import { Button } from '@/components/ui/Button';
import { X, Printer, ShieldCheck, Download, Copy, Check, FileText } from 'lucide-react';

export interface FeasibilityDossierExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  feature: ErfRecord;
  opportunityScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
}

export const FeasibilityDossierExportModal: React.FC<FeasibilityDossierExportModalProps> = ({
  isOpen,
  onClose,
  feature,
  opportunityScore,
  departuresCount,
  hardBlockers,
}) => {
  const [dossier, setDossier] = useState<FeasibilityDossierPayload | null>(null);
  const [isGenerating, setIsGenerating] = useState(true);
  const [copiedSeal, setCopiedSeal] = useState(false);
  const [sealState, setSealState] = useState<'idle' | 'registering' | 'registered' | 'error'>('idle');
  const [sealInfo, setSealInfo] = useState<{ shortCode: string; verificationPath: string } | null>(null);
  const [sealError, setSealError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    setIsGenerating(true);
    FeasibilityDossierService.generateDossier(feature, {
      opportunityScore,
      departuresCount,
      hardBlockers,
    })
      .then(res => {
        setDossier(res);
        setIsGenerating(false);
      })
      .catch(err => {
        console.error('Failed to generate feasibility dossier:', err);
        setIsGenerating(false);
      });
  }, [isOpen, feature, opportunityScore, departuresCount, hardBlockers]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleCopySeal = () => {
    if (!dossier) return;
    navigator.clipboard.writeText(dossier.legalAndProvenance.cryptographicSealSha256);
    setCopiedSeal(true);
    setTimeout(() => setCopiedSeal(false), 2000);
  };

  // PBI-032: register the computed dossier in the server seal ledger so the
  // public /api/reports/verify endpoint can resolve the short code.
  const handleRegisterSeal = async () => {
    if (!dossier || !feature.center) {
      setSealError('Missing dossier or parcel center — cannot anchor the seal.');
      setSealState('error');
      return;
    }
    setSealState('registering');
    setSealError(null);
    try {
      const resp = await fetch(
        resolveApiUrl(`/api/permitwise/parcels/${encodeURIComponent(dossier.property.sg26Code)}/dossier`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dossierPayload: dossier,
            coordinates: [feature.center.lng, feature.center.lat],
          }),
        }
      );
      const json = await resp.json().catch(() => ({} as Record<string, unknown>));
      if (!resp.ok) throw new Error(String(json?.error || `Registration failed (HTTP ${resp.status})`));
      setSealInfo({ shortCode: String(json.shortCode), verificationPath: String(json.verificationPath) });
      setSealState('registered');
    } catch (err) {
      setSealError(err instanceof Error ? err.message : 'Seal registration failed.');
      setSealState('error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-surface-200 dark:border-surface-800 flex items-center justify-between bg-surface-100 dark:bg-surface-950">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary-600 text-white flex items-center justify-center shadow-sm">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                Statutory Feasibility Dossier
              </h3>
              <p className="text-[11px] text-surface-500 font-mono">
                {dossier ? dossier.dossierId : 'Generating report snapshot…'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-lg text-surface-400 hover:text-surface-600 dark:hover:text-surface-200 hover:bg-surface-200 dark:hover:bg-surface-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs text-surface-700 dark:text-surface-300">
          {isGenerating || !dossier ? (
            <div className="py-12 text-center space-y-3">
              <div className="w-8 h-8 border-2 border-primary-500 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-surface-500">Compiling DMS 2015 rights, departures, and cryptographic hash…</p>
            </div>
          ) : (
            <>
              {/* Dossier Header Card */}
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-950/60 space-y-2">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                      CapeWise Property Intelligence
                    </span>
                    <h2 className="text-lg font-black text-surface-900 dark:text-surface-100 mt-0.5">
                      ERF {dossier.property.erfNumber} • {dossier.property.suburb}
                    </h2>
                    <p className="text-[11px] text-surface-500 font-mono">
                      SG26: {dossier.property.sg26Code}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="px-2.5 py-1 rounded-full text-xs font-extrabold font-mono bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
                      Score: {dossier.opportunityScoring.score}/100
                    </span>
                    <span className="text-[10px] text-surface-400 block mt-1">
                      {dossier.opportunityScoring.tier}
                    </span>
                  </div>
                </div>
              </div>

              {/* 1. Cadastral & Zoning Schedule */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 border-b border-surface-200 dark:border-surface-800 pb-1">
                  1. Statutory Zoning Rights (DMS 2015)
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <span className="text-[10px] text-surface-400 block">Zoning Code</span>
                    <span className="font-bold text-surface-900 dark:text-surface-100">{dossier.zoning.code}</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <span className="text-[10px] text-surface-400 block">Permissible Height</span>
                    <span className="font-bold text-surface-900 dark:text-surface-100">{dossier.statutoryEnvelope.permissibleHeightM}m</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <span className="text-[10px] text-surface-400 block">Floor Factor</span>
                    <span className="font-bold text-surface-900 dark:text-surface-100">{dossier.statutoryEnvelope.floorFactor}</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800">
                    <span className="text-[10px] text-surface-400 block">Max GFA</span>
                    <span className="font-bold text-surface-900 dark:text-surface-100">{dossier.statutoryEnvelope.permissibleGfaM2.toLocaleString()} m²</span>
                  </div>
                </div>

                <div className="pt-2 space-y-1.5">
                  <div>
                    <span className="text-[11px] font-semibold text-surface-800 dark:text-surface-200">Primary Permitted Uses: </span>
                    <span className="text-[11px] text-surface-600 dark:text-surface-400">{dossier.zoning.primaryRights.join(', ')}</span>
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-surface-800 dark:text-surface-200">Consent Uses (Application Required): </span>
                    <span className="text-[11px] text-surface-600 dark:text-surface-400">{dossier.zoning.consentUses.join(', ')}</span>
                  </div>
                </div>
              </div>

              {/* 2. Section 42 Departure Status */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 border-b border-surface-200 dark:border-surface-800 pb-1">
                  2. Section 42 Departure Variance Assessment
                </h4>
                <div className="p-3 rounded-lg bg-surface-100/50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
                  <div>
                    <span className="font-semibold block text-surface-900 dark:text-surface-100">
                      {dossier.departures.hasDepartures
                        ? `${dossier.departures.requiredDeparturesCount} Departure(s) Identified`
                        : '0 Statutory Departures Required (Compliant Envelope)'}
                    </span>
                    <span className="text-[10px] text-surface-500">
                      {dossier.departures.hardBlockersDetected
                        ? 'Hard statutory blockers active: Heritage/Coastal constraint'
                        : 'No fatal statutory blockers detected'}
                    </span>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    dossier.departures.hardBlockersDetected
                      ? 'bg-red-500/10 text-red-600 border border-red-500/20'
                      : dossier.departures.hasDepartures
                      ? 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                      : 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                  }`}>
                    {dossier.departures.hardBlockersDetected ? 'FATAL BLOCKER' : dossier.departures.hasDepartures ? 'DEPARTURE REQ' : 'COMPLIANT'}
                  </span>
                </div>
              </div>

              {/* 3. Cryptographic Provenance & Legal Seal */}
              <div className="p-3.5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-950 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                    <ShieldCheck className="w-4 h-4" />
                    <span className="text-xs font-bold">Cryptographic Integrity Seal</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySeal}
                    className="text-[10px] font-mono text-surface-500 hover:text-surface-700 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedSeal ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSeal ? 'Copied' : 'Copy Seal'}</span>
                  </button>
                </div>
                <div className="font-mono text-[10px] bg-surface-200/60 dark:bg-surface-900 px-2 py-1.5 rounded border border-surface-300 dark:border-surface-800 break-all select-all">
                  SHA256: {dossier.legalAndProvenance.cryptographicSealSha256}
                </div>
                <div className="pt-1 border-t border-surface-200 dark:border-surface-800 space-y-1.5">
                  {sealState === 'registered' && sealInfo ? (
                    <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono">
                      Ledger-registered {sealInfo.shortCode} · {sealInfo.verificationPath}
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRegisterSeal}
                      disabled={sealState === 'registering'}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                    >
                      {sealState === 'registering' ? (
                        <>
                          <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          Registering seal…
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                          Register seal on verification ledger
                        </>
                      )}
                    </button>
                  )}
                  {sealState === 'error' && sealError && (
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] text-state-error" role="alert">{sealError}</p>
                      <button
                        type="button"
                        onClick={handleRegisterSeal}
                        className="text-[10px] font-bold text-primary-600 hover:text-primary-700 cursor-pointer"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-surface-500 leading-tight">
                  {dossier.legalAndProvenance.statutoryDisclaimer}
                </p>
                <p className="text-[9px] text-surface-400 font-mono">
                  {dossier.legalAndProvenance.dataLicenseAttribution}
                </p>
              </div>
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 border-t border-surface-200 dark:border-surface-800 flex items-center justify-between bg-surface-100 dark:bg-surface-950">
          <Button variant="ghost" size="sm" onClick={onClose} className="min-h-[40px] text-xs">
            Close
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrint}
              disabled={isGenerating || !dossier}
              className="min-h-[40px] text-xs flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Dossier</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handlePrint}
              disabled={isGenerating || !dossier}
              className="min-h-[40px] text-xs flex items-center gap-1.5 bg-primary-600 hover:bg-primary-500 text-white"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save as PDF</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
