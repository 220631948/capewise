<!--
FILE: docs/MEMORY.md
PURPOSE: Durable project memory for agent continuity - concise summary of key facts.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Created as part of autonomous documentation consolidation.
-->

# CapeWise Project Memory

## Identity
- **Name**: CapeWise Urban Property Intelligence
- **Focus**: Cape Town and Western Cape, South Africa
- **Type**: Multi-tenant WebGIS property intelligence platform

## Current State (Verified)
- React 19 + Vite + TypeScript frontend
- Express 5 backend on Azure App Service
- Firebase Hosting for SPA
- Firestore + PostgreSQL/Drizzle data layer
- MapLibre GL + Google Maps integration
- Extensive QA documentation in `docs/qa/`
- Active development on feature branches

## Key Constraints
- EPSG:4326 coordinate system for GIS data
- Tenant isolation is non-negotiable
- No secrets in code/VITE_ prefixed env vars
- File headers required on source files
- Follow AGENTS.md governance strictly

## Active Areas
- Property intelligence and parcel data
- Planning/PermitWise workflows
- Commercial features and entitlements
- Authentication/RBAC
- GIS/spatial analysis

## Documentation Navigation
Load in order: `AGENTS.md` → `docs/INDEX.md` → `docs/MEMORY.md` → `docs/ARCHITECTURE.md` → `docs/TASKS.md`
