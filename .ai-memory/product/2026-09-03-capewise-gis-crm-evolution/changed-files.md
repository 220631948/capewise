# Changed Files Log — CapeWise GIS + CRM Evolution

1. `src/hooks/useDeals.ts`:
   - Added robust `sessionStorage` fallback (`capewise_session_deals`) for unauthenticated / guest analyst mode and offline continuity.
   - Preserves deal records across map, table, and CRM pipeline transitions.
   - Updated file header documentation per `AGENTS.md` §10.

2. `src/components/map/ContextualSpatialActionBar.tsx`:
   - Imported and wired `useDeals().createDeal`.
   - Updated deal stage from legacy `'prospect'` to canonical `'lead'` stage.
   - Updated file header documentation per `AGENTS.md` §10.

3. `src/components/map/CadastreDataTableModal.tsx`:
   - Added `dealInitialData` memoization supporting both single-parcel deals and multi-parcel assembly deals (`Assembly: N Parcels in Suburb`).
   - Updated "+ Create Deal" action button to dynamically show parcel count for multi-selections.
   - Connected `dealInitialData` to `AddDealDialog`.
   - Updated file header documentation per `AGENTS.md` §10.
