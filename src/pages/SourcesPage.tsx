/**
 * ============================================================
 * FILE: src/pages/SourcesPage.tsx
 * PURPOSE:
 *   Public data-source catalog page. Lists available CapeWise spatial data
 *   sources with search filtering, provider/zoning-type badges, and links to
 *   individual source detail pages. Renders an EmptyState when no sources
 *   match the query.
 *
 * RESPONSIBILITIES:
 *   - Load the source catalog via useSourceCatalog
 *   - Filter sources by free-text search
 *   - Render the catalog grid and per-source navigation
 *   - Show an EmptyState fallback when no matches exist
 *
 * ARCHITECTURE ROLE:
 *   Public catalog route ('/sources'); browse entry point into spatial data.
 *
 * KEY ELEMENTS:
 *   - SourcesPage (exported component), EmptyState (exported)
 *   - useSourceCatalog hook, search filter state
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate)
 *   - @/hooks/useSourceCatalog
 *   - @/components/ui (Card, Badge, Input)
 *
 * DATA FLOW:
 *   Input:
 *     source catalog data + search query
 *   Output:
 *     filtered catalog grid; navigation to /sources/:sourceId
 *
 * CHANGE NOTES:
 *   - 2026-10-07 (OPT-016): ProvenanceCard grid wrapper `opacity-60` -> `opacity-80`. axe composites
 *     ancestor opacity, so the 6 catalog cards' badges/links failed WCAG AA at 3.36–4.17:1 (raw 8.18–10.23
 *     over `#020617`); at 0.80 they composite to 5.08–6.49:1 (grayscale-inclusive) and pass.
 *   - 2026-10-07 (CLS-REG-001): the ambient WebGLBackground no longer receives
 *     `absolute inset-0`. Its own root is `fixed inset-0 … z-[-1]`; tailwind-merge let the
 *     caller win, re-anchoring a 5,837px decorative layer to the scrolling shell, which moved
 *     0→142px once the header laid out and scored 0.845 of this page's CLS (desktop 0.910→0.0015).
 *   - 2026-12-26 WCAG 1.4.10: Main container padding updated to `px-4 sm:px-8` and
 *     spotlight action buttons wrapped with `flex-wrap` for 320px reflow and SC 1.4.12 text spacing.
 *   - No leading directive; header inserted at top of file
 *
 * AI AGENT NOTES:
 *   - Keep filter logic case-insensitive and provider-agnostic
 * ============================================================
 */
import React, { useState, useEffect } from "react";
import { useSourceCatalog } from "@/hooks/useSourceCatalog";
import { ProvenanceCard } from "@/components/ui/ProvenanceCard";
import { Search, Database, ShieldCheck, Server, Layers, HelpCircle, Globe, Sparkles, Building2 } from "lucide-react";
import { DataStatusBanner } from "@/components/ui/DataStatusBanner";
import { ConnectionDashboard } from "@/components/ui/ConnectionDashboard";
import { Link, useNavigate } from "react-router";
import { motion, AnimatePresence } from "motion/react";
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
import { WebGLBackground } from "@/components/ui/WebGLBackground";
import { OpenDataPortalExplorerModal } from "@/components/map/OpenDataPortalExplorerModal";

const EmptyState = () => (
  <motion.div 
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    className="col-span-full py-16 flex flex-col items-center justify-center text-center bg-surface-900/40 border border-surface-800 rounded-2xl relative overflow-hidden backdrop-blur-md"
  >
    <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPgo8cmVjdCB3aWR0aD0iOCIgaGVpZ2h0PSI4IiBmaWxsPSIjZmZmIiBmaWxsLW9wYWNpdHk9IjAuMDMiLz4KPC9zdmc+')] opacity-20 pointer-events-none" />
    <div className="w-16 h-16 bg-surface-800 rounded-full flex items-center justify-center border border-surface-800 mb-6 relative z-10">
      <Server className="w-8 h-8 text-surface-500 opacity-50" />
    </div>
    <h3 className="text-xl font-semibold text-white mb-2 relative z-10 font-display">No spatial datasets found</h3>
    <p className="text-surface-400 max-w-sm relative z-10 text-sm">We couldn't locate any sources matching your query. Try adjusting your search criteria or explore other categories.</p>
  </motion.div>
);

import { useRouteMeta } from '@/hooks/useRouteMeta';
export const SourcesPage = () => {
  useRouteMeta({
    title: 'Spatial data sources — CapeWise GIS',
    description:
      'Browse the CapeWise spatial data catalogue: municipal valuation, zoning and cadastre datasets with provenance, category and live status for each source.',
  });
  const { sources, isLoading, fetchSources } = useSourceCatalog();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [isOpenDataModalOpen, setIsOpenDataModalOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 300);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  useEffect(() => {
    if (sources.length === 0) {
      fetchSources();
    }
  }, [fetchSources, sources.length]);

  const filteredSources = sources.filter(
    (s) =>
      s.name.toLowerCase().includes(debouncedQuery.toLowerCase()) ||
      s.category.toLowerCase().includes(debouncedQuery.toLowerCase()),
  );

  const publicAuthoritative = filteredSources.filter(
    (s) => s.category === "zoning" || s.category === "cadastre",
  );
  const openContextual = filteredSources.filter(
    (s) => s.category === "contextual",
  );
  const analyticalImagery = filteredSources.filter(
    (s) => s.category === "imagery",
  );
  const pendingCommercial = filteredSources.filter(
    (s) => s.category === "registry" || s.category === "market",
  );

  const renderSkeletons = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="bg-surface-900 border border-surface-800 rounded-xl p-5 h-[220px] flex flex-col justify-between overflow-hidden relative">
          <div>
            <div className="flex justify-between items-start mb-4">
               <SkeletonBlock width="60%" height="24px" rounded="sm" />
               <SkeletonBlock width="40px" height="20px" rounded="full" />
            </div>
            <SkeletonBlock lines={2} className="mt-3" />
          </div>
          <div className="flex gap-2">
             <SkeletonBlock width="70px" height="24px" rounded="full" />
             <SkeletonBlock width="90px" height="24px" rounded="full" />
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="bg-surface-950 min-h-full pb-32 relative text-surface-100 selection:bg-state-error/30">
      {/* Viewport-anchored by design: WebGLBackground's root is `fixed inset-0 … z-[-1]`.
          Passing `absolute inset-0` here made tailwind-merge re-anchor this full-page decorative
          layer to the scrolling shell below, so it moved 0→142px once the header laid out and
          scored 0.845 of the page's CLS. Only the paint properties are overridden. */}
      <WebGLBackground className="pointer-events-none opacity-25 mix-blend-overlay" />
      
      {/* Premium Spatial Control Center Header */}
      <div className="relative bg-surface-900/60 border-b border-surface-800/80 py-24 px-8 overflow-hidden backdrop-blur-xl">
        {/* Subtle decorative grid/glow backdrops */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(244,63,94,0.08),transparent_50%)] pointer-events-none" />
        <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-[0.02] pointer-events-none mix-blend-overlay" />
        
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="max-w-7xl mx-auto space-y-8 relative z-10"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-state-error/10 border border-state-error/20 text-state-error text-xs font-bold tracking-widest uppercase font-mono shadow-[0_0_15px_-3px_rgba(244,63,94,0.3)]">
            <Layers className="h-4 w-4 text-state-error" aria-hidden="true" />
            Authoritative Provenance Engine
          </div>
          
          <div className="space-y-4">
            <h1 className="text-4xl md:text-6xl font-bold tracking-tight text-white flex items-center gap-4 font-sans">
              <Database className="h-12 w-12 text-state-error drop-shadow-[0_0_15px_rgba(244,63,94,0.4)]" />
              Spatial Data Catalog
            </h1>
            
            <p className="text-surface-300 max-w-3xl text-lg leading-relaxed font-light">
              We operate on a model of absolute data transparency. Every parcel boundary, 
              zoning declaration, and spatial metadata point in the CapeWise workspace traces 
              directly back to a verifiable municipal or national geographic source.
            </p>
          </div>

          <div className="relative max-w-xl pt-2">
            <label htmlFor="sources-search-input" className="sr-only">Search datasets, providers, or layer schemes</label>
            <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-surface-400">
              <Search className="h-5 w-5 mt-2" />
            </div>
            <input
              id="sources-search-input"
              name="sourcesSearch"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search datasets, providers, or layer schemes..."
              aria-label="Search datasets, providers, or layer schemes"
              className="w-full pl-12 pr-4 py-4 bg-surface-950/80 border border-border-control rounded-xl text-white placeholder:text-fg-placeholder placeholder:opacity-100 focus:outline-none focus:border-state-error focus:ring-1 focus:ring-state-error transition-all shadow-[0_4px_30px_rgba(0,0,0,0.4)] font-medium text-sm hover:border-surface-700"
            />
          </div>
        </motion.div>
      </div>

      {/* Main Content Area */}
      <div className="max-w-7xl mx-auto px-4 sm:px-8 py-16 space-y-20">

        {/* City of Cape Town & Western Cape Open Data Hub Spotlight */}
        <section aria-labelledby="opendata-spotlight-title" className="bg-linear-to-r from-primary-950/60 via-surface-900/80 to-surface-900/60 border border-primary-500/30 p-6 sm:p-8 rounded-2xl backdrop-blur-xl relative overflow-hidden shadow-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl relative z-10">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-primary-500/10 border border-primary-500/20 text-primary-400 text-xs font-mono font-bold">
              <Globe className="w-3.5 h-3.5" />
              <span>Direct ArcGIS REST Hub Integration</span>
            </div>
            <h2 id="opendata-spotlight-title" className="text-xl sm:text-2xl font-bold text-white font-display">
              City of Cape Town & Western Cape Open Data Hub
            </h2>
            <p className="text-sm text-surface-300 leading-relaxed font-light">
              Explore 16+ verified statutory datasets directly connected to official ArcGIS REST FeatureServers.
              Inspect cadastral parcels, DMS zoning, urban tree canopies, GV2022/GV2025 municipal valuations, and MyCiTi transit networks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0 max-w-full relative z-10">
            <button
              type="button"
              onClick={() => setIsOpenDataModalOpen(true)}
              className="min-h-[44px] px-5 py-2.5 bg-primary-600 hover:bg-primary-500 text-white font-semibold text-sm rounded-xl flex items-center gap-2 transition-all cursor-pointer shadow-lg hover:shadow-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Sparkles className="w-4 h-4" />
              <span>Launch Open Data Explorer</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/app/map')}
              className="min-h-[44px] px-4 py-2.5 bg-surface-800 hover:bg-surface-700 text-surface-200 font-semibold text-sm rounded-xl flex items-center gap-2 transition-all cursor-pointer border border-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Layers className="w-4 h-4 text-state-success" />
              <span>View Map</span>
            </button>
            <Link
              to="/pilot?intent=team_workspace&source=sources"
              data-testid="sources-enterprise-cta"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-primary-500/40 bg-primary-500/15 px-4 py-2.5 text-sm font-semibold text-primary-200 hover:bg-primary-500/25 hover:text-surface-50 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Building2 className="w-4 h-4 text-primary-300" aria-hidden="true" />
              <span>Enterprise Workspace</span>
            </Link>
          </div>
        </section>
        
        {/* Connection & Diagnostics Panel */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
          <div className="lg:col-span-2">
            <ConnectionDashboard />
          </div>
          <div>
            <div className="bg-surface-900/40 border border-surface-800/80 p-8 rounded-2xl backdrop-blur-md h-full flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <h2 className="text-xs font-semibold text-state-error uppercase tracking-widest font-mono flex items-center gap-2">
                  <HelpCircle className="h-4.5 w-4.5 text-state-error shrink-0" />
                  Data Custody Policy
                </h2>
                <p className="text-sm text-surface-200 leading-relaxed font-light">
                  CapeWise maintains real-time sync with statutory City of Cape Town GIS nodes. System integration statuses are monitored hourly. 
                  Third-party layers require secure OAuth or active subscription claims.
                </p>
              </div>
              <div className="pt-4 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-300 font-mono">
                <span>Update Cadence</span>
                <span className="text-state-success font-bold tracking-wider uppercase">Hourly Poll</span>
              </div>
            </div>
          </div>
        </div>

        <DataStatusBanner
          variant="info"
          className="w-full border-l-4 border-l-primary-500 bg-surface-900/60 border-surface-800 text-surface-200"
          title="Catalog Service Availability"
          description="City of Cape Town Land Parcels and Zoning boundaries are fully active. Commercial, spatial-financial buffers, and internal property registry vectors are currently locked under sandbox tenancy rules. Verify live tokens using the catalog dashboard cards below."
        />

        {/* Section 1: Public Sources */}
        <section className="space-y-6">
          <div className="border-b border-surface-800/80 pb-3 flex items-center justify-between">
            <h2 className="text-xl font-semibold text-white flex items-center gap-2 font-sans">
              <ShieldCheck className="h-5 w-5 text-state-success" />
              Authoritative Public Registries
            </h2>
            <span className="text-xs font-mono text-surface-200 font-semibold tracking-wider uppercase">
              {publicAuthoritative.length} {publicAuthoritative.length === 1 ? "source" : "sources"}
            </span>
          </div>
          {isLoading ? (
            renderSkeletons()
          ) : (
            <motion.div
              layout
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              <AnimatePresence mode="popLayout">
                {publicAuthoritative.length > 0 ? (
                  publicAuthoritative.slice(0, 6).map((source) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={source.id}
                      className="block group h-full"
                    >
                      <ProvenanceCard
                        source={source}
                        detailTo={`/sources/${source.id}`}
                        isLive={false}
                        className="h-full border-surface-800/80 bg-surface-900/40 hover:border-state-error/30 hover:bg-surface-900/60"
                      />
                    </motion.div>
                  ))
                ) : (
                  <EmptyState />
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </section>

        {/* Section 2: Contextual Data */}
        <section className="space-y-6">
          <div className="border-b border-surface-800/80 pb-3 flex items-center justify-between">
            <h2 className="text-xl font-semibold text-white flex items-center gap-2 font-sans">
              <Database className="h-5 w-5 text-primary-400" />
              Open Contextual Datasets
            </h2>
            <span className="text-xs font-mono text-surface-200 font-semibold tracking-wider uppercase">
              {openContextual.length} {openContextual.length === 1 ? "source" : "sources"}
            </span>
          </div>
          {isLoading ? (
            renderSkeletons()
          ) : (
            <motion.div
              layout
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              <AnimatePresence mode="popLayout">
                {openContextual.length > 0 ? (
                  openContextual.slice(0, 6).map((source) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={source.id}
                      className="block group"
                    >
                      <ProvenanceCard
                        source={source}
                        detailTo={`/sources/${source.id}`}
                        isLive={false}
                        className="h-full border-surface-800/80 bg-surface-900/40 hover:border-state-error/30 hover:bg-surface-900/60"
                      />
                    </motion.div>
                  ))
                ) : (
                  <EmptyState />
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </section>

        {/* Section 3: Imagery */}
        <section className="space-y-6">
          <div className="border-b border-surface-800/80 pb-3 flex items-center justify-between">
            <h2 className="text-xl font-semibold text-white flex items-center gap-2 font-sans">
              <Server className="h-5 w-5 text-state-warning" />
              Analytical Remote Sensing & Imagery
            </h2>
            <span className="text-xs font-mono text-surface-200 font-semibold tracking-wider uppercase">
              {analyticalImagery.length} {analyticalImagery.length === 1 ? "source" : "sources"}
            </span>
          </div>
          {isLoading ? (
            renderSkeletons()
          ) : (
            <motion.div
              layout
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              <AnimatePresence mode="popLayout">
                {analyticalImagery.length > 0 ? (
                  analyticalImagery.slice(0, 6).map((source) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={source.id}
                      className="block group"
                    >
                      <ProvenanceCard
                        source={source}
                        detailTo={`/sources/${source.id}`}
                        isLive={false}
                        className="h-full border-surface-800/80 bg-surface-900/40 hover:border-state-error/30 hover:bg-surface-900/60"
                      />
                    </motion.div>
                  ))
                ) : (
                  <EmptyState />
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </section>

        {/* Section 4: Commercial Registry */}
        <section className="space-y-6">
          <div className="border-b border-surface-800/80 pb-3 flex items-center justify-between">
            <h2 className="text-xl font-semibold text-surface-200 flex items-center gap-2 font-sans">
              <ShieldCheck className="h-5 w-5 text-surface-300" />
              Enterprise Registries & Market Layers
            </h2>
            <span className="text-xs font-mono text-surface-200 font-semibold tracking-wider uppercase">
              {pendingCommercial.length} {pendingCommercial.length === 1 ? "source" : "sources"}
            </span>
          </div>
          {isLoading ? (
            renderSkeletons()
          ) : (
            <motion.div
              layout
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              <AnimatePresence mode="popLayout">
                {pendingCommercial.length > 0 ? (
                  pendingCommercial.slice(0, 6).map((source) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={source.id}
                      className="block group"
                    >
                      <ProvenanceCard
                        source={source}
                        detailTo={`/sources/${source.id}`}
                        isLive={false}
                        className="h-full opacity-80 hover:opacity-100 grayscale hover:grayscale-0 transition-all duration-300 border-surface-800/80 bg-surface-900/40 hover:border-state-error/30"
                      />
                    </motion.div>
                  ))
                ) : (
                  <EmptyState />
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </section>
      </div>

      <OpenDataPortalExplorerModal
        isOpen={isOpenDataModalOpen}
        onClose={() => setIsOpenDataModalOpen(false)}
        onAddDatasetToMap={() => {
          setIsOpenDataModalOpen(false);
          navigate('/app/map');
        }}
        onOpenInSpreadsheet={() => {
          setIsOpenDataModalOpen(false);
          navigate('/app/map');
        }}
      />
    </div>
  );
};
