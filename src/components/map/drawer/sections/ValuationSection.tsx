/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/ValuationSection.tsx
 * PURPOSE:
 *   Lazy-loaded Valuation & Rates section for RightDetailDrawer.
 *   Wraps ValuationTab behind React.lazy + Suspense.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load ValuationTab module on first tab switch
 *   - Render Suspense skeleton while chunk loads
 *   - Forward tabContext props to ValuationTab
 * ============================================================
 */
import React, { Suspense, lazy } from 'react';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { cn } from '@/lib/utils';

const ValuationTabLazy = lazy(() =>
  import('@/components/map/drawer/ValuationTab').then((m) => ({ default: m.ValuationTab }))
);

export interface ValuationSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const ValuationSection: React.FC<ValuationSectionProps> = ({ tabContext, className }) => {
  return (
    <Suspense
      fallback={
        <div className={cn('flex flex-col gap-4', className)}>
          <SkeletonBlock className="h-20 w-full rounded-lg" />
          <SkeletonBlock className="h-32 w-3/4 rounded-lg" />
          <SkeletonBlock className="h-16 w-1/2 rounded-lg" />
        </div>
      }
    >
      <ValuationTabLazy {...tabContext} />
    </Suspense>
  );
};
