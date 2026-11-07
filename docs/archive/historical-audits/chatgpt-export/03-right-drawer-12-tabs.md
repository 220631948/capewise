<!--
FILE: docs/archive/historical-audits/chatgpt-export/03-right-drawer-12-tabs.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 03 — RightDetailDrawer 12 Tabs (Feature-Dev Focus)

> Source 3/5 — DETAILED drawer reference. Component src/components/map/RightDetailDrawer.tsx (lazy in MapPage, Suspense). Guest-accessible /app/map (no RequireAuth). Verification hooks: localStorage.capewise_cached_claims, capwise_browse_mode, #impersonation-notification-bar. Branch fix/app-map-zero-fiction-audit touches RightDetailDrawer.tsx + OmniSearchPalette + useErfSearch + cctOpenDataClient.

## Props + shell

Props: selectedErf:ErfRecord|null, drawerOpen, rightDrawerTab:RightDetailDrawerTab, setRightDrawerTab, handleToggleLayer(layerId), assembledParcels + add/remove/clear, is3dEnvelopeActive + handleToggle3dEnvelope(active, BulkScenario), activeMassingMode estimated|dms2015, planning overlay GeoJSONs + loading/error, injected layers. Layout: WorkspacePanelLayout right dock (ImperativePanelHandle layoutDetailDrawerRef + resetWorkspaceLayout), dynamic right-dock offsets for floating widgets when open, ViewportStatusBar padding, keyboard-operable resizer (separator role + arrows), Escape dismisses, 44px dismissals + focus-visible rings, micro-labels >=11px.

Data in: ErfRecord {id, erfNumber|PRTY_NMBR, geometry EPSG:4326, areaSqm|SHAPE.STArea(), zoning|SR1, lastValuation|landValue, allotmentArea/suburb, municipality, properties{}} + live getLiveErfRecord(SL_LAND_PRCL_KEY join) + planning isochrones/floodlines/hotspots (bounded per-parcel/suburb, never city GeoJSON) + OSM/CoCT evidence. Out: tab switches, layer activations, assembly writes, 3D envelope GeoJSON, AI queries, Firestore drawings/annotations/bookmarks/saved-maps, toasts (never alert()).

## 12 tabs elaborate

1. overview: Registry + statutory snapshot. Shows ERF (PRTY_NMBR), SG26_CODE, SL_LAND_PRCL_KEY, ADR_NO/ADR_NO_SFX/STR_NAME/LU_STR_NAME_TYPE/OFC_SBRB_NAME/ALT_NAME/WARD_NAME/LU_LGL_STS_DSCR/SUB_CNCL_NMBR/Shape__Area/Length, address/suburb/municipality, areaSqm, zoning. Valuation via coctFY2025() ONLY (R1.45M -> taxable 1.15M -> ~R604/mo, doc R513/mo w/rebate + R978 total). Confidence badge. CTA Ask CapeWise AI -> pendingGisAgentQuery + UnifiedIntelligenceRail. Handle empty (Insufficient data, never guess) + error toast+retry.

2. massing3d: 3D DMS envelope. ZoningEnvelopeMassingService.createZoningEnvelopeFeature({id,erfNumber,areaSqm,zoning,geometry,envelopeMode}) -> fill-extrusion #0e98d9 op0.45 edge #0284c7. Modes estimated|dms2015 (default dms2015). Camera get3DMassingCameraConfig 45deg pitch / get2DOverview 0deg reset on overview/env/close + map:massing-mode 55deg/25deg bearing easeTo. Single-parcel primary, multi assembly via mergeParcelGeometries. Sync with SpatialActionHUD + UnifiedMapContainer.

3. planning: Entitlements + overlays. SR1: 10.0m height, 1.0 floor, 50% coverage, §21 2nd dwelling. Deep-link activateLayers+targetCoordinates from Planning Studio (isochrones/floodlines/C3 hotspots/zoning). handleToggleLayer cross-link (Floodline/Env advisories wired Swarm P0-B 2026-09-29). Bounded loading per-parcel/suburb + toast+retry. Advisory-only wording (never Approved/Compliant/Safe).

4. assembly: Site assembly + bulk. AssembledParcel {id,erfNumber,suburb,municipality,areaSqm,currentZoning,currentValuationZar,geometry feature} + BulkScenario {zoningCode,...}. Actions addCurrentFeature (dedupe, turf.area fallback 500, open drawer) / remove / clear (resets 3D). Merged envelope via mergeParcelGeometries -> createZoningEnvelopeFeature id assembled-site. Links SiteAssemblyStudio + tableMapSync.

5. market: CMA + chat. ComparablePropertySale + CmaFilterOptions/Candidate/AnalysisResult (src/types/spatial.ts). Median ZAR/sqm x area OR roll fallback. MarketChatPanel major overlay (MajorOverlayId market-chat via useOverlayRegistry -> forceMinimize DrawToolbar/Legend). AIComparisonSummary + LiveCompareColumn + PropertyComparisonModal. Estimates labeled AI-generated insight.

6. provenance: Trust + layers. LayerAttributionBar ActiveInjectedLayer {id,title,color #0e98d9 default,geometryType,data:FeatureCollection,provenance live_external_layer,attribution CoCT ODP,license,opacity 0.35,visible}. Add via handleAddDatasetToMap (fitBounds maxZoom16) / remove / opacity. OSM attribution © OpenStreetMap contributors (ODbL) Tier-1. Dynamic opacity + removal triggers + EarthEngineStatusBanner.

7. env: Environmental intelligence. EnvironmentalContext + ElevationPanel/SolarPotentialPanel + ClimateResilience/FifteenMinuteCity/ServiceHotspot services + EnvironmentalLegend/SummaryCard. handleToggleLayer deep links. Bounded suburb scope. Zero-occlusion docked auto-collapse during draw.

8. notes: Curation. useAnnotations/useDrawings(activeProject.id) Firestore (drawings/annotations/bookmarks). AnnotationCard/Editor + DrawingStyleEditor (rose-600 stroke #e11d48 / rose-400 fill #fb7185 op0.1 DEFAULT_STYLE) + imageUrl centroid markers (turf.centroid). Table checkbox -> workspace tableMapSync -> map highlight. SaveMapDialog enriched viewport (saveViewPayload).

9. compare: Comparison tray. CompareContext compareItems + CompareTray + PropertyComparisonModal + AIComparisonSummary. Cross-map highlight via replaceWithMany/clear. No mock data in prod seam.

10. amenities: Places + OSINT. GoogleNearbyPlaces/PlacesAutocomplete + useGooglePlaces + GlobalSearchBar + NearbyPlacesCard radii {800,1500,3000}m + 30d tenant cache. OsintDrawer/VerificationModal via useOSINTVerification (tool.egress must match /api/proxy allowedDomains). PlaceChip + QuotaMonitor + ConnectionDashboard. 500m catchment buffer integration (queryNearbyFeatures).

11. comparables: Scored comps + appeal. ComparableSalesFinder/Panel + RatesScorecard/RatesServicesScorecard + ValuationTrendMiniChart/ValuationTrendChart + PriceForecastChart/ForecastPanel + RentalEstimatePanel + MarketSegmentsPanel + TransactionAnomalyPanel + PropertyRiskPanel + FutureValuationMLPanel. ValuationAppealStudioDrawer (capewise:open-valuation-appeal) + SuburbScanLayer anomaly clusters -> MPRA Sec49. Evidence tiers cited.

12. chronology: Timeline + audit. TransactionTimeline + historyService + TransactionAnomalyPanel + OwnershipChangeAlert + AuditTrail/SuperAdminAuditDashboard + AuditService. Shows valuation/zoning/ownership changes + impersonation logs (super_admin). Links Diagnostics Lab /app/verification.

## Feature recipe (add/extend tab)

1. Extend RightDetailDrawerTab union + lazy import panel (code-split). 2. Add event capewise:open-* if external trigger + exclusive-expand yield if transient. 3. Wire handleToggleLayer if layer-backed. 4. Use surface-*/primary-*/state-* shades 50-950 only + 44px + focus-ring + toasts. 5. EPSG:4326 [lon,lat] assertValidLngLat + Null-Island throw. 6. Valuation via coctFY2025() never hardcode. 7. Update FILE header PURPOSE/KEY ELEMENTS/DEPENDENCIES/DATA FLOW/CHANGE NOTES/AI NOTES truthfully + git diff -- header-only check + first-12-lines read. 8. eslint --quiet src/ + tsc --noEmit + test:security if auth + branch feat/* + rebase.
