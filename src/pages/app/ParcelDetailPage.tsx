/**
 * ============================================================
 * FILE: src/pages/app/ParcelDetailPage.tsx
 * PURPOSE:
 *   Detailed property/parcel analysis page. Loads live cadastre records
 *   (cct-/wcgp- prefixed IDs) via the CCT open data client and presents
 *   tabs for summary, zoning, risk, market & valuation, ML future
 *   projection, context, provenance, and Google Workspace. Supports
 *   bookmarks, compare, valuation estimates, and PDF report printing.
 *
 * RESPONSIBILITIES:
 *   - Fetch parcel data by ID with loading/error states
 *   - Compute property valuation via valuationService
 *   - Render tabbed panels (risk, market segments, price forecast, zoning AI)
 *   - Support bookmarking, compare-tray add/remove, and print-to-PDF
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/parcel/:parcelId; composes many specialized
 *   property hooks and panels into a single deep-dive view.
 *
 * KEY ELEMENTS:
 *   - ParcelDetailPage component (named export)
 *   - getLiveErfRecordById live cadastre fetch
 *   - calculatePropertyValuation integration
 *   - usePriceForecast / useMarketSegments / usePropertyRisk hooks
 *   - Lazy-loaded secondary tab panels, dialogs, dossier PDF export, and ParcelPrintReportController
 *
 * DEPENDENCIES:
 *   - @/contexts/ParcelDetailContext (ParcelDetailProvider, useParcelDetail)
 *   - @/source_connectors/cctOpenDataClient
 *   - @/services/valuationService
 *   - @/components/risk/PropertyRiskPanel, @/components/ai/InsightPanel
 *   - @/contexts/CompareContext
 *   - Lazy-loaded secondary panels, dialogs, @/services/dossierPdfService, and @/components/report/ParcelPrintReportController
 *
 * DATA FLOW:
 *   Input:
 *     parcelId route param; live cadastre API response via ParcelDetailProvider
 *   Output:
 *     Tabbed parcel analysis UI; bookmark/compare updates; unified PDF dossier export
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Consolidated 16 flat horizontal tabs into 6 core tabs plus a
 *     Specialised Workbenches hub backed by a single shared tab/workbench registry,
 *     moved the Outdoor Advertising launcher into the hub, and derived ?tab=
 *     deep-link validation from the registry so all 16 legacy tab IDs resolve cleanly.
 *   - 2026-12-31: Mounted lazy-loaded SignageEligibilityCard in the Zoning tab
 *     for parcel-level CoCT Outdoor Advertising & Signage By-law screening.
 *   - 2026-12-30: Lazy-loaded and mounted CommercialSnapshotCheckoutModal on
 *     /app/parcel/:parcelId; replaced guest banner R199/R450 sign-in links with
 *     direct checkout triggers; updated header controls to show paid dossier
 *     checkout for guests and persistent Order Dossier for signed-in users;
 *     guarded client-side PDF download and print handlers against signed-out
 *     calls; gated guest Compare clicks behind the inline guestAuthPrompt
 *     sign-in banner.
 *   - 2026-12-30: Wired client-side Sentinel-2 NDVI and NASA FIRMS wildfire
 *     telemetry prefetch for provincial farm exports, routing authenticated
 *     requests through POST /api/planning/dossier/generate with registered seal
 *     short code confirmation, inline 401/402 guidance, and an explicit choice
 *     dialog for guests or HTTP 402 callers between sign-in/upgrade and an
 *     UNVERIFIED DRAFT client PDF.
 *   - 2026-12-29: Mounted lazy-loaded StrHospitalityWorkbenchTab in a dedicated
 *     'str_hospitality' tab for deterministic STR compliance, Item 137 parking,
 *     FY2026/27 commercial rates delta, and fail-closed seasonal yield underwriting.
 *   - 2026-12-28: Made ParcelDetailPage guest-aware via useAuth() for public
 *     /app/parcel/:parcelId previews: skips authenticated bookmark/maps/workspace
 *     fetches when signed out, surfaces FY2025/26 municipal rates via coctFY2025(),
 *     and adds a guest preview banner with sign-in and R199/R450 dossier CTAs
 *     preserving return-URL state.
 *   - 2026-12-27: Wrapped ParcelDetailPage in shared ParcelDetailProvider so child
 *     panels (RatesServicesScorecard, ComparableSalesPanel) read one strict cadastre
 *     lookup; removed duplicate FutureValuationMLPanel mount from market tab;
 *     consolidated competing PDF export buttons into one unified header export control.
 *   - 2026-12-26: Lazy-loaded all 14 secondary-tab, dialog, dossier PDF, and print
 *     report modules on demand so initial /app/parcel/:parcelId visits only download
 *     summary-tab code; extracted ParcelPrintReportController for on-demand printing.
 *   - 2026-12-26: Gated the "Google Street View™" overlay badge on GoogleStreetView's
 *     onStreetViewLoadedChange callback so attribution appears only when a genuine
 *     Street View image loads (hidden during cadastral fallback or unavailable states).
 *   - 2026-12-24: Passed active parcel coordinates, area, zoning, suburb,
 *     erfNumber, parcelId, and municipalValuationZar into ComparableSalesPanel
 *     so ParcelDetailPage uses the shared cadastre-backed comparable engine.
 *   - 2026-12-24: Wired Link to Project, Create Project from ERF, Request Valuation
 *     Audit, and Download Feasibility Dossier (vector PDF); updated suburb breadcrumb
 *     to /app/suburbs?search=<suburb>; replaced static priority card with dynamic
 *     Workspace Status card; replaced hardcoded proximity rows with live
 *     POST /api/maps/placesNearby distance computation.
 *   - 2026-12-21: Added useAppTitleOverride to refine document.title with the
 *     loaded ERF number or parcel identifier once lookup resolves.
 *   - 2026-11-11 (Priority 1B Truth Hygiene): Delegated sub-score rendering to
 *     formatRiskSubScoreDisplay so null Services Risk renders 'Unknown / Not Assessed'.
 *   - 2026-10-28 (DEFECT-M2-002): the cadastre fetch effect is cancellation-guarded
 *     and clears stale parcelData on ID change, so rapid route transitions no longer
 *     set state after unmount or show the previous parcel's data.
 *   - 2026-09-14 (UDZ Tax Evolution): Added dedicated 'tax_udz' tab rendering
 *     UdzTaxSimulatorStudio for accelerated tax depreciation & SARS Section 13quad modeling.
 *   - Unprefixed IDs are attempted directly against the live record lookup
 *   - P0 TRUST (2026-09-03): removed Math.random() valuation fallback; missing
 *     OFFICIAL_VALUE now yields null Insufficient Data + warning banner, never random money.
 *   - 2026-09-04 UI/UX: overlay badge uses surface scrim token; Ref badge 11px.
 *
 * AI AGENT NOTES:
 *   - Keep field access (SHAPE_Area, OFFICIAL_VALUE, zoning) aligned with the
 *     live cct-open-data response shape
 * ============================================================
 */
import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { useParams, Link, useNavigate, useLocation } from 'react-router';
import { Map as MapIcon, ChevronRight, ChevronDown, Layers, Home, Info, Bookmark, FolderPlus, FolderKanban, MapPin, Maximize, ShieldCheck, AlertTriangle, Download, Printer, Scale, Loader2, Globe, LogIn, FileText, Monitor, ArrowUpRight, Wrench } from 'lucide-react';
import { Button, ErrorState, Skeleton, Badge, ProvenanceCard } from '@/components/ui';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/DropdownMenu';
import { useToast } from '@/components/ui/useToast';
import { downloadBlob } from '@/utils/blobDownload';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { cn } from '@/lib/utils';
import { calculatePropertyValuation } from '@/services/valuationService';
import { coctFY2025 } from '@/services/municipalRatesService';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { buildBrandedFilename } from '@/services/branding/pdfBrandingAdapter';
import {
  exportProvincialFarmDossierFromServer,
  ProvincialFarmExportError,
} from '@/services/provincialFarmDossierClient';
import type { LinkProjectMode } from '@/components/workspace/LinkToProjectDialog';
import type { DossierProfile } from '@/components/commercial/CommercialSnapshotCheckoutModal';
import { useAuth } from '@/contexts/AuthContext';
import { useCompareState, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { ParcelDetailProvider, useParcelDetail } from '@/contexts/ParcelDetailContext';
import { normalizeCompareParcelRecord } from '@/utils/compareParcelData';
import { useBookmarks } from '@/hooks/useBookmarks';
import { extractNearestProximity, isValidCoordinate, type ParcelProximitySummary } from '@/utils/parcelProximity';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import { PropertyRiskPanel, formatRiskSubScoreDisplay } from '@/components/risk/PropertyRiskPanel';
import { GridCapacitySection } from '@/components/infrastructure/GridCapacitySection';
import { InsightPanel } from '@/components/ai/InsightPanel';
import { usePriceForecast } from '@/hooks/usePriceForecast';
import { useMarketSegments } from '@/hooks/useMarketSegments';
import { usePropertyRisk } from '@/hooks/usePropertyRisk';
import { buildParcelFocusHandoff } from '@/lib/mapNavigationState';
import { useAppTitleOverride } from '@/hooks/useAppRouteTitle';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { isProvincialFarmProperties } from '@/services/provincialFarmService';
import {
  prefetchProvincialFarmTelemetry,
  type PrefetchedProvincialFarmTelemetry,
} from '@/services/provincialFarmTelemetryPrefetch';

const ProvincialFarmComplianceCard = lazy(() =>
  import('@/components/property/ProvincialFarmComplianceCard').then((m) => ({
    default: m.ProvincialFarmComplianceCard,
  }))
);

const AIZoningPanel = lazy(() =>
  import('@/components/property/AIZoningPanel').then((m) => ({ default: m.AIZoningPanel }))
);
const SignageEligibilityCard = lazy(() =>
  import('@/components/planning/SignageEligibilityCard').then((m) => ({
    default: m.SignageEligibilityCard,
  }))
);
const SocialUseCapacityScreenerCard = lazy(() =>
  import('@/components/property/SocialUseCapacityScreenerCard').then((m) => ({
    default: m.SocialUseCapacityScreenerCard,
  }))
);
const PriceForecastChart = lazy(() =>
  import('@/components/charts/PriceForecastChart').then((m) => ({ default: m.PriceForecastChart }))
);
const RatesServicesScorecard = lazy(() =>
  import('@/components/property/RatesServicesScorecard').then((m) => ({ default: m.RatesServicesScorecard }))
);
const ComparableSalesPanel = lazy(() =>
  import('@/components/property/ComparableSalesPanel').then((m) => ({ default: m.ComparableSalesPanel }))
);
const FutureValuationMLPanel = lazy(() =>
  import('@/components/property/FutureValuationMLPanel').then((m) => ({ default: m.FutureValuationMLPanel }))
);
const GoogleStreetView = lazy(() =>
  import('@/components/map/GoogleStreetView').then((m) => ({ default: m.GoogleStreetView }))
);
const GoogleNearbyPlaces = lazy(() =>
  import('@/components/map/GoogleNearbyPlaces').then((m) => ({ default: m.GoogleNearbyPlaces }))
);
const UdzTaxSimulatorStudio = lazy(() =>
  import('@/components/tax/UdzTaxSimulatorStudio').then((m) => ({ default: m.UdzTaxSimulatorStudio }))
);
const StrHospitalityWorkbenchTab = lazy(() =>
  import('@/components/property/StrHospitalityWorkbenchTab').then((m) => ({
    default: m.StrHospitalityWorkbenchTab,
  }))
);
const SocialFacilityWorkbenchTab = lazy(() =>
  import('@/components/property/SocialFacilityWorkbenchTab').then((m) => ({
    default: m.SocialFacilityWorkbenchTab,
  }))
);
const EnergyComplianceWorkbenchTab = lazy(() =>
  import('@/components/property/EnergyComplianceWorkbenchTab').then((m) => ({
    default: m.EnergyComplianceWorkbenchTab,
  }))
);
const PbsaStudentWorkbenchTab = lazy(() =>
  import('@/components/property/PbsaStudentWorkbenchTab').then((m) => ({
    default: m.PbsaStudentWorkbenchTab,
  }))
);
const LiquorSitingWorkbench = lazy(() =>
  import('@/components/property/LiquorSitingWorkbench').then((m) => ({
    default: m.LiquorSitingWorkbench,
  }))
);
const BulkServicesDcEstimator = lazy(() =>
  import('@/components/planning/BulkServicesDcEstimator').then((m) => ({
    default: m.BulkServicesDcEstimator,
  }))
);
const EnergyWheelingSummaryPanel = lazy(() =>
  import('@/components/infrastructure/EnergyWheelingSummaryPanel').then((m) => ({
    default: m.EnergyWheelingSummaryPanel,
  }))
);
const InclusionaryIncentiveCalculator = lazy(() =>
  import('@/components/planning/InclusionaryIncentiveCalculator').then((m) => ({
    default: m.InclusionaryIncentiveCalculator,
  }))
);
const PropertyWorkspacePanel = lazy(() =>
  import('@/components/workspace/PropertyWorkspacePanel').then((m) => ({ default: m.PropertyWorkspacePanel }))
);
const AddBookmarkDialog = lazy(() =>
  import('@/components/map/AddBookmarkDialog').then((m) => ({ default: m.AddBookmarkDialog }))
);
const LinkToProjectDialog = lazy(() =>
  import('@/components/workspace/LinkToProjectDialog').then((m) => ({ default: m.LinkToProjectDialog }))
);
const ParcelPrintReportController = lazy(() =>
  import('@/components/report/ParcelPrintReportController').then((m) => ({
    default: m.ParcelPrintReportController,
  }))
);
const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const TabPanelSkeleton: React.FC<{ heightClass?: string }> = ({ heightClass = 'h-64' }) => (
  <div className="bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-4 shadow-sm">
    <Skeleton className="h-5 w-1/3" />
    <Skeleton className={cn('w-full', heightClass)} />
  </div>
);

interface PrintReportErrorBoundaryProps {
  onError: (error: Error) => void;
  children: React.ReactNode;
}

interface PrintReportErrorBoundaryState {
  hasError: boolean;
}

class PrintReportErrorBoundary extends React.Component<
  PrintReportErrorBoundaryProps,
  PrintReportErrorBoundaryState
> {
  state: PrintReportErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): PrintReportErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    this.props.onError(error);
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

interface FarmExportChoiceState {
  reason: 'unauthenticated' | 'payment_required';
  message?: string;
  upgradeUrl?: string;
  coordinates: [number, number];
  erfNumber: string;
  suburb: string;
  telemetry: PrefetchedProvincialFarmTelemetry;
}

export type ParcelPrimaryTabId =
  | 'summary'
  | 'zoning'
  | 'risk'
  | 'market'
  | 'context'
  | 'provenance';

export const WORKBENCHES_TAB_ID = 'workbenches' as const;

export type ParcelTopLevelTabId = ParcelPrimaryTabId | typeof WORKBENCHES_TAB_ID;

export type ParcelWorkbenchId =
  | 'str_hospitality'
  | 'social_facility'
  | 'energy_compliance'
  | 'pbsa_student'
  | 'liquor_siting'
  | 'tax_udz'
  | 'bulk_services_dc'
  | 'energy_wheeling'
  | 'inclusionary'
  | 'future_ml'
  | 'workspace';

export type ParcelWorkbenchCategoryId =
  | 'hospitality_licensing'
  | 'energy_infrastructure'
  | 'tax_incentives_ml'
  | 'collaboration';

export interface ParcelPrimaryTabDefinition {
  id: ParcelPrimaryTabId;
  label: string;
}

export interface ParcelTopLevelTabDefinition {
  id: ParcelTopLevelTabId;
  label: string;
}

export interface ParcelWorkbenchDefinition {
  id: ParcelWorkbenchId;
  label: string;
  category: ParcelWorkbenchCategoryId;
  summary: string;
}

export interface ParcelWorkbenchCategoryDefinition {
  id: ParcelWorkbenchCategoryId;
  label: string;
}

export const PARCEL_PRIMARY_TABS: readonly ParcelPrimaryTabDefinition[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'zoning', label: 'Zoning & Land Use' },
  { id: 'risk', label: 'Risk Analysis' },
  { id: 'market', label: 'Market & Valuation' },
  { id: 'context', label: 'Context & Accessibility' },
  { id: 'provenance', label: 'Provenance' },
];

export const PARCEL_TOP_LEVEL_TABS: readonly ParcelTopLevelTabDefinition[] = [
  ...PARCEL_PRIMARY_TABS,
  { id: WORKBENCHES_TAB_ID, label: 'Specialised Workbenches' },
];

export const PARCEL_WORKBENCH_CATEGORIES: readonly ParcelWorkbenchCategoryDefinition[] = [
  { id: 'hospitality_licensing', label: 'Hospitality, Siting & Licensing' },
  { id: 'energy_infrastructure', label: 'Energy & Infrastructure' },
  { id: 'tax_incentives_ml', label: 'Tax, Incentives & Forecasting' },
  { id: 'collaboration', label: 'Collaboration' },
];

export const PARCEL_WORKBENCHES: readonly ParcelWorkbenchDefinition[] = [
  {
    id: 'str_hospitality',
    label: 'STR Hospitality',
    category: 'hospitality_licensing',
    summary: 'Short-term rental compliance, parking & seasonal yield.',
  },
  {
    id: 'social_facility',
    label: 'Social Facility Siting',
    category: 'hospitality_licensing',
    summary: 'ECD & primary clinic zoning, capacity & ward gap screening.',
  },
  {
    id: 'pbsa_student',
    label: 'PBSA Student',
    category: 'hospitality_licensing',
    summary: 'Student accommodation siting & campus proximity.',
  },
  {
    id: 'liquor_siting',
    label: 'Liquor Siting (WCLA)',
    category: 'hospitality_licensing',
    summary: 'Western Cape Liquor Act proximity & zoning screening.',
  },
  {
    id: 'energy_compliance',
    label: 'Energy Compliance',
    category: 'energy_infrastructure',
    summary: 'SSEG rooftop solar, inverter & municipal tariff compliance.',
  },
  {
    id: 'energy_wheeling',
    label: 'Energy Wheeling',
    category: 'energy_infrastructure',
    summary: 'Embedded generation & municipal wheeling eligibility.',
  },
  {
    id: 'bulk_services_dc',
    label: 'Bulk Services DC',
    category: 'energy_infrastructure',
    summary: 'Bulk engineering services Development Charges estimator.',
  },
  {
    id: 'tax_udz',
    label: 'Tax & UDZ',
    category: 'tax_incentives_ml',
    summary: 'Urban Development Zone accelerated tax depreciation simulator.',
  },
  {
    id: 'inclusionary',
    label: 'Inclusionary Calculator',
    category: 'tax_incentives_ml',
    summary: 'Inclusionary housing & SHRZ density, parking & DC relief.',
  },
  {
    id: 'future_ml',
    label: 'ML Future Projection',
    category: 'tax_incentives_ml',
    summary: 'Machine-learning valuation trajectory & scenario forecast.',
  },
  {
    id: 'workspace',
    label: 'Google Workspace',
    category: 'collaboration',
    summary: 'Parcel notes, linked documents & workspace collaboration.',
  },
];

export const OUTDOOR_ADVERTISING_LAUNCHER = {
  id: 'outdoor_advertising',
  label: 'Outdoor Advertising',
  category: 'hospitality_licensing' as ParcelWorkbenchCategoryId,
  summary: 'Open signage & billboard by-law workbench in Planning Studio.',
} as const;

export const DEFAULT_WORKBENCH_ID: ParcelWorkbenchId = 'str_hospitality';

const PRIMARY_TAB_ID_SET = new Set<string>(PARCEL_PRIMARY_TABS.map((t) => t.id));
const WORKBENCH_ID_SET = new Set<string>(PARCEL_WORKBENCHES.map((w) => w.id));

export interface ResolvedParcelTab {
  topLevelTab: ParcelTopLevelTabId;
  workbenchId: ParcelWorkbenchId | null;
}

export function resolveParcelTabFromQuery(param: string | null): ResolvedParcelTab | null {
  if (!param) return null;
  if (PRIMARY_TAB_ID_SET.has(param)) {
    return {
      topLevelTab: param as ParcelPrimaryTabId,
      workbenchId: null,
    };
  }
  if (param === WORKBENCHES_TAB_ID) {
    return {
      topLevelTab: WORKBENCHES_TAB_ID,
      workbenchId: DEFAULT_WORKBENCH_ID,
    };
  }
  if (WORKBENCH_ID_SET.has(param)) {
    return {
      topLevelTab: WORKBENCHES_TAB_ID,
      workbenchId: param as ParcelWorkbenchId,
    };
  }
  return null;
}

export interface ParcelDetailPageProps {
  fetchParcelById?: typeof getLiveErfRecordById;
}

export const ParcelDetailPage = ({
  fetchParcelById = getLiveErfRecordById,
}: ParcelDetailPageProps = {}) => {
  const { parcelId } = useParams();

  return (
    <ParcelDetailProvider parcelId={parcelId} fetchParcelById={fetchParcelById}>
      <ParcelDetailPageContent />
    </ParcelDetailProvider>
  );
};

const ParcelDetailPageContent = () => {
  const {
    parcel: parcelData,
    parcelId,
    isLoading,
    error,
    hasInsufficientValuation,
    officialRollValue,
    retry,
  } = useParcelDetail();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const isAuthenticated = Boolean(user);
  const signInState = { from: location };
  const { toast } = useToast();
  const resolvedTabFromQuery = useMemo(() => {
    const param = new URLSearchParams(location.search).get('tab');
    return resolveParcelTabFromQuery(param);
  }, [location.search]);
  const [activeTab, setActiveTab] = useState<ParcelTopLevelTabId>(
    resolvedTabFromQuery?.topLevelTab ?? 'summary'
  );
  const [activeWorkbench, setActiveWorkbench] = useState<ParcelWorkbenchId>(
    resolvedTabFromQuery?.workbenchId ?? DEFAULT_WORKBENCH_ID
  );

  useEffect(() => {
    if (resolvedTabFromQuery) {
      setActiveTab(resolvedTabFromQuery.topLevelTab);
      if (resolvedTabFromQuery.workbenchId) {
        setActiveWorkbench(resolvedTabFromQuery.workbenchId);
      }
    }
  }, [resolvedTabFromQuery]);

  const syncTabQueryParam = (tabParam: string) => {
    const nextParams = new URLSearchParams(location.search);
    nextParams.set('tab', tabParam);
    const nextSearch = `?${nextParams.toString()}`;
    if (nextSearch !== location.search) {
      navigate({ pathname: location.pathname, search: nextSearch }, { replace: true });
    }
  };

  const handleTopLevelTabChange = (nextTabValue: string) => {
    const nextTab = nextTabValue as ParcelTopLevelTabId;
    setActiveTab(nextTab);
    syncTabQueryParam(nextTab === WORKBENCHES_TAB_ID ? activeWorkbench : nextTab);
  };

  const handleWorkbenchChange = (nextWorkbenchValue: string) => {
    if (!WORKBENCH_ID_SET.has(nextWorkbenchValue)) return;
    const nextWorkbench = nextWorkbenchValue as ParcelWorkbenchId;
    setActiveTab(WORKBENCHES_TAB_ID);
    setActiveWorkbench(nextWorkbench);
    syncTabQueryParam(nextWorkbench);
  };

  const handleLaunchOutdoorAdvertising = () => {
    if (!parcelData) return;
    const qs = new URLSearchParams({ tab: 'outdoor_advertising' });
    if (parcelData.id) qs.set('erf', String(parcelData.id));
    if (parcelData.suburb || parcelData.allotmentArea) {
      qs.set('suburb', String(parcelData.suburb || parcelData.allotmentArea));
    }
    navigate(`/app/planning?${qs.toString()}`, {
      state: {
        selectedErf: parcelData,
        initialTab: 'outdoor_advertising',
      },
    });
  };
  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkDialogMode, setLinkDialogMode] = useState<LinkProjectMode>('existing');
  const [linkDialogNavigateOnCreate, setLinkDialogNavigateOnCreate] = useState(false);
  const [guestAuthPrompt, setGuestAuthPrompt] = useState<string | null>(null);
  const [dossierExportNotice, setDossierExportNotice] = useState<{
    kind: 'auth' | 'billing';
    message: string;
    upgradeUrl: string;
  } | null>(null);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');
  const [isDownloadingDossier, setIsDownloadingDossier] = useState(false);
  const [isDownloadingDraft, setIsDownloadingDraft] = useState(false);
  const [farmExportChoice, setFarmExportChoice] = useState<FarmExportChoiceState | null>(null);
  const [printRequestId, setPrintRequestId] = useState(0);
  const [isPreparingPrint, setIsPreparingPrint] = useState(false);
  const [proximity, setProximity] = useState<ParcelProximitySummary>({ transit: null, safety: null });
  const [isLoadingProximity, setIsLoadingProximity] = useState(false);
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const { bookmarks } = useBookmarks(undefined, { enabled: isAuthenticated });
  const [isStreetViewLoaded, setIsStreetViewLoaded] = useState(false);

  const parcelTitleOverride = parcelData?.erfNumber
    ? `ERF ${parcelData.erfNumber}`
    : !isLoading && parcelId
      ? `Parcel ${parcelId}`
      : null;
  useRouteMeta({
    title: parcelData?.erfNumber
      ? `ERF ${parcelData.erfNumber}${parcelData.allotmentArea ? `, ${parcelData.allotmentArea}` : ''} — CapeWise GIS`
      : 'Parcel Detail — CapeWise GIS',
  });
  useAppTitleOverride(parcelTitleOverride);

  const handleExportPdfDossier = () => {
    if (isParcelActionDisabled || isPreparingPrint) return;
    if (!isAuthenticated) {
      setGuestAuthPrompt(
        'Sign in to print a workspace parcel report, or order a verified commercial dossier.'
      );
      return;
    }
    setIsPreparingPrint(true);
    setPrintRequestId((prev) => prev + 1);
  };

  const handlePrintError = (err: Error) => {
    setIsPreparingPrint(false);
    setPrintRequestId(0);
    toast({
      title: 'PDF Export Failed',
      description: err.message || 'Unable to prepare printable PDF dossier.',
      variant: 'destructive',
    });
  };

  useEffect(() => {
    // Reset any pending print, checkout modal, guest prompt, or farm export dialog state when navigating to a different parcel
    setIsPreparingPrint(false);
    setPrintRequestId(0);
    setCheckoutModalOpen(false);
    setGuestAuthPrompt(null);
    setFarmExportChoice(null);
  }, [parcelId]);

  // Fetch live nearby transit & safety proximity from POST /api/maps/placesNearby (authenticated only)
  const parcelCenterLat = parcelData?.center?.lat;
  const parcelCenterLng = parcelData?.center?.lng;
  useEffect(() => {
    let cancelled = false;
    if (!isAuthenticated || !isValidCoordinate(parcelCenterLat, parcelCenterLng)) {
      setProximity({ transit: null, safety: null });
      setIsLoadingProximity(false);
      return;
    }

    const fetchProximity = async () => {
      setIsLoadingProximity(true);
      try {
        const response = await fetchWithAuthRetry('/api/maps/placesNearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            locationRestriction: {
              circle: {
                center: { latitude: parcelCenterLat, longitude: parcelCenterLng },
                radius: 2000,
              },
            },
          }),
        });
        if (!response.ok) {
          if (!cancelled) setProximity({ transit: null, safety: null });
          return;
        }
        const data = await response.json();
        if (cancelled) return;
        const places = Array.isArray(data?.places) ? data.places : [];
        setProximity(extractNearestProximity(places, { lat: parcelCenterLat, lng: parcelCenterLng }));
      } catch {
        if (!cancelled) setProximity({ transit: null, safety: null });
      } finally {
        if (!cancelled) setIsLoadingProximity(false);
      }
    };

    void fetchProximity();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, parcelCenterLat, parcelCenterLng]);

  const linkedProjectCount = useMemo(() => {
    const ids = new Set<string>();
    const candidateIds = new Set<string>(
      [parcelId, parcelData?.id].filter((v): v is string => typeof v === 'string' && v.length > 0)
    );
    if (candidateIds.size === 0) return 0;
    for (const bookmark of bookmarks) {
      if (!bookmark.projectId) continue;
      const refId = bookmark.featureRef?.id;
      if (typeof refId === 'string' && candidateIds.has(refId)) {
        ids.add(bookmark.projectId);
      }
    }
    return ids.size;
  }, [bookmarks, parcelId, parcelData?.id]);

  const isParcelActionDisabled = isLoading || !parcelData;

  const isProvincialFarm = useMemo(
    () => Boolean(parcelData && isProvincialFarmProperties(parcelData)),
    [parcelData]
  );

  const checkoutErfNumber = String(
    parcelData?.erfNumber || (parcelId ? parcelId.replace(/^(cct|wcgp)-/i, '') : '')
  ).trim();
  const checkoutSuburb = String(
    parcelData?.allotmentArea ||
      parcelData?.suburb ||
      (isProvincialFarm ? 'Western Cape Province' : 'Cape Town')
  ).trim();

  const openCheckoutModal = (profile: DossierProfile) => {
    if (isParcelActionDisabled) return;
    setCheckoutProfile(profile);
    setCheckoutModalOpen(true);
  };

  const openLinkDialog = (mode: LinkProjectMode, navigateOnCreate: boolean) => {
    if (isParcelActionDisabled) return;
    if (!isAuthenticated) {
      setGuestAuthPrompt(
        mode === 'create'
          ? 'Sign in to create a workspace project from this ERF.'
          : 'Sign in to link this parcel to a workspace project.'
      );
      return;
    }
    setLinkDialogMode(mode);
    setLinkDialogNavigateOnCreate(navigateOnCreate);
    setLinkDialogOpen(true);
  };

  const handleBookmarkClick = () => {
    if (isParcelActionDisabled) return;
    if (!isAuthenticated) {
      setGuestAuthPrompt('Sign in to bookmark this parcel to your workspace.');
      return;
    }
    setBookmarkDialogOpen(true);
  };

  const handleRequestValuationAudit = () => {
    if (isParcelActionDisabled) return;
    const erf = String(parcelData?.erfNumber || parcelId || '').trim();
    if (!erf) return;
    navigate(`/app/appeals?erf=${encodeURIComponent(erf)}`);
  };

  const handleDownloadDraftProvincialFarmDossier = async () => {
    if (!farmExportChoice || !parcelData || isDownloadingDraft) return;
    setIsDownloadingDraft(true);
    try {
      const { coordinates, erfNumber, suburb, telemetry } = farmExportChoice;
      const [resolvedBranding, dossierPdfModule] = await Promise.all([
        fetchActiveTenantBranding(),
        import('@/services/dossierPdfService'),
      ]);

      const pdfBytes = await dossierPdfModule.buildProvincialFarmDossierPdf({
        properties: {
          ...(parcelData.properties ?? {}),
          erfNumber,
          allotmentArea: suburb,
          municipality: parcelData.municipality,
          zoning: parcelData.zoning,
          jurisdictionMode: 'provincial_farm',
          isProvincialFarm: true,
        },
        coordinates,
        ndvi: telemetry.ndvi,
        wildfire: telemetry.wildfire,
        branding: resolvedBranding,
      });

      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const safeErf = erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const baseSlug = `provincial-farm-dossier-${safeErf}-unverified-draft.pdf`;
      const filename = buildBrandedFilename(resolvedBranding, baseSlug, {
        defaultFilename: `capewise-${baseSlug}`,
        lowercase: true,
      });
      downloadBlob(blob, filename);
      setFarmExportChoice(null);

      toast({
        title: 'Unverified Draft PDF Downloaded',
        description: `Downloaded unverified draft preview for ${String(parcelData.properties?.FARM_NAME ?? erfNumber)}.`,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to generate draft PDF dossier.';
      toast({
        title: 'Draft Download Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsDownloadingDraft(false);
    }
  };

  const handleDownloadFeasibilityDossier = async () => {
    if (isParcelActionDisabled || isDownloadingDossier) return;
    if (!isAuthenticated) {
      setGuestAuthPrompt(
        'Sign in to download a workspace feasibility dossier, or order a verified commercial dossier.'
      );
      return;
    }
    setIsDownloadingDossier(true);
    setDossierExportNotice(null);
    try {
      const erfNumber = String(parcelData?.erfNumber || parcelId || 'Unknown');
      const suburb = String(
        parcelData?.allotmentArea || (isProvincialFarm ? 'Western Cape Province' : 'Cape Town')
      );
      const hasValidCenter = isValidCoordinate(parcelData?.center?.lat, parcelData?.center?.lng);
      const coordinates: [number, number] = hasValidCenter
        ? [parcelData.center.lng, parcelData.center.lat]
        : [18.4241, -33.9249];

      const previewOnly = !isAuthenticated;

      if (isProvincialFarm && !previewOnly) {
        const props = (parcelData?.properties ?? {}) as Record<string, unknown>;
        const parcelKey = String(
          props.PRCL_KEY ?? parcelData?.prclKey ?? parcelData?.id ?? parcelId ?? erfNumber
        );
        const telemetry = await prefetchProvincialFarmTelemetry({
          coordinates,
          parcelKey,
          isAuthenticated,
        });
        const farmProperties: Record<string, unknown> = {
          ...props,
          erfNumber,
          allotmentArea: suburb,
          municipality: parcelData?.municipality,
          zoning: parcelData?.zoning,
          jurisdictionMode: 'provincial_farm',
          isProvincialFarm: true,
        };
        if ((props.PRCL_KEY ?? parcelData?.prclKey) && !farmProperties.PRCL_KEY) {
          farmProperties.PRCL_KEY = props.PRCL_KEY ?? parcelData?.prclKey;
        }
        if ((props.FARM_NAME ?? parcelData?.farmName) && !farmProperties.FARM_NAME) {
          farmProperties.FARM_NAME = props.FARM_NAME ?? parcelData?.farmName;
        }
        if ((props.PORTION_NO ?? parcelData?.portionNo ?? erfNumber) && !farmProperties.PORTION_NO) {
          farmProperties.PORTION_NO = props.PORTION_NO ?? parcelData?.portionNo ?? erfNumber;
        }
        if ((props.RD_name ?? parcelData?.rdName) && !farmProperties.RD_name) {
          farmProperties.RD_name = props.RD_name ?? parcelData?.rdName;
        }
        if ((props.DISTRICT ?? props.DISTRICT_N ?? parcelData?.district) && !farmProperties.DISTRICT) {
          farmProperties.DISTRICT = props.DISTRICT ?? props.DISTRICT_N ?? parcelData?.district;
        }
        if ((props.MUNICNAME ?? props.MUNICIPALITY ?? parcelData?.municipality ?? suburb) && !farmProperties.MUNICNAME) {
          farmProperties.MUNICNAME = props.MUNICNAME ?? props.MUNICIPALITY ?? parcelData?.municipality ?? suburb;
        }
        if ((props.CSG_link ?? parcelData?.csgLink) && !farmProperties.CSG_link) {
          farmProperties.CSG_link = props.CSG_link ?? parcelData?.csgLink;
        }
        if ((props.AREA_M2 ?? props.GEOM_AREA ?? parcelData?.areaSqm) != null && farmProperties.AREA_M2 == null) {
          farmProperties.AREA_M2 = props.AREA_M2 ?? props.GEOM_AREA ?? parcelData?.areaSqm;
        }

        try {
          const serverExport = await exportProvincialFarmDossierFromServer({
            parcelId: String(parcelData?.prclKey || parcelData?.id || parcelId || erfNumber),
            erfNumber,
            suburb,
            coordinates,
            zoningCode: parcelData?.zoning || 'Agricultural',
            extentM2:
              typeof parcelData?.areaSqm === 'number'
                ? parcelData.areaSqm
                : typeof props.AREA_M2 === 'number'
                  ? props.AREA_M2
                  : typeof props.SHAPE_Area === 'number'
                    ? props.SHAPE_Area
                    : null,
            valuationZar:
              typeof props.OFFICIAL_VALUE === 'number'
                ? props.OFFICIAL_VALUE
                : typeof officialRollValue === 'number' && Number.isFinite(officialRollValue)
                  ? officialRollValue
                  : null,
            properties: farmProperties,
            geometry: (parcelData as { geometry?: import('geojson').Geometry | null })?.geometry ?? null,
            bbox: (parcelData as { bbox?: [number, number, number, number] | null })?.bbox ?? null,
            prefetchedEo: telemetry,
          });

          setDossierExportNotice(null);
          const blob = new Blob([serverExport.pdfBytes], { type: 'application/pdf' });
          downloadBlob(blob, serverExport.filename);

          toast({
            title: 'Certified Provincial Farm Dossier Downloaded',
            description: serverExport.shortCode
              ? `Issued sealed due-diligence PDF (${serverExport.shortCode}) for ${String(farmProperties.FARM_NAME ?? erfNumber)}.`
              : `Issued sealed due-diligence PDF for ${String(farmProperties.FARM_NAME ?? erfNumber)}.`,
          });
          return;
        } catch (farmErr: unknown) {
          if (
            farmErr instanceof ProvincialFarmExportError &&
            (farmErr.status === 401 || farmErr.status === 402)
          ) {
            const upgradeUrl = farmErr.upgradeUrl || '/app/settings?tab=billing';
            if (farmErr.status === 401) {
              setDossierExportNotice({
                kind: 'auth',
                message:
                  'Sign in to export a certified, ledger-verified Western Cape provincial farm dossier.',
                upgradeUrl: '/sign-in',
              });
            } else {
              setDossierExportNotice({
                kind: 'billing',
                message:
                  farmErr.message ||
                  'Exporting a certified provincial farm dossier requires an active workspace plan or single-parcel unlock. Review Billing & Plans to upgrade or unlock this parcel.',
                upgradeUrl,
              });
            }
            setFarmExportChoice({
              reason: farmErr.status === 401 ? 'unauthenticated' : 'payment_required',
              message: farmErr.message || undefined,
              upgradeUrl,
              coordinates,
              erfNumber,
              suburb,
              telemetry,
            });
            return;
          }
          throw farmErr;
        }
      }

      const [resolvedBranding, dossierPdfModule] = await Promise.all([
        previewOnly ? Promise.resolve(null) : fetchActiveTenantBranding(),
        import('@/services/dossierPdfService'),
      ]);

      const pdfBytes = isProvincialFarm
        ? await dossierPdfModule.buildProvincialFarmDossierPdf({
            properties: {
              ...(parcelData?.properties ?? {}),
              erfNumber,
              allotmentArea: suburb,
              municipality: parcelData?.municipality,
              zoning: parcelData?.zoning,
              jurisdictionMode: 'provincial_farm',
              isProvincialFarm: true,
            },
            coordinates,
            branding: resolvedBranding,
            previewOnly,
          })
        : await dossierPdfModule.buildDossierPdfDocument({
            erfNumber,
            suburb,
            coordinates,
            zoningCode: parcelData?.zoning || undefined,
            extentM2: parcelData?.properties?.SHAPE_Area ?? null,
            municipalValuationZar: parcelData?.properties?.OFFICIAL_VALUE ?? null,
            marketEstimateZar: valuation?.estimatedValue ?? null,
            branding: resolvedBranding,
            previewOnly,
          });

      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const safeErf = erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const baseSlug = previewOnly
        ? isProvincialFarm
          ? `provincial-farm-preview-${safeErf}.pdf`
          : `watermarked-preview-erf-${safeErf}.pdf`
        : `feasibility-dossier-erf-${safeErf}.pdf`;
      const filename = buildBrandedFilename(
        resolvedBranding,
        baseSlug,
        {
          defaultFilename: `capewise-${baseSlug}`,
          lowercase: true,
        }
      );
      downloadBlob(blob, filename);

      toast({
        title: previewOnly
          ? 'Watermarked Sample Downloaded'
          : 'Feasibility Dossier Downloaded',
        description: previewOnly
          ? `Generated watermarked preview summary for ERF ${erfNumber} (${suburb}). Order an R199 or R450 dossier for the full sealed report.`
          : `Generated vector PDF dossier for ERF ${erfNumber} (${suburb}).`,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to generate PDF dossier.';
      toast({
        title: 'Dossier Download Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsDownloadingDossier(false);
    }
  };

  const handleCompareClick = () => {
    if (!parcelId) return;
    if (!isAuthenticated) {
      setGuestAuthPrompt('Sign in to compare parcels side-by-side.');
      return;
    }
    if (isComparing(parcelId)) {
      removeFromCompare(parcelId);
    } else {
      const normalized = parcelData ? normalizeCompareParcelRecord(parcelData) : null;
      const result = addToCompare({
        id: parcelId,
        type: 'parcel',
        title: parcelData?.erfNumber ? `ERF ${parcelData.erfNumber}` : `Parcel ${parcelId}`,
        subtitle: parcelData?.suburb || parcelData?.allotmentArea || undefined,
        projectId: null,
        ...(normalized ? { data: normalized } : {}),
      });
      if (result === 'full') {
        toast({
          title: 'Comparison tray is full',
          description: `The tray already holds ${MAX_COMPARE_ITEMS} items. Remove one before adding another parcel.`,
          variant: 'destructive',
        });
      }
    }
  };

  const activeWorkbenchMeta =
    PARCEL_WORKBENCHES.find((w) => w.id === activeWorkbench) ?? PARCEL_WORKBENCHES[0];

  // QA-F-001: only a record verified against the municipal source may be
  // presented as live. Tier-2 fixtures and the fallback engine are demo data.
  const isVerifiedRecord = parcelData?.provenance?.verificationStatus === 'verified-source-record';
  // P0 TRUST: never invent money — missing roll value stays null (Insufficient Data).
  const valuation = parcelData ? calculatePropertyValuation(
    parcelData.properties?.SHAPE_Area || 0,
    parcelData.zoning,
    parcelData.allotmentArea,
    undefined, // recentSalesNearby
    officialRollValue,
    undefined  // improvementValue
  ) : null;

  // Municipal rates estimate delegated to coctFY2025() in SpatialComputationService
  const fy2025Rates = useMemo(() => {
    if (typeof officialRollValue !== 'number' || !Number.isFinite(officialRollValue) || officialRollValue <= 0) {
      return null;
    }
    return coctFY2025(officialRollValue, parcelData?.zoning || 'Single Residential 1');
  }, [officialRollValue, parcelData?.zoning]);

  // Use specialized hooks for enhanced data
  const marketSegment = useMarketSegments({
    areaSqm: parcelData?.properties?.SHAPE_Area,
    zoning: parcelData?.zoning,
    valuation: parcelData?.properties?.OFFICIAL_VALUE,
    municipality: parcelData?.allotmentArea,
    disabled: !parcelData
  });

  const propertyRisk = usePropertyRisk({
    floodHazardArea: parcelData?.zoning?.includes('OS') || false,
    distanceToCoast: null,
    zoningCompliance: true,
    planningRestrictions: [],
    disabled: !parcelData
  });

  const priceForecast = usePriceForecast({
    transactions: [], // Not available here yet
    currentValuation: parcelData?.properties?.OFFICIAL_VALUE,
    marketSegment: marketSegment?.segment,
    municipality: parcelData?.allotmentArea,
    propertyRiskScore: propertyRisk?.totalScore,
    disabled: !parcelData
  });

  const riskBandColor = (band: string) => {
    switch (band) {
      case 'Low': return 'bg-state-success-bg text-state-success border-state-success-border';
      case 'Moderate': return 'bg-state-warning-bg text-state-warning border-state-warning-border';
      case 'High': return 'bg-state-error-bg text-state-error border-state-error-border';
      default: return 'bg-surface-50 text-surface-700 border-surface-200';
    }
  };

  return (
    <Tabs
      value={activeTab}
      activationMode="manual"
      onValueChange={handleTopLevelTabChange}
      className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50"
    >
      {/* Header */}
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-surface-500 mb-1">
                <Link to="/app/map" className="hover:text-surface-900 transition-colors">Map</Link>
                <ChevronRight className="w-4 h-4 mx-1" />
                <Link
                  to={
                    parcelData?.allotmentArea
                      ? `/app/suburbs?search=${encodeURIComponent(parcelData.allotmentArea)}`
                      : '/app/suburbs'
                  }
                  className="hover:text-surface-900 transition-colors"
                >
                  {parcelData?.allotmentArea || 'Suburbs'}
                </Link>
                <ChevronRight className="w-4 h-4 mx-1" />
                <span>Parcel {parcelData ? parcelData.erfNumber : (isLoading ? '(Loading)' : parcelId)}</span>
              </div>
              <h1 className="text-2xl font-bold text-fg-primary tracking-tight flex items-center gap-2 mb-1">
                <MapIcon className="w-6 h-6 text-primary-600" />
                {isLoading ? <Skeleton className="h-8 w-48" /> : (parcelData?.erfNumber ? `ERF ${parcelData.erfNumber}` : 'Unknown Parcel')}
                {!isLoading && parcelData && (
                  <Badge
                    variant="secondary"
                    className={
                      isVerifiedRecord
                        ? 'bg-state-success-bg text-state-success border-none font-mono text-xs'
                        : 'bg-state-warning-bg text-state-warning border-none font-mono text-xs'
                    }
                  >
                    {isVerifiedRecord ? 'LIVE RECORD' : 'DEMO — UNVERIFIED'}
                  </Badge>
                )}
              </h1>
              <div className="text-surface-500 flex items-center gap-1.5 text-sm">
                <MapPin className="w-4 h-4" /> 
                {isLoading ? <Skeleton className="h-4 w-64 inline-block" /> : (parcelData?.address || "Address not available from source")}
              </div>
            </div>
            
            <div className="flex items-center gap-2 flex-wrap">
              {!isLoading && parcelData && (
                isAuthenticated ? (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => openCheckoutModal('TIER_1_FACTUAL')}
                      disabled={isParcelActionDisabled}
                    >
                      <FileText className="w-4 h-4 mr-2" aria-hidden="true" />
                      Order Dossier
                    </Button>
                    <div className="inline-flex items-center" role="group" aria-label="PDF dossier export">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => { void handleDownloadFeasibilityDossier(); }}
                        disabled={isParcelActionDisabled || isDownloadingDossier}
                        className="rounded-r-none border-r-0 border-state-success-border bg-state-success-bg text-state-success hover:bg-state-success/15 font-semibold"
                      >
                        {isDownloadingDossier ? (
                          <Loader2 className="w-4 h-4 mr-2 text-state-success animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-4 h-4 mr-2 text-state-success" aria-hidden="true" />
                        )}
                        {isDownloadingDossier ? 'Generating PDF...' : 'Download Feasibility Dossier'}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isParcelActionDisabled || isDownloadingDossier || isPreparingPrint}
                            aria-label="More PDF export options"
                            className="rounded-l-none px-2 border-state-success-border bg-state-success-bg text-state-success hover:bg-state-success/15"
                          >
                            <ChevronDown className="w-4 h-4" aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={isDownloadingDossier}
                            onSelect={() => { void handleDownloadFeasibilityDossier(); }}
                          >
                            <Download className="w-4 h-4 mr-2" aria-hidden="true" />
                            Download Feasibility Dossier (PDF)
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={isPreparingPrint}
                            onSelect={handleExportPdfDossier}
                          >
                            <Printer className="w-4 h-4 mr-2" aria-hidden="true" />
                            {isPreparingPrint ? 'Preparing Print View...' : 'Print Parcel Report'}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </>
                ) : (
                  <div className="inline-flex items-center" role="group" aria-label="Paid dossier checkout">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => openCheckoutModal('TIER_1_FACTUAL')}
                      disabled={isParcelActionDisabled}
                      className="rounded-r-none border-r border-primary-700/40"
                    >
                      <FileText className="w-4 h-4 mr-2" aria-hidden="true" />
                      Order Dossier
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isParcelActionDisabled}
                          aria-label="Choose paid dossier tier"
                          className="rounded-l-none px-2"
                        >
                          <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openCheckoutModal('TIER_1_FACTUAL')}>
                          <FileText className="w-4 h-4 mr-2" aria-hidden="true" />
                          R199 Snapshot Dossier
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => openCheckoutModal('TIER_2_FEASIBILITY')}>
                          <FileText className="w-4 h-4 mr-2" aria-hidden="true" />
                          R450 Feasibility Dossier
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={isParcelActionDisabled}
                onClick={() => {
                  if (!parcelData) return;
                  const erfQuery = parcelData.erfNumber || parcelId;
                  const qs = new URLSearchParams({ view: '3d', tab: 'massing3d' });
                  if (erfQuery) {
                    qs.set('erf', String(erfQuery));
                  }
                  navigate(`/app/map?${qs.toString()}`, {
                    state: buildParcelFocusHandoff({
                      parcel: parcelData,
                      viewMode: '3d',
                      drawerTab: 'massing3d',
                    }),
                  });
                }}
              >
                <Globe className="w-4 h-4 mr-2" aria-hidden="true" />
                View in 3D
              </Button>
              <Button 
                variant={isAuthenticated && isComparing(parcelId!) ? "secondary" : "outline"} 
                size="sm" 
                className="min-h-[44px]"
                onClick={handleCompareClick}
              >
                <Layers className="w-4 h-4 mr-2" aria-hidden="true" />
                {isAuthenticated && isComparing(parcelId!) ? 'Remove from Compare' : 'Compare'}
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={handleBookmarkClick}
                disabled={isParcelActionDisabled}
              >
                <Bookmark className="w-4 h-4 mr-2" />
                Bookmark Parcel
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openLinkDialog('existing', false)}
                disabled={isParcelActionDisabled}
              >
                <FolderPlus className="w-4 h-4 mr-2" />
                Link to Project
              </Button>
            </div>
          </div>
        </div>
        
        {/* Tabs */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <TabsList
            variant="underline"
            aria-label="Parcel detail sections"
            className="gap-6 border-b-0 border-t border-surface-200 mt-4"
          >
            {PARCEL_TOP_LEVEL_TABS.map(tab => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                variant="underline"
                className="px-0 py-3"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </header>

      <div role="region" aria-label="Parcel Intelligence Matrix" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-4xl mx-auto space-y-6">
          <DataStatusBanner 
            sourceId="cct-parcels"
            description={
              parcelData
                ? isVerifiedRecord
                  ? `Live parcel data loaded from ${parcelData.provenance?.sourceName || 'the municipal source'}. Attributes are subject to confirmation.`
                  : `Synthetic demo record from ${parcelData.provenance?.sourceName || 'a non-municipal source'}. Not a verified municipal parcel — do not rely on it for decisions.`
                : error
                  ? 'No parcel record was loaded.'
                  : 'Dataset status: Live connection establishing...'
            }
          />
          {hasInsufficientValuation && (
            <DataStatusBanner
              variant="warning"
              title="Insufficient Data — valuation unavailable"
              description="No municipal roll value (OFFICIAL_VALUE) for this parcel. Valuation shows Insufficient Data; no estimated money is invented."
            />
          )}

          {!isAuthenticated && (
            <div
              role="region"
              aria-label="Guest parcel preview options"
              className="rounded-lg border border-primary-tint bg-primary-tint p-4 sm:p-5 flex flex-col gap-3 shadow-sm"
            >
              <div className="space-y-1">
                <p className="text-sm font-semibold text-fg-primary-tint">
                  Guest Preview — Public Cadastre &amp; Municipal Rates
                </p>
                <p className="text-sm text-surface-700">
                  You are viewing public City of Cape Town parcel data and FY2025/26 municipal rates. Sign in to save bookmarks, compare parcels, link projects, and run live proximity or AI insights — or order a verified dossier directly below.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Link
                  to="/sign-in"
                  state={signInState}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  Sign in
                </Link>
                <button
                  type="button"
                  onClick={() => openCheckoutModal('TIER_1_FACTUAL')}
                  disabled={isParcelActionDisabled}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-primary-tint bg-elevated px-4 py-2 text-sm font-semibold text-fg-primary-tint hover:bg-primary-tint-strong disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  R199 Snapshot Dossier
                </button>
                <button
                  type="button"
                  onClick={() => openCheckoutModal('TIER_2_FEASIBILITY')}
                  disabled={isParcelActionDisabled}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-primary-tint bg-elevated px-4 py-2 text-sm font-semibold text-fg-primary-tint hover:bg-primary-tint-strong disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  R450 Feasibility Dossier
                </button>
              </div>
            </div>
          )}

          {dossierExportNotice && (
            <div
              role="alert"
              data-testid="dossier-export-access-notice"
              className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm font-medium text-fg-primary">{dossierExportNotice.message}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {dossierExportNotice.kind === 'auth' ? (
                  <Link
                    to="/sign-in"
                    state={signInState}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-primary-fill px-3.5 py-2 text-sm font-semibold text-fg-inverse hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    Sign in to continue
                  </Link>
                ) : (
                  <Link
                    to={dossierExportNotice.upgradeUrl}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-primary-fill px-3.5 py-2 text-sm font-semibold text-fg-inverse hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <FileText className="w-4 h-4" aria-hidden="true" />
                    Review Billing &amp; Plans
                  </Link>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={() => setDossierExportNotice(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {!isAuthenticated && guestAuthPrompt && (
            <div
              role="status"
              className="rounded-lg border border-state-info-border bg-state-info-bg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <p className="text-sm font-medium text-fg-primary">{guestAuthPrompt}</p>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to="/sign-in"
                  state={signInState}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-primary-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  Sign in to continue
                </Link>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={() => setGuestAuthPrompt(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {isLoading ? (
            <TabsContent value={activeTab} className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <Skeleton className="h-6 w-1/4 mb-4" />
                <Skeleton className="h-4 w-full mb-2" />
                <Skeleton className="h-4 w-full mb-2" />
                <Skeleton className="h-4 w-1/2" />
            </TabsContent>
          ) : error ? (
            <TabsContent value={activeTab} className="mt-0">
              <ErrorState
                headingLevel={2}
                title={error.includes("could not be found") ? "Parcel Record Not Found" : "Data Acquisition Failed"}
                description={error}
                onRetry={retry}
              />
            </TabsContent>
          ) : (
            <>
            <TabsContent value="summary" className="mt-0 space-y-6">
              {parcelData && isProvincialFarm && (
                <Suspense fallback={<TabPanelSkeleton heightClass="h-48" />}>
                  <ProvincialFarmComplianceCard
                    parcel={parcelData}
                    onSelectFarm={(farm) => {
                      navigate(`/app/parcel/${encodeURIComponent(farm.id)}`);
                    }}
                  />
                </Suspense>
              )}
              {parcelData && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {isAuthenticated ? (
                    <InsightPanel 
                      feature={parcelData} 
                      valuationResult={valuation}
                      riskAssessment={propertyRisk}
                    />
                  ) : (
                    <div className="bg-surface-50 rounded-lg border border-surface-200 overflow-hidden shadow-sm flex flex-col justify-between p-5 gap-4">
                      <div className="space-y-2">
                        <h2 className="text-sm font-semibold text-fg-primary uppercase tracking-wider">
                          AI Spatial Insights
                        </h2>
                        <p className="text-sm text-fg-secondary leading-relaxed">
                          Sign in to generate solar potential, nearby amenities, elevation profile, and parcel intelligence summaries for this ERF.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Link
                          to="/sign-in"
                          state={signInState}
                          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          <LogIn className="w-4 h-4" aria-hidden="true" />
                          Sign in for AI Insights
                        </Link>
                      </div>
                    </div>
                  )}
                  {propertyRisk && (
                    <div className="bg-surface-50 rounded-lg border border-surface-200 overflow-hidden shadow-sm flex flex-col">
                       <div className="p-3 border-b border-surface-200 bg-surface-50 flex items-center gap-2 text-xs font-semibold text-state-warning uppercase tracking-widest">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Risk Assessment Summary
                       </div>
                       <div className="p-4 flex-1 overflow-y-auto max-h-[350px]">
                          <PropertyRiskPanel risk={propertyRisk} className="mt-0 border-none bg-transparent p-0" />
                       </div>
                    </div>
                  )}
                </div>
              )}
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                 <div className="md:col-span-2 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
                  <Info className="w-5 h-5 text-surface-400" />
                  Parcel Summary
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <div>
                    <span className="text-sm font-medium text-fg-secondary block">Parcel Identifier</span>
                    <span className="mt-1 text-sm text-fg-primary font-mono bg-surface-100 px-2 py-1 rounded inline-block font-semibold">{parcelData?.id || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-sm font-medium text-fg-secondary block">Address / Locality</span>
                    <span className="mt-1 text-sm text-fg-primary font-medium block">{parcelData?.address || <span className="italic text-fg-secondary">Not available</span>}</span>
                  </div>
                  <div>
                    <span className="text-sm font-medium text-fg-secondary block">Area / Suburb</span>
                    <span className="mt-1 text-sm text-fg-primary font-medium block">{parcelData?.allotmentArea || <span className="italic text-fg-secondary">Not available</span>}</span>
                  </div>
                  <div>
                    <span className="text-sm font-medium text-fg-secondary block">Parcel Size</span>
                    <span className="mt-1 text-sm text-fg-primary font-medium block">
                       {parcelData?.properties?.SHAPE_Area ? `${Math.round(parcelData.properties.SHAPE_Area)} m²` : 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="text-sm font-medium text-fg-secondary block">Current Zoning</span>
                    <span className="mt-1 text-sm text-state-success font-bold block">
                      {parcelData?.zoning || 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="text-sm font-medium text-fg-secondary block">Est. Municipal Rates (FY2025/26)</span>
                    <span className="mt-1 text-sm text-fg-primary font-medium block">
                      {fy2025Rates
                        ? `R ${Math.round(fy2025Rates.monthlyPropertyRatesZar).toLocaleString('en-ZA')}/mo (Total est. R ${Math.round(fy2025Rates.totalMonthlyUtilityEstimateZar).toLocaleString('en-ZA')}/mo)`
                        : 'Insufficient valuation data'}
                    </span>
                  </div>
                </div>
              </div>
              
              {/* Quick stats / Actions sidebar */}
              <div className="space-y-6">
                <div className="bg-surface-50 rounded-lg border border-surface-200 p-5 shadow-sm">
                  <h3 className="text-xs font-bold text-fg-secondary uppercase tracking-wider mb-4 flex items-center gap-2">
                    <FolderPlus className="w-3.5 h-3.5" />
                    Quick Actions
                  </h3>
                  <div className="space-y-3">
                    <Button
                      variant="outline"
                      className="w-full justify-start text-xs min-h-[44px] border-surface-200 hover:bg-surface-100"
                      onClick={() => openLinkDialog('create', true)}
                      disabled={isParcelActionDisabled}
                    >
                      <FolderPlus className="w-3.5 h-3.5 mr-2 shrink-0" aria-hidden="true" />
                      Create Project from ERF
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full justify-start text-xs min-h-[44px] border-surface-200 hover:bg-surface-100"
                      onClick={handleRequestValuationAudit}
                      disabled={isParcelActionDisabled}
                    >
                      <Scale className="w-3.5 h-3.5 mr-2 shrink-0" aria-hidden="true" />
                      Request Valuation Audit
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full justify-start text-xs min-h-[44px] border-surface-200 hover:bg-surface-100"
                      onClick={() => {
                        const erf = String(parcelData?.erfNumber || parcelId || '').trim();
                        if (erf) navigate(`/app/heritage?erf=${encodeURIComponent(erf)}`);
                      }}
                      disabled={isParcelActionDisabled}
                    >
                      <ShieldCheck className="w-3.5 h-3.5 mr-2 shrink-0" aria-hidden="true" />
                      Run Heritage Screening
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full justify-start text-xs min-h-[44px] border-surface-200 hover:bg-surface-100"
                      onClick={() => {
                        const erf = String(parcelData?.erfNumber || parcelId || '').trim();
                        if (erf) navigate(`/app/planning/wizard?erf=${encodeURIComponent(erf)}`);
                      }}
                      disabled={isParcelActionDisabled}
                    >
                      <Layers className="w-3.5 h-3.5 mr-2 shrink-0" aria-hidden="true" />
                      Open Rezoning Wizard
                    </Button>
                  </div>
                </div>

                <div className="bg-surface-50 rounded-lg border border-surface-200 p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-fg-secondary uppercase tracking-wider flex items-center gap-2">
                      <FolderKanban className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                      Workspace Status
                    </h3>
                    <Badge
                      variant="secondary"
                      className={
                        isVerifiedRecord
                          ? 'bg-state-success-bg text-state-success border border-state-success-border font-mono text-[11px]'
                          : 'bg-state-warning-bg text-state-warning border border-state-warning-border font-mono text-[11px]'
                      }
                    >
                      {isVerifiedRecord ? 'Verified Record' : 'Demo — Unverified'}
                    </Badge>
                  </div>
                  <p className="text-sm text-surface-700 leading-relaxed">
                    {linkedProjectCount === 0
                      ? 'This parcel is not linked to any project workspace yet.'
                      : `Linked to ${linkedProjectCount} workspace ${linkedProjectCount === 1 ? 'project' : 'projects'}.`}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full min-h-[44px] text-xs"
                    onClick={() => openLinkDialog('existing', false)}
                    disabled={isParcelActionDisabled}
                  >
                    <FolderPlus className="w-3.5 h-3.5 mr-2" aria-hidden="true" />
                    {linkedProjectCount === 0 ? 'Link to a Project' : 'Manage Project Links'}
                  </Button>
                </div>
              </div>
            </div>
            {isAuthenticated && parcelData && (
              <GridCapacitySection feature={parcelData} />
            )}
          </TabsContent>
          <TabsContent value="zoning" className="mt-0 space-y-6">
            <div className="bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
              <div className="bg-state-success-bg border border-state-success-border rounded-lg p-4 flex gap-3 text-state-success text-sm">
                <ShieldCheck className="w-5 h-5 shrink-0 text-state-success" />
                <div>
                  <p className="font-bold">Authoritative Zoning Record</p>
                  <p>Extracted from CCT Development Management Scheme (DMS). Use for contextual analysis only.</p>
                </div>
              </div>
              
              <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
                <Layers className="w-5 h-5 text-surface-400" />
                Zoning & Land Use Details
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6">
                 <div>
                  <span className="text-sm font-medium text-fg-secondary block">Zoning Designation</span>
                  <span className="mt-1 text-sm font-bold text-state-success block">{parcelData?.zoning || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-sm font-medium text-fg-secondary block">Category</span>
                  <span className="mt-1 text-sm text-fg-primary font-medium block">{parcelData?.zoningCategory || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-sm font-medium text-fg-secondary block">Primary Code</span>
                  <span className="mt-1 text-sm text-fg-primary font-mono font-medium block">{parcelData?.zoningFeature?.properties?.CODE_DESC || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-sm font-medium text-fg-secondary block">Zoning Scheme</span>
                  <span className="mt-1 text-sm text-fg-primary font-medium block">{parcelData?.zoningFeature?.properties?.ZON_SCHM || 'Cape Town DMS'}</span>
                </div>
                {parcelData?.zoningFeature?.properties?.OPW_DESC && (
                  <div className="sm:col-span-2">
                    <span className="text-sm font-medium text-fg-secondary block">Overlay Zones / Policy Context</span>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {parcelData?.zoningFeature?.properties?.OPW_DESC?.split(';').map((overlay: string) => (
                        <Badge key={overlay} variant="outline" className="bg-state-warning-bg text-state-warning border-state-warning-border font-semibold">
                          {overlay.trim()}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <Suspense fallback={<TabPanelSkeleton heightClass="h-64" />}>
              <SocialUseCapacityScreenerCard
                parcelId={parcelData?.id ?? parcelId ?? null}
                zoningCode={parcelData?.zoning ?? null}
                parcelAreaM2={parcelData?.properties?.SHAPE_Area ?? null}
                geometry={
                  parcelData?.geometry &&
                  (parcelData.geometry.type === 'Polygon' ||
                    parcelData.geometry.type === 'MultiPolygon')
                    ? parcelData.geometry
                    : null
                }
                erfNumber={parcelData?.erfNumber ?? null}
                suburb={parcelData?.allotmentArea ?? null}
              />
            </Suspense>

            <Suspense fallback={<TabPanelSkeleton heightClass="h-48" />}>
              <SignageEligibilityCard
                parcelId={parcelId ?? null}
                erfNumber={parcelData?.erfNumber ?? null}
                zoningCode={parcelData?.zoning ?? null}
                lngLat={parcelData?.center ?? null}
              />
            </Suspense>

            <Suspense fallback={<TabPanelSkeleton heightClass="h-48" />}>
              <AIZoningPanel
                zoningCode={parcelData?.zoning || 'N/A'}
                zoningCategory={parcelData?.zoningCategory || 'N/A'}
                municipality={parcelData?.allotmentArea || 'Cape Town'}
                parcelData={parcelData}
              />
            </Suspense>
          </TabsContent>
          <TabsContent value="risk" className="mt-0 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                 {/* Main Gauge Panel */}
                 <div className="md:col-span-1">
                   <PropertyRiskPanel risk={propertyRisk!} className="mt-0 h-full" />
                 </div>

                 {/* Detailed Breakdown Panel */}
                 <div className="md:col-span-2 space-y-6">
                    <div className="bg-surface-50 rounded-lg border border-surface-200 p-6 shadow-sm h-full">
                      <div className="flex items-center justify-between border-b border-surface-100 pb-4 mb-6">
                        <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
                          <AlertTriangle className="w-5 h-5 text-state-warning" />
                          Risk Assessment Breakdown
                        </h2>
                        <div className="flex gap-2">
                          <Badge variant="outline" className="text-[11px] uppercase tracking-tighter">
                            Ref: PR-{parcelId?.slice(-6).toUpperCase()}
                          </Badge>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4">
                        {propertyRisk?.subScores.map((sub, i) => {
                          const display = formatRiskSubScoreDisplay(sub);
                          return (
                            <div key={i} className="flex gap-4 p-4 rounded-lg bg-surface-50 border border-surface-100 group transition-all hover:bg-surface-50 hover:border-surface-200 hover:shadow-sm">
                              <div className={cn("w-1 h-auto rounded-full", display.barClass)} />
                              <div className="flex-1">
                                <div className="flex justify-between items-center mb-2 gap-2">
                                  <h3 className="text-sm font-bold text-fg-primary uppercase tracking-tight">{sub.category}</h3>
                                  <span className={cn(
                                    "text-xs font-mono font-bold px-2 py-0.5 rounded border shrink-0",
                                    display.badgeClass
                                  )}>
                                    {display.scoreText}
                                  </span>
                                </div>
                                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                                  {sub.factors.map((f, j) => (
                                    <li key={j} className="text-[11px] text-fg-secondary flex items-start gap-1.5">
                                      <span className="text-surface-300 mt-1">•</span> {f}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      
                      <div className="mt-8 p-4 rounded-lg border border-primary-tint bg-primary-tint">
                        <h3 className="text-xs font-bold text-fg-primary-tint uppercase mb-2 flex items-center gap-1.5">
                          <Info className="h-3.5 w-3.5" /> Environmental Outlook
                        </h3>
                        <p className="text-[11px] text-fg-secondary leading-relaxed italic">
                           The risk assessment factors in current climate trajectories and topological constraints. Flood hazard classification is based on the 1:100 year flood line projections from municipal datasets. Coastal exposure risk incorporates sea-level rise projections for 2050.
                        </p>
                      </div>
                    </div>
                 </div>
              </div>
          </TabsContent>
          <TabsContent value="market" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
              <div className="flex items-center justify-between border-b border-surface-100 pb-4">
                 <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
                    <Home className="w-5 h-5 text-state-success" />
                    Valuation & Market Data
                 </h2>
                 <Badge variant="outline" className="bg-surface-50 text-surface-500">
                    {valuation?.confidenceCategory || 'Medium'} Confidence
                 </Badge>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                 <div className="flex flex-col items-center justify-center p-8 bg-state-success-bg rounded-xl border border-state-success-border">
                    <span className="text-sm text-state-success font-medium mb-1">Estimated Value</span>
                    <span className="text-3xl font-bold text-state-success">
                      {valuation?.estimatedValue ? `R ${(valuation.estimatedValue / 1000000).toFixed(2)}M` : 'N/A'}
                    </span>
                    <span className="text-xs text-state-success mt-2">Method: {valuation?.valuationMethod || 'Spatial Model'}</span>
                 </div>
                 
                 <div className="space-y-4">
                    <h3 className="text-sm font-bold text-fg-primary uppercase">Valuation Context</h3>
                    <p className="text-sm text-fg-secondary">
                      Automated valuation models (AVM) incorporate spatial variables, zoning rights, and proximal market activity to estimate current worth.
                    </p>
                    <div className="bg-state-warning-bg text-state-warning text-xs p-3 rounded border border-state-warning-border">
                       Note: Estimations rely heavily on spatial attributes. Physical improvements not captured in GIS metadata will not be reflected.
                    </div>
                  </div>
              </div>

              <div className="pt-6 border-t border-surface-100">
                <h3 className="text-sm font-bold text-fg-primary uppercase mb-4">Value Trajectory & Forecast</h3>
                <div className="bg-surface-50 p-6 rounded-lg border border-surface-200">
                  <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                    <PriceForecastChart 
                      currentValue={valuation?.estimatedValue || 0} 
                      growthRate={priceForecast?.growthRate || 0.05} 
                    />
                  </Suspense>
                  <p className="text-xs text-surface-500 mt-4 leading-relaxed italic">
                    * Automated projections incorporate historical cycle momentum and current market velocity.
                  </p>
                </div>
              </div>

              {/* Municipal Service Charges & Rates Assessment */}
              <div className="pt-6 border-t border-surface-100 space-y-4">
                <h3 className="text-sm font-bold text-fg-primary uppercase">CoCT Rates & Basic Service Charges</h3>
                <div className="p-6 rounded-xl bg-elevated text-fg-primary border border-border-default shadow-sm">
                  <Suspense fallback={<Skeleton className="h-48 w-full" />}>
                    <RatesServicesScorecard />
                  </Suspense>
                </div>
              </div>

              {/* Advanced Geospatial Radial Comparable Sales Finder */}
              <div className="pt-6 border-t border-surface-100 space-y-4">
                <h3 className="text-sm font-bold text-fg-primary uppercase">Geospatial Radial Comparable Analysis</h3>
                <div className="p-1 rounded-xl bg-elevated border border-border-default shadow-sm">
                  <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                    <ComparableSalesPanel />
                  </Suspense>
                </div>
              </div>
          </TabsContent>
          <TabsContent value="context" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-8 shadow-sm">
                <div>
                  <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2 mb-6">
                    <MapIcon className="w-5 h-5 text-surface-400" />
                    Context Analysis
                  </h2>
                  
                  {parcelData?.center && parcelData.center.lat !== 0 && (
                    <div className="mb-8 space-y-4">
                       <h3 className="text-sm font-bold text-fg-primary uppercase tracking-tight flex items-center gap-2">
                         <MapPin className="w-4 h-4 text-state-error" />
                         Street Level Context
                       </h3>
                       {isAuthenticated ? (
                         <div className="aspect-video bg-surface-100 rounded-xl overflow-hidden border border-surface-200 shadow-inner relative group">
                            <Suspense fallback={<Skeleton className="w-full h-full" />}>
                              <GoogleStreetView
                                 location={parcelData.center}
                                 label={parcelData.erfNumber ? `ERF ${parcelData.erfNumber}` : undefined}
                                 onStreetViewLoadedChange={setIsStreetViewLoaded}
                                 className="w-full h-full"
                              />
                            </Suspense>
                            {isStreetViewLoaded && (
                              <div className="absolute top-2 right-2 bg-overlay-scrim/75 backdrop-blur-sm text-overlay-fg text-[11px] px-2 py-0.5 rounded pointer-events-none">
                                 Google Street View™
                              </div>
                            )}
                         </div>
                       ) : (
                         <div className="rounded-xl border border-surface-200 bg-surface-100 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                           <p className="text-sm text-surface-700">
                             Sign in to view street-level imagery for this parcel.
                           </p>
                           <Link
                             to="/sign-in"
                             state={signInState}
                             className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                           >
                             <LogIn className="w-4 h-4" aria-hidden="true" />
                             Sign in
                           </Link>
                         </div>
                       )}
                    </div>
                  )}

                  <div className="bg-primary-50 dark:bg-primary-950 border border-primary-100 dark:border-primary-800 rounded-lg p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h3 className="font-semibold text-primary-900 dark:text-primary-300 flex items-center gap-2">
                        <Layers className="h-4 w-4" />
                        Site Context Buffer Tool
                      </h3>
                      <p className="text-sm text-primary-700 dark:text-primary-300">Dynamically draw a 50m bounding radius around this parcel to visualize adjacent uses and constraints.</p>
                    </div>
                    <Button 
                      className="shrink-0 bg-primary-600 hover:bg-primary-500 text-surface-50"
                      disabled={!parcelData?.geometry}
                      onClick={() =>
                        parcelData &&
                        navigate('/app/map', {
                          state: buildParcelFocusHandoff({
                            parcel: parcelData,
                            showBuffer: true,
                          }),
                        })
                      }
                    >
                      <Maximize className="w-4 h-4 mr-2" />
                      View Buffer on Map
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-6 border-t border-surface-200">
                  <div>
                    <h3 className="text-sm font-bold text-fg-primary uppercase mb-4 flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-primary-500" />
                      Authoritative Proximity
                    </h3>
                    <div className="mt-1 text-sm text-fg-primary space-y-3">
                        <div className="p-2 rounded bg-surface-50 border border-surface-100 flex items-center justify-between gap-2">
                           <span className="text-xs text-fg-secondary shrink-0">Transit Access</span>
                           <span className="text-xs font-bold text-fg-primary text-right">
                             {!isAuthenticated
                               ? 'Sign in to load live proximity'
                               : isLoadingProximity
                                 ? 'Checking nearby transit...'
                                 : proximity.transit
                                   ? `${proximity.transit.name} (${proximity.transit.distanceLabel})`
                                   : 'Not available from source'}
                           </span>
                        </div>
                        <div className="p-2 rounded bg-surface-50 border border-surface-100 flex items-center justify-between gap-2">
                           <span className="text-xs text-fg-secondary shrink-0">Safety Services</span>
                           <span className="text-xs font-bold text-fg-primary text-right">
                             {!isAuthenticated
                               ? 'Sign in to load live proximity'
                               : isLoadingProximity
                                 ? 'Checking nearby services...'
                                 : proximity.safety
                                   ? `${proximity.safety.name} (${proximity.safety.distanceLabel})`
                                   : 'Not available from source'}
                           </span>
                        </div>
                     </div>
                   </div>
                   <div>
                     <h3 className="text-sm font-bold text-fg-primary uppercase mb-4 flex items-center gap-2">
                        <Layers className="w-4 h-4 text-state-warning" />
                        Nearby Places (Google)
                     </h3>
                     <div className="mt-1 text-sm text-fg-primary text-center">
                        {isAuthenticated ? (
                          parcelData?.center && (
                            <Suspense fallback={<Skeleton className="h-40 w-full" />}>
                              <GoogleNearbyPlaces location={parcelData.center} />
                            </Suspense>
                          )
                        ) : (
                          <div className="rounded-lg border border-surface-200 bg-surface-100 p-4 text-left space-y-2">
                            <p className="text-xs text-surface-700">
                              Sign in to load live nearby places and transit distances.
                            </p>
                            <Link
                              to="/sign-in"
                              state={signInState}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                            >
                              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                              Sign in
                            </Link>
                          </div>
                        )}
                     </div>
                  </div>
                </div>
          </TabsContent>
          <TabsContent value="provenance" className="mt-0 space-y-6">
              <ProvenanceCard 
                source={{
                  id: "cct-odp-parcels",
                  sourceId: "cct-odp-parcels",
                  name: "Cape Town Open Data Portal - Parcels",
                  websiteUrl: "https://odp-cctegis.opendata.arcgis.com/",
                  category: 'cadastre',
                  coverage: 'City of Cape Town',
                  isPublic: true,
                  purposeDesc: 'Used for live rendering.',
                  licenseNote: "CCT Open Data License",
                  qualityBadge: "verified"
                }}
              />
          </TabsContent>
          <TabsContent value={WORKBENCHES_TAB_ID} className="mt-0 space-y-6">
            <Tabs
              value={activeWorkbench}
              activationMode="manual"
              onValueChange={handleWorkbenchChange}
              className="space-y-6"
            >
              <section
                aria-label="Specialised workbenches directory"
                className="rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-default pb-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      Specialised Workbenches
                    </h2>
                    <p className="text-xs text-fg-secondary">
                      Select a vertical screening or underwriting module below. Every workbench preserves a shareable URL link.
                    </p>
                  </div>
                  <Badge variant="outline" className="font-mono text-xs">
                    Active: {activeWorkbenchMeta.label}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {PARCEL_WORKBENCH_CATEGORIES.map((category) => {
                    const categoryItems = PARCEL_WORKBENCHES.filter(
                      (item) => item.category === category.id
                    );
                    const includesOutdoorAdvertising =
                      OUTDOOR_ADVERTISING_LAUNCHER.category === category.id;

                    return (
                      <div
                        key={category.id}
                        className="rounded-lg border border-border-default bg-canvas p-3.5 space-y-2.5"
                      >
                        <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                          {category.label}
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          {categoryItems.map((item) => {
                            const isSelected = activeWorkbench === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                aria-pressed={isSelected}
                                data-workbench-id={item.id}
                                onClick={() => handleWorkbenchChange(item.id)}
                                className={cn(
                                  'min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                                  isSelected
                                    ? 'bg-primary-600 text-fg-inverse border-primary-600 shadow-sm'
                                    : 'bg-elevated text-fg-primary border-border-control hover:bg-muted'
                                )}
                              >
                                {item.label}
                              </button>
                            );
                          })}
                          {includesOutdoorAdvertising && (
                            <button
                              type="button"
                              disabled={isParcelActionDisabled}
                              data-workbench-id={OUTDOOR_ADVERTISING_LAUNCHER.id}
                              onClick={handleLaunchOutdoorAdvertising}
                              className="min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated hover:bg-muted text-xs font-semibold text-fg-primary transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              <Monitor className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                              <span>{OUTDOOR_ADVERTISING_LAUNCHER.label}</span>
                              <ArrowUpRight className="w-3.5 h-3.5 text-fg-secondary" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <TabsContent value="str_hospitality" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <StrHospitalityWorkbenchTab
                    zoningCode={parcelData?.zoning ?? null}
                    officialRollValue={officialRollValue ?? null}
                    erfNumber={parcelData?.erfNumber ?? null}
                    suburb={parcelData?.allotmentArea ?? null}
                    coordinates={
                      isValidCoordinate(parcelData?.center?.lat, parcelData?.center?.lng)
                        ? [parcelData!.center!.lng, parcelData!.center!.lat]
                        : null
                    }
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="social_facility" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <SocialFacilityWorkbenchTab
                    zoningCode={parcelData?.zoning ?? null}
                    parcelAreaM2={parcelData?.properties?.SHAPE_Area ?? null}
                    coordinates={
                      isValidCoordinate(parcelData?.center?.lat, parcelData?.center?.lng)
                        ? [parcelData!.center!.lng, parcelData!.center!.lat]
                        : null
                    }
                    erfNumber={parcelData?.erfNumber ?? null}
                    suburb={parcelData?.allotmentArea ?? null}
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="energy_compliance" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <EnergyComplianceWorkbenchTab
                    parcelId={parcelId || parcelData?.id || 'unknown'}
                    erfNumber={parcelData?.erfNumber ?? null}
                    suburb={parcelData?.allotmentArea ?? null}
                    zoningCode={parcelData?.zoning ?? null}
                    parcelAreaM2={
                      typeof parcelData?.properties?.SHAPE_Area === 'number'
                        ? parcelData.properties.SHAPE_Area
                        : null
                    }
                    coordinates={
                      parcelData?.center &&
                      Number.isFinite(parcelData.center.lng) &&
                      Number.isFinite(parcelData.center.lat)
                        ? [parcelData.center.lng, parcelData.center.lat]
                        : null
                    }
                    roofPolygonCoordinates={
                      parcelData?.geometry?.type === 'Polygon' &&
                      Array.isArray(parcelData.geometry.coordinates)
                        ? (parcelData.geometry.coordinates as [number, number][][])
                        : parcelData?.geometry?.type === 'MultiPolygon' &&
                            Array.isArray(parcelData.geometry.coordinates?.[0])
                          ? (parcelData.geometry.coordinates[0] as [number, number][][])
                          : undefined
                    }
                    officialRollValue={officialRollValue ?? null}
                    monthlyRatesZar={fy2025Rates?.monthlyPropertyRatesZar ?? null}
                    isAuthenticated={isAuthenticated}
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="pbsa_student" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <PbsaStudentWorkbenchTab
                    parcelId={parcelId ?? null}
                    zoningCode={parcelData?.zoning ?? null}
                    officialRollValue={officialRollValue ?? null}
                    erfNumber={parcelData?.erfNumber ?? null}
                    suburb={parcelData?.allotmentArea ?? null}
                    origin={
                      parcelData?.center &&
                      Number.isFinite(parcelData.center.lng) &&
                      Number.isFinite(parcelData.center.lat)
                        ? [parcelData.center.lng, parcelData.center.lat]
                        : parcelData?.centroidLng && parcelData?.centroidLat
                          ? [parcelData.centroidLng, parcelData.centroidLat]
                          : null
                    }
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="liquor_siting" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <LiquorSitingWorkbench
                    parcelId={parcelData?.id ?? parcelId ?? null}
                    erfNumber={parcelData?.erfNumber ?? null}
                    suburb={parcelData?.allotmentArea ?? null}
                    zoningCode={parcelData?.zoning ?? null}
                    coordinates={
                      parcelData?.center
                        ? [parcelData.center.lng, parcelData.center.lat]
                        : null
                    }
                    officialRollValue={officialRollValue ?? null}
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="energy_wheeling" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-64" />}>
                  <EnergyWheelingSummaryPanel
                    coordinates={
                      parcelData?.center
                        ? [parcelData.center.lng, parcelData.center.lat]
                        : null
                    }
                    erfNumber={parcelData?.erfNumber ?? null}
                    suburb={parcelData?.allotmentArea ?? null}
                    parcelSg26={parcelData?.id ?? null}
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="tax_udz" className="mt-0 space-y-6 bg-elevated rounded-lg border border-border-default p-6 shadow-sm">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <UdzTaxSimulatorStudio
                    feature={parcelData}
                    coord={
                      parcelData?.center
                        ? [parcelData.center.lng, parcelData.center.lat]
                        : parcelData?.centroidLng && parcelData?.centroidLat
                        ? [parcelData.centroidLng, parcelData.centroidLat]
                        : undefined
                    }
                    onNavigateMapZone={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="bulk_services_dc" className="mt-0 space-y-6 bg-elevated rounded-lg border border-border-default p-6 shadow-sm">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <BulkServicesDcEstimator
                    parcel={
                      parcelData
                        ? {
                            erfNumber: parcelData.erfNumber,
                            suburb: parcelData.suburb,
                            allotmentArea: parcelData.allotmentArea,
                            zoning: parcelData.zoning,
                            areaSqm: parcelData.properties?.SHAPE_Area,
                          }
                        : null
                    }
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="inclusionary" className="mt-0 space-y-6 bg-elevated rounded-lg border border-border-default p-6 shadow-sm">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <InclusionaryIncentiveCalculator
                    parcel={
                      parcelData
                        ? {
                            erfNumber: parcelData.erfNumber,
                            suburb: parcelData.suburb,
                            allotmentArea: parcelData.allotmentArea,
                            zoning: parcelData.zoning,
                            areaSqm: parcelData.properties?.SHAPE_Area ?? parcelData.areaSqm ?? null,
                            coordinates:
                              parcelData.center &&
                              typeof parcelData.center.lng === 'number' &&
                              typeof parcelData.center.lat === 'number'
                                ? [parcelData.center.lng, parcelData.center.lat]
                                : typeof parcelData.centroidLng === 'number' &&
                                    typeof parcelData.centroidLat === 'number'
                                  ? [parcelData.centroidLng, parcelData.centroidLat]
                                  : null,
                          }
                        : null
                    }
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="future_ml" className="mt-0 space-y-6">
                <Suspense fallback={<TabPanelSkeleton heightClass="h-80" />}>
                  <FutureValuationMLPanel
                    parcelData={parcelData}
                    currentValuation={valuation?.estimatedValue ?? officialRollValue ?? undefined}
                    zoning={parcelData?.zoning}
                    suburb={parcelData?.allotmentArea}
                    areaSqm={parcelData?.properties?.SHAPE_Area}
                  />
                </Suspense>
              </TabsContent>
              <TabsContent value="workspace" className="mt-0 space-y-6 bg-surface-50 rounded-lg border border-surface-200 p-6 shadow-sm">
                {isAuthenticated ? (
                  <Suspense fallback={<TabPanelSkeleton heightClass="h-72" />}>
                    <PropertyWorkspacePanel 
                      parcel={parcelData} 
                      valuation={valuation}
                      risk={propertyRisk}
                    />
                  </Suspense>
                ) : (
                  <div className="flex flex-col items-start gap-3 py-4">
                    <h2 className="text-base font-semibold text-fg-primary">
                      Workspace Collaboration Requires Sign-In
                    </h2>
                    <p className="text-sm text-fg-secondary max-w-xl">
                      Sign in to attach notes, documents, and Google Workspace assets to this parcel.
                    </p>
                    <Link
                      to="/sign-in"
                      state={signInState}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <LogIn className="w-4 h-4" aria-hidden="true" />
                      Sign in to open Workspace
                    </Link>
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </TabsContent>
          </>
          )}
        </div>
      </div>

      {isAuthenticated && bookmarkDialogOpen && (
        <Suspense fallback={null}>
          <AddBookmarkDialog 
            isOpen={bookmarkDialogOpen} 
            onClose={() => setBookmarkDialogOpen(false)} 
            currentFeatureId={parcelId || ''}
          />
        </Suspense>
      )}

      {isAuthenticated && linkDialogOpen && (
        <Suspense fallback={null}>
          <LinkToProjectDialog
            isOpen={linkDialogOpen}
            onClose={() => setLinkDialogOpen(false)}
            entityId={parcelId || parcelData?.id || ''}
            entityLabel={parcelData?.erfNumber ? `ERF ${parcelData.erfNumber}` : `Parcel ${parcelId || ''}`}
            entityType="feature"
            entitySuburb={parcelData?.allotmentArea || undefined}
            entityAddress={parcelData?.address || undefined}
            defaultProjectTitle={
              parcelData?.erfNumber
                ? `ERF ${parcelData.erfNumber}${parcelData?.allotmentArea ? ` — ${parcelData.allotmentArea}` : ''}`
                : ''
            }
            initialMode={linkDialogMode}
            navigateOnCreate={linkDialogNavigateOnCreate}
          />
        </Suspense>
      )}

      <Dialog
        open={Boolean(farmExportChoice)}
        onOpenChange={(open) => {
          if (!open && !isDownloadingDraft) {
            setFarmExportChoice(null);
          }
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>
              {farmExportChoice?.reason === 'payment_required'
                ? 'Upgrade Required for Certified Dossier'
                : 'Sign In for a Certified Farm Dossier'}
            </DialogTitle>
            <DialogDescription>
              {farmExportChoice?.reason === 'payment_required'
                ? farmExportChoice.message ||
                  'An active workspace plan or export credit is required to issue a sealed, verifiable provincial farm dossier. You can upgrade now or download an unverified draft PDF for preview.'
                : 'Sign in to issue a sealed provincial farm dossier registered on the verification ledger, or download an unverified draft PDF for preview.'}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning space-y-1">
            <p className="font-semibold">Unverified Draft Notice</p>
            <p>
              Draft PDFs include available Sentinel-2 vegetation and wildfire snapshots, are clearly
              marked as UNVERIFIED DRAFT, and do not carry a verification link.
            </p>
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isDownloadingDraft}
              onClick={() => {
                void handleDownloadDraftProvincialFarmDossier();
              }}
              className="min-h-[44px]"
            >
              {isDownloadingDraft ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4 mr-2" aria-hidden="true" />
              )}
              {isDownloadingDraft ? 'Generating Draft...' : 'Download Unverified Draft PDF'}
            </Button>
            {farmExportChoice?.reason === 'payment_required' ? (
              <Link
                to={farmExportChoice.upgradeUrl || '/app/settings?tab=billing'}
                onClick={() => setFarmExportChoice(null)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-surface-50 hover:bg-primary-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                Upgrade for Certified Copy
              </Link>
            ) : (
              <Link
                to="/sign-in"
                state={signInState}
                onClick={() => setFarmExportChoice(null)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-surface-50 hover:bg-primary-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                Sign in for Certified Copy
              </Link>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isAuthenticated && parcelData && printRequestId > 0 && (
        <PrintReportErrorBoundary key={printRequestId} onError={handlePrintError}>
          <Suspense fallback={null}>
            <ParcelPrintReportController
              requestId={printRequestId}
              properties={{ ...parcelData, ...parcelData.properties }}
              lngLat={[parcelData.center?.lng || 18.423, parcelData.center?.lat || -33.918]}
              layerId="parcels"
              previewOnly={!isAuthenticated}
              onPrintComplete={() => setIsPreparingPrint(false)}
              onPrintError={handlePrintError}
            />
          </Suspense>
        </PrintReportErrorBoundary>
      )}
      {checkoutModalOpen && parcelData && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutModalOpen}
            onClose={() => setCheckoutModalOpen(false)}
            user={user ? { email: user.email } : undefined}
            erfNumber={checkoutErfNumber}
            suburb={checkoutSuburb}
            initialProfile={checkoutProfile}
            onComplete={(result) => {
              setCheckoutModalOpen(false);
              toast({
                title: 'Sealed Dossier Ready',
                description: `Verification Seal #${result.sealId.slice(0, 8)} issued. Vector PDF download ready.`,
              });
            }}
          />
        </Suspense>
      )}
    </Tabs>
  );
};
