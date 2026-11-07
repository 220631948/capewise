<!--
FILE: docs/archive/historical-audits/learning.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Engineering Learnings — Property Intelligence Evolution

## 1. Data Integrity & Trust Archetype

### The Danger of Fallback Fiction
In early iterations of CapeWise, missing data was occasionally filled with synthetic "plausible" values (e.g. `data.officialValue || 2500000`, pseudo-random heritage hashes via `id.charCodeAt(0) % 3 === 0`, polar-coordinate candidate parcels). 
While useful for early UI mockups, fallback fiction in property intelligence creates extreme legal and commercial risk for property investors.
**Rule established:** Honest absence (`DataConfidenceTier.UNAVAILABLE`) is vastly superior to convincing fiction. When data is missing, state it clearly and omit speculative charts.

### 4-Tier Provenance Taxonomy
Standardizing on 4 explicit tiers removed ambiguity across the client:
1. `VERIFIED`: Live, unmutated statutory record from an authoritative source (ArcGIS FeatureServer, Deeds Office, CCT Open Data).
2. `COMPUTED`: Algorithmic derivation where the inputs are verified (e.g. `coctFY2025()` municipal rates derived from known base zone + taxable valuation).
3. `ESTIMATED`: Statistical modeling, heuristic approximations, or AI inference (e.g. Google Places geocoding, AVM predictions).
4. `UNAVAILABLE`: Data stream or statutory register is not yet integrated.

---

## 2. Performance & Component Lifecycle

### Lazy Subtree Mounting
Large property detail panels (such as `RightDetailDrawer` and `DrawControl`) import heavy dependency subtrees (Recharts, pdf-lib, mapbox-gl-draw) totaling over 800KB.
By using latched state (`drawerMounted`, `drawToolsActivated`), the components mount on demand upon the first user interaction, allowing the initial MapPage route to paint in under 1 second without downloading unnecessary visualizer chunks.

### Offline Cadastre Index Scalability
Cape Town's 700k+ cadastre parcel index can be cached locally via browser IndexedDB with an in-memory Map fallback.
Spatial queries across this local index must always enforce Turf geodesic distance calculations in EPSG:4326 `[longitude, latitude]` with strict Null-Island (`[0, 0]`) guardrails.

---

## 3. Subagent-Driven Development (SDD) Discipline

- **Single Implementer per Worktree**: Strict turn-based delegation with allowlisted files per task prevented merge conflicts and worktree thrashing.
- **Immediate Gate Verification**: Running `npx tsc --noEmit` and targeted test suites after every task commit ensured regressions were caught immediately within a 5-round fix window.
- **Living SDD Ledger**: Maintaining `.superpowers/sdd/<plan>/progress.md` provided continuous continuity across session resets.
