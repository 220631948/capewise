/**
 * ============================================================
 * FILE: src/components/map/drawer/DrawerShell.tsx
 * PURPOSE:
 *   Presentational shell primitive for the RightDetailDrawer.
 *   Renders the glassmorphism shell, mobile drag indicator, header
 *   (title + close button + header actions), tab bar, and content area.
 *   Owns no parcel state, no tab computation, and no section logic —
 *   those live in RightDetailDrawerContent and the section components.
 * RESPONSIBILITIES:
 *   - Render the drawer shell (glassmorphism backdrop, border, shadow)
 *   - Render the mobile drag indicator / close affordance
 *   - Render the header action bar (title, close button, header actions slot)
 *   - Render the tab bar (DrawerTabBar) below the sticky badge bar
 *   - Render the active section's content in the scrollable content area
 * ARCHITECTURE ROLE:
 *   Shared drawer shell primitive consumed by RightDetailDrawerContent.
 *   Presentational only: no hooks, no store reads, no GIS computations.
 * KEY ELEMENTS:
 *   - DrawerShell (default export)
 * DEPENDENCIES:
 *   - react (useCallback), lucide-react (X), @/components/ui (Button),
 *     ./DrawerTabBar (DrawerTabBar, CANONICAL_DRAWER_TABS), @/lib/utils (cn)
 * DATA FLOW:
 *   Input:  isOpen, title, tabs, activeTab, onTabChange, headerRight,
 *           annotationCount, assembledParcelsCount, children
 *   Output: close button click, tab change
 * CHANGE NOTES:
 *   - 2026-12-28: Wired shared useFocusRestoration hook ('right-drawer') so closing
 *     via button or Escape restores keyboard focus synchronously before unmount.
 *   - 2026-12-25: Validated activeTab against the rendered tabs list via
 *     resolveValidDrawerTab so Radix Tabs never receives an unavailable tab ID,
 *     notifying onTabChange when falling back; added mount-time scroll-to-top
 *     and safe focus recovery when remounted on parcel switch.
 *   - 2026-11-08: Extracted from RightDetailDrawerContent per P2 drawer
 *     modularization design (docs/planning/2026-11-08-drawer-modularization-design.md).
 *     Replaces raw z-50 scrim with z-[var(--z-drawer)] and surface-950 with
 *     surface-900 per LPD-005 / token contract.
 *   - 2026-11-08: Header row now wraps (flex-wrap + gap-x/gap-y) and the actions
 *     cluster is min-w-0 ml-auto flex-wrap justify-end, so the Export Dossier CTA
 *     plus dropdown no longer overflow a narrow drawer. The CTA label truncates
 *     and recovers full text via its existing title attribute.
 *   - 2026-11-11: Sole scroll owner for drawer content (scroll-p-6 keeps focused
 *     anchors clear of the sticky badge bar); the nested scroll container in
 *     RightDetailDrawer was removed so the drawer never shows two scrollbars.
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog,
 *     modal={false}, portal={false}, showOverlay={false}) with NonModalDrawerTitle
 *     for WCAG 2.2 SC 2.4.3 focus restoration and SC 2.1.1 Escape dismissal.
 * ============================================================
 */
import { useCallback, useEffect, useRef, type FC, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { HeadingSection } from '@/components/ui/SectionHeading';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { Tabs } from '@/components/ui/Tabs';
import { cn } from '@/lib/utils';
import { DrawerTabBar } from './DrawerTabBar';
import { resolveValidDrawerTab, type CanonicalDrawerTab, type DrawerTab } from './types';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';

const OPEN_MODAL_SELECTOR = '[role="dialog"][aria-modal="true"],[role="alertdialog"],[aria-modal="true"]';

export interface DrawerShellProps {
  /** Whether the drawer is open (parent controls conditional render). */
  isOpen: boolean;
  /** Close handler. */
  setIsOpen: (open: boolean) => void;
  /** Header title text or element. */
  title: React.ReactNode;
  /** Tab definitions rendered by DrawerTabBar. */
  tabs: DrawerTab[];
  /** Currently active tab id. */
  activeTab: CanonicalDrawerTab;
  /** Tab change handler. */
  onTabChange: (tab: CanonicalDrawerTab) => void;
  /** Header right slot: Export Dossier CTA + secondary actions dropdown. */
  headerRight?: ReactNode;
  /** Annotation badge count for the Deals/Notes tab. */
  annotationCount?: number;
  /** Assembled parcels badge count for the Deals tab. */
  assembledParcelsCount?: number;
  /** Optional fallback selector for focus restoration when trigger is unavailable. */
  fallbackFocusSelector?: string;
  /** Section content rendered in the scrollable content area. */
  children?: React.ReactNode;
  className?: string;
}

export const DrawerShell: FC<DrawerShellProps> = ({
  isOpen,
  setIsOpen,
  title,
  tabs,
  activeTab,
  onTabChange,
  headerRight,
  annotationCount = 0,
  assembledParcelsCount = 0,
  fallbackFocusSelector,
  className,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const { restoreFocus } = useFocusRestoration({
    isOpen,
    overlayId: 'right-drawer',
    containerRef,
    initialFocusRef: headingRef,
    focusOnOpen: 'when-unanchored',
    fallbackFocus: fallbackFocusSelector,
  });

  const handleClose = useCallback(() => {
    restoreFocus();
    setIsOpen(false);
  }, [restoreFocus, setIsOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [isOpen]);

  const resolvedValue = resolveValidDrawerTab(activeTab, tabs);
  const isTabAvailable = tabs.some((tab) => tab.id === resolvedValue && tab.id === activeTab);

  useEffect(() => {
    if (isOpen && !isTabAvailable && resolvedValue !== activeTab) {
      onTabChange(resolvedValue);
    }
  }, [isOpen, isTabAvailable, resolvedValue, activeTab, onTabChange]);

  const handleOpenAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    if (typeof document !== 'undefined' && !document.querySelector(OPEN_MODAL_SELECTOR)) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, []);

  return (
    <NonModalDrawer
      ref={containerRef}
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) {
          handleClose();
        } else {
          setIsOpen(true);
        }
      }}
      portal={false}
      showOverlay={false}
      fallbackFocusSelector={fallbackFocusSelector}
      onOpenAutoFocus={handleOpenAutoFocus}
      className={cn(
        'relative w-full min-w-0 bg-elevated/95 backdrop-blur-md border-l border-border-default/80 shadow-2xl flex flex-col h-full outline-none overflow-hidden',
        className,
      )}
    >
      {/* Mobile Top Drag Indicator */}
      <button
        type="button"
        aria-label="Close feature details"
        onClick={handleClose}
        className="md:hidden w-full min-h-[44px] flex items-center justify-center shrink-0 border-b border-border-default/80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
      >
        <span className="block w-12 h-1.5 bg-surface-300 dark:bg-surface-600 rounded-full" />
      </button>

      {/* Header Action Bar */}
      <div className="min-h-14 py-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 border-b border-border-default/80 shrink-0 bg-elevated/90 backdrop-blur-md min-w-0">
        <NonModalDrawerTitle asChild>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="font-semibold text-fg-primary text-sm flex items-center gap-2 min-w-0 pr-2 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
          >
            <span className="tabular-nums font-mono font-bold break-words">{title}</span>
          </h2>
        </NonModalDrawerTitle>

        <div className="flex items-center gap-1.5 shrink-0 min-w-0 ml-auto flex-wrap justify-end">
          {headerRight}
          <Button
            variant="ghost"
            size="icon"
            onClick={handleClose}
            className="min-h-[44px] min-w-[44px] text-fg-secondary hover:text-fg-primary shrink-0 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Close parcel details drawer"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Controlled Radix Tabs Root wrapping sticky Tab Bar + scrollable Content Area */}
      <Tabs
        value={resolvedValue}
        onValueChange={(value) => onTabChange(value as CanonicalDrawerTab)}
        className="flex flex-col flex-1 min-h-0"
      >
        {/* Sticky Nav Strip: Statutory Badge Bar + Tab Bar */}
        <div className="shrink-0 bg-elevated/95 backdrop-blur-md border-b border-border-default/80 min-w-0">
          <DrawerTabBar
            tabs={tabs}
            activeTab={resolvedValue}
            onTabChange={onTabChange}
            annotationCount={annotationCount}
            assembledParcelsCount={assembledParcelsCount}
          />
        </div>

        {/* Main Tab Content Area (sole vertical scroll owner) */}
        <div
          ref={scrollContainerRef}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 flex flex-col gap-4 scroll-p-6"
        >
          <HeadingSection level={3}>{children}</HeadingSection>
        </div>
      </Tabs>
    </NonModalDrawer>
  );
};
