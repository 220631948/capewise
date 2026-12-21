/**
 * ============================================================
 * FILE: src/components/map/drawer/ParcelStatutoryBadgeBar.tsx
 * PURPOSE:
 *   Provides a compact horizontal badge strip displaying key statutory and
 *   market data for a selected parcel. It is designed to sit right below the
 *   drawer header.
 *
 * RESPONSIBILITIES:
 *   - Render zoning, area, rates, FAR, and max building height in small badges.
 *   - Scroll horizontally if the content overflows.
 *
 * ARCHITECTURE ROLE:
 *   UI Component consumed by RightDetailDrawer to provide at-a-glance
 *   property intelligence before diving into detailed tabs.
 *
 * KEY ELEMENTS:
 *   - ParcelStatutoryBadgeBar
 *
 * DEPENDENCIES:
 *   - lucide-react for icons
 *   - @/lib/utils for styling
 *
 * DATA FLOW:
 *   Input: zoningCode, areaSqm, monthlyRatesZar, far, buildingHeightM, floodRiskTier
 *   Output: Rendered badge strip
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Added floodRiskTier badge for Swarm P0 statutory flood surface visibility.
 *   - 2026-09-21: Created ParcelStatutoryBadgeBar for at-a-glance property intelligence.
 *
 * AI AGENT NOTES:
 *   - Uses design tokens for colors.
 * ============================================================
 */
import React from 'react';
import { Layers, Building2, Coins, Ruler, TrendingUp, Waves } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ParcelStatutoryBadgeBarProps {
  /** Zoning code e.g. "SR1", "GB1", "MU" */
  zoningCode: string | undefined;
  /** Parcel area in square metres */
  areaSqm: number | undefined;
  /** Monthly property rates in ZAR from coctFY2025() */
  monthlyRatesZar: number | undefined;
  /** Floor Area Ratio from zoningEnvelope */
  far: number | undefined;
  /** Max building height in metres from zoningEnvelope */
  buildingHeightM: number | undefined;
  /** Statutory flood risk tier */
  floodRiskTier?: 'Critical' | 'High' | 'Moderate' | 'Low' | null;
  /** Optional className */
  className?: string;
}

interface StatBadgeProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  accent?: boolean;
}

const StatBadge: React.FC<StatBadgeProps> = ({ icon, label, value, accent }) => (
  <div
    className={cn(
      'flex flex-col items-center gap-0.5 rounded-xl border px-3 py-2 min-w-[72px] shrink-0',
      'bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-800',
      accent && 'border-primary-500/30 bg-primary-50 dark:bg-primary-950/30'
    )}
  >
    <span className={cn('text-surface-400', accent && 'text-primary-500')}>{icon}</span>
    <span
      title={value}
      className="text-[10px] font-bold tabular-nums text-surface-800 dark:text-surface-100 truncate max-w-[88px] text-center"
    >
      {value}
    </span>
    <span className="text-[10px] text-surface-400 uppercase tracking-wider">{label}</span>
  </div>
);

export const ParcelStatutoryBadgeBar: React.FC<ParcelStatutoryBadgeBarProps> = ({
  zoningCode,
  areaSqm,
  monthlyRatesZar,
  far,
  buildingHeightM,
  floodRiskTier,
  className,
}) => {
  const badges: StatBadgeProps[] = [
    {
      icon: <Layers className="w-3.5 h-3.5" />,
      label: 'Zoning',
      value: zoningCode ?? '—',
      accent: Boolean(zoningCode),
    },
    {
      icon: <Ruler className="w-3.5 h-3.5" />,
      label: 'Extent',
      value: areaSqm != null ? `${Math.round(areaSqm).toLocaleString()} m²` : '—',
    },
    {
      icon: <Coins className="w-3.5 h-3.5" />,
      label: 'Rates/mo',
      value: monthlyRatesZar != null ? `R ${Math.round(monthlyRatesZar).toLocaleString()}` : '—',
    },
    {
      icon: <TrendingUp className="w-3.5 h-3.5" />,
      label: 'FAR',
      value: far != null ? far.toFixed(2) : '—',
    },
    {
      icon: <Building2 className="w-3.5 h-3.5" />,
      label: 'Max Height',
      value: buildingHeightM != null ? `${buildingHeightM}m` : '—',
    },
    ...(floodRiskTier
      ? [
          {
            icon: <Waves className="w-3.5 h-3.5" />,
            label: 'Flood',
            value: floodRiskTier,
            accent: floodRiskTier === 'Critical' || floodRiskTier === 'High',
          },
        ]
      : []),
  ];

  return (
    <div
      className={cn(
        'flex gap-2 overflow-x-auto pb-1 custom-scrollbar pointer-events-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
        className
      )}
      role="region"
      aria-label="Statutory property summary"
      tabIndex={0}
    >
      {badges.map((b) => (
        <StatBadge key={b.label} {...b} />
      ))}
    </div>
  );
};
