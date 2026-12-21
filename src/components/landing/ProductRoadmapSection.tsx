/**
 * ============================================================
 * FILE: src/components/landing/ProductRoadmapSection.tsx
 * PURPOSE:
 *   Product roadmap, implementation status, and strategic backlog section
 *   for the CapeWise landing page. Transparently displays implemented
 *   capabilities, active beta modules, and planned future research initiatives.
 *
 * RESPONSIBILITIES:
 *   - Display three distinct tracks: Production, Active Beta, and Future Backlog
 *   - Detail concrete technical and statutory milestones for each roadmap item
 *   - Provide clear provenance and status markers without exaggerated claims
 *   - Ensure full WCAG 2.2 AA accessibility and responsive grid layout
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing component mounted in src/pages/Landing.tsx.
 *   Synchronizes with docs/ROADMAP.md and docs/BACKLOG.md.
 *
 * KEY ELEMENTS:
 *   - ProductRoadmapSection (exported React.FC)
 *   - ROADMAP_TRACKS data structure
 *
 * DEPENDENCIES:
 *   - react, motion/react (motion, useReducedMotion)
 *   - react-router (Link)
 *   - lucide-react icons
 *   - @/components/landing/spatial/SpatialPrimitives (GeoBadge, SpatialSectionHeader)
 *   - @/components/landing/spatial/SpatialCard (SpatialCard)
 *
 * DATA FLOW:
 *   Input: None (static verified roadmap)
 *   Output: Rendered roadmap grid with progress indicators and technical tags
 *
 * CHANGE NOTES:
 *   - 2026-10-17: Created as part of the landing page comprehensive product overhaul.
 *   - Adheres strictly to design tokens (surface-950, primary-500, state tokens).
 *   - Complies with AGENTS.md §18.10 governance containment.
 *
 * AI AGENT NOTES:
 *   - Never state an unverified capability as production.
 *   - Keep governance markers out of rendered UI copy.
 * ============================================================
 */

import React from 'react';
import { useReducedMotion } from 'motion/react';
import { Link } from 'react-router';
import {
  CheckCircle2,
  Sparkles,
  Compass,
  ArrowRight,
  Clock,
  Layers,
  Satellite,
  FileCheck2,
  TrendingUp,
  Cpu,
  Building,
} from 'lucide-react';
import { GeoBadge, SpatialSectionHeader } from '@/components/landing/spatial/SpatialPrimitives';
import { SpatialCard } from '@/components/landing/spatial/SpatialCard';

export interface RoadmapItem {
  id: string;
  title: string;
  tag: string;
  description: string;
  deliverables: string[];
  icon: React.ComponentType<{ className?: string }>;
}

export interface RoadmapTrack {
  id: string;
  name: string;
  badge: string;
  badgeVariant: 'live' | 'tier' | 'authority';
  accent: 'emerald' | 'cyan' | 'amber';
  icon: React.ComponentType<{ className?: string }>;
  description: string;
  items: RoadmapItem[];
}

export const ROADMAP_TRACKS: RoadmapTrack[] = [
  {
    id: 'production',
    name: 'Production Implemented',
    badge: 'Current Live Release',
    badgeVariant: 'tier',
    accent: 'emerald',
    icon: CheckCircle2,
    description:
      'Verified core capabilities actively running across Cape Town spatial intelligence workspaces.',
    items: [
      {
        id: 'webgis-core',
        title: '3D WebGIS & Cadastral Engine',
        tag: 'MapLibre + AWS DEM',
        description:
          'High-resolution Erf boundary search, 3D building massing extrusions, and AWS Terrarium Table Mountain terrain.',
        deliverables: [
          '850k+ Cape Town Erven',
          'Sub-50ms search response',
          'WGS84 EPSG:4326 geodetic boundary',
        ],
        icon: Building,
      },
      {
        id: 'dms2015-rules',
        title: 'DMS 2015 Zoning Schemes',
        tag: 'Statutory Matrix',
        description:
          'Deterministic evaluation of Floor Area Ratio (FAR), building heights, and setbacks for 23 base zones.',
        deliverables: [
          'Primary & additional rights',
          'Boundary setback lines',
          'PT1/PT2 parking relief',
        ],
        icon: Layers,
      },
      {
        id: 'gv2025-rates',
        title: 'CoCT GV2025 Rates Engine',
        tag: 'Fiscal Analytics',
        description:
          'Multi-year temporal valuation bands modeling residential rebates and commercial sliding ratios.',
        deliverables: [
          'FY2025 band-model residential rebate',
          'Water & refuse overhead aggregation',
          'Multi-year temporal tables',
        ],
        icon: TrendingUp,
      },
    ],
  },
  {
    id: 'beta',
    name: 'Active Beta Capabilities',
    badge: 'Client Preview',
    badgeVariant: 'live',
    accent: 'cyan',
    icon: Sparkles,
    description:
      'Advanced intelligence tools in active workspace deployment and specialist testing.',
    items: [
      {
        id: 'appeal-dossier',
        title: 'Valuation Appeal Dossiers',
        tag: 'Objection Compiler',
        description:
          'Automated compilation of property valuation objection evidence with SHA-256 payload content fingerprints.',
        deliverables: [
          'Proximity-weighted CMA matrix',
          'Sub-market valuation variance',
          'Standardized objection PDF',
        ],
        icon: FileCheck2,
      },
      {
        id: 'departure-wizard',
        title: 'Rezoning & Departure Wizard',
        tag: 'Planning Screening',
        description:
          'Interactive departure screening identifying required municipal planning by-law variance applications.',
        deliverables: [
          'Dimensional envelope check',
          'Departure impact summary',
          'Statutory by-law mapping',
        ],
        icon: Compass,
      },
      {
        id: 'spatial-mcda',
        title: 'Multi-Criteria Site Selection',
        tag: 'MCDA Engine',
        description:
          'Multi-parameter spatial ranking evaluating zoning bulk, transit corridors, and environmental constraints.',
        deliverables: [
          'Custom criteria weighting',
          'Normalized suitability index',
          'Comparative site scoring',
        ],
        icon: TrendingUp,
      },
    ],
  },
  {
    id: 'planned',
    name: 'Strategic Backlog & Research',
    badge: 'Future Architecture',
    badgeVariant: 'authority',
    accent: 'amber',
    icon: Clock,
    description: 'Planned expansion initiatives and advanced spatial research tracks.',
    items: [
      {
        id: 'sentinel-ndvi',
        title: 'STAC Sentinel-2 Change Detection',
        tag: 'FEAT-RES-001',
        description:
          '10m multi-spectral satellite surface change detection and NDVI vegetation health monitoring across the Western Cape.',
        deliverables: [
          'Cloud-optimized GeoTIFFs',
          'Automated NDVI time-series',
          'Urban infill monitoring',
        ],
        icon: Satellite,
      },
      {
        id: 'deeds-lodgement',
        title: 'Deeds Office e-Lodgement Sync',
        tag: 'FEAT-RES-002',
        description:
          'Direct electronic title deed registry integration for automated servitude and sectional title verification.',
        deliverables: [
          'Servitude registry linkage',
          'Sectional title scheme registers',
          'Encumbrance detection',
        ],
        icon: FileCheck2,
      },
      {
        id: 'mcp-transport',
        title: 'Outbound Model Context Protocol',
        tag: 'Decision D19',
        description:
          'Dual-transport MCP server (SSE & stdio) enabling external AI agents to securely query CapeWise spatial tools.',
        deliverables: [
          'JSON-RPC spatial tool specs',
          'SSE `/api/mcp/sse` endpoint',
          'Local CLI stdio client',
        ],
        icon: Cpu,
      },
    ],
  },
];

export const ProductRoadmapSection: React.FC = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section
      id="product-roadmap"
      aria-labelledby="roadmap-heading"
      className="relative z-10 px-4 py-20 sm:px-6 lg:px-8 bg-surface-950 text-white"
    >
      <div className="mx-auto max-w-7xl">
        <SpatialSectionHeader
          id="roadmap-heading"
          eyebrow="Product Evolution"
          title="Implementation Status & Product Roadmap"
          subtitle="Explore what is currently active in production, what is in active beta preview, and our strategic technical backlog."
        />

        {/* 3 Track Columns Grid */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          {ROADMAP_TRACKS.map((track, trackIdx) => {
            const TrackIcon = track.icon;
            return (
              <div key={track.id} className="flex flex-col space-y-4">
                {/* Track Column Header Card */}
                <div className="rounded-2xl border border-surface-50/15 bg-surface-900/80 p-5 backdrop-blur-md">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <TrackIcon
                        className={`h-4 w-4 text-accent-${track.accent}-400`}
                        aria-hidden="true"
                      />
                      <h3 className="font-display text-base font-bold text-white tracking-tight">
                        {track.name}
                      </h3>
                    </div>
                    <GeoBadge label={track.badge} variant={track.badgeVariant} />
                  </div>
                  <p className="text-xs text-surface-300 font-light leading-relaxed">
                    {track.description}
                  </p>
                </div>

                {/* Items in Track */}
                <div className="space-y-4 flex-1">
                  {track.items.map((item, itemIdx) => {
                    const ItemIcon = item.icon;
                    return (
                      <SpatialCard
                        key={item.id}
                        accent={track.accent}
                        delay={trackIdx * 0.1 + itemIdx * 0.05}
                        className="p-5 flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-primary-300 bg-surface-950/70 px-2 py-0.5 rounded border border-surface-50/10">
                              {item.tag}
                            </span>
                            <ItemIcon className="h-4 w-4 text-surface-400" aria-hidden="true" />
                          </div>

                          <h4 className="font-display text-sm font-bold text-white mb-2 tracking-tight">
                            {item.title}
                          </h4>

                          <p className="text-xs text-surface-200 font-light leading-relaxed mb-4">
                            {item.description}
                          </p>
                        </div>

                        {/* Deliverables */}
                        <div className="border-t border-surface-50/10 pt-3 space-y-1">
                          {item.deliverables.map((del, dIdx) => (
                            <div
                              key={dIdx}
                              className="flex items-center gap-2 text-[11px] text-surface-300"
                            >
                              <span className="h-1 w-1 rounded-full bg-primary-400 shrink-0" />
                              <span>{del}</span>
                            </div>
                          ))}
                        </div>
                      </SpatialCard>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* CTA Footer Card */}
        <div className="mt-12 text-center rounded-2xl border border-surface-50/10 bg-surface-900/40 p-6 backdrop-blur-sm">
          <p className="text-xs sm:text-sm text-surface-300 mb-3">
            Want to explore data sources and layer specifications powering our roadmap?
          </p>
          <div className="flex flex-wrap justify-center items-center gap-3">
            <Link
              to="/sources"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-6 py-2.5 text-xs sm:text-sm font-bold text-white shadow-lg shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Explore Data Catalog & Provenance</span>
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-50/20 bg-surface-800/80 px-5 py-2.5 text-xs sm:text-sm font-semibold text-surface-200 transition-colors hover:bg-surface-700 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Launch Live Map</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
};

export default ProductRoadmapSection;
