# Decisions — CapeWise Multi-Agent QA & Remediation Campaign
- Decision 1: Overlay Docking Architecture — Auto-minimize secondary floating HUDs into compact edge pills/indicators and restore them upon drawer closure, preserving spatial context while keeping ≥75% map canvas visible.
- Decision 2: Unified Omni-Search — Global Cmd/Ctrl + K modal command palette with quick mode tabs (Address Geocoding, Erf/Cadastre, AI Spatial Agent, Layers) and streamlined header trigger.
- Decision 3: Cadastre Projections & Esri JSON Normalization — Automatic normalization via @terraformer/arcgis and Proj4 converting South African Lo19/Lo27 (EPSG:2048/2052) and Esri PJSON to standard WGS84 (EPSG:4326) GeoJSON, enforcing zero (0,0) null-island coordinates.
- Decision 4: SAPS Crime Data Sanitization — Spatial join: aggregate crime incidents by SAPS Police Station Precinct polygon centroids with categorical risk scoring (High/Mod/Low badges) and filter out corrupted (0,0) records.
- Decision 5: Multi-Agent Scale — Deploy full cross-functional multi-agent engineering team (Sentinel, Orchestrator, Explorers, Workers, Critic, Challenger, Auditor) running parallel milestone workstreams with strict verification.
- Decision 6: Integrity Mode — Set to `development` with objective programmatic verification.
