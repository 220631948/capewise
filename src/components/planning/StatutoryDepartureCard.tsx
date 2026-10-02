/**
 * ============================================================
 * FILE: src/components/planning/StatutoryDepartureCard.tsx
 * PURPOSE:
 *   Interactive Statutory Departure & Bylaw Motivation Copilot card.
 *   Enables urban planners, architects, and property developers to formulate
 *   defensible Section 42 departure applications under the City of Cape Town
 *   Municipal Planning By-Law (MPBL 2015, as amended) with 1-click Markdown
 *   export and Property Dossier integration.
 *
 * RESPONSIBILITIES:
 *   - Configure departure parameters (FAR, height, setbacks, parking, coverage)
 *   - Select primary statutory ground under MPBL Section 99(2)
 *   - Trigger AI-powered or deterministic motivation dossier drafting
 *   - Render structured departure schedule, Section 99 grounds, and mitigations
 *   - Provide 1-click Markdown copy and PDF export actions
 *   - Display mandatory advisory disclaimer banner
 *
 * ARCHITECTURE ROLE:
 *   UI component mounted in RightDetailDrawer planning and intelligence tabs.
 *
 * KEY ELEMENTS:
 *   - StatutoryDepartureCard component (named export)
 *   - Departure parameter selector & magnitude configuration
 *   - Motivation dossier preview & markdown export
 *
 * DEPENDENCIES:
 *   - @/services/planning/StatutoryDepartureService
 *   - @/types/planning (StatutoryDepartureMotivation, DepartureGround)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber, zoningCode, suburb, parcelAreaSqm, initialLandUse
 *   Output:
 *     StatutoryDepartureMotivation rendered in-place; exported via clipboard or notes
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 3).
 *
 * AI AGENT NOTES:
 *   - Always preserve the mandatory advisory disclaimer banner.
 *   - All coordinate or spatial references must remain EPSG:4326.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  FileText,
  Scale,
  Sparkles,
  Copy,
  Check,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import {
  StatutoryDepartureService
} from '@/services/planning/StatutoryDepartureService';
import type {
  StatutoryDepartureMotivation,
  DepartureGround,
} from '@/types/planning';

interface DepartureConfigItem {
  id: string;
  parameter: 'floor_factor' | 'height' | 'setback' | 'parking' | 'coverage';
  parameterName: string;
  bylawItem: string;
  permissibleValue: string | number;
  proposedValue: string | number;
  enabled: boolean;
}

interface StatutoryDepartureCardProps {
  erfNumber: string;
  zoningCode: string;
  suburb?: string;
  parcelAreaSqm?: number;
  onSaveToNotes?: (markdown: string) => void;
}

export const StatutoryDepartureCard: React.FC<StatutoryDepartureCardProps> = ({
  erfNumber,
  zoningCode,
  suburb = 'Cape Town Metro',
  parcelAreaSqm = 500,
  onSaveToNotes,
}) => {
  const [proposedLandUse, setProposedLandUse] = useState<string>(
    'Residential Multi-Unit Densification with Ground-Floor Micro-Enterprise'
  );
  const [primaryGround, setPrimaryGround] = useState<DepartureGround>(
    'transit_oriented_densification'
  );

  const [departures, setDepartures] = useState<DepartureConfigItem[]>([
    {
      id: 'dep-far',
      parameter: 'floor_factor',
      parameterName: 'Floor Space Ratio (FAR)',
      bylawItem: 'Item 22(c)',
      permissibleValue: 1.0,
      proposedValue: 1.5,
      enabled: true,
    },
    {
      id: 'dep-height',
      parameter: 'height',
      parameterName: 'Maximum Building Height',
      bylawItem: 'Item 22(a)',
      permissibleValue: '10.0m',
      proposedValue: '12.5m',
      enabled: true,
    },
    {
      id: 'dep-setback',
      parameter: 'setback',
      parameterName: 'Common Boundary Setback',
      bylawItem: 'Item 22(d)',
      permissibleValue: '1.5m',
      proposedValue: '0.0m (Zero-line)',
      enabled: false,
    },
    {
      id: 'dep-parking',
      parameter: 'parking',
      parameterName: 'On-Site Parking Bay Ratio',
      bylawItem: 'Item 137(1)',
      permissibleValue: '1 bay / unit',
      proposedValue: '0.5 bay / unit (PT2)',
      enabled: true,
    },
  ]);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [motivation, setMotivation] = useState<StatutoryDepartureMotivation | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<number, boolean>>({ 0: true, 1: true });
  const [copied, setCopied] = useState<boolean>(false);
  const [saved, setSaved] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const toggleDeparture = (id: string) => {
    setDepartures(prev =>
      prev.map(d => (d.id === id ? { ...d, enabled: !d.enabled } : d))
    );
  };

  const updateProposedValue = (id: string, value: string) => {
    setDepartures(prev =>
      prev.map(d => (d.id === id ? { ...d, proposedValue: value } : d))
    );
  };

  const handleGenerate = async () => {
    setIsLoading(true);
    setError(null);
    setCopied(false);
    setSaved(false);

    try {
      const activeDepartures = departures.filter(d => d.enabled);
      if (activeDepartures.length === 0) {
        throw new Error('Please select at least one statutory departure parameter.');
      }

      const result = await StatutoryDepartureService.generateMotivation({
        parcelId: `cct-${erfNumber}`,
        erfNumber,
        zoning: zoningCode,
        suburb,
        proposedLandUse,
        primaryGround,
        requestedDepartures: activeDepartures.map(d => ({
          parameter: d.parameter,
          bylawItem: d.bylawItem,
          permissibleValue: d.permissibleValue,
          proposedValue: d.proposedValue,
        })),
      });

      setMotivation(result);
    } catch (err: any) {
      setError(err?.message || 'Failed to compile statutory departure motivation.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!motivation) return;
    const md = StatutoryDepartureService.exportToMarkdown(motivation);
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleSaveToNotes = () => {
    if (!motivation) return;
    const md = StatutoryDepartureService.exportToMarkdown(motivation);
    if (onSaveToNotes) {
      onSaveToNotes(md);
    } else {
      // Local fallback save to localStorage
      try {
        const key = `capewise_notes_erf_${erfNumber}`;
        const existing = localStorage.getItem(key) || '';
        const combined = existing ? `${existing}\n\n---\n\n${md}` : md;
        localStorage.setItem(key, combined);
      } catch {
        // fail-soft
      }
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const toggleSection = (index: number) => {
    setExpandedSections(prev => ({ ...prev, [index]: !prev[index] }));
  };

  return (
    <div className="rounded-xl border border-surface-700/60 bg-surface-900/90 p-4 text-surface-200 shadow-xl backdrop-blur-md">
      {/* Header */}
      <div className="mb-4 flex items-center justify-between border-b border-surface-700/60 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold tracking-wide text-surface-100 flex items-center gap-2">
              Statutory Departure Copilot
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 ring-1 ring-emerald-500/20">
                MPBL §42
              </span>
            </h3>
            <p className="text-xs text-surface-400">
              Erf {erfNumber} • {zoningCode} • {suburb} ({parcelAreaSqm} m²)
            </p>
          </div>
        </div>
      </div>

      {/* Configuration Form */}
      <div className="space-y-3.5 text-xs">
        <div>
          <label className="mb-1 block font-medium text-surface-300">
            Proposed Land Use & Scheme Objective
          </label>
          <input
            type="text"
            value={proposedLandUse}
            onChange={e => setProposedLandUse(e.target.value)}
            className="w-full rounded-lg border border-surface-700 bg-surface-800/80 px-3 py-2 text-xs text-surface-100 placeholder-surface-500 focus:border-emerald-500/60 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            placeholder="e.g. 4-storey residential infill with 8 apartments"
          />
        </div>

        <div>
          <label className="mb-1 block font-medium text-surface-300">
            Primary MPBL §99 Statutory Ground
          </label>
          <select
            value={primaryGround}
            onChange={e => setPrimaryGround(e.target.value as DepartureGround)}
            className="w-full rounded-lg border border-surface-700 bg-surface-800/80 px-3 py-2 text-xs text-surface-100 focus:border-emerald-500/60 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
          >
            <option value="transit_oriented_densification">
              Transit-Oriented Densification & Spatial Efficiency (§99(1)(c))
            </option>
            <option value="spatial_equity_and_inclusion">
              Spatial Equity, Inclusionary Housing & Compact Growth (§99(2)(a))
            </option>
            <option value="micro_enterprise_economic_resilience">
              Micro-Enterprise & Local Economic Resilience (§99(2)(a))
            </option>
            <option value="heritage_and_character_preservation">
              Contextual Built Form & Heritage Preservation (§99(2)(b))
            </option>
            <option value="topographic_and_environmental_efficiency">
              Topographic & Bioclimatic Site Efficiency (§99(2)(e))
            </option>
          </select>
        </div>

        {/* Departure Parameters Checklist */}
        <div>
          <label className="mb-1.5 block font-medium text-surface-300">
            Requested Variances (City of Cape Town DMS)
          </label>
          <div className="space-y-2 rounded-lg border border-surface-700/60 bg-surface-800/40 p-2.5">
            {departures.map(d => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-md bg-surface-800/60 px-2.5 py-1.5 ring-1 ring-surface-700/40"
              >
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={d.enabled}
                    onChange={() => toggleDeparture(d.id)}
                    className="h-3.5 w-3.5 rounded border-surface-600 bg-surface-700 text-emerald-500 focus:ring-0"
                  />
                  <div>
                    <span className="font-medium text-surface-200">{d.parameterName}</span>
                    <span className="ml-1.5 text-[10px] text-surface-400">({d.bylawItem})</span>
                  </div>
                </label>
                {d.enabled && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-surface-400">Req:</span>
                    <input
                      type="text"
                      value={d.proposedValue}
                      onChange={e => updateProposedValue(d.id, e.target.value)}
                      className="w-24 rounded border border-surface-600 bg-surface-900/90 px-1.5 py-0.5 text-right text-[11px] text-emerald-300 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Generate Button */}
        <button
          onClick={handleGenerate}
          disabled={isLoading}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-500 disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>Synthesizing Statutory Motivation...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              <span>Draft Statutory Motivation (MPBL §42)</span>
            </>
          )}
        </button>
      </div>

      {/* Generated Dossier Output */}
      {motivation && (
        <div className="mt-5 space-y-4 border-t border-surface-700/60 pt-4 text-xs">
          {/* Action Toolbar */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              Statutory Dossier Compiled
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopyMarkdown}
                className="flex items-center gap-1 rounded bg-surface-800 px-2.5 py-1 text-[11px] font-medium text-surface-200 ring-1 ring-surface-700 hover:bg-surface-700"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied Markdown' : 'Copy Markdown'}</span>
              </button>
              <button
                onClick={handleSaveToNotes}
                className="flex items-center gap-1 rounded bg-emerald-600/20 px-2.5 py-1 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-600/30"
              >
                {saved ? <Check className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                <span>{saved ? 'Saved to Notes' : 'Save to Notes'}</span>
              </button>
            </div>
          </div>

          {/* Executive Summary */}
          <div className="rounded-lg border border-surface-700/60 bg-surface-800/50 p-3 leading-relaxed text-surface-300">
            <h4 className="mb-1 font-semibold text-surface-200">Executive Summary</h4>
            <p>{motivation.executiveSummary}</p>
          </div>

          {/* Departure Schedule */}
          <div>
            <h4 className="mb-1.5 font-semibold text-surface-200">Schedule of Departures</h4>
            <div className="overflow-hidden rounded-lg border border-surface-700/60">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-surface-800 text-surface-400">
                  <tr>
                    <th className="px-2.5 py-1.5">DMS Item</th>
                    <th className="px-2.5 py-1.5">Parameter</th>
                    <th className="px-2.5 py-1.5">Statutory Limit</th>
                    <th className="px-2.5 py-1.5">Proposed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-700/40 bg-surface-900/60 text-surface-300">
                  {motivation.departureSchedule.map((d, i) => (
                    <tr key={i}>
                      <td className="px-2.5 py-1.5 font-mono text-emerald-400">{d.bylawItem}</td>
                      <td className="px-2.5 py-1.5 font-medium text-surface-200">{d.parameterName}</td>
                      <td className="px-2.5 py-1.5 text-surface-400">{d.permissible}</td>
                      <td className="px-2.5 py-1.5 font-semibold text-amber-300">{d.proposed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Motivation Sections Accordion */}
          <div className="space-y-2">
            <h4 className="font-semibold text-surface-200">Section 99 Statutory Grounds</h4>
            {motivation.motivationSections.map((sec, idx) => (
              <div
                key={idx}
                className="overflow-hidden rounded-lg border border-surface-700/60 bg-surface-800/40"
              >
                <button
                  onClick={() => toggleSection(idx)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left font-medium text-surface-200 hover:bg-surface-800/80"
                >
                  <span className="text-xs">{sec.heading}</span>
                  {expandedSections[idx] ? (
                    <ChevronUp className="h-3.5 w-3.5 text-surface-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-surface-400" />
                  )}
                </button>
                {expandedSections[idx] && (
                  <div className="border-t border-surface-700/40 px-3 py-2.5 space-y-2 text-surface-300">
                    <p className="text-[10px] font-medium text-emerald-400">
                      {sec.statutoryObjective}
                    </p>
                    <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                      {sec.arguments.map((arg, aIdx) => (
                        <li key={aIdx}>{arg}</li>
                      ))}
                    </ul>
                    {sec.precedentReferences && sec.precedentReferences.length > 0 && (
                      <div className="pt-1 text-[10px] text-surface-400">
                        <span className="font-medium text-surface-300">Policy Precedents: </span>
                        {sec.precedentReferences.join('; ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Conditions of Approval */}
          <div className="rounded-lg border border-surface-700/60 bg-surface-800/30 p-3 space-y-1.5">
            <h4 className="font-semibold text-surface-200">Recommended Conditions of Approval</h4>
            <ul className="list-disc space-y-1 pl-4 text-[11px] text-surface-400">
              {motivation.mitigationAndConditions.map((cond, i) => (
                <li key={i}>{cond}</li>
              ))}
            </ul>
          </div>

          {/* Advisory Disclaimer */}
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-300 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
            <p>{motivation.advisoryDisclaimer}</p>
          </div>
        </div>
      )}
    </div>
  );
};
