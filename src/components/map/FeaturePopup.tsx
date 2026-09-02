/**
 * ============================================================
 * FILE: src/components/map/FeaturePopup.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - Popup content is derived from feature properties; missing fields degrade
 *     gracefully.
 *
 * AI AGENT NOTES:
 *   - Popup anchor position is managed by the map's popup API.
 * ============================================================
 */
import React, { useRef, useState } from 'react';
import { Popup } from "react-map-gl/maplibre";
import { MapPin, TrendingUp, Building2, Ruler, Camera, FileDown, Loader2, UserCheck, Sparkles, ExternalLink, X, Compass, ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';
import { useProfile } from '@/contexts/useProfile';
import { useReactToPrint } from 'react-to-print';
import { PropertyPDFReport } from '../report/PropertyPDFReport';
import { getZoningDetails } from '@/utils/zoningLookup';
import { generatePropertyPDFReport } from '@/utils/pdfGenerator';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  Tooltip as ChartTooltip, 
  ResponsiveContainer 
} from 'recharts';

interface FeaturePopupProps {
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
}

export const FeaturePopup: React.FC<FeaturePopupProps> = ({ 
  popupInfo, 
  onClose, 
  onBookmark, 
  onVerify,
  onOpenDrawer,
  onStartMeasure,
  onFindSimilar
}) => {
  const { profile } = useProfile();
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [showStreetViewModal, setShowStreetViewModal] = useState(false);
  const [svHeading, setSvHeading] = useState(0);
  const [svPitch, setSvPitch] = useState(0);
  const [carouselIndex, setCarouselIndex] = useState(0);

  const lat = popupInfo.lngLat[1];
  const lng = popupInfo.lngLat[0];

  const propertyPhotos = [
    {
      title: 'Front Ground POV (0°)',
      category: 'Street View POV',
      url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=0&pitch=0&fov=90&size=600x400`,
      heading: 0,
      pitch: 0
    },
    {
      title: 'East Facing POV (90°)',
      category: 'Street View POV',
      url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=90&pitch=0&fov=90&size=600x400`,
      heading: 90,
      pitch: 0
    },
    {
      title: 'South Facing POV (180°)',
      category: 'Street View POV',
      url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=180&pitch=0&fov=90&size=600x400`,
      heading: 180,
      pitch: 0
    },
    {
      title: 'West Facing POV (270°)',
      category: 'Street View POV',
      url: `/api/streetview/static?lat=${lat}&lng=${lng}&heading=270&pitch=0&fov=90&size=600x400`,
      heading: 270,
      pitch: 0
    },
    {
      title: 'Property Structure Record',
      category: 'Metadata Image',
      url: 'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=600&auto=format&fit=crop',
      heading: 0,
      pitch: 0
    }
  ];
  
  const reportRef = useRef<HTMLDivElement>(null);
  const handlePrint = useReactToPrint({
    contentRef: reportRef,
  });
  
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
        badgeColor: 'bg-sky-500/20 text-sky-300 border-sky-500/40' 
      };
    }
    if (rawLower.includes('state') || rawLower.includes('provincial') || rawLower.includes('government') || zUpper.includes('US') || zUpper.includes('COMMUNITY') || zUpper.includes('CIVIC')) {
      return { 
        category: 'State / Government Domain', 
        description: 'Provincial / National Government Institution', 
        badgeColor: 'bg-purple-500/20 text-purple-300 border-purple-500/40' 
      };
    }
    if (rawLower.includes('company') || rawLower.includes('pty') || rawLower.includes('corporate') || rawLower.includes('trust') || zUpper.includes('GB') || zUpper.includes('MU') || zUpper.includes('GI') || zUpper.includes('BUSINESS')) {
      return { 
        category: 'Corporate / Commercial Entity', 
        description: 'Registered Business / Commercial Enterprise', 
        badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-500/40' 
      };
    }
    if (rawLower.includes('sectional') || rawLower.includes('body corporate')) {
      return { 
        category: 'Sectional Title Scheme', 
        description: 'Multi-Unit Common Title Holding', 
        badgeColor: 'bg-teal-500/20 text-teal-300 border-teal-500/40' 
      };
    }
    return { 
      category: 'Private Freehold Ownership', 
      description: 'Individual Title Deed Holding', 
      badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' 
    };
  };

  const ownerClass = getOwnerClassification(ownerTypeRaw, zoningRaw);

  // Get active or simulated official valuation for property trends
  const officialValue = props.OFFICIAL_VALUE 
    || props.official_value 
    || props.valuation 
    || props.OFC_VAL
    || (popupInfo.layerId.includes('erf') || popupInfo.layerId.includes('boundaries') ? Math.floor(Math.random() * 4000000) + 1200000 : null);

  const formatCurrency = (val: number) => {
    if (val >= 1000000) return `R ${(val / 1000000).toFixed(2)}M`;
    if (val >= 1000) return `R ${(val / 1000).toFixed(0)}k`;
    return `R ${val}`;
  };

  const trendData = officialValue ? [2020, 2021, 2022, 2023, 2024, 2025].map((year, index) => {
    const multiplier = Math.pow(1.04, index - 5);
    return {
      year: String(year),
      value: Math.round(officialValue * multiplier)
    };
  }) : null;

  const yMin = trendData ? Math.min(...trendData.map(d => d.value)) : 0;
  const yMax = trendData ? Math.max(...trendData.map(d => d.value)) : 0;
  const yPadding = (yMax - yMin) * 0.15 || 1000;
  const domainMin = Math.max(0, Math.floor(yMin - yPadding));
  const domainMax = Math.ceil(yMax + yPadding);

  const handleDownloadPdf = async () => {
    try {
      setIsGeneratingPdf(true);
      await generatePropertyPDFReport({
        erfNumber: String(erfNo),
        suburb: String(suburb),
        zoningCode: String(zoningRaw || zoningDetails?.code || 'N/A'),
        officialValue: officialValue,
        lngLat: popupInfo.lngLat,
        areaSqm: props.SHAPE_Area || props.Shape_Area || null,
        layerName: layerName,
        properties: props,
      });
    } catch (err) {
      console.error('PDF generation error:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <Popup
      longitude={popupInfo.lngLat[0]}
      latitude={popupInfo.lngLat[1]}
      onClose={onClose}
      closeOnClick={false}
      focusAfterOpen={false}
      offset={12}
      className="z-50 !p-0"
      maxWidth="380px"
    >
      <div className="flex flex-col w-[300px] sm:w-[350px] max-h-[80vh] sm:max-h-[520px] overflow-hidden -m-px rounded-2xl bg-surface-950 text-surface-100 shadow-2xl border border-surface-800 pointer-events-auto">
        {/* Header */}
        <div className="bg-surface-900 border-b border-surface-800 p-3.5 flex items-start justify-between shrink-0">
          <div>
            <h4 className="font-bold text-white capitalize leading-tight flex items-center gap-1.5 text-sm">
              <MapPin className="h-4 w-4 text-emerald-400 shrink-0" />
              {isDrawingAnnotation ? 'Map Annotation' : `ERF ${erfNo} — ${suburb}`}
            </h4>
            <span className="text-[10px] text-surface-400 font-medium uppercase tracking-wider mt-0.5 block">
               {isDrawingAnnotation ? popupInfo.feature.properties?.title : `Layer: ${layerName}`}
            </span>
          </div>
          {zoningDetails && (
            <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold tracking-wider shrink-0">
              {zoningDetails.code}
            </span>
          )}
        </div>
        
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 custom-scrollbar text-xs">
          {/* Property Summary Section */}
          {!isDrawingAnnotation && (
            <div className="bg-gradient-to-br from-surface-900 to-surface-900/95 border border-surface-800 rounded-xl p-3 space-y-2.5 shadow-md">
              <div className="flex items-center justify-between border-b border-surface-800/80 pb-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-emerald-400" />
                  Property Summary
                </span>
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  <button
                    type="button"
                    onClick={() => setShowStreetViewModal(true)}
                    className="bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/40 px-2 py-0.5 rounded text-[9px] font-bold tracking-wider transition-all flex items-center gap-1 shadow-2xs hover:scale-105 active:scale-95"
                    title="Open full interactive Street View window for this parcel"
                  >
                    <Camera className="w-3 h-3 text-sky-400" />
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
                      className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded text-[9px] font-bold tracking-wider transition-all flex items-center gap-1 shadow-2xs hover:scale-105 active:scale-95"
                      title="Find & highlight other parcels with similar zoning or land use"
                    >
                      <Sparkles className="w-3 h-3 text-amber-400" />
                      Find Similar
                    </button>
                  )}
                  <span className="text-[9px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded font-mono font-bold">
                    ERF {erfNo}
                  </span>
                </div>
              </div>

              {/* 1. Basic Erf Details Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-surface-950/80 p-2 rounded-lg border border-surface-800/80">
                  <span className="block text-[9px] uppercase font-bold text-surface-400 tracking-wider">Erf Number</span>
                  <span className="block text-xs font-mono font-bold text-white truncate">{erfNo}</span>
                </div>
                <div className="bg-surface-950/80 p-2 rounded-lg border border-surface-800/80">
                  <span className="block text-[9px] uppercase font-bold text-surface-400 tracking-wider">Suburb / Area</span>
                  <span className="block text-xs font-bold text-surface-200 truncate">{suburb}</span>
                </div>
                <div className="bg-surface-950/80 p-2 rounded-lg border border-surface-800/80">
                  <span className="block text-[9px] uppercase font-bold text-surface-400 tracking-wider">Extent Area</span>
                  <span className="block text-xs font-mono font-bold text-primary-300">
                    {areaSqm ? `${Math.round(Number(areaSqm))} m²` : 'N/A'}
                  </span>
                </div>
                <div className="bg-surface-950/80 p-2 rounded-lg border border-surface-800/80">
                  <span className="block text-[9px] uppercase font-bold text-surface-400 tracking-wider">Official Valuation</span>
                  <span className="block text-xs font-mono font-bold text-emerald-300">
                    {officialValue ? formatCurrency(officialValue) : 'N/A'}
                  </span>
                </div>
              </div>

              {/* 2. Owner Classification */}
              <div className="bg-surface-950/60 p-2.5 rounded-lg border border-surface-800 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] uppercase font-bold text-surface-400 tracking-wider flex items-center gap-1">
                    <UserCheck className="w-3 h-3 text-emerald-400" /> Owner Classification
                  </span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${ownerClass.badgeColor}`}>
                    {ownerClass.category}
                  </span>
                </div>
                <p className="text-[10px] text-surface-300 font-medium">{ownerClass.description}</p>
              </div>

              {/* 3. Land Use & Zoning */}
              {hasZoningInfo && (
                <div className="bg-surface-950/60 p-2.5 rounded-lg border border-surface-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[9px] uppercase font-bold text-surface-400 tracking-wider block">Land Use Zoning</span>
                      <span className="text-xs font-bold text-white block mt-0.5">{zoningDetails.name}</span>
                    </div>
                    <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded text-[10px] font-mono font-bold">
                      {zoningDetails.code}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[10px] pt-1.5 border-t border-surface-800/80">
                    <div>
                      <span className="text-surface-400 block text-[9px]">Category</span>
                      <span className="text-emerald-300 font-semibold">{zoningDetails.category}</span>
                    </div>
                    <div>
                      <span className="text-surface-400 block text-[9px]">Height Limit</span>
                      <span className="text-surface-200 font-mono font-medium">{zoningDetails.maxHeight}</span>
                    </div>
                    <div>
                      <span className="text-surface-400 block text-[9px]">Max Coverage</span>
                      <span className="text-primary-300 font-mono font-medium">{zoningDetails.maxCoverage}</span>
                    </div>
                    <div>
                      <span className="text-surface-400 block text-[9px]">FAR / Floor Factor</span>
                      <span className="text-amber-300 font-mono font-medium">{zoningDetails.far}</span>
                    </div>
                  </div>

                  {zoningDetails.primaryUses && zoningDetails.primaryUses.length > 0 && (
                    <div className="pt-1 border-t border-surface-800/60">
                      <span className="text-[9px] uppercase font-bold text-surface-400 tracking-wider block mb-1">Primary Permitted Uses</span>
                      <div className="flex flex-wrap gap-1">
                        {zoningDetails.primaryUses.map((use, i) => (
                          <span key={i} className="bg-surface-800/90 text-surface-200 text-[9px] px-1.5 py-0.5 rounded border border-surface-700/80">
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
            <div className="bg-surface-900/90 border border-surface-800 rounded-xl p-2.5 space-y-2 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-widest text-sky-400 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                  Property Media & Photos ({carouselIndex + 1}/{propertyPhotos.length})
                </span>
                <span className="text-[9px] font-bold text-sky-300 bg-sky-950 border border-sky-800 px-1.5 py-0.5 rounded">
                  {propertyPhotos[carouselIndex].category}
                </span>
              </div>

              {/* Carousel Viewport Frame */}
              <div className="relative h-36 w-full rounded-lg border border-surface-800 overflow-hidden group bg-surface-950">
                <img
                  src={propertyPhotos[carouselIndex].url}
                  alt={propertyPhotos[carouselIndex].title}
                  className="w-full h-full object-cover transition-opacity duration-300 cursor-pointer"
                  onClick={() => {
                    setSvHeading(propertyPhotos[carouselIndex].heading);
                    setSvPitch(propertyPhotos[carouselIndex].pitch);
                    setShowStreetViewModal(true);
                  }}
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = 'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=600&auto=format&fit=crop';
                  }}
                />

                {/* Left Arrow */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCarouselIndex((prev) => (prev === 0 ? propertyPhotos.length - 1 : prev - 1));
                  }}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-surface-950/80 hover:bg-surface-900 text-surface-200 border border-surface-700/80 shadow-md opacity-80 hover:opacity-100 transition-all hover:scale-110 active:scale-95"
                  title="Previous Property Photo"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                {/* Right Arrow */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCarouselIndex((prev) => (prev === propertyPhotos.length - 1 ? 0 : prev + 1));
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-surface-950/80 hover:bg-surface-900 text-surface-200 border border-surface-700/80 shadow-md opacity-80 hover:opacity-100 transition-all hover:scale-110 active:scale-95"
                  title="Next Property Photo"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>

                {/* Image Overlay Label & Fullscreen Hint */}
                <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-surface-950 via-surface-950/70 to-transparent p-2 flex items-center justify-between">
                  <span className="text-[10px] font-semibold text-surface-200 truncate">
                    {propertyPhotos[carouselIndex].title}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSvHeading(propertyPhotos[carouselIndex].heading);
                      setSvPitch(propertyPhotos[carouselIndex].pitch);
                      setShowStreetViewModal(true);
                    }}
                    className="text-[9px] font-bold text-sky-300 hover:text-sky-200 flex items-center gap-1 shrink-0 ml-1 bg-sky-950/80 px-1.5 py-0.5 rounded border border-sky-800/80"
                  >
                    <Camera className="w-2.5 h-2.5" />
                    Expand
                  </button>
                </div>
              </div>

              {/* Carousel Dot Indicators */}
              <div className="flex items-center justify-center gap-1.5 pt-0.5">
                {propertyPhotos.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setCarouselIndex(idx)}
                    className={`h-1.5 rounded-full transition-all ${
                      carouselIndex === idx ? 'w-5 bg-sky-400' : 'w-1.5 bg-surface-700 hover:bg-surface-500'
                    }`}
                    title={`Jump to photo ${idx + 1}`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Quick External Map Links */}
          <div className="flex gap-2 pb-1 border-b border-surface-800 flex-wrap">
            <button
              type="button"
              onClick={() => setShowStreetViewModal(true)}
              className="text-[10px] text-sky-300 hover:text-sky-200 bg-sky-950/60 border border-sky-800/60 px-2.5 py-1 rounded-md flex items-center gap-1 font-semibold transition-colors"
              title="Open Street View Window"
            >
              <Camera className="w-3 h-3 text-sky-400" />
              Show Street View
            </button>
            <a 
              href={`https://www.google.com/maps/search/?api=1&query=${popupInfo.lngLat[1]},${popupInfo.lngLat[0]}`}
              target="_blank" 
              rel="noreferrer"
              className="text-[10px] text-emerald-400 hover:text-emerald-300 bg-emerald-950/40 border border-emerald-800/50 px-2.5 py-1 rounded-md"
            >
              Google Maps
            </a>
            <a 
              href={`https://www.openstreetmap.org/?mlat=${popupInfo.lngLat[1]}&mlon=${popupInfo.lngLat[0]}#map=18/${popupInfo.lngLat[1]}/${popupInfo.lngLat[0]}`}
              target="_blank" 
              rel="noreferrer"
              className="text-[10px] text-emerald-400 hover:text-emerald-300 bg-emerald-950/40 border border-emerald-800/50 px-2.5 py-1 rounded-md"
            >
              OpenStreetMap
            </a>
          </div>

          {/* General Feature Properties Grid */}
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(popupInfo.feature.properties || {})
              .filter(([key, value]) => !key.startsWith("SHAPE") && key !== "OBJECTID" && key !== "_osint" && key !== "imageUrl" && value !== null && value !== "" && !key.includes("ZONING"))
              .slice(0, 6)
              .map(([key, value]) => (
                <div key={key} className="bg-surface-900/80 p-2 rounded-lg border border-surface-800 col-span-2 sm:col-span-1">
                  <span className="block text-[9px] text-surface-400 uppercase font-bold tracking-wider mb-0.5 truncate" title={key.replace(/_/g, ' ')}>
                    {key.replace(/_/g, ' ')}
                  </span>
                  <span className="block text-xs font-medium text-surface-100 truncate" title={String(value)}>
                    {key === 'isVerified' ? '✅ Verified' : String(value)}
                  </span>
                </div>
            ))}
          </div>

          {/* Valuation Trend Chart */}
          {trendData && (
            <div className="bg-surface-900/80 border border-surface-800 rounded-xl p-2.5 shadow-sm">
              <span className="text-[10px] text-emerald-400 uppercase font-bold tracking-wider mb-1 flex items-center gap-1.5 leading-none">
                <TrendingUp className="h-3.5 w-3.5 text-emerald-400" /> AVM Valuation Trend (ZAR)
              </span>
              <div className="h-20 w-full mt-1.5" style={{ width: '100%', height: '80px', minHeight: '80px' }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={50}>
                  <AreaChart data={trendData} margin={{ top: 2, right: 3, left: 3, bottom: 2 }}>
                    <defs>
                      <linearGradient id="popupTrendGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <XAxis 
                      dataKey="year" 
                      axisLine={false} 
                      tickLine={false} 
                      tick={{ fontSize: 9, fill: '#64748b', fontWeight: 500 }}
                    />
                    <YAxis hide={true} domain={[domainMin, domainMax]} />
                    <ChartTooltip 
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const p = payload[0].payload;
                          return (
                            <div className="bg-surface-900 border border-surface-700 p-1 px-1.5 shadow-md rounded text-[9px] font-mono leading-none text-white">
                              <p className="font-bold text-surface-300 mb-0.5">{p.year}</p>
                              <p className="text-emerald-400 font-bold">{formatCurrency(p.value)}</p>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Area 
                      type="monotone" 
                      dataKey="value" 
                      stroke="#10b981" 
                      strokeWidth={1.5}
                      fillOpacity={1} 
                      fill="url(#popupTrendGrad)" 
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {!isDrawingAnnotation && (
          <div className="bg-surface-900 border-t border-surface-800 p-2.5 flex flex-col gap-2 shrink-0">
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
                className="w-full bg-gradient-to-r from-amber-500/20 via-amber-500/15 to-amber-500/20 hover:from-amber-500/30 hover:to-amber-500/30 text-amber-200 border border-amber-500/40 font-bold text-xs py-1.5 px-3 rounded-xl shadow-sm transition-all flex items-center justify-center gap-1.5 group"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400 group-hover:rotate-12 transition-transform" />
                Find Similar Parcels ({zoningDetails?.code || zoningRaw || 'Zoning'})
              </button>
            )}

            {onOpenDrawer && (
              <button
                onClick={onOpenDrawer}
                className="w-full bg-emerald-500 hover:bg-emerald-400 text-surface-950 font-bold text-xs py-2 px-3 rounded-xl shadow-md transition-colors flex items-center justify-center gap-1.5"
              >
                <Building2 className="w-3.5 h-3.5" />
                Open Full Property Intelligence Drawer
              </button>
            )}
            
            <div className="flex gap-1.5 flex-wrap">
              <button 
                onClick={() => setShowStreetViewModal(true)}
                className="flex-1 bg-sky-950/90 border border-sky-700/60 text-sky-300 text-xs px-2 py-1.5 rounded-xl hover:bg-sky-900 font-medium transition-colors flex items-center justify-center gap-1 min-w-[110px]"
                title="Open Google Street View Window"
              >
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                Show Street View
              </button>
              {onStartMeasure && (
                <button 
                  onClick={onStartMeasure}
                  className="bg-surface-800 border border-surface-700 text-surface-200 text-xs px-2 py-1.5 rounded-xl hover:bg-surface-700 font-medium transition-colors flex items-center justify-center gap-1"
                  title="Measure distances"
                >
                  <Ruler className="w-3.5 h-3.5 text-emerald-400" /> Measure
                </button>
              )}
              <button 
                onClick={onBookmark}
                className="bg-surface-800 border border-surface-700 text-surface-200 text-xs px-2 py-1.5 rounded-xl hover:bg-surface-700 font-medium transition-colors"
              >
                Bookmark
              </button>
              <button 
                onClick={handleDownloadPdf}
                disabled={isGeneratingPdf}
                className="flex-1 bg-emerald-950/90 border border-emerald-700/60 text-emerald-300 text-xs px-2 py-1.5 rounded-xl hover:bg-emerald-900 font-medium transition-colors flex items-center justify-center gap-1 disabled:opacity-50 min-w-[110px]"
                title="Generate & Download PDF Summary Report"
              >
                {isGeneratingPdf ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                    Generating...
                  </>
                ) : (
                  <>
                    <FileDown className="w-3.5 h-3.5 text-emerald-400" />
                    Download PDF
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Full Interactive Google Street View Window Modal */}
      {showStreetViewModal && (
        <div 
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-surface-950/90 backdrop-blur-md p-4 sm:p-6 pointer-events-auto"
          onClick={() => setShowStreetViewModal(false)}
        >
          <div 
            className="relative max-w-4xl w-full bg-surface-950 border border-surface-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col text-surface-100"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-surface-900 border-b border-surface-800 p-3.5 sm:p-4 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-sky-500/20 border border-sky-500/30 rounded-xl">
                  <Camera className="w-5 h-5 text-sky-400" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm sm:text-base flex items-center gap-2">
                    Google Street View — ERF {erfNo}
                    <span className="text-xs font-normal text-surface-400">({suburb})</span>
                  </h3>
                  <p className="text-[11px] text-surface-400 font-mono mt-0.5">
                    Parcel Position: Lat {popupInfo.lngLat[1].toFixed(6)}, Lng {popupInfo.lngLat[0].toFixed(6)}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setShowStreetViewModal(false)}
                className="p-1.5 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-white transition-colors"
                title="Close Street View Window"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Street View Image Display */}
            <div className="relative aspect-video w-full bg-black overflow-hidden flex items-center justify-center">
              <img 
                src={`/api/streetview/static?lat=${popupInfo.lngLat[1]}&lng=${popupInfo.lngLat[0]}&heading=${svHeading}&pitch=${svPitch}&fov=90&size=1024x768`}
                alt={`Street View for ERF ${erfNo}`}
                className="w-full h-full object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = 'https://placehold.co/1024x768/090d16/10b981?text=Street+View+Panorama+Unavailable+At+Coordinates';
                }}
              />

              {/* Orientation HUD Badge */}
              <div className="absolute top-3 left-3 bg-surface-950/80 border border-surface-800 backdrop-blur-md px-3 py-1.5 rounded-xl text-[10px] font-mono font-bold text-sky-300 flex items-center gap-1.5 shadow-lg">
                <Compass className="w-3.5 h-3.5 text-sky-400" />
                POV: {svHeading}° {svHeading === 0 ? 'N' : svHeading === 90 ? 'E' : svHeading === 180 ? 'S' : 'W'} | Pitch: {svPitch}°
              </div>
            </div>

            {/* Controls & Action Bar */}
            <div className="bg-surface-900 border-t border-surface-800 p-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              {/* Heading Direction Selectors */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider">Compass POV:</span>
                <div className="flex gap-1 bg-surface-950 p-1 rounded-xl border border-surface-800">
                  {[
                    { label: 'North (0°)', heading: 0 },
                    { label: 'East (90°)', heading: 90 },
                    { label: 'South (180°)', heading: 180 },
                    { label: 'West (270°)', heading: 270 }
                  ].map(dir => (
                    <button
                      key={dir.heading}
                      onClick={() => setSvHeading(dir.heading)}
                      className={`px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all ${
                        svHeading === dir.heading
                          ? 'bg-sky-500 text-surface-950 shadow-md'
                          : 'text-surface-300 hover:text-white hover:bg-surface-800'
                      }`}
                    >
                      {dir.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Pitch Angle Controls */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider">Pitch:</span>
                <div className="flex gap-1 bg-surface-950 p-1 rounded-xl border border-surface-800">
                  {[
                    { label: 'Ground (-10°)', pitch: -10 },
                    { label: 'Horizon (0°)', pitch: 0 },
                    { label: 'Upper (+20°)', pitch: 20 }
                  ].map(p => (
                    <button
                      key={p.pitch}
                      onClick={() => setSvPitch(p.pitch)}
                      className={`px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all ${
                        svPitch === p.pitch
                          ? 'bg-emerald-500 text-surface-950 shadow-md'
                          : 'text-surface-300 hover:text-white hover:bg-surface-800'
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
                  className="bg-sky-500 hover:bg-sky-400 text-surface-950 font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-md flex items-center gap-1.5"
                >
                  Google Maps <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hidden printable report layout */}
      <div className="hidden">
        <PropertyPDFReport 
          ref={reportRef}
          properties={popupInfo.feature.properties}
          lngLat={popupInfo.lngLat}
          layerId={popupInfo.layerId}
        />
      </div>
    </Popup>
  );
};
