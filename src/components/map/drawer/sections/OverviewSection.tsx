/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/OverviewSection.tsx
 * PURPOSE:
 *   Lazy-loaded Overview parcel section for RightDetailDrawer.
 *   Wraps PropertyTab behind React.lazy + Suspense so the overview
 *   chunk is only parsed on first drawer open.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load PropertyTab module on first render
 *   - Render Suspense skeleton while chunk loads
 *   - Forward tabContext props to PropertyTab
 *
 * ARCHITECTURE ROLE:
 *   Leaf section component in the drawer modularization tree.
 *   Owned by RightDetailDrawer shell via DrawerShell.
 * ============================================================
 */
import React, { Suspense, lazy } from 'react';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { cn } from '@/lib/utils';

const PropertyTabLazy = lazy(() =>
  import('@/components/map/drawer/PropertyTab').then((m) => ({ default: m.PropertyTab }))
);

export interface OverviewSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const OverviewSection: React.FC<OverviewSectionProps> = ({ tabContext, className }) => {
  return (
    <Suspense
      fallback={
        <div className={cn('flex flex-col gap-4', className)}>
          <SkeletonBlock className="h-20 w-full rounded-lg" />
          <SkeletonBlock className="h-32 w-3/4 rounded-lg" />
          <SkeletonBlock className="h-12 w-1/2 rounded-lg" />
        </div>
      }
    >
      <PropertyTabLazy {...tabContext} />
    </Suspense>
  );
};
