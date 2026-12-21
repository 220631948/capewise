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
 *   - 2026-11-12: Added "● SEED DATA — DEMO" badges + demo disclaimer banner to KPI panel and Work Queue panel.
 *   - 2026-11-08: Deep linked Needs Attention work queue items directly to /app/map?erf={erf} for instant parcel context inspection (FUNC-006).
 *   - 2026-10-28: Upgraded "New Project" CTA to bg-primary-600 (4.68:1 AA contrast per user choice A1).
 *     Removed inline text-surface-700 from Explore Map to allow Button outline variant to invert cleanly.
 *     Upgraded status and urgency badge texts to emerald-700, red-700, and amber-800 for >=4.5:1 contrast.
 *   - 2026-10-28: Replaced redundant dark: surface overrides with canonical surface-50/100/200/900
 *     tokens per AGENTS.md §7 to leverage CSS variable inversion and eliminate contrast violations.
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

/**
 * Dashboard preview cap. The component header ("Active & Recent Projects Grid")
 * is a summary surface; the full list lives at /app/projects behind
 * "View All Projects" (:234-241). Without a cap, one tenant with 1169 workspaces
 * rendered ~105k characters of DOM text (~1169 cards) and unmounted nothing but
 * rendered everything. The heading still reports projects.length so the total
 * stays honest. Virtualization is unnecessary here: this grid is inside an
 * already-scrolling page, so a display cap is the cheaper correct fix.
 */
const DASHBOARD_PROJECT_LIMIT = 12;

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
      icon: <ShieldCheck className="w-5 h-5 text-state-success" />,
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
      icon: <Bot className="w-5 h-5 text-primary-500" />,
      status: 'running'
    },
    {
      title: 'Cadastre Freshness',
      value: 'CoCT GV2025',
      subtitle: 'Sliding-tier rates synced',
      icon: <Layers className="w-5 h-5 text-primary-500" />,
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
      projectId: projects[0]?.id || 'proj-default',
      erf: '1029'
    },
    {
      id: 'wq-02',
      title: 'Erf 842, Camps Bay Coastal Setback',
      type: 'Research Brief Probe',
      urgency: 'MEDIUM',
      description: 'High-water coastal buffer calculated; pending surveyor field check.',
      projectId: projects[0]?.id || 'proj-default',
      erf: '842'
    }
  ];

  return (
    <div className="space-y-8 max-w-6xl mx-auto px-6 py-8">
      {/* Top Welcome & Quick Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-700 pb-6">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-50 tracking-tight flex items-center gap-2.5">
            <FolderKanban className="w-6 h-6 text-primary-500" /> Spatial Intelligence Command Center
          </h1>
          <p className="text-xs text-surface-600 dark:text-surface-300 mt-1">
            Evidence-led spatial decision platform for the City of Cape Town statutory data pack.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button 
            variant="outline"
            onClick={() => navigate('/app/map')}
            className="text-xs flex items-center gap-1.5"
          >
            <Map className="w-4 h-4 text-primary-500" /> Explore Map
          </Button>
          <Button 
            onClick={onCreateProject}
            className="bg-primary-600 hover:bg-primary-700 text-white text-xs flex items-center gap-1.5 shadow-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> New Project
          </Button>
        </div>
      </div>

      {/* PANEL 1: System Health KPIs */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 dark:text-surface-300 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-primary-500" /> System Health & Quality KPIs
            </h2>
            <span className="text-state-warning bg-state-warning-bg border border-state-warning-border text-[10px] font-mono py-0.5 px-2 rounded-sm font-bold flex items-center gap-1">● SEED DATA — DEMO</span>
          </div>
          <span className="text-[11px] font-mono text-state-success font-semibold flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-state-success"></span> All engines operational
          </span>
        </div>
        <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs leading-relaxed text-state-warning">
          <span><strong>DEMO — static seed illustrations.</strong> KPI values below are curated static seeds for layout preview, not live system metrics.</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {healthKpis.map((kpi) => (
            <Card key={kpi.title} className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 flex items-center gap-3.5 shadow-xs">
              <div className="p-2.5 bg-surface-100 dark:bg-surface-800 rounded-xl">
                {kpi.icon}
              </div>
              <div>
                <span className="text-[11px] font-medium text-surface-600 dark:text-surface-300 block">{kpi.title}</span>
                <span className="text-lg font-bold text-surface-900 dark:text-surface-50">{kpi.value}</span>
                <span className="text-[10px] text-surface-600 dark:text-surface-300 block">{kpi.subtitle}</span>
              </div>
            </Card>
          ))}
        </div>
      </section>

      {/* PANEL 2: Needs Attention Work Queue */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 dark:text-surface-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-state-warning" /> Needs Attention ({workQueueItems.length})
            </h2>
            <span className="text-state-warning bg-state-warning-bg border border-state-warning-border text-[10px] font-mono py-0.5 px-2 rounded-sm font-bold flex items-center gap-1">● SEED DATA — DEMO</span>
          </div>
        </div>

        <div className="space-y-2.5">
          {workQueueItems.map((item) => (
            <Card 
              key={item.id}
              className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:border-primary-500/40 transition-all shadow-xs"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    item.urgency === 'HIGH' 
                      ? 'bg-state-error/10 text-state-error border border-state-error/30'
                      : 'bg-state-warning/10 text-state-warning border border-state-warning/30'
                  }`}>
                    {item.urgency} PRIORITY
                  </span>
                  <span className="text-xs font-semibold text-surface-900 dark:text-surface-50">{item.title}</span>
                </div>
                <p className="text-xs text-surface-600 dark:text-surface-300">{item.description}</p>
              </div>

              <Button
                onClick={() => navigate(`/app/map?erf=${item.erf}`)}
                className="bg-surface-200 dark:bg-surface-700 hover:bg-primary-500 hover:text-white text-surface-900 dark:text-surface-50 text-xs flex items-center gap-1.5 shrink-0 transition-colors font-semibold"
              >
                Inspect on Map <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </Card>
          ))}
        </div>
      </section>

      {/* PANEL 3: Active & Recent Projects Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 dark:text-surface-300 flex items-center gap-2">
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
          <div className="text-center py-12 border-2 border-dashed border-surface-200 dark:border-surface-700 rounded-xl bg-surface-50 dark:bg-surface-900">
            <Layers className="w-10 h-10 text-surface-400 mx-auto mb-2 opacity-50" />
            <h3 className="text-sm font-medium text-surface-900 dark:text-surface-50">No active projects</h3>
            <p className="text-xs text-surface-600 dark:text-surface-300 mt-1">Create your first due diligence project to begin spatial analysis.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.slice(0, DASHBOARD_PROJECT_LIMIT).map((proj) => (
              <Card 
                key={proj.id}
                onClick={() => navigate(`/app/projects/${proj.id}`)}
                className="p-5 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 hover:border-primary-500/50 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-surface-600 dark:text-surface-300 bg-surface-100 dark:bg-surface-800 px-2 py-0.5 rounded border border-surface-200 dark:border-surface-700">
                      {proj.privacy}
                    </span>
                    <span className="text-[11px] font-medium text-state-success flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> Verified
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-surface-900 dark:text-surface-50 line-clamp-1 mb-1">{proj.title}</h3>
                  <p className="text-xs text-surface-600 dark:text-surface-300 line-clamp-2 mb-4">
                    {proj.description || 'Spatial Due Diligence & Statutory Valuation Project'}
                  </p>
                </div>

                <div className="pt-3 border-t border-surface-200 dark:border-surface-700 flex items-center justify-between text-[11px] text-surface-600 dark:text-surface-300">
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
