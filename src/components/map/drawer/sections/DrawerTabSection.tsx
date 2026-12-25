/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/DrawerTabSection.tsx
 * PURPOSE:
 *   Unified section renderer backed by DRAWER_TAB_REGISTRY.
 *   Replaces the five duplicated React.lazy + Suspense wrapper
 *   components while delegating the eager zoning tab directly
 *   to ZoningSection.
 *
 * RESPONSIBILITIES:
 *   - Look up the CanonicalDrawerTab entry in DRAWER_TAB_REGISTRY
 *   - Render eager sections (ZoningSection) directly
 *   - Render lazy tab components inside a Suspense boundary with
 *     the tab's registered SkeletonBlock fallback
 *
 * ARCHITECTURE ROLE:
 *   Single section mount point consumed by RightDetailDrawer.tsx.
 * ============================================================
 */

import React, { Suspense } from 'react';
import type { CanonicalDrawerTab, DrawerTabComponentProps } from '@/components/map/drawer/types';
import { DRAWER_TAB_REGISTRY } from '@/components/map/drawer/tabRegistry';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { cn } from '@/lib/utils';

export interface DrawerTabSectionProps {
  tab: CanonicalDrawerTab;
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const DrawerTabSection: React.FC<DrawerTabSectionProps> = ({
  tab,
  tabContext,
  className,
}) => {
  const entry = DRAWER_TAB_REGISTRY[tab];

  if (entry.mode === 'eager') {
    const EagerComponent = entry.Component;
    return <EagerComponent tabContext={tabContext} className={className} />;
  }

  const LazyTabComponent = entry.Component;
  return (
    <Suspense
      fallback={
        <div className={cn('flex flex-col gap-4', className)}>
          {entry.skeletonBars.map((barClassName, idx) => (
            <SkeletonBlock key={idx} className={barClassName} />
          ))}
        </div>
      }
    >
      <LazyTabComponent {...tabContext} />
    </Suspense>
  );
};
