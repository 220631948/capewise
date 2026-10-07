# Decisions Log — CapeWise Autonomous Product Evolution

1. **Strategic Architecture — Integrated GIS & Deal Command Platform (Option A)**:
   - Deeply unify Map canvas, Cadastre attribute table, property valuation & scoring, and the Salesforce-style 10-stage deal pipeline.
   - Maintain seamless in-place transition: Search/Select -> Spatial Buffer -> Intersection -> Table -> Property Detail -> Deal Creation -> Stage Progression -> Export.

2. **Landing Page Spatial UI — Live Hybrid Keyless Canvas (Option A)**:
   - Real interactive/preview MapLibre canvas powered by keyless Esri World Imagery + Carto dark_all basemaps.
   - Live Turf geodesic buffer latency HUD and real Cape Town spatial footprints with verified attribution.

3. **Data Integrity & Governance — Evidence-Based Seam with Real CCT Open Data**:
   - Query real City of Cape Town / ArcGIS REST endpoints with transparent uncertainty, update dates, and POPIA data minimisation.
   - Graceful status HUD and fallback to clearly isolated fixtures when upstream municipal services are rate-limited or offline.

4. **Autonomy Routine**:
   - Solo orchestrator routine with full capability execution across code, build, lint, and browser E2E test gates.
