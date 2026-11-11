<!--
FILE: docs/ARCHITECTURE.md
PURPOSE: Canonical system architecture - high level overview with references to detailed docs.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Created as part of autonomous documentation consolidation.
-->

# CapeWise Architecture

## High-Level Overview
CapeWise is a full-stack TypeScript application with React frontend, Express backend, and cloud services.

## Technology Stack
- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS v4, MapLibre GL JS, Google Maps API
- **Backend**: Express 5 (Node.js), TypeScript, tsx
- **Database**: Firestore, PostgreSQL with Drizzle ORM
- **Infrastructure**: Firebase Hosting, Azure App Service (API), Azure Blob Storage
- **Build**: Vite (frontend), esbuild (server bundle)

## Application Structure
- `src/` - React frontend application
- `server.ts` - Express backend server (~9,025 lines, route registrations inline)
- `src/server/routes/` - Extracted route handler modules (health, cadastre-health, places, ndvi, context, geocode, import)
- `functions/` - Firebase Functions (separate package)
- `src/agent-core/` - Agent framework (pure TypeScript)
- `scripts/` - Utility scripts and tests

## Key Architectural Patterns
- **SPA with API backend**: Vite dev server with Express middleware; production split hosting
- **Lazy loading**: Route-level code splitting
- **Context providers**: Centralized state management (Auth, Workspace, Theme, etc.)
- **Multi-tenant**: Tenant isolation enforced at data and API levels
- **Evidence-based**: Provenance tracking for all data sources
- **Route modularization**: Express route families extracted from `server.ts` into injectable handler factories under `src/server/routes/`, registered inline at original positions to preserve middleware order, `requireAuth()` guards, and rate limiters

## Backend Route Inventory

| Route Family | Module | Registration | Auth |
|--------------|--------|--------------|------|
| Health | `src/server/routes/healthRoute.ts` | `server.ts:1085` | Public |
| Cadastre tiles health | `src/server/routes/cadastreTilesHealthRoute.ts` | `server.ts:6785` | Public + limiter |
| Places | `src/server/routes/placesRoutes.ts` | `server.ts` | Public |
| NDVI raster | `src/server/routes/ndviRoutes.ts` | `server.ts` | Public |
| Context | `src/server/routes/contextRoutes.ts` | `server.ts` | Public |
| Geocoding | `src/server/routes/geocodeRoutes.ts` | `server.ts:2246` | requireAuth() + limiter |
| Import | `src/server/routes/importRoutes.ts` | `server.ts:2255` | requireAuth() + limiter |
| Earth Engine | inline in `server.ts` | `server.ts:5068` | Public |
| Property notes | inline in `server.ts` | `server.ts:5521` | requireAuth() |
| Field observations | inline in `server.ts` | `server.ts:5603` | requireAuth() |

> **Note:** `server.ts` line numbers are current as of the last extraction slice but may shift with future edits. Route paths and method contracts are stable.

## Deployment Architecture
- Frontend: Firebase Hosting (static SPA)
- API: Azure App Service (`capewise-fd-dev-api.azurewebsites.net`)
- Functions: Firebase Functions
- Storage: Azure Blob Storage (production)
- Database: Firestore + PostgreSQL

See [docs/architecture/](architecture/) for detailed architecture documentation.
