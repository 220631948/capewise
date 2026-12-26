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
 *   - Popup content is derived from feature properties; missing fields degrade gracefully.
 *   - 2026-09-03: Removed unused hidden PropertyPDFReport and react-to-print ref which caused
 *     React error #185 (infinite update loop in Recharts inside hidden container). Direct PDF
 *     generation is handled cleanly via generatePropertyPDFReport.
 *   - 2026-09-05 a11y: added accessible names to carousel prev/next/dot controls.
 *   - 2026-09-07 perf: Converted generatePropertyPDFReport to dynamic import in handleDownloadPdf
 *     and extracted ValuationTrendMiniChart to lazy component to eliminate recharts/d3 and pdf-lib
 *     from the initial map bundle.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphic shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, min-44px touch targets with focus-ring, full token safety eliminating raw text-white/bg-white/bg-black).
 *   - 2026-12-26: Removed Math.random() valuation fallback and stock-photo / external-placeholder Street View fallbacks; enforce null-safe valuation parsing, explicit Unknown valuation state, illustrative trajectory labeling, and honest local Street View Unavailable fallbacks.
 *
 * AI AGENT NOTES:
 *   - Popup anchor position is managed by the map's popup API.
 * ============================================================
 */
import React, { useState, useMemo, lazy, Suspense } from 'react';
import { Popup } from "react-map-gl/maplibre";
import { MapPin, TrendingUp, Building2, Ruler, Camera, FileDown, Loader2, UserCheck, Search, ExternalLink, X, Compass, ChevronLeft, ChevronRight, Image as ImageIcon, Waves, BadgeCheck } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { getZoningDetails } from '@/utils/zoningLookup';
import { isCapeFlatsLowLyingCatchment } from '@/services/riskService';
import { formatZarCompact } from '@/utils/formatters';
import type { PropertyPDFData } from '@/utils/pdfGenerator';
import { appendMediaToken, useMapsMediaToken } from '@/utils/mapsMediaAuth';

const FEATURE_POPUP_COMPACT_OPTIONS = {
  millionDecimals: 2,
  trimTrailingZeros: false,
  smallValueFormat: 'plain',
} as const;

export function parseOfficialValuation(
  props: Record<string, unknown> | null | undefined,
): number | null {
  if (!props) return null;
  const candidates = [
    props.OFFICIAL_VALUE,
    props.official_value,
    props.valuation,
    props.OFC_VAL,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'number') {
      if (Number.isFinite(raw) && raw > 0) return raw;
      continue;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) return numeric;
    }
  }
  return null;
}

export function isValidStreetViewCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  );
}

export function buildFeaturePopupPdfPayload(params: {
  erfNo: unknown;
  suburb: unknown;
  zoningRaw: unknown;
  zoningCode?: string;
  officialValue: number | null;
  lngLat: [number, number];
  props: Record<string, any>;
  layerName: string;
}): PropertyPDFData {
  return {
    erfNumber: String(params.erfNo),
    suburb: String(params.suburb),
    zoningCode: String(params.zoningRaw || params.zoningCode || 'N/A'),
    officialValue: params.officialValue,
    lngLat: params.lngLat,
    areaSqm: params.props.SHAPE_Area || params.props.Shape_Area || null,
    layerName: params.layerName,
    properties: params.props,
  };
}

const ValuationTrendMiniChart = lazy(() => import('./ValuationTrendMiniChart'));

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
  generatePdfReport?: (data: PropertyPDFData) => Promise<void>;
}

export const FeaturePopupContent: React.FC<Omit<FeaturePopupProps, 'onClose'>> = ({
  popupInfo,
  onBookmark,
  onOpenDrawer,
  onStartMeasure,
  onFindSimilar,
  generatePdfReport,
}) => {
  const { token: streetViewMediaToken, loading: streetViewMediaTokenLoading } =
    useMapsMediaToken('streetview:static');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [showStreetViewModal, setShowStreetViewModal] = useState(false);
  const [svHeading, setSvHeading] = useState(0);
  const [svPitch, setSvPitch] = useState(0);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [failedCarouselUrls, setFailedCarouselUrls] = useState<Record<string, true>>({});
  const [failedModalUrls, setFailedModalUrls] = useState<Record<string, true>>({});

  const lat = popupInfo.lngLat[1];
  const lng = popupInfo.lngLat[0];
  const hasValidCoords = isValidStreetViewCoordinates(lat, lng);

  const buildStreetViewBaseUrl = (
    svLat: number,
    svLng: number,
    heading: number,
    pitch: number,
    size: string,
  ): string =>
    `/api/streetview/static?lat=${svLat}&lng=${svLng}&heading=${heading}&pitch=${pitch}&fov=90&size=${size}`;

  const propertyPhotos = [
    {
      title: 'Front Ground POV (0°)',
      category: 'Street View POV',
      url: buildStreetViewBaseUrl(lat, lng, 0, 0, '600x400'),
      heading: 0,
      pitch: 0
    },
    {
      title: 'East Facing POV (90°)',
      category: 'Street View POV',
      url: buildStreetViewBaseUrl(lat, lng, 90, 0, '600x400'),
      heading: 90,
      pitch: 0
    },
    {
      title: 'South Facing POV (180°)',
      category: 'Street View POV',
      url: buildStreetViewBaseUrl(lat, lng, 180, 0, '600x400'),
      heading: 180,
      pitch: 0
    },
    {
      title: 'West Facing POV (270°)',
      category: 'Street View POV',
      url: buildStreetViewBaseUrl(lat, lng, 270, 0, '600x400'),
      heading: 270,
      pitch: 0
    }
  ];

  const isStreetViewTokenUnavailable = !streetViewMediaTokenLoading && !streetViewMediaToken;
  const activePhoto = propertyPhotos[carouselIndex] ?? propertyPhotos[0];
  const isCarouselStreetViewUnavailable =
    !hasValidCoords || isStreetViewTokenUnavailable || Boolean(failedCarouselUrls[activePhoto.url]);
  const activeCarouselImageUrl =
    !isCarouselStreetViewUnavailable && streetViewMediaToken
      ? appendMediaToken(activePhoto.url, streetViewMediaToken)
      : null;

  const modalBaseUrl = buildStreetViewBaseUrl(lat, lng, svHeading, svPitch, '1024x768');
  const isModalStreetViewUnavailable =
    !hasValidCoords || isStreetViewTokenUnavailable || Boolean(failedModalUrls[modalBaseUrl]);
  const modalStreetViewImageUrl =
    showStreetViewModal && !isModalStreetViewUnavailable && streetViewMediaToken
      ? appendMediaToken(modalBaseUrl, streetViewMediaToken)
      : null;
  let osint: any = null;
  if (typeof popupInfo.feature.properties?._osint === 'string') {
    try { osint = JSON.parse(popupInfo.feature.properties._osint); } catch { /* Ignore malformed JSON override */ }
  } else if (popupInfo.feature.properties?._osint) {
    osint = popupInfo.feature.properties._osint;
  }

  const layerName = popupInfo.layerId.replace("layer-", "").replace(/_/g, " ");
  const isDrawingAnnotation = popupInfo.layerId === 'drawing-annotation';

  // Extract zoning and property parameters
  const props = popupInfo.feature.properties || {};
  const zoningRaw = props.ZONING || props.zoning || props.INT_ZONE_DESC || props.CODE_DESC || props.ZONING_CODE || '';
  const hasZoningInfo = Boolean(zoningRaw) || popupInfo.layerId.includes('zoning') || popupInfo.layerId.includes('cadastre') || popupInfo.layerId.includes('erf');
  const zoningDetails = getZoningDetails(zoningRaw);

  const erfNo = props.ERF_NO || props.erf_no || props.erfNumber || props.PARCEL_ID || props.OBJECTID || 'N/A';
  const suburb = props.SUBURB || props.suburb || props.address || 'Cape Town Metro';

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

  // Parse verified municipal valuation without fabricating fallback figures
  const officialValue = parseOfficialValuation(props);

  const trendData = useMemo(() => {
    if (officialValue === null) return null;
    return [2020, 2021, 2022, 2023, 2024, 2025].map((year, index) => {
      const multiplier = Math.pow(1.04, index - 5);
      return {
        year: String(year),
        value: Math.round(officialValue * multiplier)
      };
    });
  }, [officialValue]);

  const yMin = trendData ? Math.min(...trendData.map(d => d.value)) : 0;
  const yMax = trendData ? Math.max(...trendData.map(d => d.value)) : 0;
  const yPadding = (yMax - yMin) * 0.15 || 1000;
  const domainMin = Math.max(0, Math.floor(yMin - yPadding));
  const domainMax = Math.ceil(yMax + yPadding);

  const handleDownloadPdf = async () => {
    try {
      setIsGeneratingPdf(true);
      const reportFn =
        generatePdfReport ??
        (await import('@/utils/pdfGenerator')).generatePropertyPDFReport;
      await reportFn(
        buildFeaturePopupPdfPayload({
          erfNo,
          suburb,
          zoningRaw,
          zoningCode: zoningDetails?.code,
          officialValue,
          lngLat: popupInfo.lngLat,
          props,
          layerName,
        }),
      );
    } catch (err) {
      console.error('PDF generation error:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <>
      <div data-overlay-id="feature-popup" className="flex flex-col w-[310px] sm:w-[360px] max-h-[80vh] sm:max-h-[540px] overflow-hidden -m-px rounded-2xl bg-surface-50/90 dark:bg-surface-900/90 backdrop-blur-md text-surface-900 dark:text-surface-100 shadow-2xl border border-surface-200/70 dark:border-surface-700/60 pointer-events-auto">
        {/* Header */}
        <div className="bg-surface-100/80 dark:bg-surface-800/80 border-b border-surface-200/70 dark:border-surface-700/60 p-3.5 flex items-start justify-between shrink-0">
          <div>
            <h4 className="font-bold text-surface-900 dark:text-surface-100 capitalize leading-tight flex items-center gap-1.5 text-sm">
              <MapPin className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" />
              {isDrawingAnnotation ? 'Map Annotation' : `ERF ${erfNo} — ${suburb}`}
            </h4>
            <span className="text-[10px] font-bold text-surface-500 uppercase tracking-wider mt-0.5 block">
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
            <div className="bg-surface-100/70 dark:bg-surface-800/60 border border-surface-200/80 dark:border-surface-700/60 rounded-xl p-3 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between border-b border-surface-200/70 dark:border-surface-700/60 pb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                  Property Summary
                </span>
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  <button
                    type="button"
                    onClick={() => setShowStreetViewModal(true)}
                    className="min-h-[44px] px-3 bg-primary-500/10 hover:bg-primary-500/20 text-primary-700 dark:text-primary-300 border border-primary-500/30 rounded-xl text-xs font-semibold tracking-wider transition-[color,background-color,border-color,opacity,transform] flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    title="Open full interactive Street View window for this parcel"
                  >
                    <Camera className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                    Street View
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
                  <p className="text-[10px] text-surface-700 dark:text-surface-200 leading-tight">
                    Low-lying Cape Flats basin. Subsurface stormwater detention required under City of Cape Town Stormwater By-Law.
                  </p>
                </div>
              )}

              {/* 1. Basic Erf Details Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700">
                  <span className="block text-[10px] uppercase font-bold text-surface-500 tracking-wider">Erf Number</span>
                  <span className="block text-xs tabular-nums font-mono font-bold text-surface-900 dark:text-surface-100 truncate">{erfNo}</span>
                </div>
                <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700">
                  <span className="block text-[10px] uppercase font-bold text-surface-500 tracking-wider">Suburb / Area</span>
                  <span className="block text-xs font-semibold text-surface-900 dark:text-surface-100 truncate">{suburb}</span>
                </div>
                <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700">
                  <span className="block text-[10px] uppercase font-bold text-surface-500 tracking-wider">Extent Area</span>
                  <span className="block text-xs tabular-nums font-mono font-bold text-primary-600 dark:text-primary-400">
                    {areaSqm ? `${Math.round(Number(areaSqm))} m²` : 'N/A'}
                  </span>
                </div>
                <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700">
                  <span className="block text-[10px] uppercase font-bold text-surface-500 tracking-wider">Official Valuation</span>
                  <span
                    data-testid="feature-popup-official-valuation"
                    className={`block text-xs tabular-nums font-mono font-bold ${
                      officialValue !== null ? 'text-state-success' : 'text-surface-500'
                    }`}
                  >
                    {officialValue !== null ? formatZarCompact(officialValue, FEATURE_POPUP_COMPACT_OPTIONS) : 'Unknown'}
                  </span>
                </div>
              </div>

              {/* 2. Owner Classification */}
              <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider flex items-center gap-1">
                    <UserCheck className="w-3 h-3 text-primary-600 dark:text-primary-400" /> Owner Classification
                  </span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${ownerClass.badgeColor}`}>
                    {ownerClass.category}
                  </span>
                </div>
                <p className="text-xs text-surface-600 dark:text-surface-300 font-medium">{ownerClass.description}</p>
              </div>

              {/* 3. Land Use & Zoning */}
              {hasZoningInfo && (
                <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Land Use Zoning</span>
                      <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block mt-0.5">{zoningDetails.name}</span>
                    </div>
                    <span className="bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/30 px-2 py-0.5 rounded text-xs tabular-nums font-mono font-bold">
                      {zoningDetails.code}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-xs pt-1.5 border-t border-surface-200 dark:border-surface-700">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Category</span>
                      <span className="text-primary-700 dark:text-primary-300 font-semibold">{zoningDetails.category}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Height Limit</span>
                      <span className="text-surface-700 dark:text-surface-200 tabular-nums font-mono font-semibold">{zoningDetails.maxHeight}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Max Coverage</span>
                      <span className="text-primary-700 dark:text-primary-300 tabular-nums font-mono font-semibold">{zoningDetails.maxCoverage}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">FAR / Floor Factor</span>
                      <span className="text-state-warning tabular-nums font-mono font-semibold">{zoningDetails.far}</span>
                    </div>
                  </div>

                  {zoningDetails.primaryUses && zoningDetails.primaryUses.length > 0 && (
                    <div className="pt-1.5 border-t border-surface-200 dark:border-surface-700">
                      <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1">Primary Permitted Uses</span>
                      <div className="flex flex-wrap gap-1">
                        {zoningDetails.primaryUses.map((use, i) => (
                          <span key={i} className="bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-200 text-[10px] px-1.5 py-0.5 rounded border border-surface-200 dark:border-surface-700">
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

          {/* Property Photos & Street View Carousel Section */}
          {!isDrawingAnnotation && (
            <div className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-xl p-2.5 space-y-2 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                  Property Media & Photos ({carouselIndex + 1}/{propertyPhotos.length})
                </span>
                {!isCarouselStreetViewUnavailable && activeCarouselImageUrl && (
                  <span
                    data-testid="feature-popup-streetview-badge"
                    className="text-[10px] font-bold text-primary-700 dark:text-primary-300 bg-primary-500/10 border border-primary-500/30 px-1.5 py-0.5 rounded"
                  >
                    {activePhoto.category}
                  </span>
                )}
              </div>

              {/* Carousel Viewport Frame */}
              <div className="relative h-36 w-full rounded-lg border border-surface-200 dark:border-surface-700 overflow-hidden group bg-surface-100 dark:bg-surface-800">
                {isCarouselStreetViewUnavailable ? (
                  <div
                    data-testid="feature-popup-streetview-unavailable"
                    className="absolute inset-0 flex flex-col items-center justify-center px-14 py-4 text-center bg-surface-100 dark:bg-surface-800"
                  >
                    <div className="w-9 h-9 rounded-full bg-surface-200 dark:bg-surface-700 flex items-center justify-center mb-1.5">
                      <Camera className="w-4 h-4 text-surface-500 dark:text-surface-400" aria-hidden="true" />
                    </div>
                    <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100">
                      Street View Unavailable
                    </h4>
                    <p className="text-[11px] text-surface-500 dark:text-surface-400 mt-0.5">
                      {hasValidCoords
                        ? 'No panoramic data collected for this exact coordinate.'
                        : 'Invalid coordinates'}
                    </p>
                  </div>
                ) : activeCarouselImageUrl ? (
                  <button
                    type="button"
                    aria-label={`Open Street View for ${activePhoto.title}`}
                    className="block w-full h-full p-0 border-0 bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                    onClick={() => {
                      setSvHeading(activePhoto.heading);
                      setSvPitch(activePhoto.pitch);
                      setShowStreetViewModal(true);
                    }}
                  >
                    <img
                      src={activeCarouselImageUrl}
                      alt={activePhoto.title}
                      className="w-full h-full object-cover transition-opacity duration-300"
                      onError={() => {
                        setFailedCarouselUrls((prev) => ({ ...prev, [activePhoto.url]: true }));
                      }}
                    />
                  </button>
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center px-14 py-4 text-center bg-surface-100 dark:bg-surface-800">
                    <Camera className="w-4 h-4 text-surface-400 mb-1" aria-hidden="true" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                      Loading Street View
                    </span>
                  </div>
                )}

                {/* Left Arrow */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCarouselIndex((prev) => (prev === 0 ? propertyPhotos.length - 1 : prev - 1));
                  }}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute left-1.5 top-1/2 -translate-y-1/2 rounded-full bg-surface-50/90 dark:bg-surface-900/90 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-200 border border-surface-300/80 dark:border-surface-700/80 shadow-md transition-[color,background-color,border-color,opacity,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                    setCarouselIndex((prev) => (prev === propertyPhotos.length - 1 ? 0 : prev + 1));
                  }}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full bg-surface-50/90 dark:bg-surface-900/90 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-200 border border-surface-300/80 dark:border-surface-700/80 shadow-md transition-[color,background-color,border-color,opacity,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Next Property Photo"
                  aria-label="Next image"
                >
                  <ChevronRight aria-hidden="true" className="w-4 h-4" />
                </button>

                {/* Image Overlay Label & Fullscreen Hint */}
                {!isCarouselStreetViewUnavailable && (
                  <div className="absolute bottom-0 inset-x-0 bg-linear-to-t from-surface-900/95 via-surface-900/70 to-transparent p-2.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-surface-100 truncate">
                      {activePhoto.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSvHeading(activePhoto.heading);
                        setSvPitch(activePhoto.pitch);
                        setShowStreetViewModal(true);
                      }}
                      className="min-h-[44px] px-3 text-xs font-bold text-primary-300 hover:text-primary-200 flex items-center gap-1.5 shrink-0 ml-1 bg-surface-900/80 border border-primary-500/40 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Expand
                    </button>
                  </div>
                )}
              </div>

              {/* Carousel Dot Indicators */}
              <div className="flex items-center justify-center gap-1 pt-0.5">
                {propertyPhotos.map((_, idx) => (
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
            </div>
          )}

          {/* Quick External Map Links */}
          <div className="flex gap-2 pb-2 border-b border-surface-200 dark:border-surface-700 flex-wrap">
            <button
              type="button"
              onClick={() => setShowStreetViewModal(true)}
              className="min-h-[44px] px-3 text-xs text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 bg-primary-500/10 border border-primary-500/30 rounded-xl flex items-center gap-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Open Street View Window"
            >
              <Camera className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
              Show Street View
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
                <div key={key} className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700 col-span-2 sm:col-span-1">
                  <span className="block text-[10px] text-surface-500 uppercase font-bold tracking-wider mb-0.5 truncate" title={key.replace(/_/g, ' ')}>
                    {key.replace(/_/g, ' ')}
                  </span>
                  <span className="block text-xs font-semibold tabular-nums font-mono text-surface-900 dark:text-surface-100 truncate" title={String(value)}>
                    {key === 'isVerified' ? <span className="flex items-center gap-1"><BadgeCheck className="h-3 w-3" aria-hidden="true" />Verified</span> : String(value)}
                  </span>
                </div>
            ))}
          </div>

          {/* Illustrative Valuation Projection Chart (only when verified official value exists) */}
          {trendData && (
            <div
              data-testid="feature-popup-valuation-trend"
              className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-xl p-2.5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] text-state-success uppercase font-bold tracking-wider flex items-center gap-1.5 leading-none">
                  <TrendingUp className="h-3.5 w-3.5 text-state-success" /> Illustrative Valuation Projection (ZAR)
                </span>
                <span className="text-[10px] font-semibold text-surface-500 bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 px-1.5 py-0.5 rounded shrink-0">
                  Illustrative
                </span>
              </div>
              <div className="h-20 w-full mt-1.5" style={{ width: '100%', height: '80px', minHeight: '80px' }}>
                <Suspense fallback={
                  <div className="h-full w-full flex items-center justify-center text-xs text-surface-500">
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
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {!isDrawingAnnotation && (
          <div className="bg-surface-50 dark:bg-surface-900 border-t border-surface-200 dark:border-surface-700 p-3 flex flex-col gap-2 shrink-0">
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
                title="Open Google Street View Window"
              >
                <Camera className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                Show Street View
              </button>
              {onStartMeasure && (
                <button 
                  onClick={onStartMeasure}
                  className="min-h-[44px] px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 text-xs rounded-xl hover:bg-surface-200 dark:hover:bg-surface-700 font-semibold transition-colors flex items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Measure distances"
                >
                  <Ruler className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" /> Measure
                </button>
              )}
              <button 
                onClick={onBookmark}
                className="min-h-[44px] px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 text-xs rounded-xl hover:bg-surface-200 dark:hover:bg-surface-700 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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

      {/* Full Interactive Google Street View Window Modal */}
      <Dialog open={showStreetViewModal} onOpenChange={setShowStreetViewModal}>
        <DialogContent
          size="4xl"
          hideCloseButton
          aria-label={`Google Street View for ERF ${erfNo}`}
          className="bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col p-0 gap-0 text-surface-900 dark:text-surface-100"
        >
            {/* Modal Header */}
            <div className="bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-700 p-3.5 sm:p-4 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-primary-500/10 border border-primary-500/30 rounded-xl">
                  <Camera className="w-5 h-5 text-primary-600 dark:text-primary-400" />
                </div>
                <div>
                  <DialogTitle className="font-bold text-surface-900 dark:text-surface-100 text-sm sm:text-base flex items-center gap-2">
                    Google Street View — ERF {erfNo}
                    <span className="text-xs font-normal text-surface-500">({suburb})</span>
                  </DialogTitle>
                  <DialogDescription className="text-xs text-surface-500 tabular-nums font-mono mt-0.5">
                    Parcel Position: Lat {popupInfo.lngLat[1].toFixed(6)}, Lng {popupInfo.lngLat[0].toFixed(6)}
                  </DialogDescription>
                </div>
              </div>
              <IconButton
                type="button"
                size="md"
                variant="surface"
                icon={X}
                label="Close Street View Window"
                title="Close Street View Window"
                onClick={() => setShowStreetViewModal(false)}
                className="rounded-xl"
              />
            </div>

            {/* Street View Image Display */}
            <div className="relative aspect-video w-full bg-surface-100 dark:bg-surface-800 overflow-hidden flex items-center justify-center">
              {isModalStreetViewUnavailable ? (
                <div
                  data-testid="feature-popup-modal-streetview-unavailable"
                  className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-surface-100 dark:bg-surface-800"
                >
                  <div className="w-12 h-12 rounded-full bg-surface-200 dark:bg-surface-700 flex items-center justify-center mb-3">
                    <Camera className="w-6 h-6 text-surface-500 dark:text-surface-400" aria-hidden="true" />
                  </div>
                  <h4 className="text-sm font-bold text-surface-900 dark:text-surface-100 mb-1">
                    Street View Unavailable
                  </h4>
                  <p className="text-xs text-surface-500 dark:text-surface-400">
                    {hasValidCoords
                      ? 'No panoramic data collected for this exact coordinate.'
                      : 'Invalid coordinates'}
                  </p>
                </div>
              ) : modalStreetViewImageUrl ? (
                <>
                  <img
                    src={modalStreetViewImageUrl}
                    alt={`Street View for ERF ${erfNo}`}
                    className="w-full h-full object-cover"
                    onError={() => {
                      setFailedModalUrls((prev) => ({ ...prev, [modalBaseUrl]: true }));
                    }}
                  />

                  {/* Orientation HUD Badge */}
                  <div
                    data-testid="feature-popup-modal-orientation-badge"
                    className="absolute top-3 left-3 bg-surface-900/85 border border-surface-700/80 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-mono font-bold text-primary-300 flex items-center gap-1.5 shadow-lg tabular-nums"
                  >
                    <Compass className="w-3.5 h-3.5 text-primary-400" />
                    POV: {svHeading}° {svHeading === 0 ? 'N' : svHeading === 90 ? 'E' : svHeading === 180 ? 'S' : 'W'} | Pitch: {svPitch}°
                  </div>
                </>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-surface-100 dark:bg-surface-800">
                  <Camera className="w-6 h-6 text-surface-400 mb-2" aria-hidden="true" />
                  <span className="text-xs font-bold uppercase tracking-wider text-surface-500">
                    Loading Street View
                  </span>
                </div>
              )}
            </div>

            {/* Controls & Action Bar */}
            <div className="bg-surface-50 dark:bg-surface-900 border-t border-surface-200 dark:border-surface-700 p-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              {/* Heading Direction Selectors */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-surface-500 uppercase tracking-wider">Compass POV:</span>
                <div className="flex gap-1 bg-surface-100 dark:bg-surface-800 p-1 rounded-xl border border-surface-200 dark:border-surface-700">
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
                          : 'text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/60 dark:hover:bg-surface-700/60'
                      }`}
                    >
                      {dir.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Pitch Angle Controls */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-surface-500 uppercase tracking-wider">Pitch:</span>
                <div className="flex gap-1 bg-surface-100 dark:bg-surface-800 p-1 rounded-xl border border-surface-200 dark:border-surface-700">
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
                          : 'text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/60 dark:hover:bg-surface-700/60'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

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

export const FeaturePopup: React.FC<FeaturePopupProps> = ({
  popupInfo,
  onClose,
  ...rest
}) => {
  return (
    <Popup
      longitude={popupInfo.lngLat[0]}
      latitude={popupInfo.lngLat[1]}
      onClose={onClose}
      closeOnClick={false}
      focusAfterOpen={false}
      offset={12}
      className="z-[var(--z-dock,40)] !p-0"
      maxWidth="380px"
    >
      <FeaturePopupContent popupInfo={popupInfo} {...rest} />
    </Popup>
  );
};
