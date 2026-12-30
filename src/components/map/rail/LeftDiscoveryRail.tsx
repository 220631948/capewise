/**
 * ============================================================
 * FILE: src/components/map/rail/LeftDiscoveryRail.tsx
 * PURPOSE:
 *   Unified Left Discovery Rail for the CapeWise GIS Workbench.
 *   Integrates a slim 48px vertical tool switcher with an expandable
 *   content pane (320-360px), replacing dual sidebars (App Sidebar +
 *   LayerPanel) with a single, high-density spatial navigation rail.
 *
 * RESPONSIBILITIES:
 *   - Render 48px tool switcher with icons for Layers, Search, Filters,
 *     Bookmarks, Projects, and History
 *   - Provide fast 1-click jumps to core app routes (Dashboard, Planning,
 *     Appeals, Library)
 *   - Expand and collapse the active tool pane smoothly
 *   - Support fluid embedding into WorkspacePanelLayout
 *   - Enforce 44px minimum touch targets and accessible ARIA attributes
 *
 * ARCHITECTURE ROLE:
 *   Primary left-hand discovery container in MapPage.tsx. Eliminates
 *   the horizontal real-estate penalty of dual sidebars.
 *
 * KEY ELEMENTS:
 *   - LeftDiscoveryRail (exported functional component)
 *   - LeftDiscoveryTool (type: 'layers' | 'search' | 'filters' | 'bookmarks' | 'projects' | 'history')
 *   - Embedded active panel container with tab-switch preservation
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useLocation)
 *   - lucide-react icons
 *   - @/lib/utils (cn)
 *   - @/components/layout/TenantSwitcher
 *
 * DATA FLOW:
 *   Input:
 *     layerPanelContent, searchContent, filterContent, bookmarksContent,
 *     projectsContent, activeTool, onToolChange, isExpanded, onToggleExpanded.
 *   Output:
 *     Tool activations, route navigation, panel expansion toggles.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8): all nine rail tool and route-jump controls
 *     transition colors rather than transition-all (L17).
 *   - 2026-11-07: Applied Refined Spatial Studio aesthetic (adaptive glassmorphism, 48px square touch targets, cleaned dark:bg-surface-100 inversions, active border-l-2/ring tokens, token safety removing raw text-white).
 *   - 2026-10-28: Normalized expandable drawer tokens to canonical surface-50/200/900 per AGENTS.md §7
 *     to prevent dark mode surface inversion and guarantee >=4.5:1 WCAG AA contrast.
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 4). Eliminates duplicate outer sidebar
 *     on /app/map and consolidates discovery tools into a 48px rail.
 *   - 2026-10-04 (app-map QA F5): search/projects panes render an honest
 *     empty state when no content is wired instead of the layer panel
 *     fallback (MapPage passes no searchContent/projectsContent).
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized slim rail to neutral-900 and removed dark:bg-surface-950 inversions on expandable drawers to maintain dark theme contrast.
 *   - 2026-10-27: Enhanced quick-jump Links with explicit aria-label attributes and verified /app/appeals route target (remediating DEFECT-M2-001).
 *
 * AI AGENT NOTES:
 *   - Strictly use surface-*, primary-*, state-* tokens
 *   - All icon buttons must provide accessible titles and 44px targets
 * ============================================================
 */

import React, { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { 
  Layers, 
  SlidersHorizontal, 
  Bookmark, 
  FolderKanban, 
  LayoutDashboard, 
  Building2, 
  Scale, 
  Library, 
  ChevronLeft, 
  ChevronRight,
  Compass,
  Menu,
  X,
  Sprout
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type LeftDiscoveryTool = 
  | 'layers' 
  | 'filters' 
  | 'bookmarks' 
  | 'projects'
  | 'farms';

export interface LeftDiscoveryRailProps {
  /** Content for the layers panel (Property Intelligence / active layers) */
  layerPanelContent: React.ReactNode;
  /** Optional content for filter pane */
  filterContent?: React.ReactNode;
  /** Optional content for bookmarks pane */
  bookmarksContent?: React.ReactNode;
  /** Optional content for projects pane */
  projectsContent?: React.ReactNode;
  /** Optional content for Western Cape provincial farm screener pane */
  farmsContent?: React.ReactNode;
  /** Currently active tool */
  activeTool?: LeftDiscoveryTool;
  /** Tool change handler */
  onToolChange?: (tool: LeftDiscoveryTool) => void;
  /** Whether the active tool pane is expanded */
  isExpanded?: boolean;
  /** Toggle expanded callback */
  onToggleExpanded?: () => void;
  /** Optional handler to open the full workspace navigation drawer */
  onOpenWorkspaceMenu?: () => void;
  className?: string;
}

export const LeftDiscoveryRail: React.FC<LeftDiscoveryRailProps> = ({
  layerPanelContent,
  filterContent,
  bookmarksContent,
  projectsContent,
  farmsContent,
  activeTool: externalActiveTool,
  onToolChange: externalOnToolChange,
  isExpanded: externalIsExpanded,
  onToggleExpanded: externalOnToggleExpanded,
  onOpenWorkspaceMenu,
  className,
}) => {
  const [internalActiveTool, setInternalActiveTool] = useState<LeftDiscoveryTool>('layers');
  const [internalExpanded, setInternalExpanded] = useState(true);
  const location = useLocation();

  const activeTool = externalActiveTool ?? internalActiveTool;
  const isExpanded = externalIsExpanded ?? internalExpanded;

  const handleToolClick = (tool: LeftDiscoveryTool) => {
    if (activeTool === tool && isExpanded) {
      if (externalOnToggleExpanded) {
        externalOnToggleExpanded();
      } else {
        setInternalExpanded(false);
      }
    } else {
      if (externalOnToolChange) {
        externalOnToolChange(tool);
      } else {
        setInternalActiveTool(tool);
      }
      if (!isExpanded) {
        if (externalOnToggleExpanded) {
          externalOnToggleExpanded();
        } else {
          setInternalExpanded(true);
        }
      }
    }
  };

  const renderActiveToolContent = () => {
    switch (activeTool) {
      case 'layers':
        return layerPanelContent;
      case 'filters':
        return filterContent ?? null;
      case 'bookmarks':
        return bookmarksContent ?? null;
      case 'projects':
        return projectsContent ?? null;
      case 'farms':
        return farmsContent ?? null;
      default:
        return layerPanelContent;
    }
  };

  const getToolTitle = () => {
    switch (activeTool) {
      case 'layers':
        return 'Layers & Cadastre';
      case 'filters':
        return 'Analytical Filters';
      case 'bookmarks':
        return 'Saved Bookmarks';
      case 'projects':
        return 'Project Drawings';
      case 'farms':
        return 'Western Cape Farm Screener';
      default:
        return 'Layers & Cadastre';
    }
  };

  return (
    <div className={cn('flex h-full w-full overflow-hidden bg-elevated', className)}>
      {/* 48px Ultra-Slim Discovery Rail */}
      <div className="w-12 h-full flex flex-col items-center justify-between py-2.5 bg-elevated/90 backdrop-blur-md border-r border-border-default/70 shrink-0 z-[var(--z-rail,30)] text-fg-primary">
        {/* Top: Logo & Tool Switchers */}
        <div className="flex flex-col items-center gap-1 w-full">
          {/* Brand Logo Mark */}
          <Link
            to="/app/map"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center mb-1 rounded-xl bg-primary-500/15 text-primary-600 dark:text-primary-400 hover:bg-primary-500/25 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring"
            title="CapeWise Map"
            aria-label="CapeWise Map"
          >
            <Compass className="w-5 h-5 text-primary-500 dark:text-primary-400" />
          </Link>

          {/* Tool Switcher Buttons */}
          <button
            type="button"
            onClick={() => handleToolClick('layers')}
            aria-pressed={activeTool === 'layers' && isExpanded}
            aria-label="Layers & Cadastre"
            title="Layers & Cadastre"
            className={cn(
              'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
              activeTool === 'layers' && isExpanded
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
            )}
          >
            <Layers className="w-5 h-5" />
          </button>

          {filterContent && (
            <button
              type="button"
              onClick={() => handleToolClick('filters')}
              aria-pressed={activeTool === 'filters' && isExpanded}
              aria-label="Analytical Filters"
              title="Analytical Filters"
              className={cn(
                'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
                'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
                activeTool === 'filters' && isExpanded
                  ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                  : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
              )}
            >
              <SlidersHorizontal className="w-5 h-5" />
            </button>
          )}

          {bookmarksContent && (
            <button
              type="button"
              onClick={() => handleToolClick('bookmarks')}
              aria-pressed={activeTool === 'bookmarks' && isExpanded}
              aria-label="Saved Bookmarks"
              title="Saved Bookmarks"
              className={cn(
                'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
                'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
                activeTool === 'bookmarks' && isExpanded
                  ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                  : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
              )}
            >
              <Bookmark className="w-5 h-5" />
            </button>
          )}

          {projectsContent && (
            <button
              type="button"
              onClick={() => handleToolClick('projects')}
              aria-pressed={activeTool === 'projects' && isExpanded}
              aria-label="Projects & Drawings"
              title="Projects & Drawings"
              className={cn(
                'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
                'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
                activeTool === 'projects' && isExpanded
                  ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                  : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
              )}
            >
              <FolderKanban className="w-5 h-5" />
            </button>
          )}

          {farmsContent && (
            <button
              type="button"
              onClick={() => handleToolClick('farms')}
              aria-pressed={activeTool === 'farms' && isExpanded}
              aria-label="Western Cape Farm Screener"
              title="Western Cape Farm Screener"
              className={cn(
                'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
                'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
                activeTool === 'farms' && isExpanded
                  ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                  : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
              )}
            >
              <Sprout className="w-5 h-5" />
            </button>
          )}

          <div className="w-6 h-px bg-muted my-1" aria-hidden="true" />

          {/* Full Workspace Menu Trigger */}
          <button
            type="button"
            onClick={() => {
              if (onOpenWorkspaceMenu) {
                onOpenWorkspaceMenu();
              } else {
                window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
              }
            }}
            title="All Workspace Pages"
            aria-label="All Workspace Pages"
            className="flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* App Route Quick Jumps */}
          <Link
            to="/app/dashboard"
            title="Command Center Dashboard"
            aria-label="Command Center Dashboard"
            className={cn(
              'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
              location.pathname.startsWith('/app/dashboard')
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
            )}
          >
            <LayoutDashboard className="w-5 h-5" />
          </Link>

          <Link
            to="/app/planning"
            title="Urban Planning & Zoning Studio"
            aria-label="Urban Planning & Zoning Studio"
            className={cn(
              'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
              location.pathname.startsWith('/app/planning')
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
            )}
          >
            <Building2 className="w-5 h-5" />
          </Link>

          <Link
            to="/app/appeals"
            title="MPRA Section 49 Valuation Appeals"
            aria-label="MPRA Section 49 Valuation Appeals"
            className={cn(
              'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
              location.pathname.startsWith('/app/appeals')
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
            )}
          >
            <Scale className="w-5 h-5" />
          </Link>

          <Link
            to="/app/library"
            title="Workspace Library"
            aria-label="Workspace Library"
            className={cn(
              'flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring',
              location.pathname.startsWith('/app/library')
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-l-2 border-primary-500 ring-1 ring-primary-500/30 font-semibold'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary border-l-2 border-transparent'
            )}
          >
            <Library className="w-5 h-5" />
          </Link>
        </div>

        {/* Bottom: Collapse Toggle & Tenant Switcher */}
        <div className="flex flex-col items-center gap-1 w-full">
          <button
            type="button"
            onClick={() => {
              if (externalOnToggleExpanded) {
                externalOnToggleExpanded();
              } else {
                setInternalExpanded(!internalExpanded);
              }
            }}
            title={isExpanded ? 'Collapse Panel' : 'Expand Panel'}
            aria-label={isExpanded ? 'Collapse Discovery Panel' : 'Expand Discovery Panel'}
            aria-expanded={isExpanded}
            aria-controls="left-discovery-rail-drawer"
            className="flex w-12 h-12 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring"
          >
            {isExpanded ? <ChevronLeft className="w-5 h-5" /> : <ChevronRight className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Expandable Tool Content Drawer */}
      {isExpanded && (
        <div id="left-discovery-rail-drawer" className="flex-1 h-full flex flex-col min-w-0 bg-elevated/85 backdrop-blur-md border-r border-border-default/70 shadow-xl overflow-hidden">
          {/* Header */}
          <div className="px-3.5 py-2 border-b border-border-default/70 flex items-center justify-between gap-2 bg-elevated/90 shrink-0 min-h-13 h-auto">
            <h2 className="min-w-0 text-xs font-semibold text-fg-primary font-display whitespace-normal break-words leading-snug">
              {getToolTitle()}
            </h2>
            <button
              type="button"
              onClick={() => {
                if (externalOnToggleExpanded) {
                  externalOnToggleExpanded();
                } else {
                  setInternalExpanded(false);
                }
              }}
              className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-lg text-surface-500 hover:text-fg-primary hover:bg-muted cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring transition-colors"
              aria-label="Close pane"
              title="Close pane"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Content Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain">
            {renderActiveToolContent()}
          </div>
        </div>
      )}
    </div>
  );
};
