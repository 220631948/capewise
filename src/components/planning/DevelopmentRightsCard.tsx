/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentRightsCard.tsx
 * PURPOSE:
 *   Interactive statutory development rights and HPOZ clearance card for
 *   Cape Town parcels. Evaluates zoning envelope, secondary dwelling rights
 *   (MPBL §35), commercial bulk (FAR/height), and building line setbacks
 *   under the City of Cape Town Development Management Scheme (DMS 2015).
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
 *   - Secondary dwelling is an automatic primary right for SR1 and SR2 under MPBL §35.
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
    const raw =
      (feature as any).yearBuilt ??
      (feature.properties as any)?.yearBuilt ??
      (feature.properties as any)?.constructionYear ??
      featAny.yearBuilt ??
      featAny.constructionYear;
    const num =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : null;
    return typeof num === 'number' && Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }, [feature, feature.properties, featAny.yearBuilt, featAny.constructionYear]);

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
      className={`rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900/60 p-4 shadow-sm space-y-4 ${className}`}
    >
      {/* Zone A: Header (Zoning + Category + HPOZ Status) */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-surface-200 dark:border-surface-800">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400" />
            <h4 className="text-sm font-bold text-surface-900 dark:text-surface-100">
              Statutory Development Rights (DMS 2015)
            </h4>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className="font-mono text-xs font-bold text-primary-700 dark:text-primary-300 bg-primary-500/10 px-2 py-0.5 rounded border border-primary-500/20">
              {devRights.zoningCode}
            </span>
            <span className="text-xs text-surface-600 dark:text-surface-400">
              {devRights.zoningCategory}
            </span>
            <span className="text-xs text-surface-400 dark:text-surface-500">•</span>
            <span className="text-xs font-mono text-surface-600 dark:text-surface-400">
              {devRights.erfAreaSqm.toLocaleString()} m²
            </span>
          </div>
        </div>

        {/* HPOZ Clearance Chip - Canonical Tri-State Verdict Model (QDR-083) */}
        <div className="flex items-center gap-1.5">
          {heritage?.verdict === 'INSIDE_MAPPED_HPOZ' || heritage?.status === 'inside' ? (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs font-semibold"
              title={heritage.provenanceNote}
              data-testid="hpoz-badge-inside"
            >
              <Landmark className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>HPOZ: {heritage.zoneName} ({heritage.grade})</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.VERIFIED}
                source="CoCT HPOZ Register"
                size="sm"
              />
            </div>
          ) : heritage?.verdict === 'WITHIN_50M_BUFFER' || heritage?.status === 'buffer_50m' ? (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-800 dark:text-blue-200 text-xs font-semibold"
              title="Within 50m advisory buffer of proclaimed HPOZ"
              data-testid="hpoz-badge-buffer"
            >
              <Landmark className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Near HPOZ (50m Buffer)</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.COMPUTED}
                source="CoCT HPOZ Register (50m Buffer)"
                size="sm"
              />
            </div>
          ) : heritage?.verdict === 'OUTSIDE_MAPPED_EXTENT' || heritage?.status === 'clear' ? (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-surface-300 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 text-xs font-semibold"
              title="Outside mapped HPOZ extent. Note: Section 34 NHRA 60-year structure demolition protection applies province-wide."
              data-testid="hpoz-badge-outside"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-surface-500 dark:text-surface-400 shrink-0" />
              <span>Outside Mapped HPOZ</span>
              <ConfidenceBadge
                tier={DataConfidenceTier.VERIFIED}
                source="CoCT HPOZ Register"
                size="sm"
              />
            </div>
          ) : (
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-surface-300 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400 text-xs"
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
      <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/40 dark:bg-surface-800/30 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
            <span className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
              NHRA Section 34 Structure Screener
            </span>
          </div>
          <span className="text-[10px] text-surface-500 font-mono">
            Act 25 of 1999 (60-Year Rule)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label
            htmlFor="heritage-construction-year-input"
            className="text-xs text-surface-700 dark:text-surface-300 font-medium"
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
              className="w-28 px-2.5 py-1 text-xs font-mono rounded border border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-primary-500"
            />
            {effectiveYear && effectiveYear <= new Date().getFullYear() && (
              <span className="text-xs text-surface-500 font-mono">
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
                ? 'bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200'
                : heritage.section34.source === 'user-entered'
                ? 'bg-surface-200/50 dark:bg-surface-800/50 border border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-300'
                : 'bg-blue-500/10 border border-blue-500/20 text-blue-900 dark:text-blue-200'
            }`}
          >
            <div className="flex items-start gap-2">
              {heritage.section34.section34Triggered ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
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
                  <span className="inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-300 mt-1">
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
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs font-semibold">
                <span className="font-bold">Second Dwelling: Permitted</span> (MPBL §35 Primary Right)
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="text-xs font-semibold">
                <span className="font-bold">Second Dwelling: Consent Required</span> (Zoning Scheme Consent)
              </div>
            </div>
          )}

          {/* Key Metric Chips Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
                <Maximize2 className="w-3 h-3 text-primary-500" />
                Max Footprint
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.secondaryDwelling.maxFootprintSqm} m²
              </p>
              <span className="text-[10px] text-surface-400">Statutory 120m² Cap</span>
            </div>

            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
                <Ruler className="w-3 h-3 text-primary-500" />
                Max Height
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.secondaryDwelling.maxHeightRoofM}m
              </p>
              <span className="text-[10px] text-surface-400">
                Wall plate: {devRights.secondaryDwelling.maxHeightWallPlateM}m
              </span>
            </div>

            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
                <Car className="w-3 h-3 text-primary-500" />
                Parking Bays
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.parkingStandard.secondaryDwellingBays} bay(s)
              </p>
              <span className="text-[10px] text-surface-400">
                Zone: {devRights.parkingStandard.zone}
              </span>
            </div>

            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
                <Building2 className="w-3 h-3 text-primary-500" />
                Site Coverage
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.coveragePct}%
              </p>
              <span className="text-[10px] text-surface-400">
                Max {devRights.maxCoverageSqm.toLocaleString()} m²
              </span>
            </div>
          </div>

          {/* Statutory Conditions (Collapsible with 44px min touch target) */}
          {devRights.secondaryDwelling.conditions.length > 0 && (
            <div className="pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowConditions(!showConditions)}
                className="w-full min-h-[44px] justify-between text-xs text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-100 dark:hover:bg-surface-800 px-3 cursor-pointer"
                aria-expanded={showConditions}
                aria-controls="statutory-conditions-list"
              >
                <span className="font-semibold flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-primary-500" />
                  Statutory Conditions ({devRights.secondaryDwelling.conditions.length})
                </span>
                {showConditions ? (
                  <ChevronUp className="w-4 h-4 text-surface-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-surface-400" />
                )}
              </Button>
              {showConditions && (
                <ul
                  id="statutory-conditions-list"
                  className="mt-2 space-y-1.5 text-xs text-surface-600 dark:text-surface-400 pl-4 list-disc bg-surface-100/60 dark:bg-surface-800/50 p-3 rounded-lg border border-surface-200 dark:border-surface-800"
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
            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                Max GFA Bulk
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.commercialBulk.maxPermissibleGfaSqm.toLocaleString()} m²
              </p>
              <span className="text-[10px] text-surface-400">Floor space limit</span>
            </div>

            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                Floor Factor
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                FAR {devRights.commercialBulk.floorFactor.toFixed(1)}
              </p>
              <span className="text-[10px] text-surface-400">Bulk multiplier</span>
            </div>

            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                Height Limit
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.commercialBulk.maxHeightM}m
              </p>
              <span className="text-[10px] text-surface-400">To top of roof</span>
            </div>

            <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                Coverage
              </span>
              <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                {devRights.coveragePct}%
              </p>
              <span className="text-[10px] text-surface-400">
                Max {devRights.maxCoverageSqm.toLocaleString()} m²
              </span>
            </div>
          </div>

          {/* Primary Permitted Uses */}
          {devRights.commercialBulk.primaryUses.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                Primary Permitted Uses (DMS 2015)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {devRights.commercialBulk.primaryUses.map((use, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-surface-200/70 dark:bg-surface-800 text-surface-800 dark:text-surface-200 border border-surface-300 dark:border-surface-700"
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
          <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
              Coverage Ceiling
            </span>
            <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
              {devRights.coveragePct}%
            </p>
            <span className="text-[10px] text-surface-400">
              Max {devRights.maxCoverageSqm.toLocaleString()} m²
            </span>
          </div>

          <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
              Max GFA
            </span>
            <p className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-0.5">
              {devRights.maxGfaSqm.toLocaleString()} m²
            </p>
            <span className="text-[10px] text-surface-400">Total floor area</span>
          </div>
        </div>
      )}

      {/* Zone C: Setbacks Breakdown */}
      <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 block mb-2">
          Statutory Boundary Setbacks
        </span>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="p-2 rounded-lg bg-surface-100/40 dark:bg-surface-800/30 border border-surface-200 dark:border-surface-800">
            <span className="text-[10px] text-surface-500 block">Street Setback</span>
            <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100">
              {devRights.setbacks.streetSetbackM.toFixed(1)}m
            </span>
          </div>
          <div className="p-2 rounded-lg bg-surface-100/40 dark:bg-surface-800/30 border border-surface-200 dark:border-surface-800">
            <span className="text-[10px] text-surface-500 block">Common Boundary</span>
            <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100">
              {devRights.setbacks.commonSetbackM.toFixed(1)}m
            </span>
          </div>
          <div className="p-2 rounded-lg bg-surface-100/40 dark:bg-surface-800/30 border border-surface-200 dark:border-surface-800">
            <span className="text-[10px] text-surface-500 block">Rear Boundary</span>
            <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100">
              {devRights.setbacks.rearSetbackM.toFixed(1)}m
            </span>
          </div>
        </div>
      </div>

      {/* Statutory Advisory Disclaimer */}
      <p className="text-[10px] text-surface-500 italic pt-1">
        Advisory guidance based on City of Cape Town DMS 2015. Subject to formal zoning certificate and council plan approval.
      </p>
    </section>
  );
};
