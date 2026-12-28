/**
 * ============================================================
 * FILE: src/components/planning/permitwise/SubdivisionYieldPanel.tsx
 * PURPOSE:
 *   Interactive single-erf subdivision yield simulator for ParcelDetailPage
 *   and ProjectDetailPage. Evaluates CoCT DMS 2015 minimum erf size,
 *   panhandle access width (3-4m), street frontage, residual building-line
 *   setbacks, and MPBL s42(d) prerequisite checklists.
 *
 * RESPONSIBILITIES:
 *   - Provide instant-feedback controls for target portions, direct vs panhandle
 *     access, panhandle width/length, frontage, subzone, and existing structure
 *     residual setback / footprint checks
 *   - Fail closed on unverified zones or subzones without fabricating SR1 defaults
 *   - Render accessible portion breakdown table, structured warnings, and
 *     MPBL s42(d) checklist items
 *   - Emit optional onResultChange callback so parent surfaces can attach the
 *     active simulation to a Conveyancer's Certificate Pack export
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded PermitWise panel mounted in ParcelDetailPage and ProjectDetailPage.
 *
 * KEY ELEMENTS:
 *   - SubdivisionYieldPanel (named React.FC export)
 *   - SubdivisionYieldPanelProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/SubdivisionYieldService
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - @/types/subdivisionYield
 *   - @/components/ui (Card, Badge)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: parcel zoning, area, optional coordinates, and restrictive clause flag
 *   Output: Deterministic SubdivisionYieldResult rendered in UI and emitted via callback
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for single-erf subdivision yield & conveyancing workspace.
 * ============================================================
 */

import React, { useMemo, useState, useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  HelpCircle,
  Info,
  Ruler,
  Scissors,
  ShieldAlert,
} from 'lucide-react';
import { Card, Badge } from '@/components/ui';
import { Checkbox } from '@/components/ui/Checkbox';
import { SubdivisionYieldService } from '@/services/permitwise/SubdivisionYieldService';
import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import type { SubdivisionAccessType, SubdivisionYieldResult } from '@/types/subdivisionYield';

export interface SubdivisionYieldPanelProps {
  erfNumber?: string;
  sg26Code?: string;
  zoningCode?: string | null;
  erfAreaSqm?: number | null;
  coordinates?: [number, number];
  hasRestrictiveSubdivisionClause?: boolean;
  onResultChange?: (result: SubdivisionYieldResult) => void;
}

export const SubdivisionYieldPanel: React.FC<SubdivisionYieldPanelProps> = ({
  erfNumber,
  sg26Code,
  zoningCode,
  erfAreaSqm,
  coordinates,
  hasRestrictiveSubdivisionClause = false,
  onResultChange,
}) => {
  const initialArea =
    typeof erfAreaSqm === 'number' && Number.isFinite(erfAreaSqm) && erfAreaSqm > 0
      ? Math.round(erfAreaSqm)
      : 0;

  const [areaInput, setAreaInput] = useState<number>(initialArea || 900);
  const [targetPortions, setTargetPortions] = useState<number>(2);
  const [accessType, setAccessType] = useState<SubdivisionAccessType>('DIRECT_STREET');
  const [panhandleWidthM, setPanhandleWidthM] = useState<number>(3.5);
  const [panhandleLengthM, setPanhandleLengthM] = useState<number>(18);
  const [streetFrontageM, setStreetFrontageM] = useState<number>(24);
  const [subzoneCode, setSubzoneCode] = useState<string>('');
  const [existingFootprintSqm, setExistingFootprintSqm] = useState<string>('');
  const [residualSetbackM, setResidualSetbackM] = useState<string>('');
  const [overlayDataVerified, setOverlayDataVerified] = useState<boolean>(false);

  useEffect(() => {
    if (initialArea > 0) {
      setAreaInput(initialArea);
      setStreetFrontageM(Math.max(10, Math.round(Math.sqrt(initialArea))));
    }
  }, [initialArea]);

  const zoneRules = useMemo(() => {
    if (!zoningCode) return null;
    return getDmsZoningRules(zoningCode);
  }, [zoningCode]);

  const availableSubzones = useMemo(() => {
    if (!zoneRules?.subzoneMinErfSizeSqm) return [];
    return Object.entries(zoneRules.subzoneMinErfSizeSqm);
  }, [zoneRules]);

  const result = useMemo(() => {
    const parsedFootprint = existingFootprintSqm.trim() !== '' ? Number(existingFootprintSqm) : undefined;
    const parsedSetback = residualSetbackM.trim() !== '' ? Number(residualSetbackM) : undefined;

    return SubdivisionYieldService.evaluateSubdivision({
      erfNumber,
      sg26: sg26Code,
      zoningCode,
      subzoneCode: subzoneCode || undefined,
      erfAreaSqm: areaInput,
      targetPortions,
      accessType,
      panhandleWidthM: accessType === 'PANHANDLE' ? panhandleWidthM : undefined,
      panhandleLengthM: accessType === 'PANHANDLE' ? panhandleLengthM : undefined,
      streetFrontageM,
      existingStructureFootprintSqm:
        parsedFootprint !== undefined && Number.isFinite(parsedFootprint) ? parsedFootprint : undefined,
      existingStructureDistanceToNewBoundaryM:
        parsedSetback !== undefined && Number.isFinite(parsedSetback) ? parsedSetback : undefined,
      overlayDataVerified,
      hasRestrictiveSubdivisionClause,
      coordinates,
    });
  }, [
    erfNumber,
    sg26Code,
    zoningCode,
    subzoneCode,
    areaInput,
    targetPortions,
    accessType,
    panhandleWidthM,
    panhandleLengthM,
    streetFrontageM,
    existingFootprintSqm,
    residualSetbackM,
    overlayDataVerified,
    hasRestrictiveSubdivisionClause,
    coordinates,
  ]);

  useEffect(() => {
    onResultChange?.(result);
  }, [result, onResultChange]);

  const statusMeta = useMemo(() => {
    switch (result.status) {
      case 'ELIGIBLE_INDICATIVE':
        return {
          badge: 'Indicatively Compliant',
          badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
          bannerClass: 'border-state-success-border bg-state-success-bg/60 text-fg-primary',
          icon: <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />,
          summary: `Proposed ${result.targetPortions}-portion split satisfies ${result.subzoneCode || result.zoningCode} minimum erf size and access rules (indicative only).`,
        };
      case 'CONDITIONAL_WARNINGS':
        return {
          badge: 'Conditional Warnings',
          badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
          bannerClass: 'border-state-warning-border bg-state-warning-bg/60 text-fg-primary',
          icon: <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />,
          summary: 'Split meets minimum erf size, but residual setbacks, street frontage, or unverified overlays require further action.',
        };
      case 'INELIGIBLE':
        return {
          badge: 'Non-Compliant / Departure Needed',
          badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
          bannerClass: 'border-state-error-border bg-state-error-bg/60 text-fg-primary',
          icon: <ShieldAlert className="w-4 h-4 text-state-error shrink-0" aria-hidden="true" />,
          summary: 'One or more statutory thresholds (minimum erf size, panhandle width, or restrictive title clause) block as-of-right subdivision.',
        };
      case 'UNVERIFIED_FAIL_CLOSED':
      default:
        return {
          badge: 'Unverified — Manual Check Required',
          badgeClass: 'bg-muted text-fg-secondary border border-border-default',
          bannerClass: 'border-border-default bg-muted text-fg-primary',
          icon: <HelpCircle className="w-4 h-4 text-fg-secondary shrink-0" aria-hidden="true" />,
          summary: 'Zoning or subzone minimum erf size rules are missing or unsupported. Fail-closed protection prevents fabricating defaults.',
        };
    }
  }, [result]);

  return (
    <Card className="p-5 space-y-5 border-border-default bg-elevated" data-testid="subdivision-yield-panel">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
            <Scissors className="w-4 h-4 text-primary-600" aria-hidden="true" />
            Single-Erf Subdivision Yield Simulator (DMS 2015)
          </h2>
          <p className="text-xs text-fg-secondary">
            Model portion counts, panhandle access (3–4 m), street frontage, and residual building-line setbacks under CoCT MPBL s42(d).
          </p>
        </div>
        <Badge variant="secondary" className={`text-xs font-semibold shrink-0 ${statusMeta.badgeClass}`}>
          {statusMeta.badge}
        </Badge>
      </div>

      {/* Status Banner */}
      <div className={`rounded-lg border p-3 flex items-start gap-2.5 text-xs ${statusMeta.bannerClass}`}>
        {statusMeta.icon}
        <p>{statusMeta.summary}</p>
      </div>

      {/* Simulation Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label htmlFor="subdiv-area-input" className="block text-xs font-medium text-fg-secondary mb-1">
            Parent Erf Area (m²)
          </label>
          <input
            id="subdiv-area-input"
            type="number"
            min={50}
            step={10}
            value={areaInput}
            onChange={(e) => setAreaInput(Math.max(0, Number(e.target.value) || 0))}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor="subdiv-portions-input" className="block text-xs font-medium text-fg-secondary mb-1">
            Target Portions ({targetPortions})
          </label>
          <input
            id="subdiv-portions-input"
            type="range"
            min={2}
            max={8}
            step={1}
            value={targetPortions}
            onChange={(e) => setTargetPortions(Number(e.target.value))}
            className="w-full min-h-[44px] accent-primary-600 cursor-pointer"
          />
        </div>

        <div>
          <label htmlFor="subdiv-access-select" className="block text-xs font-medium text-fg-secondary mb-1">
            Access Configuration
          </label>
          <select
            id="subdiv-access-select"
            value={accessType}
            onChange={(e) => setAccessType(e.target.value as SubdivisionAccessType)}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <option value="DIRECT_STREET">Direct Street Frontage</option>
            <option value="PANHANDLE">Panhandle Access Leg</option>
          </select>
        </div>

        <div>
          <label htmlFor="subdiv-frontage-input" className="block text-xs font-medium text-fg-secondary mb-1">
            Parent Street Frontage (m)
          </label>
          <input
            id="subdiv-frontage-input"
            type="number"
            min={1}
            step={0.5}
            value={streetFrontageM}
            onChange={(e) => setStreetFrontageM(Math.max(1, Number(e.target.value) || 1))}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        {accessType === 'PANHANDLE' && (
          <>
            <div>
              <label htmlFor="subdiv-panhandle-width" className="block text-xs font-medium text-fg-secondary mb-1">
                Panhandle Width (m)
              </label>
              <input
                id="subdiv-panhandle-width"
                type="number"
                min={1.5}
                max={8}
                step={0.5}
                value={panhandleWidthM}
                onChange={(e) => setPanhandleWidthM(Math.max(1, Number(e.target.value) || 1))}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor="subdiv-panhandle-length" className="block text-xs font-medium text-fg-secondary mb-1">
                Panhandle Leg Length (m)
              </label>
              <input
                id="subdiv-panhandle-length"
                type="number"
                min={5}
                max={100}
                step={1}
                value={panhandleLengthM}
                onChange={(e) => setPanhandleLengthM(Math.max(1, Number(e.target.value) || 1))}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </>
        )}

        {availableSubzones.length > 0 && (
          <div>
            <label htmlFor="subdiv-subzone-select" className="block text-xs font-medium text-fg-secondary mb-1">
              Subzone / Minimum Erf Overlay
            </label>
            <select
              id="subdiv-subzone-select"
              value={subzoneCode}
              onChange={(e) => setSubzoneCode(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="">Base {zoneRules?.code} ({zoneRules?.minErfSizeSqm} m²)</option>
              {availableSubzones.map(([code, minSqm]) => (
                <option key={code} value={code}>
                  {code} ({minSqm} m² min)
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="subdiv-setback-input" className="block text-xs font-medium text-fg-secondary mb-1">
            Existing Building to Split Line (m)
          </label>
          <input
            id="subdiv-setback-input"
            type="number"
            min={0}
            step={0.5}
            placeholder="Optional (e.g. 2.0)"
            value={residualSetbackM}
            onChange={(e) => setResidualSetbackM(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor="subdiv-footprint-input" className="block text-xs font-medium text-fg-secondary mb-1">
            Existing Footprint (m²)
          </label>
          <input
            id="subdiv-footprint-input"
            type="number"
            min={0}
            step={10}
            placeholder="Optional (e.g. 240)"
            value={existingFootprintSqm}
            onChange={(e) => setExistingFootprintSqm(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
      </div>

      {/* Overlay Attestation Checkbox */}
      <div className="flex items-center gap-2.5 min-h-[44px] text-xs text-fg-secondary">
        <Checkbox
          id="subdivision-overlay-verified"
          checked={overlayDataVerified}
          onCheckedChange={(checked) => setOverlayDataVerified(checked === true)}
        />
        <label
          htmlFor="subdivision-overlay-verified"
          className="min-h-[44px] flex items-center cursor-pointer select-none"
        >
          I have verified municipal overlay zones (Heritage, Scenic Drive, and Local Area minimum erf overlays) for this erf.
        </label>
      </div>

      {/* Applied DMS Rules Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-border-default bg-surface-50 p-3">
          <div className="text-[11px] text-fg-secondary uppercase tracking-wider">Zone / Subzone</div>
          <div className="text-sm font-semibold font-mono text-fg-primary mt-0.5">
            {result.subzoneCode || result.zoningCode}
          </div>
        </div>
        <div className="rounded-lg border border-border-default bg-surface-50 p-3">
          <div className="text-[11px] text-fg-secondary uppercase tracking-wider">Min Erf Size</div>
          <div className="text-sm font-semibold font-mono text-fg-primary mt-0.5">
            {result.appliedRules.minErfSizeSqm !== null ? `${result.appliedRules.minErfSizeSqm} m²` : 'Unverified'}
          </div>
        </div>
        <div className="rounded-lg border border-border-default bg-surface-50 p-3">
          <div className="text-[11px] text-fg-secondary uppercase tracking-wider">Panhandle / Frontage</div>
          <div className="text-sm font-semibold font-mono text-fg-primary mt-0.5">
            {result.appliedRules.panhandleMinWidthM !== null
              ? `${result.appliedRules.panhandleMinWidthM}–${result.appliedRules.panhandleMaxWidthM} m / ${result.appliedRules.minStreetFrontageM} m`
              : 'Unverified'}
          </div>
        </div>
        <div className="rounded-lg border border-border-default bg-surface-50 p-3">
          <div className="text-[11px] text-fg-secondary uppercase tracking-wider">Max Indicative Split</div>
          <div className="text-sm font-semibold font-mono text-fg-primary mt-0.5">
            {result.maxCompliantPortions > 0 ? `${result.maxCompliantPortions} portions` : 'None / Unverified'}
          </div>
        </div>
      </div>

      {/* Portions Breakdown Table */}
      {result.portions.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border-default">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Subdivision portion area and compliance breakdown</caption>
            <thead className="bg-muted text-fg-secondary border-b border-border-default">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Portion</th>
                <th scope="col" className="px-3 py-2 font-semibold">Access</th>
                <th scope="col" className="px-3 py-2 font-semibold">Gross Area</th>
                <th scope="col" className="px-3 py-2 font-semibold">Net Buildable</th>
                <th scope="col" className="px-3 py-2 font-semibold">Frontage / Width</th>
                <th scope="col" className="px-3 py-2 font-semibold">Compliance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default bg-elevated">
              {result.portions.map((p) => {
                const allGood = p.meetsMinErfSize && p.meetsAccessRule && p.meetsFrontageRule;
                return (
                  <tr key={p.portionIndex}>
                    <td className="px-3 py-2 font-medium text-fg-primary">{p.label}</td>
                    <td className="px-3 py-2 text-fg-secondary">
                      {p.accessType === 'PANHANDLE' ? 'Panhandle' : 'Direct Street'}
                    </td>
                    <td className="px-3 py-2 font-mono text-fg-primary">{p.grossAreaSqm} m²</td>
                    <td className="px-3 py-2 font-mono text-fg-primary">
                      {p.netBuildableAreaSqm} m²
                      {p.panhandleDeductedSqm > 0 && (
                        <span className="text-[11px] text-fg-secondary block">
                          (-{p.panhandleDeductedSqm} m² leg)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-fg-primary">
                      {p.accessType === 'PANHANDLE'
                        ? `${p.panhandleWidthM ?? 0} m leg`
                        : `${p.streetFrontageM} m street`}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold ${
                          allGood
                            ? 'bg-state-success-bg text-state-success'
                            : 'bg-state-error-bg text-state-error'
                        }`}
                      >
                        {allGood ? 'Compliant' : 'Check Rules'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Warnings */}
      {result.warnings.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
            <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
            Statutory Warnings & Compliance Flags ({result.warnings.length})
          </h3>
          <ul className="space-y-2">
            {result.warnings.map((w) => (
              <li
                key={w.code}
                className={`rounded-lg border p-3 text-xs ${
                  w.severity === 'error'
                    ? 'border-state-error-border bg-state-error-bg/50 text-fg-primary'
                    : 'border-state-warning-border bg-state-warning-bg/50 text-fg-primary'
                }`}
              >
                <div className="font-semibold flex items-center justify-between gap-2">
                  <span>{w.title}</span>
                  {w.statutoryReference && (
                    <span className="text-[11px] font-mono text-fg-secondary">{w.statutoryReference}</span>
                  )}
                </div>
                <p className="text-fg-secondary mt-1">{w.detail}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* MPBL s42(d) Prerequisite Checklist */}
      {result.checklist.length > 0 && (
        <details className="rounded-lg border border-border-default bg-surface-50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-primary flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
            <ClipboardCheck className="w-4 h-4 text-primary-600" aria-hidden="true" />
            MPBL s42(d) Subdivision Submission Checklist ({result.checklist.length} required items)
          </summary>
          <ul className="mt-3 space-y-2 border-t border-border-default pt-3">
            {result.checklist.map((item) => (
              <li key={item.id} className="text-xs">
                <div className="font-semibold text-fg-primary">
                  {item.label}{' '}
                  {item.citation && (
                    <span className="font-mono text-[11px] font-normal text-fg-secondary">
                      ({item.citation.sourceRef})
                    </span>
                  )}
                </div>
                <p className="text-fg-secondary mt-0.5">{item.description}</p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Advisory Safe Harbor Disclaimer */}
      <div className="rounded-lg border border-border-default bg-muted/60 p-3 flex items-start gap-2 text-[11px] text-fg-secondary">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary-600" aria-hidden="true" />
        <p>{result.statutoryDisclaimer}</p>
      </div>
    </Card>
  );
};
