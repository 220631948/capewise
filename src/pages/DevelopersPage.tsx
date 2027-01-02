/**
 * ============================================================
 * FILE: src/pages/DevelopersPage.tsx
 * PURPOSE:
 *   Public developer portal (/developers) under PublicLayout exposing the
 *   11-tool CapeWise Geospatial MCP v2 server catalog, copy-paste Claude
 *   Desktop and Cursor client configs, ZAR subscription quotas, and an
 *   interactive rate-limited live sandbox preview on public reference data.
 *
 * RESPONSIBILITIES:
 *   - Render the 11 advertised MCP v2 tools from public/.well-known/mcp.json
 *   - Provide copy-paste Claude Desktop and Cursor MCP client configurations
 *   - Allow unauthenticated developers to run rate-limited read-only sandbox
 *     queries against POST /api/mcp/sandbox
 *   - Display server-authoritative ZAR plan limits from PLAN_CATALOG with
 *     self-serve signup and API key management CTAs
 *
 * ARCHITECTURE ROLE:
 *   Public lazy-loaded page route ('/developers') mounted inside PublicLayout.
 *
 * KEY ELEMENTS:
 *   - MCP_TOOL_CATALOG (11 tools matching public/.well-known/mcp.json)
 *   - SANDBOX_PRESETS (4 allowlisted read-only advisory preview presets)
 *   - DevelopersPage
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/services/billing/planCatalog (listPublicPlans)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: User preset/parameter selection -> POST /api/mcp/sandbox
 *   Output: Live JSON preview, client config clipboard copy, and plan upgrade links
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  Terminal,
  Play,
  Copy,
  Check,
  Key,
  Layers,
  ShieldCheck,
  ArrowRight,
  AlertTriangle,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { listPublicPlans } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';

export interface McpToolCatalogItem {
  name: string;
  tier: 'core' | 'all';
  category: string;
  description: string;
  sandboxReady: boolean;
}

export const MCP_TOOL_CATALOG: readonly McpToolCatalogItem[] = [
  {
    name: 'capewise_health',
    tier: 'core',
    category: 'Diagnostics',
    description: 'Reports MCP v2 version, active tool tier, coordinate invariants, and CoCT mirror health.',
    sandboxReady: true,
  },
  {
    name: 'search_parcels',
    tier: 'core',
    category: 'Cadastre',
    description: 'Sub-5ms search across Cape Town erf numbers, street addresses, and suburb allotments.',
    sandboxReady: true,
  },
  {
    name: 'get_property_dossier',
    tier: 'core',
    category: 'Property Intelligence',
    description: 'Aggregates parcel zoning, municipal valuation, and spatial context with zero-invention envelopes.',
    sandboxReady: false,
  },
  {
    name: 'compute_zoning_envelope',
    tier: 'core',
    category: 'Planning & Bulk',
    description: 'Calculates Cape Town DMS 2015 floor factor, coverage, height, and statutory bulk limits.',
    sandboxReady: true,
  },
  {
    name: 'calculate_municipal_rates',
    tier: 'core',
    category: 'Municipal Rates',
    description: 'Computes City of Cape Town MPRA property rates, rebates, and utility availability estimates.',
    sandboxReady: true,
  },
  {
    name: 'query_overpass_transit',
    tier: 'core',
    category: 'Mobility',
    description: 'Queries nearby MyCiTi, Metrorail, and public transit stops around WGS84 parcel coordinates.',
    sandboxReady: false,
  },
  {
    name: 'get_satellite_ndvi',
    tier: 'core',
    category: 'Earth Observation',
    description: 'Retrieves Sentinel-2 L2A spectral vegetation (NDVI) telemetry with low-cloud fallback.',
    sandboxReady: false,
  },
  {
    name: 'development_pipeline',
    tier: 'core',
    category: 'Development',
    description: 'Inspects nearby Cape Town building plans and approved development pipeline activity.',
    sandboxReady: false,
  },
  {
    name: 'grid_capacity',
    tier: 'core',
    category: 'Infrastructure',
    description: 'Checks municipal substation and electrical grid feeder capacity indicators.',
    sandboxReady: false,
  },
  {
    name: 'suburb_stress_profile',
    tier: 'all',
    category: 'Suburb Analytics',
    description: 'Surfaces suburb-level valuation and infrastructure stress governance rules and endpoints.',
    sandboxReady: false,
  },
  {
    name: 'c3_service_velocity',
    tier: 'all',
    category: 'Service Delivery',
    description: 'Measures aggregate City of Cape Town C3 open service request counts per suburb.',
    sandboxReady: false,
  },
  {
    name: 'industrial_siting_scorecard',
    tier: 'all',
    category: 'Infrastructure Siting',
    description:
      'Screens Cape Town industrial parcels for Data Centre & Freight suitability, DMS 2015 zoning bulk, municipal supply band, and NEMA trigger counts (full MVA telemetry requires API key).',
    sandboxReady: true,
  },
  {
    name: 'infrastructure_siting_screen',
    tier: 'all',
    category: 'Infrastructure Siting',
    description:
      'Screens 5G telecom masts, EV charging hubs, and grid-scale BESS against DMS 2015 consent rules, Item 130 flags, and environmental buffer summaries (parcel buffers require API key).',
    sandboxReady: true,
  },
] as const;

type SandboxToolId =
  | 'search_parcels'
  | 'compute_zoning_envelope'
  | 'calculate_municipal_rates'
  | 'industrial_siting_scorecard'
  | 'infrastructure_siting_screen'
  | 'capewise_health';

type ClientConfigTab = 'claude-desktop' | 'cursor';

interface SandboxApiResponse {
  ok?: boolean;
  tool?: string;
  sandbox?: boolean;
  responseBytes?: number;
  budgetLimitBytes?: number;
  truncated?: boolean;
  result?: unknown;
  error?: string;
  code?: string;
}

const MCP_ENDPOINT_URL = 'https://capewise-fd-dev-api.azurewebsites.net/api/mcp';

const CLAUDE_DESKTOP_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      'capewise-geospatial': {
        command: 'npx',
        args: [
          '-y',
          'mcp-remote',
          MCP_ENDPOINT_URL,
          '--header',
          'X-CapeWise-API-Key: <YOUR_CAPEWISE_API_KEY>',
        ],
      },
    },
  },
  null,
  2,
);

const CURSOR_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      'capewise-geospatial': {
        url: MCP_ENDPOINT_URL,
        headers: {
          'X-CapeWise-API-Key': '<YOUR_CAPEWISE_API_KEY>',
        },
      },
    },
  },
  null,
  2,
);

const ZAR_FORMAT_OPTIONS = {
  spaceAfterSymbol: false,
  maximumFractionDigits: 0,
  omitWholeDecimals: true,
} as const;

export const DevelopersPage: React.FC = () => {
  useRouteMeta({
    title: 'Developers & Geospatial MCP Portal — CapeWise GIS',
    description:
      'Test the 13-tool CapeWise Geospatial MCP v2 server including industrial and infrastructure siting tools in a live read-only sandbox, copy Claude Desktop or Cursor configs, and compare ZAR API quotas.',
  });

  const user = useOptionalAuth()?.user ?? null;
  const plans = useMemo(() => listPublicPlans(), []);

  // Client snippet state
  const [activeClientTab, setActiveClientTab] = useState<ClientConfigTab>('claude-desktop');
  const [copiedClient, setCopiedClient] = useState<ClientConfigTab | null>(null);

  // Live sandbox state
  const [selectedTool, setSelectedTool] = useState<SandboxToolId>('compute_zoning_envelope');
  const [searchQuery, setSearchQuery] = useState('Retreat');
  const [zoningCode, setZoningCode] = useState('GR2');
  const [parcelAreaM2, setParcelAreaM2] = useState('650');
  const [marketValueZar, setMarketValueZar] = useState('2450000');
  const [ratesZoningCode, setRatesZoningCode] = useState('SR1');
  const [sitingZoningCode, setSitingZoningCode] = useState('GI2');
  const [sitingAreaM2, setSitingAreaM2] = useState('12000');
  const [sitingProfile, setSitingProfile] = useState<'5g_mast' | 'ev_charging_hub' | 'grid_scale_bess'>('grid_scale_bess');
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [sandboxResponse, setSandboxResponse] = useState<SandboxApiResponse | null>(null);

  const activeSnippet = activeClientTab === 'claude-desktop' ? CLAUDE_DESKTOP_SNIPPET : CURSOR_SNIPPET;

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard?.writeText(activeSnippet);
      setCopiedClient(activeClientTab);
      setTimeout(() => {
        setCopiedClient((prev) => (prev === activeClientTab ? null : prev));
      }, 2500);
    } catch {
      // Clipboard may be unavailable in restricted contexts; user can still select manually.
    }
  };

  const buildSandboxArguments = (): Record<string, unknown> => {
    if (selectedTool === 'search_parcels') {
      return { query: searchQuery.trim() || 'Retreat', limit: 5 };
    }
    if (selectedTool === 'compute_zoning_envelope') {
      return {
        zoningCode: zoningCode.trim().toUpperCase() || 'SR1',
        parcelAreaM2: Number(parcelAreaM2) || 500,
      };
    }
    if (selectedTool === 'calculate_municipal_rates') {
      return {
        marketValueZar: Number(marketValueZar) || 1450000,
        zoningCode: ratesZoningCode.trim().toUpperCase() || 'SR1',
        fiscalYear: '2025',
      };
    }
    if (selectedTool === 'industrial_siting_scorecard') {
      return {
        zoningCode: sitingZoningCode.trim().toUpperCase() || 'GI2',
        parcelAreaM2: Number(sitingAreaM2) || 12000,
        coordinates: [18.5162, -33.8764],
      };
    }
    if (selectedTool === 'infrastructure_siting_screen') {
      return {
        profile: sitingProfile,
        zoningCode: sitingZoningCode.trim().toUpperCase() || 'GI2',
        coordinates: [18.5162, -33.8764],
      };
    }
    return {};
  };

  const handleRunSandbox = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSandboxLoading(true);
    setSandboxError(null);
    try {
      const res = await fetch('/api/mcp/sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: selectedTool,
          arguments: buildSandboxArguments(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SandboxApiResponse;
      if (res.status === 429) {
        setSandboxError(
          data.error ||
            'Sandbox rate limit reached (15 requests/minute). Create a Free Sandbox API key for dedicated quota.',
        );
        return;
      }
      if (!res.ok) {
        setSandboxError(data.error || 'Sandbox preview request failed. Check your inputs and try again.');
        return;
      }
      setSandboxResponse(data);
    } catch {
      setSandboxError('Unable to reach the sandbox endpoint right now. Please try again in a moment.');
    } finally {
      setSandboxLoading(false);
    }
  };

  const keyCtaHref = user ? '/app/settings?tab=api' : '/sign-up';
  const keyCtaLabel = user ? 'Manage Workspace API Keys' : 'Create Free Sandbox Key';

  return (
    <div className="bg-canvas text-fg-primary">
      {/* Hero Section */}
      <section className="border-b border-border-subtle bg-elevated/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="max-w-3xl space-y-5">
            <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>CapeWise Geospatial MCP v2.0.0</span>
              <span aria-hidden="true">·</span>
              <span>13 Spatial Tools</span>
            </div>

            <h1 className="font-display font-bold text-3xl sm:text-5xl tracking-tight text-fg-primary leading-tight">
              Cape Town Property Intelligence for AI Agents &amp; Developers
            </h1>

            <p className="text-base sm:text-lg text-fg-secondary leading-relaxed">
              Connect Claude Desktop, Cursor, or your B2B automation stack to CapeWise&apos;s Streamable HTTP
              Model Context Protocol server. Query cadastre parcels, DMS 2015 zoning envelopes, municipal rates,
              and Earth Observation metrics with verified provenance envelopes.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                to={keyCtaHref}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary-fill px-6 py-2.5 text-sm font-bold text-fg-on-primary shadow-lg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Key className="h-4 w-4" aria-hidden="true" />
                <span>{keyCtaLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <a
                href="/.well-known/mcp.json"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border-control bg-elevated px-5 py-2.5 text-sm font-semibold text-fg-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span>Discovery Manifest</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
              <Link
                to="/infrastructure-siting"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border-control bg-elevated px-5 py-2.5 text-sm font-semibold text-fg-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span>Try Public Siting Screener</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Live Sandbox & Client Configs */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Interactive Live Sandbox */}
        <div className="lg:col-span-7 rounded-2xl border border-border-default bg-elevated p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Live Sandbox Preview · No Sign-In Required</span>
              </div>
              <h2 className="font-display font-bold text-xl sm:text-2xl text-fg-primary mt-1">
                Run a Read-Only MCP Query
              </h2>
              <p className="text-xs sm:text-sm text-fg-secondary mt-1">
                Rate-limited to 15 requests/min on public reference data. Zero tenant records exposed.
              </p>
            </div>
          </div>

          {/* Preset Selector */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="group" aria-label="Sandbox tool presets">
            {(
              [
                { id: 'compute_zoning_envelope', label: 'Zoning Envelope' },
                { id: 'calculate_municipal_rates', label: 'Municipal Rates' },
                { id: 'industrial_siting_scorecard', label: 'Industrial Siting' },
                { id: 'infrastructure_siting_screen', label: '5G / EV / BESS Siting' },
                { id: 'search_parcels', label: 'Parcel Search' },
                { id: 'capewise_health', label: 'Server Health' },
              ] as const
            ).map((preset) => {
              const active = selectedTool === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setSelectedTool(preset.id);
                    setSandboxError(null);
                  }}
                  aria-pressed={active}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    active
                      ? 'border-primary-500 bg-primary-500/15 text-primary-400'
                      : 'border-border-control bg-muted/60 text-fg-secondary hover:text-fg-primary'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Tool Input Form */}
          <form onSubmit={handleRunSandbox} className="space-y-4">
            {selectedTool === 'search_parcels' && (
              <div>
                <label htmlFor="sandbox-search-query" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                  Erf number, street address, or suburb
                </label>
                <input
                  id="sandbox-search-query"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="e.g. Retreat, 1029, Cafda Village"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            )}

            {selectedTool === 'compute_zoning_envelope' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sandbox-zoning-code" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    DMS 2015 Zoning Code
                  </label>
                  <select
                    id="sandbox-zoning-code"
                    value={zoningCode}
                    onChange={(e) => setZoningCode(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <option value="SR1">SR1 — Single Residential 1</option>
                    <option value="GR2">GR2 — General Residential 2</option>
                    <option value="GR4">GR4 — General Residential 4</option>
                    <option value="GB1">GB1 — General Business 1</option>
                    <option value="MU1">MU1 — Mixed Use 1</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sandbox-parcel-area" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Parcel Extent (m²)
                  </label>
                  <input
                    id="sandbox-parcel-area"
                    type="number"
                    min={10}
                    max={1000000}
                    value={parcelAreaM2}
                    onChange={(e) => setParcelAreaM2(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>
            )}

            {selectedTool === 'calculate_municipal_rates' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sandbox-market-value" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Municipal Valuation (ZAR)
                  </label>
                  <input
                    id="sandbox-market-value"
                    type="number"
                    min={0}
                    step={50000}
                    value={marketValueZar}
                    onChange={(e) => setMarketValueZar(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div>
                  <label htmlFor="sandbox-rates-zoning" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Property Zoning Code
                  </label>
                  <select
                    id="sandbox-rates-zoning"
                    value={ratesZoningCode}
                    onChange={(e) => setRatesZoningCode(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <option value="SR1">SR1 — Residential</option>
                    <option value="GR2">GR2 — General Residential</option>
                    <option value="GB1">GB1 — Commercial / Business</option>
                  </select>
                </div>
              </div>
            )}

            {selectedTool === 'industrial_siting_scorecard' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sandbox-siting-zoning" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Industrial Zoning Code
                  </label>
                  <select
                    id="sandbox-siting-zoning"
                    value={sitingZoningCode}
                    onChange={(e) => setSitingZoningCode(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <option value="GI1">GI1 — General Industrial 1</option>
                    <option value="GI2">GI2 — General Industrial 2</option>
                    <option value="RI">RI — Risk Industry</option>
                    <option value="MU2">MU2 — Mixed Use 2</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sandbox-siting-area" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Site Area (m²)
                  </label>
                  <input
                    id="sandbox-siting-area"
                    type="number"
                    min={100}
                    max={5000000}
                    value={sitingAreaM2}
                    onChange={(e) => setSitingAreaM2(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>
            )}

            {selectedTool === 'infrastructure_siting_screen' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sandbox-siting-profile" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Infrastructure Asset Profile
                  </label>
                  <select
                    id="sandbox-siting-profile"
                    value={sitingProfile}
                    onChange={(e) =>
                      setSitingProfile(e.target.value as '5g_mast' | 'ev_charging_hub' | 'grid_scale_bess')
                    }
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <option value="grid_scale_bess">Grid-Scale BESS</option>
                    <option value="ev_charging_hub">EV Charging Hub</option>
                    <option value="5g_mast">5G Telecom Mast</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sandbox-infra-zoning" className="block text-xs font-semibold text-fg-secondary mb-1.5">
                    Parcel Zoning Code
                  </label>
                  <select
                    id="sandbox-infra-zoning"
                    value={sitingZoningCode}
                    onChange={(e) => setSitingZoningCode(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <option value="GI2">GI2 — General Industrial 2</option>
                    <option value="GI1">GI1 — General Industrial 1</option>
                    <option value="GB1">GB1 — General Business 1</option>
                    <option value="MU2">MU2 — Mixed Use 2</option>
                    <option value="SR1">SR1 — Single Residential 1</option>
                  </select>
                </div>
              </div>
            )}

            {selectedTool === 'capewise_health' && (
              <p className="rounded-xl border border-border-subtle bg-muted/50 px-3.5 py-3 text-xs text-fg-secondary">
                Calls <code className="font-mono text-fg-primary">capewise_health</code> with no arguments to inspect
                MCP v2 server capabilities, response byte limits, and active CoCT open-data mirrors.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-mono text-fg-secondary">
                POST /api/mcp/sandbox · tool={selectedTool}
              </span>
              <button
                type="submit"
                disabled={sandboxLoading}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-fill px-5 py-2.5 text-xs font-bold text-fg-on-primary transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{sandboxLoading ? 'Running Query...' : 'Run Sandbox Query'}</span>
              </button>
            </div>
          </form>

          {sandboxError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-state-error-border bg-state-error-bg p-3.5 text-xs text-state-error"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{sandboxError}</span>
            </div>
          )}

          {sandboxResponse && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-fg-secondary">
                <span className="text-state-success font-semibold">
                  200 OK · {sandboxResponse.tool}
                </span>
                <span>
                  {sandboxResponse.responseBytes ?? 0} / {sandboxResponse.budgetLimitBytes ?? 32000} bytes
                </span>
              </div>
              <pre
                aria-label="Sandbox query response JSON"
                className="max-h-80 overflow-auto rounded-xl border border-border-default bg-canvas p-4 text-xs font-mono text-fg-primary leading-relaxed"
              >
                {JSON.stringify(sandboxResponse.result, null, 2)}
              </pre>
            </div>
          )}
        </div>

        {/* Connect Claude Desktop / Cursor */}
        <div className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div>
              <div className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
                Quickstart Configuration
              </div>
              <h2 className="font-display font-bold text-xl sm:text-2xl text-fg-primary mt-1">
                Connect Your AI Client
              </h2>
              <p className="text-xs sm:text-sm text-fg-secondary mt-1">
                Generate a tenant <code className="font-mono text-fg-primary">cw_live_*</code> key in Workspace
                Settings and paste this config into your client.
              </p>
            </div>

            <div className="flex gap-2" role="tablist" aria-label="MCP client configuration tabs">
              <button
                type="button"
                role="tab"
                aria-selected={activeClientTab === 'claude-desktop'}
                onClick={() => setActiveClientTab('claude-desktop')}
                className={`flex-1 min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  activeClientTab === 'claude-desktop'
                    ? 'border-primary-500 bg-primary-500/15 text-primary-400'
                    : 'border-border-control bg-muted/60 text-fg-secondary hover:text-fg-primary'
                }`}
              >
                Claude Desktop
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeClientTab === 'cursor'}
                onClick={() => setActiveClientTab('cursor')}
                className={`flex-1 min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  activeClientTab === 'cursor'
                    ? 'border-primary-500 bg-primary-500/15 text-primary-400'
                    : 'border-border-control bg-muted/60 text-fg-secondary hover:text-fg-primary'
                }`}
              >
                Cursor
              </button>
            </div>

            <div className="relative">
              <pre
                aria-label={`${activeClientTab === 'claude-desktop' ? 'Claude Desktop' : 'Cursor'} MCP configuration`}
                className="overflow-x-auto whitespace-pre-wrap break-all rounded-xl border border-border-default bg-canvas p-4 text-xs font-mono text-fg-primary leading-relaxed"
              >
                {activeSnippet}
              </pre>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-fg-secondary">
                {activeClientTab === 'claude-desktop'
                  ? 'Add to claude_desktop_config.json'
                  : 'Add to .cursor/mcp.json'}
              </span>
              <button
                type="button"
                onClick={() => {
                  void handleCopySnippet();
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-control bg-muted px-4 py-2 text-xs font-bold text-fg-primary transition-colors hover:bg-elevated cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {copiedClient === activeClientTab ? (
                  <>
                    <Check className="h-4 w-4 text-state-success" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy Config</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-muted/50 p-4 space-y-2 text-xs text-fg-secondary">
            <div className="flex items-center gap-2 font-semibold text-fg-primary">
              <ShieldCheck className="h-4 w-4 text-primary-400" aria-hidden="true" />
              <span>Authentication &amp; Spatial Invariants</span>
            </div>
            <ul className="space-y-1 list-disc list-inside">
              <li>
                Send <code className="font-mono text-fg-primary">X-CapeWise-API-Key</code> or{' '}
                <code className="font-mono text-fg-primary">Authorization: Bearer</code> (tenant API key or account Bearer token).
              </li>
              <li>Interchange coordinates are WGS84 EPSG:4326 <code className="font-mono">[longitude, latitude]</code>; origin <code className="font-mono">[0, 0]</code> is rejected.</li>
              <li>All tool responses enforce a 32,000-byte payload budget and zero-invention provenance envelopes.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* 13-Tool MCP Catalog */}
      <section className="border-t border-border-subtle bg-elevated/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Advertised Tool Surface</span>
              </div>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-fg-primary mt-1">
                13 Geospatial MCP Tools
              </h2>
              <p className="text-sm text-fg-secondary mt-1">
                Free Sandbox unlocks the <code className="font-mono text-fg-primary">core</code> tier; Pro, Team,
                and Enterprise unlock <code className="font-mono text-fg-primary">all</code> 13 tools, including
                industrial and infrastructure siting automation.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {MCP_TOOL_CATALOG.map((tool) => (
              <div
                key={tool.name}
                className="rounded-2xl border border-border-default bg-elevated p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <code className="text-sm font-mono font-bold text-fg-primary break-all">{tool.name}</code>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-mono font-bold uppercase ${
                        tool.tier === 'core'
                          ? 'bg-primary-500/15 text-primary-400 border border-primary-500/30'
                          : 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                      }`}
                    >
                      {tool.tier}
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary leading-relaxed">{tool.description}</p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-border-subtle text-[11px] font-mono text-fg-secondary">
                  <span>{tool.category}</span>
                  {tool.sandboxReady ? (
                    <span className="text-state-success font-semibold">Sandbox preview</span>
                  ) : (
                    <span>API key required</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ZAR Plan Limits & Quotas */}
      <section className="border-t border-border-subtle">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-6">
          <div className="max-w-2xl">
            <div className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
              Transparent ZAR Metering
            </div>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-fg-primary mt-1">
              Monthly MCP Quotas &amp; Plans
            </h2>
            <p className="text-sm text-fg-secondary mt-1">
              Hard monthly call caps with zero surprise overage charges. Upgrade seamlessly in workspace billing
              whenever your agent traffic grows.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className={`rounded-2xl border p-6 flex flex-col justify-between gap-5 ${
                  plan.popular
                    ? 'border-primary-500 bg-elevated shadow-lg'
                    : 'border-border-default bg-elevated/80'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-lg text-fg-primary">{plan.name}</h3>
                    {plan.popular && (
                      <span className="rounded-full bg-primary-500/15 border border-primary-500/30 px-2.5 py-0.5 text-[11px] font-mono font-bold text-primary-400">
                        Popular
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-display font-bold text-fg-primary">
                      {formatZar(plan.monthlyPriceZar, ZAR_FORMAT_OPTIONS)}
                    </span>
                    <span className="text-xs text-fg-secondary">
                      {plan.billingCycle === 'monthly' ? '/ month (incl. VAT)' : '/ forever'}
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary leading-relaxed">{plan.tagline}</p>

                  <div className="rounded-xl border border-border-subtle bg-canvas/70 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-fg-secondary">Monthly MCP Calls</span>
                      <span className="font-mono font-bold text-fg-primary">
                        {plan.mcpMonthlyQuota.toLocaleString('en-ZA')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-fg-secondary">MCP Tool Tier</span>
                      <span className="font-mono font-bold uppercase text-primary-400">{plan.mcpToolTier}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-fg-secondary">Workspace Seats</span>
                      <span className="font-mono font-semibold text-fg-primary">{plan.maxUsers}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-fg-secondary">Dossier Exports</span>
                      <span className="font-mono font-semibold text-fg-primary">{plan.exportQuota}/mo</span>
                    </div>
                  </div>
                </div>

                <Link
                  to={plan.id === 'free' ? keyCtaHref : user ? '/app/settings?tab=billing' : '/sign-up'}
                  className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    plan.popular
                      ? 'bg-primary-fill text-fg-on-primary hover:opacity-90'
                      : 'border border-border-control bg-muted text-fg-primary hover:bg-canvas'
                  }`}
                >
                  <span>{plan.id === 'free' ? 'Start Free Sandbox' : `Choose ${plan.name}`}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
