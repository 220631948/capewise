/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/PlanningSection.tsx
 * PURPOSE:
 *   Lazy-loaded Planning & Rights section for RightDetailDrawer.
 *   Wraps PlanningTab behind React.lazy + Suspense.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load PlanningTab module on first tab switch
 *   - Render Suspense skeleton while chunk loads
 *   - Forward tabContext props to PlanningTab
 * ============================================================
 */
import React, { Suspense, lazy } from 'react';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { cn } from '@/lib/utils';

const PlanningTabLazy = lazy(() =>
  import('@/components/map/drawer/PlanningTab').then((m) => ({ default: m.PlanningTab }))
);

export interface PlanningSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const PlanningSection: React.FC<PlanningSectionProps> = ({ tabContext, className }) => {
  return (
    <Suspense
      fallback={
        <div className={cn('flex flex-col gap-4', className)}>
          <SkeletonBlock className="h-16 w-full rounded-lg" />
          <SkeletonBlock className="h-32 w-2/3 rounded-lg" />
          <SkeletonBlock className="h-16 w-1/2 rounded-lg" />
        </div>
      }
    >
      <PlanningTabLazy {...tabContext} />
    </Suspense>
  );
};
