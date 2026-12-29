/** * ============================================================
 * FILE: src/components/map/drawer/SectionalUnitsTab.tsx
 * PURPOSE:
 *   RightDetailDrawer 'Scheme Units' tab — full live Strata Due-Diligence
 *   Workbench for registered sectional title schemes, with a free/Pro
 *   entitlement split:
 *     * FREE (standard_user without Pro entitlement, or HTTP 402 from
 *       /api/schemes/:schemeId/units): exact unit count + blurred teaser +
 *       'Upgrade to Pro to view roster' CTA. No PQ, valuation or door
 *       numbers are exposed.
 *     * Pro/Team: live PQ sum & integrity status badge (BALANCED,
 *       PQ_ROUNDING_DISCREPANCY, PQ_SUM_INTEGRITY_VIOLATION), searchable
 *       unit roster, Body Corporate levy & CSOS 10-year reserve calculator
 *       combined with canonical coctFY2025() municipal rates, per-EUA
 *       statutoryOrigin audit badges + STSMA_EUA_DISCLAIMER, admin CSV/JSON
 *       Scheme Ingest modal trigger, and Strata Buyer Pack PDF export.
 *
 * RESPONSIBILITIES:
 *   - Read live sectional scheme data from feature.sectionalScheme
 *   - Resolve tier via useAuth() role + useEntitlement() + server 402 gate
 *   - Replace hardcoded 100.00% Total PQ with live pqSum & semantic status badge
 *   - Model Body Corporate admin levy, STSMA Reg 2 CSOS 10-year reserve, and
 *     optional special levy alongside coctFY2025() municipal rates
 *   - Render per-EUA statutoryOrigin audit badges and STSMA_EUA_DISCLAIMER
 *   - Provide admin Scheme Ingest modal trigger (tenant_admin / super_admin)
 *   - Export print-ready Strata Buyer Pack PDF via buildPropertyReportPdfBytes
 *   - Reset all local tab state when feature.id changes
 *   - Listen for 'capewise:unit-selected' map marker selection events
 *   - WCAG AA: keyboard-navigable controls, >=44px targets, focus-ring,
 *     semantic surface-* / primary-* / state-* tokens only
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded tab component consumed by RightDetailDrawer via
 *   DrawerTabComponentProps. Browser-safe: imports pure math from
 *   sectionalTitleMath.ts and dynamically imports PDF builder on demand.
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button, @/lib/utils (cn)
 *   - @/types/domain (ParcelRecord), ./types (DrawerTabComponentProps)
 *   - @/types/sectionalTitle
 *   - @/contexts/AuthContext (useOptionalAuth), @/hooks/useEntitlement
 *   - @/services/property/sectionalTitleMath
 *   - @/utils/formatters (formatZar), @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature)
 *   Output: Roster / unit detail workbench, levy estimates, ingest modal, PDF download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Upgraded to full live Strata Due-Diligence Workbench:
 *     live pqSum & integrity badge, Body Corporate levy & CSOS 10-year reserve
 *     calculator, per-EUA statutoryOrigin audit badges & STSMA_EUA_DISCLAIMER,
 *     admin Scheme Ingest modal, and Strata Buyer Pack PDF export.
 *   - 2026-12-25: Reset selectedUnitId and searchQuery whenever feature.id changes.
 *   - 2026-11-30: Created SectionalUnitsTab with free/Pro split and unit detail view.
 * ============================================================
 */

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  ChevronRight,
  Download,
  Search,
  ShieldCheck,
  Upload,
  UserCircle2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { ParcelRecord } from '@/types/domain';
import type {
  EuaStatutoryOrigin,
  PqIntegrityStatus,
  StrataBudgetInputs,
} from '@/types/sectionalTitle';
import type { DrawerTabComponentProps } from './types';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useEntitlement } from '@/hooks/useEntitlement';
import {
  STSMA_EUA_DISCLAIMER,
  STRATA_BUDGET_ADVISORY_LABEL,
  calculateUnitHoldingCosts,
  computePqIntegrity,
} from '@/services/property/sectionalTitleMath';
import { formatZar } from '@/utils/formatters';
import { downloadBlob } from '@/utils/blobDownload';

const SchemeIngestModal = lazy(() =>
  import('./SchemeIngestModal').then((m) => ({ default: m.SchemeIngestModal })),
);

export interface SectionalScheme {
  id: string;
  schemeNumber: string;
  name: string;
  parentErfId: string;
  totalSections: number;
  totalFloorAreaSqm: number;
  registrationDate: string;
  status: string;
  provenance?: string;
  pqSum?: number;
  pqIntegrityStatus?: PqIntegrityStatus;
  euaDisclaimer?: string;
  unitsGatedByServer?: boolean;
  unitsLoading?: boolean;
  sections: SectionalUnit[];
}

export interface SectionalUnit {
  id: string;
  schemeId: string;
  sectionNumber: number;
  doorNumber: string | null;
  floorAreaM2: number;
  participationQuota: number; // stored as fraction, e.g. 0.0238 = 2.38%
  floorLevel: string | null;
  useType: string;
  valuationZar: number | null;
  municipalValuationZar?: number | null;
  exclusiveUseAreas: ExclusiveUseArea[];
}

export interface ExclusiveUseArea {
  id: string;
  euaType: string;
  euaIdentifier: string;
  floorAreaM2: number | null;
  statutoryOrigin?: EuaStatutoryOrigin;
}

export interface SectionalUnitsTier {
  kind: 'free' | 'pro';
  role: string;
  isProEntitled: boolean;
}

const ENTITLEMENT_FEATURE_KEY = 'sectional-units';

/** Resolve the sectional-units tier from role + Pro entitlement + server 402 gate. */
function deriveTier(
  role: string | null | undefined,
  isProEntitled: boolean,
  unitsGatedByServer?: boolean,
): SectionalUnitsTier {
  const normalizedRole = role || 'standard_user';
  if (unitsGatedByServer) {
    return { kind: 'free', role: normalizedRole, isProEntitled: false };
  }
  const isPro = normalizedRole !== 'standard_user' || isProEntitled;
  return { kind: isPro ? 'pro' : 'free', role: normalizedRole, isProEntitled };
}

function getSectionalScheme(feature: ParcelRecord): SectionalScheme | undefined {
  const feat = feature as unknown as Record<string, unknown>;
  const raw =
    feat.sectionalScheme ??
    (feat.properties as Record<string, unknown> | undefined)?.sectionalScheme;
  if (!raw || typeof raw !== 'object') return undefined;
  return raw as SectionalScheme;
}

function parentValuationZar(feature: ParcelRecord): number | null {
  const raw =
    feature.lastValuation ??
    (feature as unknown as Record<string, unknown>).valuationZar ??
    (feature as unknown as Record<string, unknown>).marketValuation ??
    null;
  const val = Number(raw);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function formatAreaM2(value: number): string {
  return `${Number(value).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m²`;
}

function formatPqPercent(participationQuota: number): string {
  return `${(Number(participationQuota) * 100).toFixed(2)}%`;
}

function pqStatusToneClasses(status: PqIntegrityStatus): string {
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

function pqStatusLabel(status: PqIntegrityStatus): string {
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

function isUnrecordedEua(eua: ExclusiveUseArea): boolean {
  return eua.statutoryOrigin === 'BODY_CORPORATE_RULE_UNRECORDED';
}

function parseBudgetNumber(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

interface SectionalUnitsTabProps extends DrawerTabComponentProps {
  className?: string;
}

export const SectionalUnitsTab: React.FC<SectionalUnitsTabProps> = ({
  feature,
  className,
}) => {
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [annualAdminBudgetInput, setAnnualAdminBudgetInput] = useState('');
  const [annualReserveTargetInput, setAnnualReserveTargetInput] = useState('');
  const [specialLevyInput, setSpecialLevyInput] = useState('');
  const [ingestModalOpen, setIngestModalOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);

  // Per-parcel reset convention: drawer tabs remain mounted across parcel
  // switches (RightDetailDrawerContent has no feature.id key), so all local
  // tab state must reset explicitly in a useEffect keyed on feature.id.
  useEffect(() => {
    setSelectedUnitId(null);
    setSearchQuery('');
    setAnnualAdminBudgetInput('');
    setAnnualReserveTargetInput('');
    setSpecialLevyInput('');
    setIngestModalOpen(false);
    setPdfExportError(null);
  }, [feature.id]);

  // Map integration: SectionalUnitsLayer dispatches 'capewise:unit-selected'
  // on marker click. Mirror the selected unit so the map click opens this
  // unit's detail card (replacing the roster).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ unit?: { id?: string } }>).detail;
      const unitId = detail?.unit?.id;
      if (unitId) setSelectedUnitId(unitId);
    };
    window.addEventListener('capewise:unit-selected', handler);
    return () => window.removeEventListener('capewise:unit-selected', handler);
  }, []);

  // No AuthProvider (e.g. standalone render): fail-closed to standard_user.
  const auth = useOptionalAuth();
  const role = auth?.role || 'standard_user';
  const isAdmin = role === 'tenant_admin' || role === 'super_admin';
  const sg26 =
    (feature as unknown as Record<string, unknown>).sg26Code ||
    (feature as unknown as Record<string, unknown>).erfNumber;
  const entitlement = useEntitlement({
    sg26: String(sg26 ?? ''),
    featureKey: ENTITLEMENT_FEATURE_KEY,
  });
  const isProEntitled = auth ? entitlement.isEntitled : false;

  const scheme = useMemo(() => getSectionalScheme(feature), [feature]);
  const tier = useMemo(
    () => deriveTier(role, isProEntitled, scheme?.unitsGatedByServer),
    [role, isProEntitled, scheme?.unitsGatedByServer],
  );
  const parentVal = useMemo(() => parentValuationZar(feature), [feature]);
  const ratesUnavailable = parentVal == null || parentVal <= 0;

  const sections = useMemo(() => scheme?.sections ?? [], [scheme]);

  // Live PQ sum and integrity status (replaces hardcoded 100.00%)
  const pqSummary = useMemo(() => {
    if (
      typeof scheme?.pqSum === 'number' &&
      Number.isFinite(scheme.pqSum) &&
      scheme.pqIntegrityStatus
    ) {
      return {
        pqSum: scheme.pqSum,
        pqIntegrityStatus: scheme.pqIntegrityStatus,
      };
    }
    if (sections.length > 0) {
      return computePqIntegrity(sections);
    }
    return null;
  }, [scheme?.pqSum, scheme?.pqIntegrityStatus, sections]);

  const budgetInputs = useMemo<StrataBudgetInputs>(
    () => ({
      annualAdminBudgetZar: parseBudgetNumber(annualAdminBudgetInput),
      annualReserveTargetZar: parseBudgetNumber(annualReserveTargetInput),
      specialLevyTotalZar: parseBudgetNumber(specialLevyInput),
      specialLevyMonths: 12,
    }),
    [annualAdminBudgetInput, annualReserveTargetInput, specialLevyInput],
  );

  const hasBudgetModeled =
    budgetInputs.annualAdminBudgetZar > 0 ||
    budgetInputs.annualReserveTargetZar > 0 ||
    (budgetInputs.specialLevyTotalZar ?? 0) > 0;

  const euaDisclaimer = scheme?.euaDisclaimer || STSMA_EUA_DISCLAIMER;

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter(
      (s) =>
        String(s.sectionNumber).includes(q) ||
        (s.doorNumber ?? '').toLowerCase().includes(q) ||
        s.useType.toLowerCase().includes(q) ||
        s.exclusiveUseAreas.some((e) => e.euaIdentifier.toLowerCase().includes(q)),
    );
  }, [sections, searchQuery]);

  const handleExportStrataBuyerPack = useCallback(
    async (targetUnitId?: string | null) => {
      if (!scheme) return;
      setIsExportingPdf(true);
      setPdfExportError(null);
      try {
        const featAny = feature as unknown as Record<string, unknown>;
        const center = feature.center as { lng?: number; lat?: number } | undefined;
        const lng = Number(center?.lng ?? featAny.centroidLng ?? 18.4241);
        const lat = Number(center?.lat ?? featAny.centroidLat ?? -33.9249);
        const safeLngLat: [number, number] =
          Number.isFinite(lng) && Number.isFinite(lat) && !(lng === 0 && lat === 0)
            ? [lng, lat]
            : [18.4241, -33.9249];

        const { buildPropertyReportPdfBytes } = await import(
          '@/components/report/PropertyPDFReport'
        );
        const pdfBytes = await buildPropertyReportPdfBytes({
          properties: {
            ...(feature as unknown as Record<string, unknown>),
            sectionalScheme: {
              ...scheme,
              pqSum: pqSummary?.pqSum,
              pqIntegrityStatus: pqSummary?.pqIntegrityStatus,
              euaDisclaimer,
            },
          },
          lngLat: safeLngLat,
          strataUnitId: targetUnitId ?? selectedUnitId,
          strataBudgetInputs: hasBudgetModeled ? budgetInputs : null,
        });

        const unitObj = targetUnitId
          ? sections.find((u) => u.id === targetUnitId)
          : selectedUnitId
            ? sections.find((u) => u.id === selectedUnitId)
            : null;
        const safeSchemeSlug = scheme.schemeNumber.replace(/[^A-Za-z0-9]+/g, '_');
        const unitSuffix = unitObj ? `_Sec${unitObj.sectionNumber}` : '';
        const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
        downloadBlob(blob, `Strata_Buyer_Pack_${safeSchemeSlug}${unitSuffix}.pdf`);
      } catch (err) {
        setPdfExportError(
          err instanceof Error ? err.message : 'Unable to generate Strata Buyer Pack PDF.',
        );
      } finally {
        setIsExportingPdf(false);
      }
    },
    [scheme, feature, pqSummary, euaDisclaimer, selectedUnitId, hasBudgetModeled, budgetInputs, sections],
  );

  const schemeHeader = useMemo(() => {
    if (!scheme) return null;
    const formattedPqSum =
      tier.kind === 'pro' && pqSummary
        ? `${(pqSummary.pqSum * 100).toFixed(2)}%`
        : '—';

    return (
      <section className="mb-4">
        <div className="bg-elevated/90 backdrop-blur-sm border border-border-default/80 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-fg-primary">
                {scheme.name}
              </h2>
              <p className="text-[11px] font-mono text-fg-secondary uppercase tracking-wider">
                Scheme {scheme.schemeNumber} • {scheme.status}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-4 text-right sm:text-left">
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Registered
                </span>
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  {new Date(scheme.registrationDate).toLocaleDateString('en-ZA')}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Total sections
                </span>
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  {scheme.totalSections}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Total PQ
                </span>
                <div className="flex items-center gap-1.5">
                  <span
                    data-testid="sectional-total-pq"
                    className="tabular-nums font-mono text-sm font-semibold text-fg-primary"
                  >
                    {formattedPqSum}
                  </span>
                  {tier.kind === 'pro' && pqSummary && (
                    <span
                      data-testid="sectional-pq-status-badge"
                      className={cn(
                        'inline-flex items-center px-1.5 py-0.5 rounded-full border text-[10px] font-mono font-bold',
                        pqStatusToneClasses(pqSummary.pqIntegrityStatus),
                      )}
                    >
                      {pqStatusLabel(pqSummary.pqIntegrityStatus)}
                    </span>
                  )}
                </div>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Floor area
                </span>
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  {formatAreaM2(scheme.totalFloorAreaSqm)}
                </span>
              </div>
            </div>
          </div>

          {tier.kind === 'pro' && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border-default/60">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isExportingPdf}
                onClick={() => void handleExportStrataBuyerPack(selectedUnitId)}
                className="min-h-[44px] text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                {isExportingPdf ? 'Generating PDF…' : 'Export Strata Buyer Pack (PDF)'}
              </Button>
              {isAdmin && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setIngestModalOpen(true)}
                  className="min-h-[44px] text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Upload className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Upload Sectional Plan
                </Button>
              )}
            </div>
          )}

          {pdfExportError && (
            <div
              role="alert"
              className="rounded-lg border border-state-error/30 bg-state-error/10 px-2.5 py-1.5 text-[11px] font-medium text-state-error"
            >
              {pdfExportError}
            </div>
          )}

          {ratesUnavailable && (
            <div className="flex items-center gap-2 px-2 py-1.5 bg-state-warning/10 border border-state-warning/30 rounded-lg text-[11px] font-semibold text-state-warning">
              <span aria-label="Advisory">Rates unavailable (no municipal roll value)</span>
            </div>
          )}
        </div>
      </section>
    );
  }, [
    scheme,
    tier.kind,
    pqSummary,
    isExportingPdf,
    handleExportStrataBuyerPack,
    selectedUnitId,
    isAdmin,
    pdfExportError,
    ratesUnavailable,
  ]);

  const levyModelerPanel = useMemo(() => {
    if (tier.kind !== 'pro') return null;
    return (
      <section
        aria-label="Body Corporate Levy and CSOS 10-Year Reserve Calculator"
        className="rounded-xl border border-border-default/80 bg-elevated/90 p-3.5 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Calculator className="h-4 w-4 text-primary-500" aria-hidden="true" />
            <h3 className="text-xs font-bold text-fg-primary">
              Body Corporate Levy & CSOS 10-Year Reserve Calculator
            </h3>
          </div>
          <span className="text-[10px] font-mono uppercase text-fg-secondary">
            STSMA Reg 2
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <label
              htmlFor="strata-admin-budget"
              className="block text-[10px] font-semibold uppercase tracking-wider text-surface-500 mb-1"
            >
              Annual Admin Budget (ZAR)
            </label>
            <input
              id="strata-admin-budget"
              type="number"
              min="0"
              step="1000"
              inputMode="decimal"
              value={annualAdminBudgetInput}
              onChange={(e) => setAnnualAdminBudgetInput(e.target.value)}
              placeholder="e.g. 1200000"
              className="w-full min-h-[44px] px-2.5 text-xs font-mono bg-muted border border-border-control/80 rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label
              htmlFor="strata-reserve-target"
              className="block text-[10px] font-semibold uppercase tracking-wider text-surface-500 mb-1"
            >
              CSOS 10-Yr Reserve Target / Yr (ZAR)
            </label>
            <input
              id="strata-reserve-target"
              type="number"
              min="0"
              step="1000"
              inputMode="decimal"
              value={annualReserveTargetInput}
              onChange={(e) => setAnnualReserveTargetInput(e.target.value)}
              placeholder="e.g. 300000"
              className="w-full min-h-[44px] px-2.5 text-xs font-mono bg-muted border border-border-control/80 rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label
              htmlFor="strata-special-levy"
              className="block text-[10px] font-semibold uppercase tracking-wider text-surface-500 mb-1"
            >
              Special Levy / 12 Mo (Optional ZAR)
            </label>
            <input
              id="strata-special-levy"
              type="number"
              min="0"
              step="1000"
              inputMode="decimal"
              value={specialLevyInput}
              onChange={(e) => setSpecialLevyInput(e.target.value)}
              placeholder="e.g. 120000"
              className="w-full min-h-[44px] px-2.5 text-xs font-mono bg-muted border border-border-control/80 rounded-lg text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        </div>

        <p className="text-[10px] text-fg-secondary italic">
          {STRATA_BUDGET_ADVISORY_LABEL}
        </p>
      </section>
    );
  }, [
    tier.kind,
    annualAdminBudgetInput,
    annualReserveTargetInput,
    specialLevyInput,
  ]);

  const freeTeaser = useCallback(() => {
    if (!scheme) return null;
    return (
      <section className="rounded-xl border border-border-default/80 bg-elevated/80 p-6 text-center shadow-sm">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-muted/60 mb-3 opacity-50 blur-sm">
          <UserCircle2 className="h-8 w-8 text-surface-400 dark:text-surface-500" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-fg-primary mb-1">
          Sectional scheme roster
        </h3>
        <p className="text-xs text-fg-secondary mb-4 leading-relaxed">
          This erf belongs to a registered sectional scheme with{' '}
          <span className="font-mono tabular-nums text-fg-secondary">
            {scheme.totalSections} unit{scheme.totalSections !== 1 ? 's' : ''}
          </span>{' '}
          registered. Unit roster, participation quotas and valuations are Pro-tier content.
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            window.dispatchEvent(
              new CustomEvent('capewise:open-commercial-checkout', {
                detail: { feature: 'sectional-units', erf: feature.erfNumber },
              }),
            );
          }}
          className="min-h-[44px] w-full min-w-0 text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-surface-50 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <span>Upgrade to Pro to view roster</span>
        </Button>
      </section>
    );
  }, [scheme, feature.erfNumber]);

  const rosterTable = useCallback(() => {
    return (
      <section className="space-y-3">
        {levyModelerPanel}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 text-surface-400 absolute left-2.5 top-3.5" aria-hidden="true" />
            <input
              type="search"
              id="sectional-units-search"
              aria-label="Search units by section, door number, use type or EUA"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search units…"
              className="w-full min-h-[44px] pl-9 pr-3 text-xs bg-muted border border-border-control/80 rounded-lg text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          {filteredSections.length !== sections.length && (
            <span className="text-[11px] font-mono text-fg-secondary tabular-nums">
              {filteredSections.length} of {sections.length} units
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table role="grid" aria-label="Sectional scheme unit roster" className="w-full text-sm border-collapse">
            <thead>
              <tr>
                <th scope="col" className="px-3 text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Section #
                </th>
                <th scope="col" className="px-3 text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Door #
                </th>
                <th scope="col" className="px-3 text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Floor Area m²
                </th>
                <th scope="col" className="px-3 text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  PQ %
                </th>
                <th scope="col" className="px-3 text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Est. Value
                </th>
                {hasBudgetModeled && (
                  <th scope="col" className="px-3 text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                    Monthly Holding
                  </th>
                )}
                <th scope="col" className="px-3 text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  EUAs & Audit
                </th>
                <th scope="col" className="px-3 text-right w-12 text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  &nbsp;
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default/80">
              {filteredSections.map((unit) => {
                const holding = calculateUnitHoldingCosts(unit.participationQuota, budgetInputs, {
                  parentValuationZar: parentVal,
                  explicitUnitValuationZar: unit.municipalValuationZar ?? unit.valuationZar,
                  zoning: feature.zoning ?? 'Single Residential 1',
                });
                const isSelected = selectedUnitId === unit.id;
                return (
                  <tr
                    key={unit.id}
                    aria-selected={isSelected}
                    className={cn(
                      'group text-xs transition-colors focus-within:outline-none focus-within:ring-2 focus-within:ring-focus-ring',
                      isSelected
                        ? 'bg-primary-500/10 border-primary-500/20'
                        : 'hover:bg-muted/60',
                    )}
                  >
                    <td className="p-3 align-middle tabular-nums font-mono font-semibold text-fg-primary border-b border-border-default/60">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`Select section ${unit.sectionNumber}`}
                        onClick={() => setSelectedUnitId(unit.id)}
                        className="min-h-[44px] text-left font-mono font-semibold text-fg-primary hover:text-primary-500 cursor-pointer rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {unit.sectionNumber}
                      </button>
                    </td>
                    <td className="p-3 align-middle tabular-nums font-mono text-fg-secondary border-b border-border-default/60">
                      {unit.doorNumber ?? '—'}
                    </td>
                    <td className="p-3 align-middle tabular-nums font-mono text-fg-primary border-b border-border-default/60">
                      {formatAreaM2(unit.floorAreaM2)}
                    </td>
                    <td className="p-3 align-middle text-right tabular-nums font-mono font-semibold text-primary-600 dark:text-primary-400 border-b border-border-default/60">
                      {formatPqPercent(unit.participationQuota)}
                    </td>
                    <td className="p-3 align-middle text-right tabular-nums font-mono text-fg-primary border-b border-border-default/60">
                      {unit.valuationZar != null && Number.isFinite(unit.valuationZar) && unit.valuationZar > 0
                        ? formatZar(unit.valuationZar, { fallback: '—' })
                        : holding.effectiveValuationZar !== null
                          ? `${formatZar(holding.effectiveValuationZar, { fallback: '—' })}*`
                          : '—'}
                    </td>
                    {hasBudgetModeled && (
                      <td className="p-3 align-middle text-right tabular-nums font-mono text-fg-primary border-b border-border-default/60">
                        <span className="font-semibold">
                          {holding.combinedMonthlyHoldingCostZar !== null
                            ? formatZar(holding.combinedMonthlyHoldingCostZar, { fallback: '—' })
                            : `${formatZar(holding.totalMonthlyLevyZar, { fallback: '—' })} (levy)`}
                        </span>
                      </td>
                    )}
                    <td className="p-3 align-middle text-fg-secondary border-b border-border-default/60">
                      {unit.exclusiveUseAreas.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {unit.exclusiveUseAreas.map((eua) => {
                            const unrecorded = isUnrecordedEua(eua);
                            return (
                              <span
                                key={eua.id}
                                className={cn(
                                  'inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono',
                                  unrecorded
                                    ? 'bg-state-warning/10 border-state-warning/40 text-state-warning font-semibold'
                                    : 'bg-muted border-border-default text-fg-secondary',
                                )}
                                title={
                                  unrecorded
                                    ? 'Allocated under private Body Corporate Conduct Rules (STSMA Section 10) — unrecorded at Deeds Office'
                                    : 'Registered Notarial Deed of Cession'
                                }
                              >
                                {unrecorded ? (
                                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                ) : (
                                  <ShieldCheck className="h-3 w-3 shrink-0 text-state-success" aria-hidden="true" />
                                )}
                                <span>{eua.euaIdentifier}</span>
                                <span className="text-[10px] uppercase">
                                  {unrecorded ? 'Unrecorded Rule' : 'Notarial Deed'}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="italic text-surface-400 dark:text-surface-500">—</span>
                      )}
                    </td>
                    <td className="p-3 align-middle text-right border-b border-border-default/60">
                      <Button
                        type="button"
                        size="icon"
                        aria-label={`View details for section ${unit.sectionNumber}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedUnitId(unit.id);
                        }}
                        className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {filteredSections.length === 0 && (
                <tr>
                  <td
                    colSpan={hasBudgetModeled ? 8 : 7}
                    className="p-4 text-center text-xs text-surface-500 italic"
                  >
                    No units match your search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* STSMA §10 EUA Statutory Disclaimer */}
        <div
          data-testid="stsma-eua-disclaimer"
          className="flex items-start gap-2 rounded-lg border border-state-warning/30 bg-state-warning/10 p-2.5 text-[11px] text-fg-secondary"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-state-warning" aria-hidden="true" />
          <span>{euaDisclaimer}</span>
        </div>

        {ratesUnavailable && (
          <div className="flex items-center gap-2 px-2 py-1.5 bg-state-warning/10 border border-state-warning/30 rounded-lg text-[11px] font-semibold text-state-warning">
            <span aria-label="Advisory">Rates unavailable (no municipal roll value)</span>
          </div>
        )}
      </section>
    );
  }, [
    levyModelerPanel,
    sections,
    filteredSections,
    searchQuery,
    selectedUnitId,
    feature.zoning,
    ratesUnavailable,
    hasBudgetModeled,
    budgetInputs,
    parentVal,
    euaDisclaimer,
  ]);

  const unitDetail = useMemo(() => {
    if (!selectedUnitId) return null;
    const unit = sections.find((s) => s.id === selectedUnitId);
    if (!unit) return null;

    const holding = calculateUnitHoldingCosts(unit.participationQuota, budgetInputs, {
      parentValuationZar: parentVal,
      explicitUnitValuationZar: unit.municipalValuationZar ?? unit.valuationZar,
      zoning: feature.zoning ?? 'Single Residential 1',
    });

    return (
      <section className="rounded-xl border border-border-default/80 bg-elevated/90 p-4 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedUnitId(null)}
            className="min-h-[44px] -ml-1.5 inline-flex items-center justify-center px-2 text-xs font-bold uppercase tracking-wider text-surface-500 hover:text-fg-primary rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Back to roster — sectional units"
          >
            <span className="flex items-center gap-1">
              <ChevronRight className="h-3 w-3 rotate-180" /> Back to roster
            </span>
          </button>
          <h3 className="text-sm font-bold text-fg-primary">
            Section {unit.sectionNumber}
          </h3>
        </div>

        <dl className="space-y-2">
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Door #</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.doorNumber ?? '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Floor area</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {formatAreaM2(unit.floorAreaM2)}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Participation quota</dt>
            <dd className="tabular-nums font-mono font-semibold text-primary-600 dark:text-primary-400">
              {formatPqPercent(unit.participationQuota)}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Use type</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.useType}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Floor level</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.floorLevel ?? '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Est. value</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.valuationZar != null && Number.isFinite(unit.valuationZar) && unit.valuationZar > 0
                ? formatZar(unit.valuationZar, { fallback: '—' })
                : holding.effectiveValuationZar !== null
                  ? `${formatZar(holding.effectiveValuationZar, { fallback: '—' })} (Derived)`
                  : '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">CoCT monthly rates (FY2025)</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {ratesUnavailable && holding.monthlyMunicipalRatesZar === null
                ? 'Rates unavailable (no municipal roll value)'
                : holding.monthlyMunicipalRatesZar !== null && holding.monthlyMunicipalRatesZar > 0
                  ? formatZar(holding.monthlyMunicipalRatesZar, { fallback: '—' })
                  : '—'}
            </dd>
          </div>

          {hasBudgetModeled && (
            <>
              <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
                <dt className="text-surface-500">Monthly Admin Levy (Modeled)</dt>
                <dd className="tabular-nums font-mono text-fg-primary">
                  {formatZar(holding.monthlyAdminLevyZar, { fallback: '—' })}
                </dd>
              </div>
              <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
                <dt className="text-surface-500">CSOS 10-Yr Reserve (STSMA Reg 2)</dt>
                <dd className="tabular-nums font-mono text-fg-primary">
                  {formatZar(holding.monthlyReserveContributionZar, { fallback: '—' })}
                </dd>
              </div>
              {holding.monthlySpecialLevyZar > 0 && (
                <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
                  <dt className="text-surface-500">Special Levy Share (Monthly)</dt>
                  <dd className="tabular-nums font-mono text-fg-primary">
                    {formatZar(holding.monthlySpecialLevyZar, { fallback: '—' })}
                  </dd>
                </div>
              )}
              <div className="flex justify-between text-xs border-b border-border-default/60 pb-1 font-semibold">
                <dt className="text-fg-primary">Combined Monthly Holding Cost</dt>
                <dd className="tabular-nums font-mono text-primary-600 dark:text-primary-400">
                  {holding.combinedMonthlyHoldingCostZar !== null
                    ? formatZar(holding.combinedMonthlyHoldingCostZar, { fallback: '—' })
                    : `${formatZar(holding.totalMonthlyLevyZar, { fallback: '—' })} (levy only)`}
                </dd>
              </div>
            </>
          )}

          <div className="pt-1 space-y-1.5">
            <dt className="text-xs text-surface-500">Exclusive use areas (EUA Audit)</dt>
            <dd className="text-xs text-fg-primary">
              {unit.exclusiveUseAreas.length > 0 ? (
                <ul className="space-y-1.5">
                  {unit.exclusiveUseAreas.map((eua) => {
                    const unrecorded = isUnrecordedEua(eua);
                    return (
                      <li
                        key={eua.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default/60 bg-muted/40 px-2.5 py-1.5"
                      >
                        <span className="font-mono text-xs font-semibold text-fg-primary">
                          {eua.euaIdentifier} ({eua.euaType})
                          {eua.floorAreaM2 !== null ? ` • ${eua.floorAreaM2} m²` : ''}
                        </span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold',
                            unrecorded
                              ? 'bg-state-warning/10 border-state-warning/40 text-state-warning'
                              : 'bg-state-success/10 border-state-success/30 text-state-success',
                          )}
                        >
                          {unrecorded ? (
                            <>
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              BODY_CORPORATE_RULE_UNRECORDED (STSMA Section 10)
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              NOTARIAL_DEED_OF_CESSION
                            </>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <span className="font-mono text-fg-secondary">—</span>
              )}
            </dd>
          </div>
        </dl>

        {hasBudgetModeled && (
          <p className="text-[10px] text-fg-secondary italic">
            {STRATA_BUDGET_ADVISORY_LABEL}
          </p>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            disabled={isExportingPdf}
            onClick={() => void handleExportStrataBuyerPack(unit.id)}
            className="min-h-[44px] w-full text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            {isExportingPdf ? 'Generating Buyer Pack…' : `Export Section ${unit.sectionNumber} Strata Buyer Pack (PDF)`}
          </Button>
        </div>

        <div
          data-testid="stsma-eua-disclaimer"
          className="flex items-start gap-2 rounded-lg border border-state-warning/30 bg-state-warning/10 p-2.5 text-[11px] text-fg-secondary"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-state-warning" aria-hidden="true" />
          <span>{euaDisclaimer}</span>
        </div>
      </section>
    );
  }, [
    selectedUnitId,
    sections,
    budgetInputs,
    parentVal,
    feature.zoning,
    ratesUnavailable,
    hasBudgetModeled,
    isExportingPdf,
    handleExportStrataBuyerPack,
    euaDisclaimer,
  ]);

  const rosterOrDetail = selectedUnitId ? (
    <>
      {levyModelerPanel}
      {unitDetail}
    </>
  ) : (
    <>
      {schemeHeader}
      {tier.kind === 'free' ? freeTeaser() : rosterTable()}
    </>
  );

  return scheme ? (
    <div className={cn('flex flex-col gap-4', className)}>
      {rosterOrDetail}
      {isAdmin && ingestModalOpen && (
        <Suspense fallback={null}>
          <SchemeIngestModal
            open={ingestModalOpen}
            onOpenChange={setIngestModalOpen}
            defaultParentErfId={String(sg26 || scheme.parentErfId || '')}
            defaultSchemeNumber={scheme.schemeNumber}
            defaultSchemeName={scheme.name}
            tenantId={auth?.claims?.tenantId || ''}
          />
        </Suspense>
      )}
    </div>
  ) : null;
};
