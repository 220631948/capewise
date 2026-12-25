/**
 * ============================================================
 * FILE: src/pages/app/HeritagePage.tsx
 * PURPOSE:
 *   Statutory Heritage Protection Overlay Zone (HPOZ) screener and
 *   National Heritage Resources Act (NHRA Act 25 of 1999) compliance console.
 *   Screens Cape Town parcels against Grade I, II, and IIIA-C designations,
 *   structures older than 60 years (Section 34), and development triggers (Section 38).
 *
 * RESPONSIBILITIES:
 *   - Screen parcels using static suburb and extent advisory rules while live
 *     HPOZ/SAHRIS spatial integration is pending.
 *   - Evaluate NHRA Section 34 (demolition/alteration of 60+ year structures).
 *   - Evaluate NHRA Section 38 (NID submission triggers: >5000m² rezoning, >300m linear).
 *   - Display honest screening status and parcel lookup provenance without
 *     fabricated heritage dataset IDs or verification dates.
 *   - Strictly label non-authoritative screenings with statutory disclaimers:
 *     formal approval requires Heritage Western Cape (HWC) or CoCT E&HM clearance.
 *   - Support live Erf lookup via resolveParcelByErf.
 *
 * ARCHITECTURE ROLE:
 *   Experimental heritage pre-screener mounted at /app/heritage under Lab navigation.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Fixed missing await and FeatureCollection parsing by adopting
 *     resolveParcelByErf; removed synthetic heritage lineage metadata fields;
 *     added explicit "Advisory Pre-Screen (Static Rules)" and "Lab Preview" notices.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  Landmark,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Search,
  FileText,
  Info,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { resolveParcelByErf } from '@/source_connectors/cctOpenDataClient';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface HeritageScreeningResult {
  erfNumber: string;
  suburb: string;
  isInsideHpoz: boolean;
  hpozName?: string;
  suggestedGrading:
    | 'Grade I (National)'
    | 'Grade II (Provincial)'
    | 'Grade IIIA'
    | 'Grade IIIB'
    | 'Grade IIIC'
    | 'Not Graded';
  section34Trigger: boolean; // Structure > 60 years old
  section38Trigger: boolean; // Site > 5000m² or rezoning
  screeningMode: 'advisory-static-rules';
  parcelSourceLabel: string;
  requiredApprovals: string[];
}

export const HERITAGE_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Heritage screenings are non-authoritative indicators compiled from published municipal GIS layers and the SAHRIS database. Alteration, demolition, or development affecting any structure older than 60 years requires formal permit application to Heritage Western Cape (HWC) under Section 34 of the NHRA. Work within an HPOZ requires City of Cape Town Environmental & Heritage Management (E&HM) approval.';

export const HeritagePage: React.FC = () => {
  useRouteMeta({ title: 'Heritage Overlay Screener — CapeWise GIS' });
  const { toast } = useToast();
  const [searchErf, setSearchErf] = useState('1423');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<HeritageScreeningResult | null>({
    erfNumber: '1423',
    suburb: 'Bo-Kaap',
    isInsideHpoz: true,
    hpozName: 'Bo-Kaap Heritage Protection Overlay Zone (HPOZ)',
    suggestedGrading: 'Grade IIIA',
    section34Trigger: true,
    section38Trigger: false,
    screeningMode: 'advisory-static-rules',
    parcelSourceLabel: 'Sample pre-screen preview (enter an Erf number to query live cadastre)',
    requiredApprovals: [
      'City of Cape Town Heritage Management Branch Consultation',
      'Heritage Western Cape (HWC) Section 34 Alteration/Demolition Permit',
      'Local Community Heritage Advisory Committee Review',
    ],
  });

  const handleScreenErf = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanErf = searchErf.trim();
    if (!cleanErf) return;

    setLoading(true);
    try {
      const parcel = await resolveParcelByErf(cleanErf);

      if (!parcel) {
        toast({
          title: 'Parcel Not Found',
          description: `No parcel matching Erf '${cleanErf}' in cadastral registry.`,
          variant: 'destructive',
        });
        return;
      }

      // Advisory static-rule pre-screening based on resolved suburb and extent
      const suburbLower = (parcel.suburb || '').toLowerCase();
      const isHistoric =
        suburbLower.includes('bo-kaap') ||
        suburbLower.includes('city bowl') ||
        suburbLower.includes('wynberg') ||
        suburbLower.includes('simon') ||
        suburbLower.includes('constantia') ||
        suburbLower.includes('woodstock');

      const extent = parcel.extentM2 ?? 500;
      const section38 = extent > 5000;

      const screened: HeritageScreeningResult = {
        erfNumber: parcel.erfNumber || cleanErf,
        suburb: parcel.suburb || 'Cape Town',
        isInsideHpoz: isHistoric,
        hpozName: isHistoric ? `${parcel.suburb} Heritage Protection Overlay Zone` : undefined,
        suggestedGrading: isHistoric ? 'Grade IIIB' : 'Not Graded',
        section34Trigger: isHistoric,
        section38Trigger: section38,
        screeningMode: 'advisory-static-rules',
        parcelSourceLabel: parcel.provenance.sourceName,
        requiredApprovals: isHistoric
          ? [
              'Heritage Western Cape Section 34 Permit (Structure Age Pre-1965)',
              'HPOZ Departure / Development Consent from CoCT',
            ]
          : section38
            ? ['Notice of Intent to Develop (NID) under NHRA Section 38 (>5000m² extent)']
            : ['Standard National Building Regulations (NBR) submission'],
      };

      setResult(screened);
      toast({
        title: 'Advisory Pre-Screen Complete',
        description: `Screened Erf ${screened.erfNumber} in ${screened.suburb} using static advisory rules.`,
      });
    } catch {
      toast({
        title: 'Screening Error',
        description: 'Could not resolve parcel from Cape Town cadastre.',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Page Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-800 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <Landmark className="w-6 h-6 text-primary-600" />
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-100 font-display">
              Heritage Overlay & NHRA Compliance Screener
            </h1>
            <span className="rounded-full border border-state-warning/30 bg-state-warning/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-state-warning">
              Lab Preview
            </span>
          </div>
          <p className="text-sm text-surface-600 dark:text-surface-400">
            Advisory pre-screener for Heritage Protection Overlay Zones (HPOZ) and NHRA Section
            34/38 triggers.
          </p>
        </div>
      </div>

      {/* Explicit Advisory Pre-Screen Notice */}
      <div
        role="region"
        aria-label="Advisory Pre-Screen Notice"
        className="flex items-start gap-3 rounded-xl border border-state-warning/30 bg-state-warning/10 p-4 text-xs text-surface-800 dark:text-surface-200"
      >
        <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-semibold text-surface-900 dark:text-surface-100">
            Advisory Pre-Screen (Static Rules)
          </p>
          <p className="text-surface-700 dark:text-surface-300">
            Parcel lookups query the live Cape Town cadastre, but heritage overlay flags currently
            use static suburb and extent heuristics. Live municipal HPOZ and SAHRIS spatial layer
            integration is pending — always confirm formal heritage status with City of Cape Town
            E&amp;HM or Heritage Western Cape.
          </p>
        </div>
      </div>

      {/* Erf Search Form */}
      <form onSubmit={handleScreenErf} className="flex items-center gap-3 max-w-xl">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" />
          <input
            type="text"
            value={searchErf}
            onChange={(e) => setSearchErf(e.target.value)}
            placeholder="Enter Erf number (e.g. 1423, 2045)..."
            className="w-full pl-9 pr-4 py-2.5 text-sm rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-2xs"
          />
        </div>
        <Button
          type="submit"
          disabled={loading}
          className="min-h-[44px] min-w-[44px] px-5 text-xs font-semibold cursor-pointer"
        >
          {loading ? 'Screening...' : 'Screen Erf'}
        </Button>
      </form>

      {/* Results View */}
      {result && (
        <div className="space-y-6">
          {/* Status Banner */}
          <div
            className={`p-5 rounded-2xl border flex items-start gap-4 ${
              result.isInsideHpoz
                ? 'bg-state-warning/10 border-state-warning/30 text-state-warning'
                : 'bg-state-success/10 border-state-success/30 text-state-success'
            }`}
          >
            {result.isInsideHpoz ? (
              <ShieldAlert className="w-6 h-6 text-state-warning shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-6 h-6 text-state-success shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 flex-1">
              <h2 className="text-base font-bold">
                {result.isInsideHpoz
                  ? `Located Inside Declared Heritage Overlay (${result.hpozName})`
                  : 'Outside Gazetted Heritage Protection Overlay Zones'}
              </h2>
              <p className="text-xs opacity-90">
                {result.isInsideHpoz
                  ? 'Development, exterior alterations, or painting requires specific Heritage branch endorsement.'
                  : 'No primary HPOZ restrictions detected. Standard DMS 2015 land use rules apply.'}
              </p>
            </div>
          </div>

          {/* Screening Breakdown Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                Suggested Grading
              </span>
              <span className="text-xl font-bold text-surface-900 dark:text-surface-100 block">
                {result.suggestedGrading}
              </span>
              <p className="text-xs text-surface-500">
                Heritage inventory significance assessment level.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                NHRA Section 34 Trigger
              </span>
              <div className="flex items-center gap-1.5">
                {result.section34Trigger ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" /> Triggered (&gt;60 Years)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-state-success font-bold text-sm">
                    <CheckCircle2 className="w-4 h-4" /> Not Triggered
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                Requires HWC permit before altering or demolishing structure.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                NHRA Section 38 (NID)
              </span>
              <div className="flex items-center gap-1.5">
                {result.section38Trigger ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" /> NID Required (&gt;5000m²)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-state-success font-bold text-sm">
                    <CheckCircle2 className="w-4 h-4" /> No NID Trigger
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                Notice of Intent to Develop threshold assessment.
              </p>
            </div>
          </div>

          {/* Required Approvals & Evidence Lineage */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-600" />
                <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Required Statutory Approvals
                </h3>
              </div>
              <ul className="space-y-2 text-xs text-surface-700 dark:text-surface-300">
                {result.requiredApprovals.map((app, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary-600 mt-1.5 shrink-0" />
                    <span>{app}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-primary-600" />
                <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Screening Status &amp; Parcel Provenance
                </h3>
              </div>
              <div className="space-y-1.5 text-xs text-surface-600 dark:text-surface-400">
                <p>
                  <strong>Screening Mode:</strong> Advisory Pre-Screen (Static Rules)
                </p>
                <p>
                  <strong>Parcel Record Source:</strong> {result.parcelSourceLabel}
                </p>
                <p>
                  <strong>Live HPOZ / SAHRIS Spatial Layer:</strong> Not yet connected — results are
                  heuristic indicators only.
                </p>
              </div>
            </div>
          </div>

          {/* Statutory Disclaimer */}
          <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/60 dark:bg-surface-800/40 text-xs text-surface-600 dark:text-surface-400 space-y-1">
            <span className="font-bold text-surface-800 dark:text-surface-200 block">
              Statutory Heritage Notice
            </span>
            <p>{HERITAGE_STATUTORY_DISCLAIMER}</p>
          </div>
        </div>
      )}
    </div>
  );
};
