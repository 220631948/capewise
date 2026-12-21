/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/DealsSection.tsx
 * PURPOSE:
 *   Lazy-loaded Deals & Notes section for RightDetailDrawer.
 *   Wraps DealsTab behind React.lazy + Suspense.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load DealsTab module on first tab switch
 *   - Render Suspense skeleton while chunk loads
 *   - Forward tabContext props to DealsTab
 * ============================================================
 */
import React, { Suspense, lazy } from 'react';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { cn } from '@/lib/utils';

const DealsTabLazy = lazy(() =>
  import('@/components/map/drawer/DealsTab').then((m) => ({ default: m.DealsTab }))
);

export interface DealsSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const DealsSection: React.FC<DealsSectionProps> = ({ tabContext, className }) => {
  return (
    <Suspense
      fallback={
        <div className={cn('flex flex-col gap-4', className)}>
          <SkeletonBlock className="h-16 w-full rounded-lg" />
          <SkeletonBlock className="h-32 w-2/3 rounded-lg" />
        </div>
      }
    >
      <DealsTabLazy {...tabContext} />
    </Suspense>
  );
};
