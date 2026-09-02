/**
 * ============================================================
 * FILE: src/components/map/ParcelIntelligenceDashboard.tsx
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
 * FILE: src/components/map/ParcelIntelligenceDashboard.tsx
 * PURPOSE:
 *   A floating dashboard panel that displays high-level intelligence and
 *   statistics for a selected parcel (zoning, valuation, area).
 *
 * RESPONSIBILITIES:
 *   - Render key property statistics in a modern glassmorphism overlay.
 *   - Provide a dismissible floating UI anchored at the bottom of the map.
 *
 * ARCHITECTURE ROLE:
 *   Map overlay component representing the Tier-1 data view for a parcel.
 *
 * KEY ELEMENTS:
 *   - ParcelIntelligenceDashboard (exported React.FC)
 *   - StatCard (internal helper)
 *
 * DEPENDENCIES:
 *   - framer-motion (motion)
 *   - lucide-react (Icons)
 *
 * DATA FLOW:
 *   Input:
 *     parcel object with properties (zoning, marketValuation)
 *   Output:
 *     Rendered dashboard.
 *
 * CHANGE NOTES:
 *   - Follows ui-ux-pro-max surface tokens.
 *
 * AI AGENT NOTES:
 *   - Ensure it does not conflict with the bottom ViewportStatusBar.
 * ============================================================
 */
import React from 'react';
import { motion } from 'framer-motion';
import { X, Building2, MapPin, Layers, Maximize, TrendingUp, AlertTriangle } from 'lucide-react';

interface ParcelIntelligenceDashboardProps {
  parcel: any;
  onClose: () => void;
}

const StatCard = ({ icon: Icon, label, value, className = '' }: { icon: React.ElementType, label: string, value: string | number, className?: string }) => (
  <div className={`bg-surface-800/50 p-3 rounded-lg ${className}`}>
    <div className="flex items-center text-surface-400 text-xs mb-1">
      <Icon className="w-3 h-3 mr-1.5" />
      <span>{label}</span>
    </div>
    <div className="text-white font-bold text-lg truncate">{value}</div>
  </div>
);

export const ParcelIntelligenceDashboard: React.FC<ParcelIntelligenceDashboardProps> = ({ parcel, onClose }) => {
  if (!parcel) return null;

  const {
    erfNumber,
    suburb,
    zoning,
    areaSqm,
    lastSalePrice,
    lastSaleDate,
    estimatedValueAvm,
    floodHazardArea,
  } = parcel;

  return (
    <motion.div
      initial={{ opacity: 0, y: 50, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 50, scale: 0.9 }}
      transition={{ type: 'spring', damping: 20, stiffness: 150 }}
      className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[95%] max-w-4xl bg-surface-900/80 backdrop-blur-lg border border-surface-700/80 rounded-2xl shadow-2xl text-white font-sans z-20 overflow-hidden"
    >
      <div className="flex items-center justify-between p-4 border-b border-surface-700/60">
        <div className="flex items-center gap-3">
          <Building2 className="w-6 h-6 text-primary-400" />
          <div>
            <h3 className="font-bold text-lg">Parcel Intelligence: Erf {erfNumber}</h3>
            <p className="text-sm text-surface-400 flex items-center">
              <MapPin className="w-3 h-3 mr-1.5" />
              {suburb}
            </p>
          </div>
        </div>
        <button onClick={onClose} className="p-2 rounded-full bg-surface-800/70 hover:bg-surface-700/90 transition-colors">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-4 grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard icon={Layers} label="Zoning" value={zoning || 'N/A'} />
        <StatCard icon={Maximize} label="Erf Size" value={areaSqm ? `${areaSqm} m²` : 'N/A'} />
        <StatCard icon={TrendingUp} label="Last Sale Price" value={lastSalePrice ? `R ${lastSalePrice.toLocaleString()}` : 'N/A'} />
        <StatCard icon={TrendingUp} label="Estimated Value" value={estimatedValueAvm ? `R ${estimatedValueAvm.toLocaleString()}` : 'N/A'} />

        {lastSaleDate && (
          <div className="col-span-2 md:col-span-4 text-xs text-surface-500 text-center">
            Last sale on: {new Date(lastSaleDate).toLocaleDateString()}
          </div>
        )}

        {floodHazardArea && (
          <div className="col-span-2 md:col-span-4 bg-yellow-900/30 border border-yellow-700/50 text-yellow-300 p-3 rounded-lg flex items-center text-sm">
            <AlertTriangle className="w-5 h-5 mr-3" />
            <span>This property is located within a designated flood hazard area. Further investigation is recommended.</span>
          </div>
        )}
      </div>
    </motion.div>
  );
};
