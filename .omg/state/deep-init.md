Deep Init Record
================

Ran: deep-init skill
Date: 2026-08-19
Project: CapeWise Urban Property Intelligence (firebase-project)

Purpose:
  Scanned repository structure, entry points, build/test commands, and key config files to produce a project map, guardrails summary, and recommended next commands.

Key Findings:
  - Entry points: npm run dev (tsx server.ts), npm run build (vite + esbuild), npm run start (node dist), npm run lint (eslint + tsc), npm run seed (tsx scripts/seed.ts)
  - Architecture: React 19 + Tailwind v4 frontend + Express (server.ts) backend proxy + Firestore + Cloud SQL PostgreSQL
  - Spatial invariants: EPSG:4326 ([lng, lat]) for all data/DB/API; EPSG:3857 for MapLibre viewport only
  - AI: Gemini API proxy via server (/api/gemini, /api/spatial-analyze, /api/gisAgent)
  - Role model: super_admin / tenant_admin / standard_user with tenantId scoping

Dependencies (critical):
  - server.ts: express, firebase-admin, @google/genai, @google-cloud/bigquery, algoliasearch, geojson-vt, vt-pbf, supercluster
  - Frontend: react, react-dom, maplibre-gl, @vis.gl/react-google-maps, @deck.gl/*, @radix-ui/*, tailwindcss
  - DB: drizzle-orm, pg, firebase-admin, geojson-vt
  - Spatial types: src/types/spatial.ts — single source of truth; no duplicated types

High-risk zones:
  - server.ts (~3800 lines): Express proxy, rate limiters (mapsLimiter, impersonateLimiter), Gemini proxy, Google Maps proxies, auth/impersonation logic
  - EPSG coordinate flipping — [lng, lat] must be preserved; any inversion breaks Turf.js, Firestore storage, and API contracts
  - Role-based Firestore writes — super_admin can bypass tenantId scoping; security rules enforce request.resource.data.role == resource.data.role
  - Gemini API key exposure — server-only process.env.GEMINI_API_KEY; never client-side

Known constraints (from AGENTS.md & CLAUDE.md):
  - Zero unused imports — run `npm run lint` before builds
  - Mandatory FILE: documentation headers on every source file edit/create
  - No raw native alerts — use tailwind-styled toast triggers
  - Debounce viewport state updates by >= 2000ms before pushing to Firestore
  - All coordinates [lng, lat] must satisfy: lng in [-180, 180], lat in [-90, 90]; reject [0,0] null-island guardrail
  - Design tokens: primary-*, surface-*, state-* only; no raw hex/slate/zinc/white/black for surfaces/borders
  - Shared spatial types in src/types/spatial.ts — do not duplicate in component declarations

Validation commands:
  - npm run lint            # eslint src/ && tsc --noEmit (zero unused imports enforced)
  - npx tsc --noEmit        # type-check only
  - npm run build           # vite build + esbuild server.ts -> dist/server.cjs
  - npm run clean           # rm -rf dist
  - npm run seed            # tsx scripts/seed.ts (requires FIREBASE_SERVICE_ACCOUNT_KEY)
  - npx tsx server.ts       # start dev server (same as npm run dev)

Recommended next command:
  npm run lint              # verify zero unused imports and type correctness before any change
