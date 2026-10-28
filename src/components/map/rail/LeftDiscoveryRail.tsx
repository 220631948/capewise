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
  Search, 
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
  X
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type LeftDiscoveryTool = 
  | 'layers' 
  | 'search' 
  | 'filters' 
  | 'bookmarks' 
  | 'projects' 
  | 'history';

export interface LeftDiscoveryRailProps {
  /** Content for the layers panel (Property Intelligence / active layers) */
  layerPanelContent: React.ReactNode;
  /** Optional content for search pane */
  searchContent?: React.ReactNode;
  /** Optional content for filter pane */
  filterContent?: React.ReactNode;
  /** Optional content for bookmarks pane */
  bookmarksContent?: React.ReactNode;
  /** Optional content for projects pane */
  projectsContent?: React.ReactNode;
  /** Currently active tool */
  activeTool?: LeftDiscoveryTool;
  /** Tool change handler */
  onToolChange?: (tool: LeftDiscoveryTool) => void;
  /** Whether the active tool pane is expanded */
  isExpanded?: boolean;
  /** Toggle expanded callback */
  onToggleExpanded?: () => void;
  className?: string;
}

export const LeftDiscoveryRail: React.FC<LeftDiscoveryRailProps> = ({
  layerPanelContent,
  searchContent,
  filterContent,
  bookmarksContent,
  projectsContent,
  activeTool: externalActiveTool,
  onToolChange: externalOnToolChange,
  isExpanded: externalIsExpanded,
  onToggleExpanded: externalOnToggleExpanded,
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
      case 'search':
        return (
          searchContent || (
            <div className="p-4 space-y-2 bg-surface-50">
              <p className="text-xs font-semibold text-surface-700">
                Universal search lives in the command palette.
              </p>
              <p className="text-xs text-surface-600">
                Press ⌘K (Ctrl+K) or use the top search bar for addresses,
                erven, places, AI queries, and layer filtering.
              </p>
            </div>
          )
        );
      case 'filters':
        return filterContent || layerPanelContent;
      case 'bookmarks':
        return bookmarksContent || layerPanelContent;
      case 'projects':
        return (
          projectsContent || (
            <div className="p-4 space-y-2 bg-surface-50">
              <p className="text-xs font-semibold text-surface-700">
                No project drawings yet.
              </p>
              <p className="text-xs text-surface-600">
                Use the Draw tools on the map toolbar to create parcels,
                buffers, and annotations for your projects.
              </p>
            </div>
          )
        );
      case 'history':
        return layerPanelContent;
      default:
        return layerPanelContent;
    }
  };

  const getToolTitle = () => {
    switch (activeTool) {
      case 'layers':
        return 'Layers & Cadastre';
      case 'search':
        return 'Spatial Search';
      case 'filters':
        return 'Analytical Filters';
      case 'bookmarks':
        return 'Saved Bookmarks';
      case 'projects':
        return 'Project Drawings';
      case 'history':
        return 'Urban Time-Series';
    }
  };

  return (
    <div className={cn('flex h-full w-full overflow-hidden bg-surface-50 select-none', className)}>
      {/* 48px Ultra-Slim Discovery Rail */}
      <div className="w-12 h-full flex flex-col items-center justify-between py-2.5 bg-surface-50 dark:bg-surface-100 border-r border-surface-200 dark:border-surface-300 shrink-0 z-20 text-surface-900">
        {/* Top: Logo & Tool Switchers */}
        <div className="flex flex-col items-center gap-1 w-full">
          {/* Brand Logo Mark */}
          <Link
            to="/app/map"
            className="flex items-center justify-center w-8 h-8 mb-2 rounded-xl bg-primary-500/20 text-primary-400 hover:bg-primary-500/30 transition-colors"
            title="CapeWise Map"
          >
            <Compass className="w-5 h-5 text-primary-400" />
          </Link>

          {/* Tool Switcher Buttons */}
          <button
            type="button"
            onClick={() => handleToolClick('layers')}
            aria-pressed={activeTool === 'layers' && isExpanded}
            title="Layers & Cadastre"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTool === 'layers' && isExpanded
                ? 'bg-primary-500/20 text-primary-400 font-bold'
                : 'text-surface-400 hover:bg-surface-900 hover:text-white'
            )}
          >
            <Layers className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={() => handleToolClick('search')}
            aria-pressed={activeTool === 'search' && isExpanded}
            title="Universal Search"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTool === 'search' && isExpanded
                ? 'bg-primary-500/20 text-primary-400 font-bold'
                : 'text-surface-400 hover:bg-surface-900 hover:text-white'
            )}
          >
            <Search className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={() => handleToolClick('filters')}
            aria-pressed={activeTool === 'filters' && isExpanded}
            title="Analytical Filters"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTool === 'filters' && isExpanded
                ? 'bg-primary-500/20 text-primary-400 font-bold'
                : 'text-surface-400 hover:bg-surface-900 hover:text-white'
            )}
          >
            <SlidersHorizontal className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={() => handleToolClick('bookmarks')}
            aria-pressed={activeTool === 'bookmarks' && isExpanded}
            title="Saved Bookmarks"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTool === 'bookmarks' && isExpanded
                ? 'bg-primary-500/20 text-primary-400 font-bold'
                : 'text-surface-400 hover:bg-surface-900 hover:text-white'
            )}
          >
            <Bookmark className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={() => handleToolClick('projects')}
            aria-pressed={activeTool === 'projects' && isExpanded}
            title="Projects & Drawings"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTool === 'projects' && isExpanded
                ? 'bg-primary-500/20 text-primary-400 font-bold'
                : 'text-surface-400 hover:bg-surface-900 hover:text-white'
            )}
          >
            <FolderKanban className="w-4.5 h-4.5" />
          </button>

          <div className="w-6 h-px bg-surface-900 my-1" aria-hidden="true" />

          {/* App Route Quick Jumps */}
          <Link
            to="/app/dashboard"
            title="Command Center Dashboard"
            aria-label="Command Center Dashboard"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              location.pathname.startsWith('/app/dashboard')
                ? 'bg-primary-500/20 text-primary-400'
                : 'text-surface-500 hover:bg-surface-900 hover:text-surface-200'
            )}
          >
            <LayoutDashboard className="w-4.5 h-4.5" />
          </Link>

          <Link
            to="/app/planning"
            title="Urban Planning & Zoning Studio"
            aria-label="Urban Planning & Zoning Studio"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              location.pathname.startsWith('/app/planning')
                ? 'bg-primary-500/20 text-primary-400'
                : 'text-surface-500 hover:bg-surface-900 hover:text-surface-200'
            )}
          >
            <Building2 className="w-4.5 h-4.5" />
          </Link>

          <Link
            to="/app/appeals"
            title="MPRA Section 49 Valuation Appeals"
            aria-label="MPRA Section 49 Valuation Appeals"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              location.pathname.startsWith('/app/appeals')
                ? 'bg-primary-500/20 text-primary-400'
                : 'text-surface-500 hover:bg-surface-900 hover:text-surface-200'
            )}
          >
            <Scale className="w-4.5 h-4.5" />
          </Link>

          <Link
            to="/app/library"
            title="Workspace Library"
            aria-label="Workspace Library"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              location.pathname.startsWith('/app/library')
                ? 'bg-primary-500/20 text-primary-400'
                : 'text-surface-500 hover:bg-surface-900 hover:text-surface-200'
            )}
          >
            <Library className="w-4.5 h-4.5" />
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
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-400 hover:bg-surface-900 hover:text-white cursor-pointer transition-colors"
          >
            {isExpanded ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expandable Tool Content Drawer */}
      {isExpanded && (
        <div className="flex-1 h-full flex flex-col min-w-0 bg-surface-50 border-r border-surface-200 overflow-hidden">
          {/* Header */}
          <div className="px-3.5 py-2 border-b border-surface-200 flex items-center justify-between bg-surface-50 shrink-0 h-13">
            <h2 className="text-xs font-bold text-surface-900 uppercase tracking-wide font-display truncate">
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
              className="p-1.5 rounded-lg text-surface-500 hover:text-surface-900 hover:bg-surface-100 cursor-pointer"
              aria-label="Close pane"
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
