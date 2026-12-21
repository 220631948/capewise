/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/EnvironmentSection.tsx
 * PURPOSE:
 *   Lazy-loaded Environment section for RightDetailDrawer.
 *   Wraps EnvironmentTab behind React.lazy + Suspense.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load EnvironmentTab module on first tab switch
 *   - Render Suspense skeleton while chunk loads
 *   - Forward tabContext props to EnvironmentTab
 * ============================================================
 */
import React, { Suspense, lazy } from 'react';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { cn } from '@/lib/utils';

const EnvironmentTabLazy = lazy(() =>
  import('@/components/map/drawer/EnvironmentTab').then((m) => ({ default: m.EnvironmentTab }))
);

export interface EnvironmentSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const EnvironmentSection: React.FC<EnvironmentSectionProps> = ({
  tabContext,
  className,
}) => {
  return (
    <Suspense
      fallback={
        <div className={cn('flex flex-col gap-4', className)}>
          <SkeletonBlock className="h-16 w-full rounded-lg" />
          <SkeletonBlock className="h-32 w-2/3 rounded-lg" />
        </div>
      }
    >
      <EnvironmentTabLazy {...tabContext} />
    </Suspense>
  );
};
