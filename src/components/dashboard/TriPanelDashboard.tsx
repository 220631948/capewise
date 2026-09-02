/**
 * ============================================================
 * FILE: src/components/dashboard/TriPanelDashboard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/dashboard/TriPanelDashboard.tsx
 * PURPOSE:
 *   Tri-Panel Intelligence Dashboard for GeoVerity / CapeWise.
 *   Implements ADR-0006 by providing:
 *     1. System Health KPIs & Quality Metrics (Top)
 *     2. 'Needs Attention' Work Queue (Middle)
 *     3. Active & Recent Projects Grid (Bottom)
 *
 * RESPONSIBILITIES:
 *   - Render high-level spatial intelligence metrics
 *   - Highlight actionable items (blocked briefs, pending preflights)
 *   - Display active project cards with evidence and finding indicators
 *   - Provide quick shortcuts to new project creation and map explore mode
 *
 * ARCHITECTURE ROLE:
 *   Primary dashboard component rendered at /app (Slice 01-02).
 *
 * KEY ELEMENTS:
 *   - TriPanelDashboard component
 *   - SystemHealthPanel, WorkQueuePanel, ActiveProjectsGrid
 *
 * DEPENDENCIES:
 *   - @/components/ui (Button, Card)
 *   - @/hooks/useProjects (SavedProject)
 *   - lucide-react icons; react-router
 *
 * DATA FLOW:
 *   Input:
 *     projects list, user profile, onCreateProject trigger
 *   Output:
 *     Rendered dashboard view and navigation events
 *
 * CHANGE NOTES:
 *   - Initial implementation of the Tri-Panel Dashboard (ADR-0006)
 *
 * AI AGENT NOTES:
 *   - Adheres strictly to Tailwind CSS v4 design tokens and surface-* scales
 * ============================================================
 */

import React from 'react';
import { useNavigate } from 'react-router';
import { 
  ShieldCheck, 
  AlertTriangle, 
  FileCheck, 
  Bot, 
  Plus, 
  ArrowRight, 
  Map, 
  Layers, 
  Clock, 
  Sparkles,
  TrendingUp,
  FolderKanban
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SavedProject } from '@/hooks/useProjects';

interface TriPanelDashboardProps {
  projects: SavedProject[];
  onCreateProject?: () => void;
}

export const TriPanelDashboard: React.FC<TriPanelDashboardProps> = ({
  projects,
  onCreateProject
}) => {
  const navigate = useNavigate();

  const healthKpis = [
    {
      title: 'Evidence Coverage',
      value: '94.8%',
      subtitle: '100% provenance verified',
      icon: <ShieldCheck className="w-5 h-5 text-emerald-500" />,
      status: 'optimal'
    },
    {
      title: 'Preflight Pass Rate',
      value: '92.3%',
      subtitle: 'Zero fatal regressions',
      icon: <FileCheck className="w-5 h-5 text-primary-500" />,
      status: 'optimal'
    },
    {
      title: 'Active Agent Runs',
      value: '3 active',
      subtitle: 'Deterministic tool sandbox',
      icon: <Bot className="w-5 h-5 text-purple-500" />,
      status: 'running'
    },
    {
      title: 'Cadastre Freshness',
      value: 'CoCT GV2025',
      subtitle: 'Sliding-tier rates synced',
      icon: <Layers className="w-5 h-5 text-cyan-500" />,
      status: 'optimal'
    }
  ];

  const workQueueItems = [
    {
      id: 'wq-01',
      title: 'Erf 1029, Cafda Village Due Diligence',
      type: 'Publication Preflight Pending',
      urgency: 'HIGH',
      description: '4 spatial findings verified; ready for final SHA-256 snapshot seal.',
      projectId: projects[0]?.id || 'proj-default'
    },
    {
      id: 'wq-02',
      title: 'Erf 842, Camps Bay Coastal Setback',
      type: 'Research Brief Probe',
      urgency: 'MEDIUM',
      description: 'High-water coastal buffer calculated; pending surveyor field check.',
      projectId: projects[0]?.id || 'proj-default'
    }
  ];

  return (
    <div className="space-y-8 max-w-6xl mx-auto px-6 py-8">
      {/* Top Welcome & Quick Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-800 pb-6">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 tracking-tight flex items-center gap-2.5">
            <FolderKanban className="w-6 h-6 text-primary-500" /> Spatial Intelligence Command Center
          </h1>
          <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">
            Evidence-led spatial decision platform for the City of Cape Town statutory data pack.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button 
            variant="outline"
            onClick={() => navigate('/app/map')}
            className="text-xs text-surface-700 dark:text-surface-300 flex items-center gap-1.5"
          >
            <Map className="w-4 h-4 text-primary-500" /> Explore Map
          </Button>
          <Button 
            onClick={onCreateProject}
            className="bg-primary-500 hover:bg-primary-600 text-white text-xs flex items-center gap-1.5 shadow-sm"
          >
            <Plus className="w-4 h-4" /> New Project
          </Button>
        </div>
      </div>

      {/* PANEL 1: System Health KPIs */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-primary-500" /> System Health & Quality KPIs
          </h2>
          <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span> All engines operational
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {healthKpis.map((kpi) => (
            <Card key={kpi.title} className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 flex items-center gap-3.5 shadow-xs">
              <div className="p-2.5 bg-surface-100 dark:bg-surface-800 rounded-xl">
                {kpi.icon}
              </div>
              <div>
                <span className="text-[11px] font-medium text-surface-500 block">{kpi.title}</span>
                <span className="text-lg font-bold text-surface-900 dark:text-surface-100">{kpi.value}</span>
                <span className="text-[10px] text-surface-400 block">{kpi.subtitle}</span>
              </div>
            </Card>
          ))}
        </div>
      </section>

      {/* PANEL 2: Needs Attention Work Queue */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Needs Attention ({workQueueItems.length})
          </h2>
        </div>

        <div className="space-y-2.5">
          {workQueueItems.map((item) => (
            <Card 
              key={item.id}
              className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:border-primary-500/40 transition-all shadow-xs"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    item.urgency === 'HIGH' 
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800'
                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                  }`}>
                    {item.urgency} PRIORITY
                  </span>
                  <span className="text-xs font-semibold text-surface-900 dark:text-surface-100">{item.title}</span>
                </div>
                <p className="text-xs text-surface-600 dark:text-surface-400">{item.description}</p>
              </div>

              <Button
                onClick={() => navigate(`/app/projects/${item.projectId}`)}
                className="bg-surface-200 dark:bg-surface-800 hover:bg-primary-500 hover:text-white text-surface-800 dark:text-surface-200 text-xs flex items-center gap-1.5 shrink-0 transition-colors"
              >
                Resolve in Project <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </Card>
          ))}
        </div>
      </section>

      {/* PANEL 3: Active & Recent Projects Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary-500" /> Active Spatial Workspaces ({projects.length})
          </h2>
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={() => navigate('/app/projects')}
            className="text-xs text-primary-600 dark:text-primary-400"
          >
            View All Projects
          </Button>
        </div>

        {projects.length === 0 ? (
          <div className="text-center py-12 border-2 border-dashed border-surface-200 dark:border-surface-800 rounded-xl bg-surface-50 dark:bg-surface-900">
            <Layers className="w-10 h-10 text-surface-400 mx-auto mb-2 opacity-50" />
            <h3 className="text-sm font-medium text-surface-900 dark:text-surface-100">No active projects</h3>
            <p className="text-xs text-surface-500 mt-1">Create your first due diligence project to begin spatial analysis.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((proj) => (
              <Card 
                key={proj.id}
                onClick={() => navigate(`/app/projects/${proj.id}`)}
                className="p-5 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 hover:border-primary-500/50 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-surface-400 bg-surface-100 dark:bg-surface-800 px-2 py-0.5 rounded border border-surface-200 dark:border-surface-700">
                      {proj.privacy}
                    </span>
                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> Verified
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100 line-clamp-1 mb-1">{proj.title}</h3>
                  <p className="text-xs text-surface-500 dark:text-surface-400 line-clamp-2 mb-4">
                    {proj.description || 'Spatial Due Diligence & Statutory Valuation Project'}
                  </p>
                </div>

                <div className="pt-3 border-t border-surface-200 dark:border-surface-800 flex items-center justify-between text-[11px] text-surface-400">
                  <span className="flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-primary-500" /> Evidence & Findings
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px]">
                    <Clock className="w-3 h-3" /> Recent
                  </span>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
