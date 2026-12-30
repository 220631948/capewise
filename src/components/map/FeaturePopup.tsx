/**
 * ============================================================
 * FILE: src/components/map/FeaturePopup.tsx
 * PURPOSE:
 *   Popup card displayed when a parcel or feature is clicked on the map.
 *   Presents property details, valuation analytics, zoning context, and actions
 *   including a printable PDF report.
 *
 * RESPONSIBILITIES:
 *   - Render feature/property detail content in a map popup
 *   - Show valuation data via charts (recharts)
 *   - Generate and print a property PDF report
 *   - Provide navigation into the full detail drawer
 *
 * ARCHITECTURE ROLE:
 *   Map interaction surface bridging parcel features to property intelligence
 *   and reporting services.
 *
 * KEY ELEMENTS:
 *   - FeaturePopup component
 *   - PropertyPDFReport / pdfGenerator (PDF export)
 *   - recharts (valuation chart)
 *   - zoningLookup (zoning context)
 *   - react-to-print (print trigger)
 *
 * DEPENDENCIES:
 *   - React
 *   - react-to-print
 *   - recharts
 *   - utils/pdfGenerator, PropertyPDFReport
 *   - zoning lookup utilities
 *
 * DATA FLOW:
 *   Input:
 *     Selected feature + its property/valuation data.
 *   Output:
 *     Popup UI; PDF print action; detail-drawer navigation.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Removed randomized valuation fabrication, stock photo slide, and
 *     external placeholder onError swaps. Added cancellation-guarded live CoCT
 *     valuation enrichment with bounded timeout & session cache, honest null PDF
 *     handoff, illustrative trajectory labeling, and /api/property/streetview-availability
 *     probe with /api/map/static-thumbnail ("Cadastral Aerial Context") and local
 *     "Imagery Unavailable" fallbacks.
 *   - Popup content is derived from feature properties; missing fields degrade gracefully.
 *   - 2026-09-03: Removed unused hidden PropertyPDFReport and react-to-print ref which caused
 *     React error #185 (infinite update loop in Recharts inside hidden container). Direct PDF
 *     generation is handled cleanly via generatePropertyPDFReport.
 *   - 2026-09-05 a11y: added accessible names to carousel prev/next/dot controls.
 *   - 2026-09-07 perf: Converted generatePropertyPDFReport to dynamic import in handleDownloadPdf
 *     and extracted ValuationTrendMiniChart to lazy component to eliminate recharts/d3 and pdf-lib
 *     from the initial map bundle.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphic shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, min-44px touch targets with focus-ring, full token safety eliminating raw text-white/bg-white/bg-black).
 *
 * AI AGENT NOTES:
 *   - Popup anchor position is managed by the map's popup API.
 * ============================================================
 */
import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { Popup } from "react-map-gl/maplibre";
import { MapPin, TrendingUp, Building2, Ruler, Camera, FileDown, Loader2, UserCheck, Search, ExternalLink, X, Compass, ChevronLeft, ChevronRight, Image as ImageIcon, Waves, BadgeCheck, Map as MapIcon } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { getZoningDetails } from '@/utils/zoningLookup';
import { isCapeFlatsLowLyingCatchment } from '@/services/riskService';
import { formatZarCompact } from '@/utils/formatters';
import { appendMediaToken, useMapsMediaToken } from '@/utils/mapsMediaAuth';
import type { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import type { PropertyPDFData } from '@/utils/pdfGenerator';
import {
  buildCadastralThumbnailUrl,
  DEFAULT_POPUP_LOOKUP_TIMEOUT_MS,
  extractParcelLookupId,
  extractVerifiedValuation,
  hasValidParcelCoordinates,
  lookupLivePopupValuation,
  probeStreetViewAvailability,
  type ValuationResolutionState,
} from './parcelImageryAndValuation';

const FEATURE_POPUP_COMPACT_OPTIONS = {
  millionDecimals: 2,
  trimTrailingZeros: false,
  smallValueFormat: 'plain',
} as const;

const ValuationTrendMiniChart = lazy(() => import('./ValuationTrendMiniChart'));
const GoogleMapsCanvas = lazy(() => import('./GoogleMapsCanvas'));

export type PopupImageryMode = 'checking' | 'streetview' | 'cadastral' | 'unavailable';

export interface FeaturePopupProps {
  popupInfo: { lngLat: [number, number]; feature: any; layerId: string };
  onClose: () => void;
  onBookmark: () => void;
  onVerify: () => void;
  onOpenDrawer?: () => void;
  onStartMeasure?: () => void;
  onFindSimilar?: (attributes: {
    erfNo: string;
    suburb: string;
    zoning: string;
    zoningCategory?: string;
    areaSqm?: number | null;
    ownerCategory?: string;
    properties: any;
    lngLat: [number, number];
  }) => void;
  /** Optional dependency injection overrides for deterministic unit testing. */
  fetchLiveRecord?: typeof getLiveErfRecordById;
  fetchFn?: typeof fetch;
  valuationTimeoutMs?: number;
  availabilityTimeoutMs?: number;
  onGeneratePdf?: (data: PropertyPDFData) => Promise<void>;
  /**
   * Indicates whether this popup is rendered over a Google Map or a non-Google
   * basemap (e.g. MapLibre Esri/OpenTopoMap/OpenFreeMap). When 'non-google',
   * inline Google Street View is suppressed over the basemap and Street View
   * opens inside an isolated Google Maps JS modal.
   */
  basemapProvider?: 'google' | 'non-google';
}

export const FeaturePopupContent: React.FC<FeaturePopupProps> = ({
  popupInfo,
  onBookmark,
  onOpenDrawer,
  onStartMeasure,
  onFindSimilar,
  fetchLiveRecord,
  fetchFn,
  valuationTimeoutMs = DEFAULT_POPUP_LOOKUP_TIMEOUT_MS,
  availabilityTimeoutMs = DEFAULT_POPUP_LOOKUP_TIMEOUT_MS,
  onGeneratePdf,
  basemapProvider = 'non-google',
}) => {
  const isGoogleBasemap = basemapProvider === 'google';
  const { token: streetViewMediaToken, loading: streetViewMediaTokenLoading } =
    useMapsMediaToken('streetview:static');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [showStreetViewModal, setShowStreetViewModal] = useState(false);
  const [svHeading, setSvHeading] = useState(0);
  const [svPitch, setSvPitch] = useState(0);
  const [carouselIndex, setCarouselIndex] = useState(0);

  const lng = popupInfo.lngLat[0];
  const lat = popupInfo.lngLat[1];
  const coordsValid = hasValidParcelCoordinates(lng, lat);

  const layerName = popupInfo.layerId.replace("layer-", "").replace(/_/g, " ");
  const isDrawingAnnotation = popupInfo.layerId === 'drawing-annotation';

  // Extract zoning and property parameters
  const props = popupInfo.feature.properties || {};
  const zoningRaw = props.ZONING || props.zoning || props.INT_ZONE_DESC || props.CODE_DESC || props.ZONING_CODE || '';
  const hasZoningInfo = Boolean(zoningRaw) || popupInfo.layerId.includes('zoning') || popupInfo.layerId.includes('cadastre') || popupInfo.layerId.includes('erf');
  const zoningDetails = getZoningDetails(zoningRaw);

  const erfNo = props.ERF_NO || props.erf_no || props.erfNumber || props.PARCEL_ID || props.OBJECTID || 'N/A';
  const suburb = props.SUBURB || props.suburb || props.address || 'Cape Town Metro';
  const parcelLookupId = extractParcelLookupId(props, popupInfo.feature?.id);
  const tileValuation = extractVerifiedValuation(props);

  const parcelIdentityKey = `${popupInfo.layerId}::${parcelLookupId ?? ''}::${String(erfNo)}::${String(suburb)}::${lng.toFixed(6)},${lat.toFixed(6)}`;

  // Cancellation-guarded live valuation enrichment when tile omits finite valuation
  const [valuationState, setValuationState] = useState<ValuationResolutionState>(() => {
    if (tileValuation !== null) {
      return { status: 'official', value: tileValuation, source: 'tile' };
    }
    if (isDrawingAnnotation || !parcelLookupId) {
      return { status: 'unknown', value: null, source: 'none' };
    }
    return { status: 'loading', value: null, source: 'none' };
  });

  useEffect(() => {
    if (tileValuation !== null) {
      setValuationState({ status: 'official', value: tileValuation, source: 'tile' });
      return;
    }

    if (isDrawingAnnotation || !parcelLookupId) {
      setValuationState({ status: 'unknown', value: null, source: 'none' });
      return;
    }

    const controller = new AbortController();
    setValuationState({ status: 'loading', value: null, source: 'none' });

    void lookupLivePopupValuation({
      parcelId: parcelLookupId,
      erfNo: String(erfNo),
      suburb: String(suburb),
      signal: controller.signal,
      timeoutMs: valuationTimeoutMs,
      fetchLiveRecord,
    }).then((result) => {
      if (controller.signal.aborted || result.status === 'aborted') return;
      if (result.status === 'official') {
        setValuationState({ status: 'official', value: result.value, source: 'live-coct' });
      } else {
        setValuationState({ status: 'unknown', value: null, source: 'none' });
      }
    });

    return () => {
      controller.abort();
    };
  }, [parcelIdentityKey, tileValuation, isDrawingAnnotation, parcelLookupId, erfNo, suburb, valuationTimeoutMs, fetchLiveRecord]);

  const cadastralThumbUrl = useMemo(
    () =>
      coordsValid
        ? buildCadastralThumbnailUrl(lng, lat, {
            width: 600,
            height: 400,
            label: `ERF ${String(erfNo)}`,
          })
        : null,
    [coordsValid, lng, lat, erfNo],
  );

  const cadastralModalUrl = useMemo(
    () =>
      coordsValid
        ? buildCadastralThumbnailUrl(lng, lat, {
            width: 1024,
            height: 768,
            label: `ERF ${String(erfNo)}`,
          })
        : null,
    [coordsValid, lng, lat, erfNo],
  );

  // Street View availability probe -> Cadastral Aerial Context -> Imagery Unavailable.
  // When mounted over a non-Google basemap (MapLibre Esri/OpenTopoMap/OpenFreeMap),
  // render Cadastral Aerial Context inline so Google Street View never overlays a non-Google map.
  const [imageryMode, setImageryMode] = useState<PopupImageryMode>(() => {
    if (isDrawingAnnotation || !coordsValid) return 'unavailable';
    if (!isGoogleBasemap) return cadastralThumbUrl ? 'cadastral' : 'unavailable';
    return 'checking';
  });

  useEffect(() => {
    setCarouselIndex(0);
    setSvHeading(0);
    setSvPitch(0);

    if (isDrawingAnnotation || !coordsValid) {
      setImageryMode('unavailable');
      return;
    }

    if (!isGoogleBasemap) {
      setImageryMode(cadastralThumbUrl ? 'cadastral' : 'unavailable');
      return;
    }

    const controller = new AbortController();
    setImageryMode('checking');

    void probeStreetViewAvailability(lng, lat, {
      signal: controller.signal,
      timeoutMs: availabilityTimeoutMs,
      fetchFn,
    }).then((result) => {
      if (controller.signal.aborted || result.status === 'aborted') return;
      if (result.status === 'available') {
        setImageryMode('streetview');
      } else if (cadastralThumbUrl) {
        setImageryMode('cadastral');
      } else {
        setImageryMode('unavailable');
      }
    });

    return () => {
      controller.abort();
    };
  }, [parcelIdentityKey, isDrawingAnnotation, isGoogleBasemap, coordsValid, lng, lat, cadastralThumbUrl, availabilityTimeoutMs, fetchFn]);

  const streetViewSlides = useMemo(
    () => [
      {
        title: 'Front Ground POV (0°)',
        category: 'Street View POV',
        url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=0&pitch=0&fov=90&size=600x400`,
        heading: 0,
        pitch: 0,
      },
      {
        title: 'East Facing POV (90°)',
        category: 'Street View POV',
        url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=90&pitch=0&fov=90&size=600x400`,
        heading: 90,
        pitch: 0,
      },
      {
        title: 'South Facing POV (180°)',
        category: 'Street View POV',
        url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=180&pitch=0&fov=90&size=600x400`,
        heading: 180,
        pitch: 0,
      },
      {
        title: 'West Facing POV (270°)',
        category: 'Street View POV',
        url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=270&pitch=0&fov=90&size=600x400`,
        heading: 270,
        pitch: 0,
      },
    ],
    [lat, lng],
  );

  const activeSlide = streetViewSlides[carouselIndex] ?? streetViewSlides[0];

  const activeStreetViewUrl =
    imageryMode === 'streetview' && coordsValid && streetViewMediaToken && activeSlide?.url
      ? appendMediaToken(activeSlide.url, streetViewMediaToken)
      : null;

  const modalStreetViewUrl =
    showStreetViewModal && imageryMode === 'streetview' && coordsValid && streetViewMediaToken
      ? appendMediaToken(
          `/api/streetview/static?lat=${lat}&lng=${lng}&heading=${svHeading}&pitch=${svPitch}&fov=90&size=1024x768`,
          streetViewMediaToken,
        )
      : null;

  useEffect(() => {
    if (imageryMode === 'streetview' && !streetViewMediaTokenLoading && !streetViewMediaToken) {
      setImageryMode(cadastralThumbUrl ? 'cadastral' : 'unavailable');
    }
  }, [imageryMode, streetViewMediaTokenLoading, streetViewMediaToken, cadastralThumbUrl]);

  // Environmental low-lying stormwater catchment check
  const isLowLyingCatchment = isCapeFlatsLowLyingCatchment(
    suburb,
    undefined,
    Boolean(props.floodHazardArea || props.isFloodHazard)
  );

  // Extract owner classification & extent parameters
  const ownerTypeRaw = props.OWNER_TYPE || props.ownerType || props.OWNERSHIP_CATEGORY || props.ownershipCategory || props.OWNER_CATEGORY || props.OWNER_NAME || props.OWNER || props.PROP_TYPE || '';
  const areaSqm = props.SHAPE_Area || props.Shape_Area || props.AREA_SQM || props.areaSqm || props.extentsqm || null;

  const getOwnerClassification = (raw: string, zoning: string) => {
    const rawLower = (raw || '').toLowerCase();
    const zUpper = (zoning || '').toUpperCase();
    if (rawLower.includes('municipal') || rawLower.includes('coct') || rawLower.includes('city of cape town') || zUpper.includes('OS') || zUpper.includes('TR') || zUpper.includes('TRANSPORT') || zUpper.includes('OPEN SPACE')) {
      return { 
        category: 'Municipal / City of Cape Town', 
        description: 'Public Infrastructure & Municipal Reserve', 
        badgeColor: 'bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/30' 
      };
    }
    if (rawLower.includes('state') || rawLower.includes('provincial') || rawLower.includes('government') || zUpper.includes('US') || zUpper.includes('COMMUNITY') || zUpper.includes('CIVIC')) {
      return { 
        category: 'State / Government Domain', 
        description: 'Provincial / National Government Institution', 
        badgeColor: 'bg-state-info/10 text-state-info border-state-info/30' 
      };
    }
    if (rawLower.includes('company') || rawLower.includes('pty') || rawLower.includes('corporate') || rawLower.includes('trust') || zUpper.includes('GB') || zUpper.includes('MU') || zUpper.includes('GI') || zUpper.includes('BUSINESS')) {
      return { 
        category: 'Corporate / Commercial Entity', 
        description: 'Registered Business / Commercial Enterprise', 
        badgeColor: 'bg-state-warning/10 text-state-warning border-state-warning/30' 
      };
    }
    if (rawLower.includes('sectional') || rawLower.includes('body corporate')) {
      return { 
        category: 'Sectional Title Scheme', 
        description: 'Multi-Unit Common Title Holding', 
        badgeColor: 'bg-layer-environment/10 text-layer-environment border-layer-environment/30' 
      };
    }
    return { 
      category: 'Private Freehold Ownership', 
      description: 'Individual Title Deed Holding', 
      badgeColor: 'bg-state-success/10 text-state-success border-state-success/30' 
    };
  };

  const ownerClass = getOwnerClassification(ownerTypeRaw, zoningRaw);

  // Only verified numeric valuations (tile or completed live CoCT lookup) are used.
  const verifiedOfficialValue =
    valuationState.status === 'official' ? valuationState.value : null;

  const trendData = useMemo(() => {
    if (verifiedOfficialValue === null) return null;
    return [2020, 2021, 2022, 2023, 2024, 2025].map((year, index) => {
      const multiplier = Math.pow(1.04, index - 5);
      return {
        year: String(year),
        value: Math.round(verifiedOfficialValue * multiplier)
      };
    });
  }, [verifiedOfficialValue]);

  const yMin = trendData ? Math.min(...trendData.map(d => d.value)) : 0;
  const yMax = trendData ? Math.max(...trendData.map(d => d.value)) : 0;
  const yPadding = (yMax - yMin) * 0.15 || 1000;
  const domainMin = Math.max(0, Math.floor(yMin - yPadding));
  const domainMax = Math.ceil(yMax + yPadding);

  const handleDownloadPdf = async () => {
    try {
      setIsGeneratingPdf(true);
      const pdfPayload: PropertyPDFData = {
        erfNumber: String(erfNo),
        suburb: String(suburb),
        zoningCode: String(zoningRaw || zoningDetails?.code || 'N/A'),
        officialValue: verifiedOfficialValue,
        lngLat: popupInfo.lngLat,
        areaSqm: props.SHAPE_Area || props.Shape_Area || null,
        layerName: layerName,
        properties: props,
      };
      if (onGeneratePdf) {
        await onGeneratePdf(pdfPayload);
      } else {
        const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
        await generatePropertyPDFReport(pdfPayload);
      }
    } catch (err) {
      console.error('PDF generation error:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const imageryActionLabel =
    imageryMode === 'streetview'
      ? 'Street View'
      : imageryMode === 'cadastral'
        ? 'Cadastral View'
        : 'Site Imagery';

  return (
    <>
      <div data-overlay-id="feature-popup" className="flex flex-col w-[310px] sm:w-[360px] max-h-[80vh] sm:max-h-[540px] overflow-hidden -m-px rounded-2xl bg-elevated/90 backdrop-blur-md text-fg-primary shadow-2xl border border-border-default/70 pointer-events-auto">
        {/* Header */}
        <div className="bg-muted/80 border-b border-border-default/70 p-3.5 flex items-start justify-between shrink-0">
          <div>
            <h4 className="font-bold text-fg-primary capitalize leading-tight flex items-center gap-1.5 text-sm">
              <MapPin className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" />
              {isDrawingAnnotation ? 'Map Annotation' : `ERF ${erfNo} — ${suburb}`}
            </h4>
            <span className="text-[10px] font-bold text-fg-secondary uppercase tracking-wider mt-0.5 block">
               {isDrawingAnnotation ? popupInfo.feature.properties?.title : `Layer: ${layerName}`}
            </span>
          </div>
          {zoningDetails && (
            <span className="bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-500/35 px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold tracking-wider shrink-0">
              {zoningDetails.code}
            </span>
          )}
        </div>
        
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 custom-scrollbar text-xs">
          {/* Property Summary Section */}
          {!isDrawingAnnotation && (
            <div className="bg-muted/70 border border-border-default/80 rounded-xl p-3 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between border-b border-border-default/70 pb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                  Property Summary
                </span>
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  <button
                    type="button"
                    onClick={() => setShowStreetViewModal(true)}
                    className="min-h-[44px] px-3 bg-primary-500/10 hover:bg-primary-500/20 text-primary-700 dark:text-primary-300 border border-primary-500/30 rounded-xl text-xs font-semibold tracking-wider transition-[color,background-color,border-color,opacity,transform] flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    title="Open site imagery window for this parcel"
                  >
                    <Camera className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                    {imageryActionLabel}
                  </button>
                  {onFindSimilar && (
                    <button
                      type="button"
                      onClick={() => {
                        onFindSimilar({
                          erfNo: String(erfNo),
                          suburb: String(suburb),
                          zoning: String(zoningRaw || zoningDetails?.code || 'N/A'),
                          zoningCategory: zoningDetails?.category,
                          areaSqm: areaSqm ? Number(areaSqm) : null,
                          ownerCategory: ownerClass.category,
                          properties: props,
                          lngLat: popupInfo.lngLat,
                        });
                      }}
                      className="min-h-[44px] px-3 bg-state-warning/10 hover:bg-state-warning/20 text-state-warning border border-state-warning/30 rounded-xl text-xs font-semibold tracking-wider transition-[color,background-color,border-color,opacity,transform] flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      title="Find & highlight other parcels with similar zoning or land use"
                    >
                      <Search className="w-3.5 h-3.5" />
                      Find Similar
                    </button>
                  )}
                  <span className="text-[10px] bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-500/35 px-2 py-0.5 rounded tabular-nums font-mono font-bold">
                    ERF {erfNo}
                  </span>
                </div>
              </div>

              {/* Environmental Hazard Alert Badge */}
              {isLowLyingCatchment && (
                <div className="bg-state-info/10 border border-state-info/30 p-2.5 rounded-lg space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-bold text-state-info tracking-wider flex items-center gap-1">
                      <Waves className="w-3 h-3 text-state-info" /> Stormwater Catchment
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-state-info/15 text-state-info border border-state-info/30">
                      Shallow Water Table
                    </span>
                  </div>
                  <p className="text-[10px] text-fg-secondary leading-tight">
                    Low-lying Cape Flats basin. Subsurface stormwater detention required under City of Cape Town Stormwater By-Law.
                  </p>
                </div>
              )}

              {/* 1. Basic Erf Details Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-elevated p-2.5 rounded-xl border border-border-default">
                  <span className="block text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Erf Number</span>
                  <span className="block text-xs tabular-nums font-mono font-bold text-fg-primary truncate">{erfNo}</span>
                </div>
                <div className="bg-elevated p-2.5 rounded-xl border border-border-default">
                  <span className="block text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Suburb / Area</span>
                  <span className="block text-xs font-semibold text-fg-primary truncate">{suburb}</span>
                </div>
                <div className="bg-elevated p-2.5 rounded-xl border border-border-default">
                  <span className="block text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Extent Area</span>
                  <span className="block text-xs tabular-nums font-mono font-bold text-primary-600 dark:text-primary-400">
                    {areaSqm ? `${Math.round(Number(areaSqm))} m²` : 'N/A'}
                  </span>
                </div>
                <div
                  data-testid="popup-official-valuation"
                  className="bg-elevated p-2.5 rounded-xl border border-border-default"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="block text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Official Valuation</span>
                    {valuationState.status === 'official' && (
                      <span
                        data-testid="popup-valuation-source-badge"
                        className="text-caption font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-state-success/10 text-state-success border border-state-success/30 shrink-0"
                      >
                        Official Roll
                      </span>
                    )}
                  </div>
                  {valuationState.status === 'loading' ? (
                    <span
                      data-testid="popup-valuation-loading"
                      className="mt-0.5 flex items-center gap-1 text-xs font-medium text-fg-secondary"
                    >
                      <Loader2 className="w-3 h-3 animate-spin text-primary-500" aria-hidden="true" />
                      Checking roll...
                    </span>
                  ) : valuationState.status === 'official' ? (
                    <span className="block text-xs tabular-nums font-mono font-bold text-state-success mt-0.5">
                      {formatZarCompact(valuationState.value, FEATURE_POPUP_COMPACT_OPTIONS)}
                    </span>
                  ) : (
                    <span
                      data-testid="popup-valuation-unknown"
                      className="block text-xs font-semibold text-fg-secondary mt-0.5"
                    >
                      Unknown
                    </span>
                  )}
                </div>
              </div>

              {/* 2. Owner Classification */}
              <div className="bg-elevated p-2.5 rounded-xl border border-border-default space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider flex items-center gap-1">
                    <UserCheck className="w-3 h-3 text-primary-600 dark:text-primary-400" /> Owner Classification
                  </span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${ownerClass.badgeColor}`}>
                    {ownerClass.category}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary font-medium">{ownerClass.description}</p>
              </div>

              {/* 3. Land Use & Zoning */}
              {hasZoningInfo && (
                <div className="bg-elevated p-2.5 rounded-xl border border-border-default space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block">Land Use Zoning</span>
                      <span className="text-xs font-bold text-fg-primary block mt-0.5">{zoningDetails.name}</span>
                    </div>
                    <span className="bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/30 px-2 py-0.5 rounded text-xs tabular-nums font-mono font-bold">
                      {zoningDetails.code}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-xs pt-1.5 border-t border-border-default">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block">Category</span>
                      <span className="text-primary-700 dark:text-primary-300 font-semibold">{zoningDetails.category}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block">Height Limit</span>
                      <span className="text-fg-secondary tabular-nums font-mono font-semibold">{zoningDetails.maxHeight}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block">Max Coverage</span>
                      <span className="text-primary-700 dark:text-primary-300 tabular-nums font-mono font-semibold">{zoningDetails.maxCoverage}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block">FAR / Floor Factor</span>
                      <span className="text-state-warning tabular-nums font-mono font-semibold">{zoningDetails.far}</span>
                    </div>
                  </div>

                  {zoningDetails.primaryUses && zoningDetails.primaryUses.length > 0 && (
                    <div className="pt-1.5 border-t border-border-default">
                      <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block mb-1">Primary Permitted Uses</span>
                      <div className="flex flex-wrap gap-1">
                        {zoningDetails.primaryUses.map((use, i) => (
                          <span key={i} className="bg-muted text-fg-secondary text-[10px] px-1.5 py-0.5 rounded border border-border-default">
                            {use}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Property Photos & Cadastral Fallback Imagery Section */}
          {!isDrawingAnnotation && (
            <div className="bg-elevated border border-border-default rounded-xl p-2.5 space-y-2 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                  {imageryMode === 'streetview'
                    ? `Property Media & Photos (${carouselIndex + 1}/${streetViewSlides.length})`
                    : 'Parcel Visual Context'}
                </span>
                {imageryMode === 'streetview' && (
                  <span
                    data-testid="popup-imagery-badge"
                    className="text-[10px] font-bold text-primary-700 dark:text-primary-300 bg-primary-500/10 border border-primary-500/30 px-1.5 py-0.5 rounded"
                  >
                    {activeSlide.category}
                  </span>
                )}
                {imageryMode === 'cadastral' && (
                  <span
                    data-testid="popup-imagery-badge"
                    className="text-[10px] font-bold text-primary-700 dark:text-primary-300 bg-primary-500/10 border border-primary-500/30 px-1.5 py-0.5 rounded flex items-center gap-1"
                  >
                    <MapIcon className="w-3 h-3" aria-hidden="true" />
                    Cadastral Aerial Context
                  </span>
                )}
              </div>

              {/* Imagery Viewport Frame */}
              <div className="relative h-36 w-full rounded-lg border border-border-default overflow-hidden group bg-muted">
                {imageryMode === 'checking' && (
                  <div
                    data-testid="popup-imagery-checking"
                    className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-fg-secondary"
                  >
                    <Loader2 className="w-5 h-5 animate-spin text-primary-500" aria-hidden="true" />
                    <span className="text-[10px] font-bold uppercase tracking-wider">Checking imagery...</span>
                  </div>
                )}

                {imageryMode === 'unavailable' && (
                  <div
                    data-testid="popup-imagery-unavailable"
                    className="w-full h-full flex flex-col items-center justify-center p-3 text-center"
                  >
                    <Camera className="w-5 h-5 text-fg-secondary mb-1" aria-hidden="true" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
                      Imagery Unavailable
                    </span>
                    <span className="text-[10px] text-fg-secondary mt-0.5">
                      {coordsValid ? 'Street View and cadastral thumbnail unavailable' : 'Invalid parcel coordinates'}
                    </span>
                  </div>
                )}

                {imageryMode === 'cadastral' && cadastralThumbUrl && (
                  <>
                    <button
                      type="button"
                      aria-label={`Open Cadastral Aerial Context for ERF ${erfNo}`}
                      className="block w-full h-full p-0 border-0 bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                      onClick={() => setShowStreetViewModal(true)}
                    >
                      <img
                        src={cadastralThumbUrl}
                        alt={`Cadastral Aerial Context for ERF ${erfNo}`}
                        className="w-full h-full object-cover transition-opacity duration-300"
                        onError={() => setImageryMode('unavailable')}
                      />
                    </button>
                    <div className="absolute bottom-0 inset-x-0 bg-linear-to-t from-overlay-scrim/95 via-overlay-scrim/70 to-transparent p-2.5 flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-overlay-fg truncate">
                        Cadastral Aerial Context
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowStreetViewModal(true)}
                        className="min-h-[44px] px-3 text-xs font-bold text-primary-300 hover:text-primary-200 flex items-center gap-1.5 shrink-0 ml-1 bg-overlay-scrim/85 border border-primary-400/40 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                        {isGoogleBasemap ? 'Expand' : 'Google Street View'}
                      </button>
                    </div>
                  </>
                )}

                {imageryMode === 'streetview' && (
                  <>
                    <button
                      type="button"
                      aria-label={`Open Street View for ${activeSlide.title}`}
                      className="block w-full h-full p-0 border-0 bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                      onClick={() => {
                        setSvHeading(activeSlide.heading);
                        setSvPitch(activeSlide.pitch);
                        setShowStreetViewModal(true);
                      }}
                    >
                      {activeStreetViewUrl ? (
                        <img
                          src={activeStreetViewUrl}
                          alt={activeSlide.title}
                          className="w-full h-full object-cover transition-opacity duration-300"
                          onError={() => {
                            setImageryMode(cadastralThumbUrl ? 'cadastral' : 'unavailable');
                          }}
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-fg-secondary">
                          <Loader2 className="w-5 h-5 animate-spin text-primary-500" aria-hidden="true" />
                          <span className="text-[10px] font-bold uppercase tracking-wider">Loading Street View...</span>
                        </div>
                      )}
                    </button>

                    {/* Left Arrow */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCarouselIndex((prev) => (prev === 0 ? streetViewSlides.length - 1 : prev - 1));
                      }}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute left-1.5 top-1/2 -translate-y-1/2 rounded-full bg-elevated/90 hover:bg-muted text-fg-secondary border border-border-default/80 shadow-md transition-[color,background-color,border-color,opacity,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      title="Previous Property Photo"
                      aria-label="Previous image"
                    >
                      <ChevronLeft aria-hidden="true" className="w-4 h-4" />
                    </button>

                    {/* Right Arrow */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCarouselIndex((prev) => (prev === streetViewSlides.length - 1 ? 0 : prev + 1));
                      }}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full bg-elevated/90 hover:bg-muted text-fg-secondary border border-border-default/80 shadow-md transition-[color,background-color,border-color,opacity,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      title="Next Property Photo"
                      aria-label="Next image"
                    >
                      <ChevronRight aria-hidden="true" className="w-4 h-4" />
                    </button>

                    {/* Image Overlay Label & Fullscreen Hint */}
                    <div className="absolute bottom-0 inset-x-0 bg-linear-to-t from-overlay-scrim/95 via-overlay-scrim/70 to-transparent p-2.5 flex items-center justify-between">
                      <span className="text-xs font-semibold text-overlay-fg truncate">
                        {activeSlide.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSvHeading(activeSlide.heading);
                          setSvPitch(activeSlide.pitch);
                          setShowStreetViewModal(true);
                        }}
                        className="min-h-[44px] px-3 text-xs font-bold text-primary-300 hover:text-primary-200 flex items-center gap-1.5 shrink-0 ml-1 bg-overlay-scrim/85 border border-primary-400/40 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Expand
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Carousel Dot Indicators (Street View only) */}
              {imageryMode === 'streetview' && (
                <div className="flex items-center justify-center gap-1 pt-0.5">
                  {streetViewSlides.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setCarouselIndex(idx)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-full"
                      title={`Jump to photo ${idx + 1}`}
                      aria-label={`Go to image ${idx + 1}`}
                    >
                      <span className={`h-1.5 rounded-full transition-[color,background-color,border-color,opacity,transform] ${
                        carouselIndex === idx ? 'w-5 bg-primary-500 dark:bg-primary-400' : 'w-1.5 bg-surface-400 dark:bg-surface-600'
                      }`} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick External Map Links */}
          <div className="flex gap-2 pb-2 border-b border-border-default flex-wrap">
            <button
              type="button"
              onClick={() => setShowStreetViewModal(true)}
              className="min-h-[44px] px-3 text-xs text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 bg-primary-500/10 border border-primary-500/30 rounded-xl flex items-center gap-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title={`Open ${imageryActionLabel} Window`}
            >
              <Camera className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
              {imageryMode === 'streetview' ? 'Show Street View' : imageryActionLabel}
            </button>
            <a 
              href={`https://www.google.com/maps/search/?api=1&query=${popupInfo.lngLat[1]},${popupInfo.lngLat[0]}`}
              target="_blank" 
              rel="noreferrer"
              className="min-h-[44px] px-3 text-xs text-state-success hover:bg-state-success/20 bg-state-success/10 border border-state-success/30 rounded-xl flex items-center gap-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Google Maps <ExternalLink className="w-3 h-3 ml-0.5" />
            </a>
            <a 
              href={`https://www.openstreetmap.org/?mlat=${popupInfo.lngLat[1]}&mlon=${popupInfo.lngLat[0]}#map=18/${popupInfo.lngLat[1]}/${popupInfo.lngLat[0]}`}
              target="_blank" 
              rel="noreferrer"
              className="min-h-[44px] px-3 text-xs text-state-success hover:bg-state-success/20 bg-state-success/10 border border-state-success/30 rounded-xl flex items-center gap-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              OpenStreetMap <ExternalLink className="w-3 h-3 ml-0.5" />
            </a>
          </div>

          {/* General Feature Properties Grid */}
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(popupInfo.feature.properties || {})
              .filter(([key, value]) => !key.startsWith("SHAPE") && key !== "OBJECTID" && key !== "_osint" && key !== "imageUrl" && value !== null && value !== "" && !key.includes("ZONING"))
              .slice(0, 6)
              .map(([key, value]) => (
                <div key={key} className="bg-elevated p-2.5 rounded-xl border border-border-default col-span-2 sm:col-span-1">
                  <span className="block text-[10px] text-fg-secondary uppercase font-bold tracking-wider mb-0.5 truncate" title={key.replace(/_/g, ' ')}>
                    {key.replace(/_/g, ' ')}
                  </span>
                  <span className="block text-xs font-semibold tabular-nums font-mono text-fg-primary truncate" title={String(value)}>
                    {key === 'isVerified' ? <span className="flex items-center gap-1"><BadgeCheck className="h-3 w-3" aria-hidden="true" />Verified</span> : String(value)}
                  </span>
                </div>
            ))}
          </div>

          {/* Valuation Trend Chart (shown only when verified official valuation exists) */}
          {trendData && (
            <div
              data-testid="popup-valuation-trend"
              className="bg-elevated border border-border-default rounded-xl p-2.5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] text-state-success uppercase font-bold tracking-wider flex items-center gap-1.5 leading-none">
                  <TrendingUp className="h-3.5 w-3.5 text-state-success" /> Illustrative Valuation Trajectory (ZAR)
                </span>
                <span className="text-caption uppercase font-semibold tracking-wider text-fg-secondary">
                  Illustrative
                </span>
              </div>
              <div className="h-20 w-full mt-1.5" style={{ width: '100%', height: '80px', minHeight: '80px' }}>
                <Suspense fallback={
                  <div className="h-full w-full flex items-center justify-center text-xs text-fg-secondary">
                    Loading chart...
                  </div>
                }>
                  <ValuationTrendMiniChart
                    trendData={trendData}
                    domainMin={domainMin}
                    domainMax={domainMax}
                    formatCurrency={(val) => formatZarCompact(val, FEATURE_POPUP_COMPACT_OPTIONS)}
                  />
                </Suspense>
              </div>
              <p className="text-[10px] text-fg-secondary mt-1">
                Illustrative 6-year projection anchored to official roll valuation.
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {!isDrawingAnnotation && (
          <div className="bg-elevated border-t border-border-default p-3 flex flex-col gap-2 shrink-0">
            {onFindSimilar && (
              <button
                type="button"
                onClick={() => {
                  onFindSimilar({
                    erfNo: String(erfNo),
                    suburb: String(suburb),
                    zoning: String(zoningRaw || zoningDetails?.code || 'N/A'),
                    zoningCategory: zoningDetails?.category,
                    areaSqm: areaSqm ? Number(areaSqm) : null,
                    ownerCategory: ownerClass.category,
                    properties: props,
                    lngLat: popupInfo.lngLat,
                  });
                }}
                className="w-full min-h-[44px] bg-state-warning/10 hover:bg-state-warning/20 text-state-warning border border-state-warning/40 font-semibold text-xs py-2 px-3 rounded-xl shadow-sm transition-[color,background-color,border-color,opacity,transform] flex items-center justify-center gap-1.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Search className="w-3.5 h-3.5" />
                Find Similar Parcels ({zoningDetails?.code || zoningRaw || 'Zoning'})
              </button>
            )}

            {onOpenDrawer && (
              <button
                onClick={onOpenDrawer}
                className="w-full min-h-[44px] bg-primary-600 hover:bg-primary-500 active:bg-primary-700 text-white font-bold text-xs py-2 px-3 rounded-xl shadow-md transition-colors flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Building2 className="w-3.5 h-3.5" />
                Open Full Property Intelligence Drawer
              </button>
            )}
            
            <div className="flex gap-1.5 flex-wrap">
              <button 
                onClick={() => setShowStreetViewModal(true)}
                className="flex-1 min-h-[44px] bg-primary-500/10 border border-primary-500/30 text-primary-700 dark:text-primary-300 text-xs px-2.5 py-2 rounded-xl hover:bg-primary-500/20 font-semibold transition-colors flex items-center justify-center gap-1 min-w-[110px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title={`Open ${imageryActionLabel} Window`}
              >
                <Camera className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                {imageryMode === 'streetview' ? 'Show Street View' : imageryActionLabel}
              </button>
              {onStartMeasure && (
                <button 
                  onClick={onStartMeasure}
                  className="min-h-[44px] px-3 py-2 bg-muted border border-border-default text-fg-secondary text-xs rounded-xl hover:bg-muted font-semibold transition-colors flex items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Measure distances"
                >
                  <Ruler className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" /> Measure
                </button>
              )}
              <button 
                onClick={onBookmark}
                className="min-h-[44px] px-3 py-2 bg-muted border border-border-default text-fg-secondary text-xs rounded-xl hover:bg-muted font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Bookmark
              </button>
              <button 
                onClick={handleDownloadPdf}
                disabled={isGeneratingPdf}
                className="flex-1 min-h-[44px] bg-state-success/10 border border-state-success/30 text-state-success text-xs px-2.5 py-2 rounded-xl hover:bg-state-success/20 font-semibold transition-colors flex items-center justify-center gap-1 disabled:opacity-50 min-w-[110px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title="Generate & Download PDF Summary Report"
              >
                {isGeneratingPdf ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-state-success" />
                    Generating...
                  </>
                ) : (
                  <>
                    <FileDown className="w-3.5 h-3.5 text-state-success" />
                    Download PDF
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Full Site Imagery / Street View Window Modal */}
      <Dialog open={showStreetViewModal} onOpenChange={setShowStreetViewModal}>
        <DialogContent
          size="4xl"
          hideCloseButton
          aria-label={
            imageryMode === 'streetview'
              ? `Google Street View for ERF ${erfNo}`
              : imageryMode === 'cadastral'
                ? `Cadastral Aerial Context for ERF ${erfNo}`
                : `Parcel Imagery for ERF ${erfNo}`
          }
          className="bg-elevated border-border-default rounded-2xl overflow-hidden shadow-2xl flex flex-col p-0 gap-0 text-fg-primary"
        >
            {/* Modal Header */}
            <div className="bg-elevated border-b border-border-default p-3.5 sm:p-4 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-primary-500/10 border border-primary-500/30 rounded-xl">
                  {imageryMode === 'cadastral' ? (
                    <MapIcon className="w-5 h-5 text-primary-600 dark:text-primary-400" />
                  ) : (
                    <Camera className="w-5 h-5 text-primary-600 dark:text-primary-400" />
                  )}
                </div>
                <div>
                  <DialogTitle className="font-bold text-fg-primary text-sm sm:text-base flex items-center gap-2">
                    {imageryMode === 'streetview'
                      ? `Google Street View — ERF ${erfNo}`
                      : imageryMode === 'cadastral'
                        ? `Cadastral Aerial Context — ERF ${erfNo}`
                        : `Parcel Imagery — ERF ${erfNo}`}
                    <span className="text-xs font-normal text-fg-secondary">({suburb})</span>
                  </DialogTitle>
                  <DialogDescription className="text-xs text-fg-secondary tabular-nums font-mono mt-0.5">
                    Parcel Position: Lat {popupInfo.lngLat[1].toFixed(6)}, Lng {popupInfo.lngLat[0].toFixed(6)}
                  </DialogDescription>
                </div>
              </div>
              <IconButton
                type="button"
                size="md"
                variant="surface"
                icon={X}
                label="Close Imagery Window"
                title="Close Imagery Window"
                onClick={() => setShowStreetViewModal(false)}
                className="rounded-xl"
              />
            </div>

            {/* Imagery Display */}
            <div className="relative aspect-video w-full bg-overlay-scrim overflow-hidden flex items-center justify-center">
              {imageryMode === 'streetview' && coordsValid ? (
                <>
                  {modalStreetViewUrl ? (
                    <img
                      src={modalStreetViewUrl}
                      alt={`Street View for ERF ${erfNo}`}
                      className="w-full h-full object-cover"
                      onError={() => {
                        setImageryMode(cadastralModalUrl ? 'cadastral' : 'unavailable');
                      }}
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center p-6 text-center text-overlay-fg/80">
                      <Loader2 className="w-6 h-6 animate-spin text-primary-300 mb-2" aria-hidden="true" />
                      <span className="text-xs font-bold uppercase tracking-wider text-overlay-fg/80">
                        Loading Street View...
                      </span>
                    </div>
                  )}
                  {/* Orientation HUD Badge */}
                  <div className="absolute top-3 left-3 bg-overlay-scrim/85 border border-overlay-fg/20 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-mono font-bold text-primary-300 flex items-center gap-1.5 shadow-lg tabular-nums">
                    <Compass className="w-3.5 h-3.5 text-primary-300" />
                    POV: {svHeading}° {svHeading === 0 ? 'N' : svHeading === 90 ? 'E' : svHeading === 180 ? 'S' : 'W'} | Pitch: {svPitch}°
                  </div>
                </>
              ) : !isGoogleBasemap && coordsValid ? (
                <div className="w-full h-full">
                  <Suspense
                    fallback={
                      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-surface-300">
                        <Loader2 className="w-6 h-6 animate-spin text-primary-400 mb-2" aria-hidden="true" />
                        <span className="text-xs font-bold uppercase tracking-wider text-surface-300">
                          Loading Google Street View...
                        </span>
                      </div>
                    }
                  >
                    <GoogleMapsCanvas
                      center={{ lat, lng }}
                      mode="streetview"
                      heading={svHeading}
                      pitch={svPitch}
                      heightClassName="h-full"
                      className="h-full w-full rounded-none border-0"
                      attributionScope="streetview"
                    />
                  </Suspense>
                </div>
              ) : imageryMode === 'cadastral' && cadastralModalUrl ? (
                <>
                  <img
                    src={cadastralModalUrl}
                    alt={`Cadastral Aerial Context for ERF ${erfNo}`}
                    className="w-full h-full object-cover"
                    onError={() => setImageryMode('unavailable')}
                  />
                  <div className="absolute top-3 left-3 bg-overlay-scrim/85 border border-overlay-fg/20 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-mono font-bold text-primary-300 flex items-center gap-1.5 shadow-lg">
                    <MapIcon className="w-3.5 h-3.5 text-primary-300" />
                    Cadastral Aerial Context
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center p-6 text-center text-overlay-fg/80">
                  <Camera className="w-8 h-8 text-overlay-fg/60 mb-2" aria-hidden="true" />
                  <span className="text-sm font-bold uppercase tracking-wider text-overlay-fg">
                    Imagery Unavailable
                  </span>
                  <span className="text-xs text-overlay-fg/75 mt-1">
                    {coordsValid
                      ? 'No Street View panorama or cadastral thumbnail could be loaded for this parcel.'
                      : 'Parcel coordinates are invalid.'}
                  </span>
                </div>
              )}
            </div>

            {/* Controls & Action Bar */}
            <div className="bg-elevated border-t border-border-default p-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              {imageryMode === 'streetview' ? (
                <>
                  {/* Heading Direction Selectors */}
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-fg-secondary uppercase tracking-wider">Compass POV:</span>
                    <div className="flex gap-1 bg-muted p-1 rounded-xl border border-border-default">
                      {[
                        { label: 'North (0°)', heading: 0 },
                        { label: 'East (90°)', heading: 90 },
                        { label: 'South (180°)', heading: 180 },
                        { label: 'West (270°)', heading: 270 }
                      ].map(dir => (
                        <button
                          key={dir.heading}
                          onClick={() => setSvHeading(dir.heading)}
                          className={`min-h-[44px] px-3 text-xs font-bold rounded-lg transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                            svHeading === dir.heading
                              ? 'bg-primary-600 text-white shadow-md'
                              : 'text-fg-secondary hover:text-fg-primary hover:bg-muted/60'
                          }`}
                        >
                          {dir.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Pitch Angle Controls */}
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-fg-secondary uppercase tracking-wider">Pitch:</span>
                    <div className="flex gap-1 bg-muted p-1 rounded-xl border border-border-default">
                      {[
                        { label: 'Ground (-10°)', pitch: -10 },
                        { label: 'Horizon (0°)', pitch: 0 },
                        { label: 'Upper (+20°)', pitch: 20 }
                      ].map(p => (
                        <button
                          key={p.pitch}
                          onClick={() => setSvPitch(p.pitch)}
                          className={`min-h-[44px] px-3 text-xs font-bold rounded-lg transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                            svPitch === p.pitch
                              ? 'bg-primary-600 text-white shadow-md'
                              : 'text-fg-secondary hover:text-fg-primary hover:bg-muted/60'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <span className="text-xs text-fg-secondary">
                  {imageryMode === 'cadastral'
                    ? 'Showing coordinate-matched cadastral static thumbnail (Street View unavailable at this parcel).'
                    : 'No imagery source available for these coordinates.'}
                </span>
              )}

              {/* External Google Maps Link */}
              <div className="flex items-center gap-2">
                <a
                  href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${popupInfo.lngLat[1]},${popupInfo.lngLat[0]}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-4 bg-primary-600 hover:bg-primary-500 active:bg-primary-700 text-white font-bold text-xs rounded-xl transition-[color,background-color,border-color,opacity,transform] shadow-md flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Google Maps <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export const FeaturePopup: React.FC<FeaturePopupProps> = (props) => {
  return (
    <Popup
      longitude={props.popupInfo.lngLat[0]}
      latitude={props.popupInfo.lngLat[1]}
      onClose={props.onClose}
      closeOnClick={false}
      focusAfterOpen={false}
      offset={12}
      className="z-[var(--z-dock,40)] !p-0"
      maxWidth="380px"
    >
      <FeaturePopupContent {...props} />
    </Popup>
  );
};
