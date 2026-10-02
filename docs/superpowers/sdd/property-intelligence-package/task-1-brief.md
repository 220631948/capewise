# Task 1 Brief — Data Confidence Type System + Heritage Fabrication Removal

## TASK
Introduce a 4-tier `DataConfidenceTier` enum and `ConfidenceBadge` component. Apply
confidence tiers across the drawer overlay strip. Remove the fabricated heritage overlay.

## PURPOSE
Replace the binary LIVE/DEMO label system with a 4-tier confidence classification
that accurately represents data provenance: VERIFIED (live API/cadastre), COMPUTED
(CapeWise algorithm output), ESTIMATED (AI-generated), UNAVAILABLE (no data source).

## USER VALUE
Users can trust every data field because each carries an honest, color-coded
provenance badge. Fabricated data that could mislead property decisions is removed.

## SCOPE
1. Create `src/types/confidence.ts` with:
   - `DataConfidenceTier` enum: `VERIFIED | COMPUTED | ESTIMATED | UNAVAILABLE`
   - `DataFieldProvenance` interface: `{ tier, source, refreshedAt?, note? }`
2. Create `src/components/ui/ConfidenceBadge.tsx`:
   - Renders the 4-tier badge (green/blue/amber/gray) with tooltip showing source name
   - Props: `{ tier, source?, size? }`, accessible (role="status", aria-label)
3. In `RightDetailDrawer.tsx` overview tab overlay strip (~lines 900-960):
   - Replace the binary `provenance: 'live' | 'demo'` with `DataConfidenceTier`
   - Zoning from CCT layer → VERIFIED; zoning from deterministic → COMPUTED
   - Land-use from `LU_PRTY_USE_DESC` → VERIFIED; else → ESTIMATED
   - Remove the fabricated heritage overlay hash (line ~905 charCodeAt formula)
   - Replace heritage with: `{ label: 'Heritage overlay', value: 'Data unavailable', tier: UNAVAILABLE }`
   - Replace inline badge styling with `<ConfidenceBadge />`
4. Update `src/types/domain.ts`:
   - Add `confidenceTier?: DataConfidenceTier` to `ParcelRecordProvenance`

## OUT OF SCOPE
- Applying confidence badges to OTHER tabs (market, env, etc.) — that's future work
- Modifying the provenance tab content beyond overlay strip
- Any backend changes

## FILES / MODULES
- CREATE: `src/types/confidence.ts`
- CREATE: `src/components/ui/ConfidenceBadge.tsx`
- MODIFY: `src/components/map/RightDetailDrawer.tsx` (overlay strip section only)
- MODIFY: `src/types/domain.ts` (add optional field to ParcelRecordProvenance)

## INTERFACES
- `DataConfidenceTier` enum consumed by ConfidenceBadge and RightDetailDrawer
- `DataFieldProvenance` interface for structured provenance metadata
- `ConfidenceBadge` component with `{ tier, source?, size? }` props

## DEPENDENCIES
- lucide-react (existing) for badge icons
- Tailwind design tokens: `surface-*`, green/blue/amber/gray status colors

## ACCEPTANCE CRITERIA
1. `DataConfidenceTier` enum exports VERIFIED, COMPUTED, ESTIMATED, UNAVAILABLE
2. `ConfidenceBadge` renders correct color for each tier
3. Overlay strip uses ConfidenceBadge instead of inline `provenance` styling
4. Heritage overlay fabrication is removed; shows UNAVAILABLE badge
5. `npx tsc --noEmit` passes
6. `npx eslint --quiet "src/"` passes
7. No raw hex colors or `alert()` calls introduced

## TEST REQUIREMENTS
- Visual inspection of badge rendering (no automated test suite for this)
- TypeScript compilation verifies type correctness

## SECURITY REQUIREMENTS
- No PII exposure, no API key changes

## GIS REQUIREMENTS
- No coordinate changes; no geometry modification

## ACCESSIBILITY REQUIREMENTS
- Badge has `role="status"` and descriptive `aria-label`
- Tooltip trigger is keyboard-accessible
- Color is not the only indicator (text label present alongside color)

## PERFORMANCE REQUIREMENTS
- No new network requests
- No new state subscriptions or timers

## EVIDENCE REQUIREMENTS
- `npx tsc --noEmit` exit 0
- `npx eslint --quiet "src/"` exit 0

## STOP CONDITIONS
- Do not modify tabs other than overview
- Do not touch any service files
- Do not modify map rendering or lifecycle
