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
- `server.ts` - Express backend server
- `functions/` - Firebase Functions (separate package)
- `src/agent-core/` - Agent framework (pure TypeScript)
- `scripts/` - Utility scripts and tests

## Key Architectural Patterns
- **SPA with API backend**: Vite dev server with Express middleware; production split hosting
- **Lazy loading**: Route-level code splitting
- **Context providers**: Centralized state management (Auth, Workspace, Theme, etc.)
- **Multi-tenant**: Tenant isolation enforced at data and API levels
- **Evidence-based**: Provenance tracking for all data sources

## Deployment Architecture
- Frontend: Firebase Hosting (static SPA)
- API: Azure App Service (`capewise-fd-dev-api.azurewebsites.net`)
- Functions: Firebase Functions
- Storage: Azure Blob Storage (production)
- Database: Firestore + PostgreSQL

See [docs/architecture/](architecture/) for detailed architecture documentation.
