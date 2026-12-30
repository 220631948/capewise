/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentRightsCard.tsx
 * PURPOSE:
 *   Interactive statutory development rights and HPOZ clearance card for
 *   Cape Town parcels. Evaluates zoning envelope, secondary dwelling rights
 *   (CoCT DMS Item 21(b)/26(a) & Item 53), third-dwelling / SSRU densification,
 *   commercial bulk (FAR/height), and building line setbacks under the
 *   City of Cape Town Development Management Scheme (DMS 2015).
 *
 * RESPONSIBILITIES:
 *   - Display zoning classification and statutory zoning category
 *   - Display verified HPOZ overlay status with heritage grading and confidence badge
 *   - Evaluate secondary dwelling ("granny flat") feasibility for residential zones
 *   - Display commercial bulk rights (floor factor FAR, max GFA, permitted uses)
 *   - Display statutory building line setback schedules (street, common, rear)
 *   - Provide collapsible statutory conditions with accessible 44px touch targets
 *
 * ARCHITECTURE ROLE:
 *   Planning intelligence card mounted in ParcelPlanningTab.tsx and drawer
 *   surfaces. Pure presenter over DevelopmentRightsService and HeritageService.
 *
 * KEY ELEMENTS:
 *   - DevelopmentRightsCard (exported React.FC)
 *   - DevelopmentRightsCardProps (interface)
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/components/ui/ConfidenceBadge
 *   - @/components/ui/Button
 *   - @/services/planning/DevelopmentRightsService
 *   - @/services/planning/HeritageService
 *   - lucide-react (Building2, Landmark, CheckCircle2, AlertTriangle, ChevronDown, ChevronUp, ShieldCheck, Car, Maximize2)
 *
 * DATA FLOW:
 *   Input:
 *     feature: ErfRecord (selected property with zoning, area, and center coordinates)
 *   Output:
 *     Structured statutory rights UI with interactive condition toggle
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 4).
 *   - Uses surface-* and primary-* tokens matching src/index.css.
 *   - AA contrast compliance in light and dark modes.
 *
 * AI AGENT NOTES:
 *   - Secondary dwelling is an additional use right in SR1 (DMS Item 21(b)) and
 *     primary right in SR2 (DMS Item 26(a)), subject to DMS Item 53.
 *   - Always maintain advisory disclaimer: guidance only, not formal council approval.
 * ============================================================
 */

import React, { useMemo, useState, useEffect } from 'react';
import { ErfRecord } from '@/types/spatial';
import { DataConfidenceTier } from '@/types/confidence';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Button } from '@/components/ui/Button';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { HeritageService } from '@/services/planning/HeritageService';
import {
  Building2,
  Landmark,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Car,
  Maximize2,
  Ruler,
  Info,
} from 'lucide-react';

export interface DevelopmentRightsCardProps {
  feature: ErfRecord;
  className?: string;
  constructionYear?: number | null;
  onConstructionYearChange?: (year: number | null) => void;
}

export const DevelopmentRightsCard: React.FC<DevelopmentRightsCardProps> = ({
  feature,
  className = '',
  constructionYear,
  onConstructionYearChange,
}) => {
  const [showConditions, setShowConditions] = useState(false);

  const featAny = feature as unknown as Record<string, unknown>;

  const initialYear = useMemo(() => {
    const featRecord = feature as unknown as Record<string, unknown>;
    const raw =
      (feature as any).yearBuilt ??
      (feature.properties as any)?.yearBuilt ??
      (feature.properties as any)?.constructionYear ??
      featRecord.yearBuilt ??
      featRecord.constructionYear;
    const num =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : null;
    return typeof num === 'number' && Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }, [feature]);

  const [internalYear, setInternalYear] = useState<number | null>(initialYear);
  const [yearInputStr, setYearInputStr] = useState<string>(() =>
    initialYear != null ? String(initialYear) : ''
  );

  useEffect(() => {
    setInternalYear(initialYear);
    setYearInputStr(initialYear != null ? String(initialYear) : '');
  }, [initialYear]);

  useEffect(() => {
    if (constructionYear !== undefined) {
      setYearInputStr(constructionYear != null ? String(constructionYear) : '');
    }
  }, [constructionYear]);

  const effectiveYear = constructionYear !== undefined ? constructionYear : internalYear;

  const handleYearChange = (newYear: number | null) => {
    setInternalYear(newYear);
    onConstructionYearChange?.(newYear);
  };

  const handleInputChange = (rawVal: string) => {
    setYearInputStr(rawVal);
    const trimmed = rawVal.trim();
    if (trimmed === '') {
      handleYearChange(null);
      return;
    }
    if (/^\d{4}$/.test(trimmed)) {
      const parsed = parseInt(trimmed, 10);
      const currentYear = new Date().getFullYear();
      if (parsed >= 1652 && parsed <= currentYear) {
        handleYearChange(parsed);
      } else {
        handleYearChange(null);
      }
    } else {
      handleYearChange(null);
    }
  };

  const handleInputBlur = () => {
    if (effectiveYear != null) {
      setYearInputStr(String(effectiveYear));
    } else {
      setYearInputStr('');
    }
  };

  // 1. Resolve Zoning Code
  const zoningCode = String(
    feature.zoning ??
      (feature.properties as any)?.zoning ??
      featAny.zoningCode ??
      'SR1'
  ).trim();

  // 2. Resolve Erf Extent (m²)
  const areaRaw =
    (feature.properties?.['SHAPE.STArea()'] as number | undefined) ??
    (feature.properties?.SHAPE_Area as number | undefined) ??
    feature.areaSqm ??
    (featAny.extentSqm as number | undefined) ??
    500;
  const erfAreaSqm =
    typeof areaRaw === 'number' && Number.isFinite(areaRaw) && areaRaw > 0
      ? Math.round(areaRaw)
      : 500;

  // 3. Resolve WGS84 Coordinates for Heritage Evaluation
  const lng =
    feature.center?.lng ??
    (featAny.centroidLng as number) ??
    (Array.isArray(featAny.lngLat) ? featAny.lngLat[0] : null);
  const lat =
    feature.center?.lat ??
    (featAny.centroidLat as number) ??
    (Array.isArray(featAny.lngLat) ? featAny.lngLat[1] : null);

  // 4. Compute Heritage Status
  const heritage = useMemo(() => {
    if (
      lng == null ||
      lat == null ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat)
    ) {
      return null;
    }
    try {
      return HeritageService.checkHeritageStatus([lng, lat], {
        yearBuilt: effectiveYear,
        source: effectiveYear ? 'user-entered' : 'unverified',
      });
    } catch {
      return null;
    }
  }, [lng, lat, effectiveYear]);

  // 5. Compute DMS 2015 Development Rights
  const devRights = useMemo(() => {
    return DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode,
      erfAreaSqm,
    });
  }, [zoningCode, erfAreaSqm]);

  const isResidential =
    devRights.zoningCategory === 'Residential' ||
    devRights.secondaryDwelling !== null;
  const isCommercialOrMixed =
    devRights.zoningCategory === 'Commercial' ||
    devRights.zoningCategory === 'Mixed-Use' ||
    devRights.commercialBulk !== null;

  return (
    <section
      role="region"
      aria-label="Statutory Development Rights"
      className={`rounded-xl border border-border-default bg-elevated/60 p-4 shadow-sm space-y-4 ${className}`}
    >
      {/* Zone A: Header (Zoning + Category + HPOZ Status) */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-border-default">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400" />
            <h4 className="text-sm font-bold text-fg-primary">
              Statutory Development Rights (DMS 2015)
            </h4>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className="font-mono text-xs font-bold text-primary-700 dark:text-primary-300 bg-primary-500/10 px-2 py-0.5 rounded border border-primary-500/20">
              {devRights.zoningCode}
            </span>
            <span className="text-xs text-fg-secondary">
              {devRights.zoningCategory}
            </span>
            <span className="text-xs text-fg-secondary">•</span>
            <span className="text-xs font-mono text-fg-secondary">
              {devRights.erfAreaSqm.toLocaleString()} m²
            </span>
          </div>
        </div>

        {/* HPOZ Clearance Chip - Canonical Tri-State Verdict Model (QDR-083) */}
        <div className="flex items-center gap-1.5">
          {heritage?.verdict === 'INSIDE_MAPPED_HPOZ' || heritage?.status === 'inside' ? (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-state-warning/30 bg-state-warning/10 text-state-warning text-xs font-semibold"
              title={heritage.provenanceNote}
              data-testid="hpoz-badge-inside"
            >
              <Landmark className="w-3.5 h-3.5 text-state-warning shrink-0" />
              <span>HPOZ: {heritage.zoneName} ({heritage.grade})</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.VERIFIED}
                source="CoCT HPOZ Register"
                size="sm"
              />
            </div>
          ) : heritage?.verdict === 'WITHIN_50M_BUFFER' || heritage?.status === 'buffer_50m' ? (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-primary-500/30 bg-primary-500/10 text-primary-800 dark:text-primary-200 text-xs font-semibold"
              title="Within 50m advisory buffer of proclaimed HPOZ"
              data-testid="hpoz-badge-buffer"
            >
              <Landmark className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0" />
              <span>Near HPOZ (50m Buffer)</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.COMPUTED}
                source="CoCT HPOZ Register (50m Buffer)"
                size="sm"
              />
            </div>
          ) : heritage?.verdict === 'OUTSIDE_MAPPED_EXTENT' || heritage?.status === 'clear' ? (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-border-default bg-muted text-fg-secondary text-xs font-semibold"
              title="Outside mapped HPOZ extent. Note: Section 34 NHRA 60-year structure demolition protection applies province-wide."
              data-testid="hpoz-badge-outside"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-fg-secondary shrink-0" />
              <span>Outside Mapped HPOZ</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.VERIFIED}
                source="CoCT HPOZ Register"
                size="sm"
              />
            </div>
          ) : (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-border-default bg-muted text-fg-secondary text-xs"
              data-testid="hpoz-badge-unavailable"
            >
              <Landmark className="w-3.5 h-3.5 shrink-0" />
              <span>Heritage Unavailable</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.UNAVAILABLE}
                size="sm"
              />
            </div>
          )}
        </div>
      </div>

      {/* Section 34 NHRA Structure Age & Heritage Screener */}
      <div className="p-3 rounded-lg border border-border-default bg-muted/40 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
            <span className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              NHRA Section 34 Structure Screener
            </span>
          </div>
          <span className="text-[10px] text-fg-secondary font-mono">
            Act 25 of 1999 (60-Year Rule)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label
            htmlFor="heritage-construction-year-input"
            className="text-xs text-fg-secondary font-medium"
          >
            Construction Year:
          </label>
          <div className="flex items-center gap-2">
            <input
              id="heritage-construction-year-input"
              type="number"
              min="1652"
              max={new Date().getFullYear()}
              placeholder="e.g. 1952"
              value={yearInputStr}
              onChange={(e) => handleInputChange(e.target.value)}
              onBlur={handleInputBlur}
              className="w-28 px-2.5 py-1 text-xs font-mono rounded border border-border-control bg-elevated text-fg-primary focus:outline-none focus:ring-1 focus:ring-primary-500"
            />
            {effectiveYear && effectiveYear <= new Date().getFullYear() && (
              <span className="text-xs text-fg-secondary font-mono">
                ({new Date().getFullYear() - effectiveYear} yrs old)
              </span>
            )}
          </div>
        </div>

        {/* Section 34 Advisory Notice */}
        {heritage?.section34 && (
          <div
            className={`p-2.5 rounded-md text-xs leading-relaxed ${
              heritage.section34.section34Triggered
                ? 'bg-state-warning/10 border border-state-warning/30 text-state-warning'
                : heritage.section34.source === 'user-entered'
                ? 'bg-muted/50 border border-border-default text-fg-secondary'
                : 'bg-primary-500/10 border border-primary-500/20 text-primary-900 dark:text-primary-200'
            }`}
          >
            <div className="flex items-start gap-2">
              {heritage.section34.section34Triggered ? (
                <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-primary-500 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <p className="font-semibold text-[11px]">
                  {heritage.section34.section34Triggered
                    ? 'Section 34 Review Prompt: HWC Demolition / Alteration Permit Required'
                    : heritage.section34.source === 'user-entered'
                    ? 'Section 34 Review Prompt: Structure Under 60 Years Old'
                    : 'Section 34 General Structure Protection (Age Unverified)'}
                </p>
                <p className="text-[11px] opacity-90">{heritage.section34.advisoryNotice}</p>
                {heritage.section34.source === 'user-entered' && (
                  <span className="inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-fg-secondary mt-1">
                    Source: User-Entered
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Zone B: Adaptive Feasibility */}
      {isResidential && devRights.secondaryDwelling && (
        <div className="space-y-3">
          {/* Secondary Dwelling Feasibility Banner */}
          {devRights.secondaryDwelling.permitted ? (
            <div className="flex items-center gap-2 rounded-lg border border-state-success/30 bg-state-success/10 px-3 py-2 text-state-success">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-state-success" />
              <div className="text-xs font-semibold">
                <span className="font-bold">
                  Second Dwelling: Permitted ({devRights.secondaryDwelling.status === 'additional_use' ? 'Additional Use' : 'Primary Right'})
                </span>{' '}
                ({devRights.secondaryDwelling.policyReference})
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-state-warning/30 bg-state-warning/10 px-3 py-2 text-state-warning">
              <AlertTriangle className="w-4 h-4 shrink-0 text-state-warning" />
              <div className="text-xs font-semibold">
                <span className="font-bold">Second Dwelling: Consent Required</span> ({devRights.secondaryDwelling.policyReference})
              </div>
            </div>
          )}

          {/* Key Metric Chips Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1">
                <Maximize2 className="w-3 h-3 text-primary-500" />
                Max Floor Space
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.secondaryDwelling.maxFootprintSqm !== null
                  ? `${devRights.secondaryDwelling.maxFootprintSqm} m²`
                  : '≤ Main dwelling'}
              </p>
              <span className="text-[10px] text-fg-secondary">DMS Item 53(a)</span>
            </div>

            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1">
                <Ruler className="w-3 h-3 text-primary-500" />
                Max Height
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.secondaryDwelling.maxHeightRoofM.toFixed(1)}m
              </p>
              <span className="text-[10px] text-fg-secondary">
                Free-standing (Item 53(b))
              </span>
            </div>

            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1">
                <Car className="w-3 h-3 text-primary-500" />
                Parking Bays
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.parkingStandard.secondaryDwellingBays} bay(s)
              </p>
              <span className="text-[10px] text-fg-secondary">
                {devRights.parkingStandard.totalBaysRequired} total ({devRights.parkingStandard.zone})
              </span>
            </div>

            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1">
                <Building2 className="w-3 h-3 text-primary-500" />
                Site Coverage
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.coveragePct !== null ? `${devRights.coveragePct}%` : 'No statutory cap'}
              </p>
              <span className="text-[10px] text-fg-secondary">
                {devRights.maxCoverageSqm !== null
                  ? `Max ${devRights.maxCoverageSqm.toLocaleString()} m²`
                  : 'DMS Item 22 (setbacks apply)'}
              </span>
            </div>
          </div>

          {/* 2019 Third Dwelling & 2025 SSRU Densification Summary */}
          {(devRights.thirdDwelling || devRights.ssruRights) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {devRights.thirdDwelling && (
                <div className="p-2.5 rounded-lg border border-border-default bg-muted/40 text-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block">
                    Third Dwelling (2019)
                  </span>
                  <p className="font-semibold text-fg-primary mt-0.5">
                    {devRights.thirdDwelling.permitted ? 'Additional Use Right' : 'Consent / N/A'}
                  </p>
                  <span className="text-[10px] text-fg-secondary">
                    {devRights.thirdDwelling.policyReference}
                  </span>
                </div>
              )}
              {devRights.ssruRights && (
                <div className="p-2.5 rounded-lg border border-border-default bg-muted/40 text-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block">
                    SSRU Micro-Development (2025)
                  </span>
                  <p className="font-semibold text-fg-primary mt-0.5">
                    Up to {devRights.ssruRights.maxUnitsIndicative} units (DC exemption eligible)
                  </p>
                  <span className="text-[10px] text-fg-secondary">
                    {devRights.ssruRights.policyReference}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Statutory Conditions (Collapsible with 44px min touch target) */}
          {devRights.secondaryDwelling.conditions.length > 0 && (
            <div className="pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowConditions(!showConditions)}
                className="w-full min-h-[44px] justify-between text-xs text-fg-secondary hover:text-fg-primary hover:bg-muted px-3 cursor-pointer"
                aria-expanded={showConditions}
                aria-controls="statutory-conditions-list"
              >
                <span className="font-semibold flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-primary-500" />
                  Statutory Conditions ({devRights.secondaryDwelling.conditions.length})
                </span>
                {showConditions ? (
                  <ChevronUp className="w-4 h-4 text-fg-secondary" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-fg-secondary" />
                )}
              </Button>
              {showConditions && (
                <ul
                  id="statutory-conditions-list"
                  className="mt-2 space-y-1.5 text-xs text-fg-secondary pl-4 list-disc bg-muted/60 p-3 rounded-lg border border-border-default"
                >
                  {devRights.secondaryDwelling.conditions.map((condition, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {condition}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Commercial / Mixed-Use Bulk Rights */}
      {isCommercialOrMixed && devRights.commercialBulk && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
                Max GFA Bulk
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.commercialBulk.maxPermissibleGfaSqm.toLocaleString()} m²
              </p>
              <span className="text-[10px] text-fg-secondary">Floor space limit</span>
            </div>

            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
                Floor Factor
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                FAR {devRights.commercialBulk.floorFactor.toFixed(1)}
              </p>
              <span className="text-[10px] text-fg-secondary">Bulk multiplier</span>
            </div>

            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
                Height Limit
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.commercialBulk.maxHeightM}m
              </p>
              <span className="text-[10px] text-fg-secondary">To top of roof</span>
            </div>

            <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
                Coverage
              </span>
              <p className="text-sm font-bold text-fg-primary mt-0.5">
                {devRights.coveragePct !== null ? `${devRights.coveragePct}%` : 'No statutory cap'}
              </p>
              <span className="text-[10px] text-fg-secondary">
                {devRights.maxCoverageSqm !== null
                  ? `Max ${devRights.maxCoverageSqm.toLocaleString()} m²`
                  : 'DMS Item 22 (setbacks apply)'}
              </span>
            </div>
          </div>

          {/* Primary Permitted Uses */}
          {devRights.commercialBulk.primaryUses.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
                Primary Permitted Uses (DMS 2015)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {devRights.commercialBulk.primaryUses.map((use, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-muted/70 text-fg-primary border border-border-default"
                  >
                    {use}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Fallback for General / Other Zones */}
      {!isResidential && !isCommercialOrMixed && (
        <div className="grid grid-cols-2 gap-2">
          <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
              Coverage Ceiling
            </span>
            <p className="text-sm font-bold text-fg-primary mt-0.5">
              {devRights.coveragePct !== null ? `${devRights.coveragePct}%` : 'No statutory cap'}
            </p>
            <span className="text-[10px] text-fg-secondary">
              {devRights.maxCoverageSqm !== null
                ? `Max ${devRights.maxCoverageSqm.toLocaleString()} m²`
                : 'DMS Item 22 (setbacks apply)'}
            </span>
          </div>

          <div className="p-2.5 rounded-lg border border-border-default bg-muted/50">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
              Max GFA
            </span>
            <p className="text-sm font-bold text-fg-primary mt-0.5">
              {devRights.maxGfaSqm.toLocaleString()} m²
            </p>
            <span className="text-[10px] text-fg-secondary">Total floor area</span>
          </div>
        </div>
      )}

      {/* Zone C: Setbacks Breakdown */}
      <div className="pt-2 border-t border-border-default">
        <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block mb-2">
          Statutory Boundary Setbacks
        </span>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="p-2 rounded-lg bg-muted/40 border border-border-default">
            <span className="text-[10px] text-fg-secondary block">Street Setback</span>
            <span className="text-xs font-bold font-mono text-fg-primary">
              {devRights.setbacks.streetSetbackM.toFixed(1)}m
            </span>
          </div>
          <div className="p-2 rounded-lg bg-muted/40 border border-border-default">
            <span className="text-[10px] text-fg-secondary block">Common Boundary</span>
            <span className="text-xs font-bold font-mono text-fg-primary">
              {devRights.setbacks.commonSetbackM.toFixed(1)}m
            </span>
          </div>
          <div className="p-2 rounded-lg bg-muted/40 border border-border-default">
            <span className="text-[10px] text-fg-secondary block">Rear Boundary</span>
            <span className="text-xs font-bold font-mono text-fg-primary">
              {devRights.setbacks.rearSetbackM.toFixed(1)}m
            </span>
          </div>
        </div>
      </div>

      {/* Statutory Advisory Disclaimer */}
      <p className="text-[10px] text-fg-secondary italic pt-1">
        Advisory guidance based on City of Cape Town DMS 2015. Subject to formal zoning certificate and council plan approval.
      </p>
    </section>
  );
};
