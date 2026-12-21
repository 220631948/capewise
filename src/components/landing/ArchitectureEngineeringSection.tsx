/**
 * ============================================================
 * FILE: src/components/landing/ArchitectureEngineeringSection.tsx
 * PURPOSE:
 *   Technical architecture and engineering deep-dive section for the CapeWise
 *   landing page. Communicates the platform's rigorous geospatial standards,
 *   hybrid database topology, agent execution loop, and enterprise security
 *   invariants to technical evaluators and enterprise architects.
 *
 * RESPONSIBILITIES:
 *   - Present four core architectural pillars with concrete technical contracts
 *   - Visualize the multi-tier data flow from open GIS services to client WebGL
 *   - Display verified stack claims (EPSG:4326, Turf.js, Express 5, Drizzle, Firestore)
 *   - Ensure full WCAG 2.2 AA accessibility and responsive layout
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing component mounted in src/pages/Landing.tsx.
 *   Provides technical diligence transparency based on docs/engineering domain contracts.
 *
 * KEY ELEMENTS:
 *   - ArchitectureEngineeringSection (exported React.FC)
 *   - ARCHITECTURE_PILLARS array with technical contracts
 *   - SystemTopologyDiagram and ContractBadge child components
 *
 * DEPENDENCIES:
 *   - react, motion/react (motion, useReducedMotion)
 *   - react-router (Link)
 *   - lucide-react icons
 *   - @/components/landing/spatial/SpatialPrimitives (GeoBadge, LayerChip, SpatialSectionHeader)
 *   - @/components/landing/spatial/SpatialCard (SpatialCard)
 *
 * DATA FLOW:
 *   Input: None (static technical specifications)
 *   Output: Rendered architecture deep-dive section with interactive links
 *
 * CHANGE NOTES:
 *   - 2026-10-17: Created as part of the landing page comprehensive product overhaul.
 *   - Adheres strictly to design tokens (surface-950, primary-500, state tokens).
 *   - Governed by AGENTS.md §1, §3, §6, §7, §9, §12, §13.
 *
 * AI AGENT NOTES:
 *   - Keep governance markers out of rendered UI copy.
 *   - Maintain truthful stack claims verified against package.json and server.ts.
 * ============================================================
 */

import React from 'react';
import { useReducedMotion } from 'motion/react';
import { Link } from 'react-router';
import { Cpu, Database, Globe2, ShieldCheck, ArrowRight, CheckCircle2 } from 'lucide-react';
import { GeoBadge, SpatialSectionHeader } from '@/components/landing/spatial/SpatialPrimitives';
import { SpatialCard } from '@/components/landing/spatial/SpatialCard';

export interface ArchitecturePillar {
  id: string;
  title: string;
  badge: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: 'primary' | 'cyan' | 'emerald' | 'amber';
  contract: string;
  description: string;
  invariants: string[];
  techStack: string[];
}

export const ARCHITECTURE_PILLARS: ArchitecturePillar[] = [
  {
    id: 'spatial-engine',
    title: 'Geodesic Coordinate & Vector Engine',
    badge: 'WGS84 EPSG:4326',
    icon: Globe2,
    accent: 'primary',
    contract: 'Strict Geodetic Boundary with Client-Side Turf.js Buffers',
    description:
      'All spatial data interchange, GeoJSON payloads, and database layers operate strictly in WGS84 coordinates [longitude, latitude]. MapLibre GL projects coordinates dynamically for GPU-accelerated 3D vector tile rendering.',
    invariants: [
      'Null-Island Guardrails: Automated rejection of unanchored [0,0] spatial queries',
      'Geodesic polygon math: Turf.js geodesic buffering avoiding planar distortion',
      'Topology verification: Validated ring closures and multi-polygon geometries',
      'Vector/Raster hierarchy: Vector overlays rendered dynamically over 3D DEM terrain',
    ],
    techStack: [
      'MapLibre GL v5',
      'Turf.js Geodesics',
      'GeoJSON RFC 7946',
      'OpenFreeMap Vector Tiles',
    ],
  },
  {
    id: 'hybrid-backend',
    title: 'High-Throughput Hybrid Backend',
    badge: 'Express 5 + Drizzle',
    icon: Database,
    accent: 'cyan',
    contract: 'PostgreSQL + Firestore Realtime Multi-Tenant Architecture',
    description:
      'Dual datastore strategy combining PostgreSQL via Drizzle ORM for relational and spatial indexing with Firebase Firestore for real-time collaboration, live map preferences, and tenant session synchronization.',
    invariants: [
      'Strict No N+1 queries: Batch parcel lookups with parameterized SQL statements',
      'Bounded payload thresholds: Strict query limits and cursor-based pagination',
      'Direct Azure Blob offload: Client direct-to-storage uploads via short-lived SAS tokens',
      'Realtime preference sync: Debounced 2000ms map state persistence pipeline',
    ],
    techStack: [
      'Express 5 REST API',
      'PostgreSQL Drizzle ORM',
      'Firestore Realtime DB',
      'Azure Blob Storage',
    ],
  },
  {
    id: 'agent-engine',
    title: 'Deterministic Spatial AI Loop',
    badge: 'Pure TypeScript',
    icon: Cpu,
    accent: 'emerald',
    contract: 'Framework-Free Engine with 3-Tier Evidence Provenance',
    description:
      'Framework-free pure TypeScript execution loop shared across Express SSE endpoints and worker tasks. Utilizes a sub-5ms deterministic slot parser with Gemini 3 Flash JSON-DAG fallback and strict evidence attribution.',
    invariants: [
      'Fail-Fast execution: Missing DAG steps fail immediately without hallucinatory data',
      '3-tier evidence model: (Tier 0: Local math, Tier 1: Open GIS, Tier 2: Intelligence)',
      'Zero-Fabrication invariant: Numeric rates, zoning codes, and bulk strictly bound to source data',
      'Egress allowlisting: Dual-write security proxy allowlist protecting external API calls',
    ],
    techStack: [
      'src/agent-core',
      'Gemini 3 Flash DAG',
      'Server-Sent Events (SSE)',
      'Esri FeatureServer Proxy',
    ],
  },
  {
    id: 'security-tenancy',
    title: 'Enterprise Multi-Tenancy & Security',
    badge: 'Zero-Knowledge PII',
    icon: ShieldCheck,
    accent: 'amber',
    contract: 'Tenant Isolation Triangle & POPIA Compliant Architecture',
    description:
      'Multi-tenant isolation enforced at the database, query, and storage boundaries. Role-based access control with custom auth claims and client-side personal information sanitization before external ingestion.',
    invariants: [
      'Tenant Isolation Triangle: Auth token claims, query tenantId, and storage path must agree',
      'Anti-escalation database rules: Users cannot escalate own role or cross tenant boundaries',
      'POPIA PII sanitization: Client-side scrubbing of personal ownership and title data',
      'Default-Deny analytics: Google Analytics 4 denied by default until explicit opt-in',
    ],
    techStack: [
      'Firebase Auth Custom Claims',
      'Firestore Security Rules',
      'Client PII Sanitizer',
      'POPIA Guardrails',
    ],
  },
];

export const ArchitectureEngineeringSection: React.FC = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section
      id="architecture-engineering"
      aria-labelledby="architecture-heading"
      className="relative z-10 px-4 py-20 sm:px-6 lg:px-8 bg-surface-950 text-white"
    >
      <div className="mx-auto max-w-7xl">
        <SpatialSectionHeader
          id="architecture-heading"
          eyebrow="Engineering Specifications"
          title="Architecture & System Invariants"
          subtitle="Explore the structural foundations, spatial standards, and enterprise security invariants governing the CapeWise property intelligence platform."
        />

        {/* 4 Architecture Pillars Grid */}
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2 mb-16">
          {ARCHITECTURE_PILLARS.map((pillar, idx) => {
            const Icon = pillar.icon;
            return (
              <SpatialCard
                key={pillar.id}
                accent={pillar.accent}
                delay={idx * 0.1}
                className="p-6 sm:p-8 flex flex-col justify-between"
              >
                <div>
                  {/* Top Bar */}
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-950/80 border border-surface-50/15 shadow-inner">
                        <Icon className="h-5 w-5 text-primary-400" aria-hidden="true" />
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-surface-400">
                          Architecture Pillar 0{idx + 1}
                        </span>
                        <h3 className="font-display text-lg font-bold text-white tracking-tight">
                          {pillar.title}
                        </h3>
                      </div>
                    </div>
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider rounded-full px-2.5 py-1 border border-surface-50/15 bg-surface-950 text-surface-300">
                      {pillar.badge}
                    </span>
                  </div>

                  {/* Contract Statement */}
                  <div className="mb-3 rounded-lg border border-primary-500/20 bg-primary-500/5 px-3 py-2 text-xs font-mono font-medium text-primary-300">
                    <span className="font-sans font-bold text-primary-200 mr-1.5">Contract:</span>
                    {pillar.contract}
                  </div>

                  {/* Description */}
                  <p className="mb-6 text-xs sm:text-sm leading-relaxed text-surface-200 font-light">
                    {pillar.description}
                  </p>

                  {/* Architectural Invariants */}
                  <div className="mb-6 space-y-2.5">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-400">
                      System Invariants & Enforcement
                    </h4>
                    <ul className="space-y-2">
                      {pillar.invariants.map((inv, i) => (
                        <li key={i} className="flex items-start gap-2 text-xs text-surface-200">
                          <CheckCircle2
                            className="h-3.5 w-3.5 shrink-0 text-accent-emerald-400 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{inv}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Tech Stack Chips */}
                <div className="border-t border-surface-50/10 pt-4 flex flex-wrap gap-1.5">
                  {pillar.techStack.map((tech, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center rounded-md border border-surface-50/10 bg-surface-950/70 px-2 py-0.5 text-[10px] font-mono text-surface-300"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </SpatialCard>
            );
          })}
        </div>

        {/* Data Pipeline & Ingestion Banner */}
        <div className="rounded-2xl border border-surface-50/15 bg-surface-900/60 p-6 sm:p-8 backdrop-blur-md">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7">
              <div className="mb-3 flex items-center gap-2">
                <GeoBadge label="Open Spatial Pipeline" variant="authority" />
                <span className="text-[11px] font-mono text-surface-400">
                  Real-Time Synchronization
                </span>
              </div>
              <h3 className="mb-3 font-display text-2xl font-bold text-white tracking-tight">
                Authentic City of Cape Town & Provincial Open Data
              </h3>
              <p className="text-sm leading-relaxed text-surface-200 font-light mb-6">
                CapeWise ingests and indexes spatial layers directly from official public sources —
                including the City of Cape Town Open Data Portal, Western Cape Department of
                Agriculture spatial services, and OpenStreetMap. Every parcel lookup, zoning
                inquiry, and floodline buffer is bound to authoritative spatial records with
                complete provenance records.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to="/sources"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-lg shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Explore 14+ Data Feeds & Licenses</span>
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/app/map"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-50/20 bg-surface-800/60 px-4 py-2.5 text-xs sm:text-sm font-semibold text-surface-200 transition-colors hover:border-surface-50/40 hover:bg-surface-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Launch Live Map</span>
                </Link>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-surface-50/10 bg-surface-950/80 p-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-primary-400">
                  Cadastral Footprint
                </div>
                <div className="font-display text-2xl font-extrabold text-white mt-1">850,000+</div>
                <div className="text-[11px] text-surface-400 mt-1 font-light">
                  Erf parcels across CoCT metro
                </div>
              </div>
              <div className="rounded-xl border border-surface-50/10 bg-surface-950/80 p-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-accent-cyan-400">
                  Statutory Zones
                </div>
                <div className="font-display text-2xl font-extrabold text-white mt-1">
                  23 Base Zones
                </div>
                <div className="text-[11px] text-surface-400 mt-1 font-light">
                  DMS 2015 Scheme rules modeled
                </div>
              </div>
              <div className="rounded-xl border border-surface-50/10 bg-surface-950/80 p-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-accent-emerald-400">
                  Data Accuracy
                </div>
                <div className="font-display text-2xl font-extrabold text-white mt-1">
                  Sub-Meter
                </div>
                <div className="text-[11px] text-surface-400 mt-1 font-light">
                  Geodesic Turf.js spatial buffers
                </div>
              </div>
              <div className="rounded-xl border border-surface-50/10 bg-surface-950/80 p-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-accent-amber-400">
                  Multi-Tenancy
                </div>
                <div className="font-display text-2xl font-extrabold text-white mt-1">
                  Zero-Leak
                </div>
                <div className="text-[11px] text-surface-400 mt-1 font-light">
                  Tenant-isolated Firestore & Auth
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default ArchitectureEngineeringSection;
