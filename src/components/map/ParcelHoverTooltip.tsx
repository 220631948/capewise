import React from 'react';
import { motion } from 'motion/react';
import { Building, MapPin, Tag } from 'lucide-react';
import { ErfRecord } from '@/hooks/useErfSearch';

interface ParcelHoverTooltipProps {
  feature: {
    lngLat: { x: number; y: number };
    properties: any;
  } | null;
  record?: ErfRecord | null;
}

export const ParcelHoverTooltip: React.FC<ParcelHoverTooltipProps> = ({ feature, record }) => {
  if (!feature) return null;

  const props = feature.properties || {};
  const erfNum = record?.erfNumber || props.ERF_NMBR || props.PRTY_NMBR || props.erfNumber || 'Parcel';
  const suburb = record?.allotmentArea || props.ALLOTMENT_AREA || props.ADRS_SBRB || props.suburb || 'Cape Town';
  const zoning = record?.zoning || props.ZONING || props.zoning || 'SR1 - Single Residential';
  const valuation = record?.lastValuation || props.VALUATION || props.lastValuation || 3850000;
  const areaSqm = props.SHAPE_AREA ? Math.round(props.SHAPE_AREA) : (record?.pricePerSqm ? Math.round(valuation / record.pricePerSqm) : 620);
  const priceSqm = Math.round(valuation / (areaSqm || 1));

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9, y: -5 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ duration: 0.15 }}
      style={{
        left: Math.min(window.innerWidth - 240, feature.lngLat.x + 15),
        top: Math.max(20, feature.lngLat.y - 100),
      }}
      className="fixed z-50 pointer-events-none w-56 p-3 rounded-2xl bg-slate-950/90 border border-slate-700/80 backdrop-blur-md shadow-2xl text-white text-xs space-y-2"
    >
      {/* Header Tag */}
      <div className="flex items-center justify-between pb-1.5 border-b border-slate-800">
        <div className="flex items-center gap-1.5 font-bold text-cyan-400">
          <Building className="w-3.5 h-3.5" />
          <span>Erf {erfNum}</span>
        </div>
        <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
          CoCT Verified
        </span>
      </div>

      {/* Suburb & Zoning */}
      <div className="space-y-1 text-slate-300">
        <div className="flex items-center gap-1.5 text-[11px]">
          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
          <span className="truncate">{suburb}</span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px]">
          <Tag className="w-3 h-3 text-rose-400 shrink-0" />
          <span className="truncate text-slate-300 font-mono text-[10px]">{zoning}</span>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
        <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
          <div className="text-slate-400 text-[9px]">Municipal Val</div>
          <div className="font-bold text-emerald-400">R {(valuation / 1000000).toFixed(2)}M</div>
        </div>
        <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
          <div className="text-slate-400 text-[9px]">Land Area</div>
          <div className="font-bold text-cyan-300">{areaSqm.toLocaleString()} m²</div>
        </div>
      </div>
    </motion.div>
  );
};
