diff --git a/scripts/test-udz-tax.ts b/scripts/test-udz-tax.ts
index 1a3daad..2b0223b 100644
--- a/scripts/test-udz-tax.ts
+++ b/scripts/test-udz-tax.ts
@@ -19,7 +19,7 @@
  *     npx tsx scripts/test-udz-tax.ts
  *
  * KEY ELEMENTS:
- *   - 6 test suites covering spatial, financial, statutory, GIS, and agent contracts
+ *   - 7 test suites covering spatial, financial, statutory, GIS, provenance, and agent contracts
  *
  * DEPENDENCIES:
  *   - ../src/services/tax/UdzTaxService
@@ -32,6 +32,9 @@
  *
  * CHANGE NOTES:
  *   - 2026-09-14: Created and expanded for Antigravity Boost Product Evolution.
+ *   - 2026-09-14 (UDZ Task 2): Appended section 7 — every zone carries
+ *     boundaryQuality 'indicative-approximate' + non-empty provenanceNote;
+ *     checkEligibility propagates both fields on inside + outside paths.
  *
  * AI AGENT NOTES:
  *   - EPSG:4326 [longitude, latitude] coordinate convention enforced.
@@ -291,3 +294,16 @@ runToolAsync().then(() => {
   console.error('Fatal error in async tool test:', err);
   process.exit(1);
 });
+
+// 7. UDZ Boundary Provenance & Indicative Labeling (append-only, UDZ Task 2)
+console.log('\n--- 7. UDZ Boundary Provenance & Indicative Labeling ---');
+const allUdzZones = UdzTaxService.getAllBoundaries();
+assert(allUdzZones.length === 3, 'All 3 UDZ zones expose provenance metadata');
+for (const zone of allUdzZones) {
+  assert(zone.boundaryQuality === 'indicative-approximate', `Zone ${zone.id} carries boundaryQuality 'indicative-approximate'`);
+  assert(typeof zone.provenanceNote === 'string' && zone.provenanceNote.length > 0, `Zone ${zone.id} carries a non-empty provenance note`);
+}
+assert(cbdResult.boundaryQuality === 'indicative-approximate', 'Eligible checkEligibility result propagates boundaryQuality');
+assert(typeof cbdResult.provenanceNote === 'string' && cbdResult.provenanceNote.length > 0, 'Eligible checkEligibility result propagates provenanceNote');
+assert(retreatResult.boundaryQuality === 'indicative-approximate', 'Outside checkEligibility result propagates boundaryQuality');
+assert(typeof retreatResult.provenanceNote === 'string' && retreatResult.provenanceNote.length > 0, 'Outside checkEligibility result propagates provenanceNote');
diff --git a/server.ts b/server.ts
index 74671ae..d3b248a 100644
--- a/server.ts
+++ b/server.ts
@@ -114,9 +114,11 @@ if (typeof __filename !== 'undefined' && String(__filename).endsWith('.cjs')) {
  *     and GET /api/places/details/:placeId with auth/tenant context, radius allowlist
  *     {800, 1500, 3000}, budget limiter (<=9 requests), tenant-scoped 30-day cache,
  *     and header/env fixture mode. Purged legacy mock fallback in /api/maps/placesNearby.
- *   - 2026-09-14 (UDZ Tax Evolution): Mounted /api/layers/udz returning authoritative
- *     CoCT Urban Development Zone GeoJSON, fallback in vector layer resolution for
- *     cct-udz-boundary, and added geminiLimiter rate limiting on /api/gemini.
+  *   - 2026-09-14 (UDZ Tax Evolution): Mounted /api/layers/udz returning indicative
+  *     CoCT Urban Development Zone GeoJSON, fallback in vector layer resolution for
+  *     cct-udz-boundary, and added geminiLimiter rate limiting on /api/gemini.
+  *   - 2026-09-14 (UDZ Task 2): Relabeled UDZ boundary copy as indicative-approximate
+  *     with provenance (no authoritative/verified polygon claims); fixed trailing whitespace.
  *
  * AI AGENT NOTES:
  *   - Never expose GEMINI_API_KEY to client viewports
@@ -204,7 +206,7 @@ const geminiLimiter = rateLimit({
   windowMs: 15 * 60 * 1000, // 15 minutes
   max: 60, // limit each IP to 60 requests per windowMs to protect quota (TD-1)
   message: { error: "Too many Gemini AI requests, please try again later.", isQuotaExceeded: true },
-  validate: { 
+  validate: {
     trustProxy: false,
     forwardedHeader: false
   }
@@ -4033,7 +4035,7 @@ Your answers MUST adhere to the following rules:
     }
   });
 
-  // Authoritative CoCT UDZ GeoJSON layer endpoint
+  // Indicative CoCT UDZ GeoJSON layer endpoint (approximate polygons — verify against gazetted demarcation)
   app.get('/api/layers/udz', (_req, res) => {
     res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
     return res.json(COCT_UDZ_GEOJSON);
diff --git a/src/components/tax/UdzTaxSimulatorStudio.tsx b/src/components/tax/UdzTaxSimulatorStudio.tsx
index 2df93c4..e0720b1 100644
--- a/src/components/tax/UdzTaxSimulatorStudio.tsx
+++ b/src/components/tax/UdzTaxSimulatorStudio.tsx
@@ -41,6 +41,9 @@
  *     surface-50/surface-100 tokens; replaced hardcoded text-white with text-surface-50;
  *     added Section 13quad(3) developer deemed cost toggles; added s13quad(1) land cost
  *     exclusion warning; added parcel valuation sync preset; added accessible ARIA labels.
+ *   - 2026-09-14 (UDZ Task 2): Added "Indicative boundaries — approximate" text badge
+ *     + verify-against-official-cadastre/gazette notice on the eligibility card
+ *     (real text, not color-only); surfaces boundaryQuality/provenanceNote trust cues.
  *
  * AI AGENT NOTES:
  *   - Complies with WCAG 2.2 AA and Tailwind v4 surface-* tokens.
@@ -238,6 +241,14 @@ export const UdzTaxSimulatorStudio: React.FC<UdzTaxSimulatorStudioProps> = ({
                   ? 'This property is located inside the promulgated CoCT Urban Development Zone. Qualifying capital expenditure qualifies for accelerated tax write-offs.'
                   : 'Section 13quad tax allowances apply strictly within gazetted UDZ nodes. Developments at this location do not qualify under standard SARS rules.'}
               </p>
+              <div className="mt-2 flex flex-wrap items-center gap-2">
+                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-surface-200 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border border-surface-300 dark:border-surface-700">
+                  Indicative boundaries — approximate
+                </span>
+              </div>
+              <p className="text-[11px] text-surface-500 mt-1 leading-relaxed">
+                Zone polygons are indicative approximations for advisory simulation only — verify against the official cadastre and gazetted demarcation before relying.
+              </p>
               {eligibility.isEligible && (
                 <button
                   type="button"
diff --git a/src/data/coctUdzBoundaries.ts b/src/data/coctUdzBoundaries.ts
index c0e6a65..f5c16e6 100644
--- a/src/data/coctUdzBoundaries.ts
+++ b/src/data/coctUdzBoundaries.ts
@@ -2,13 +2,16 @@
  * ============================================================
  * FILE: src/data/coctUdzBoundaries.ts
  * PURPOSE:
- *   Authoritative spatial demarcations and regulatory metadata for the
+ *   Indicative spatial approximations and regulatory metadata for the
  *   City of Cape Town Urban Development Zones (UDZs) promulgated under
  *   Section 13quad of the Income Tax Act No. 58 of 1962 and gazetted by
- *   National Treasury.
+ *   National Treasury. The polygons below are hand-drawn approximations for
+ *   advisory simulation only — NOT the statutory demarcations. Verify any
+ *   eligibility claim against the official sources (SARS UDZ page and the
+ *   Government Gazette notice in metadata) before relying on it.
  *
  * RESPONSIBILITIES:
- *   - Provide GeoJSON MultiPolygon/Polygon boundary coordinates (EPSG:4326)
+ *   - Provide indicative GeoJSON MultiPolygon/Polygon boundary approximations (EPSG:4326)
  *   - Define metadata for 3 primary Cape Town UDZ renewal nodes:
  *       1. Cape Town Inner City & Foreshore (CBD, East City, District Six edge)
  *       2. Woodstock & Salt River Creative Corridor
@@ -29,18 +32,22 @@
  *
  * DATA FLOW:
  *   Input:
- *     None (static statutory spatial dataset)
+ *     None (static indicative spatial dataset)
  *   Output:
- *     Authoritative UDZ geometry polygons and metadata
+ *     Indicative UDZ geometry approximations and metadata
  *
  * CHANGE NOTES:
  *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
  *   - 2026-09-14 (Review Hardening): Added Section 13quad(1) land cost exclusion
  *     statutory requirement and Section 13quad(3) developer deemed cost percentages (55% / 30%).
+ *   - 2026-09-14 (UDZ Task 2): Relabeled dataset as indicative approximations
+ *     (boundaryQuality + provenanceNote per zone); removed authoritative/verified
+ *     claims — verify against Gazette No. 26860 + SARS UDZ page.
  *
  * AI AGENT NOTES:
  *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
- *   - Verified against CoCT Open Data Portal & National Treasury Gazetted notices.
+ *   - Polygons are hand-drawn approximations, NOT verified against the CoCT Open
+ *     Data Portal or the gazetted demarcation — treat eligibility as indicative.
  * ============================================================
  */
 
@@ -52,6 +59,8 @@ export const COCT_UDZ_BOUNDARIES: UdzZoneBoundary[] = [
     name: 'Cape Town Inner City & Foreshore UDZ',
     subcouncils: ['Subcouncil 16 (Central)'],
     description: 'Encompasses the Cape Town CBD, Foreshore, East City, and lower Gardens/District Six urban regeneration zone.',
+    boundaryQuality: 'indicative-approximate',
+    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
     geometry: {
       type: 'Polygon',
       coordinates: [[
@@ -71,6 +80,8 @@ export const COCT_UDZ_BOUNDARIES: UdzZoneBoundary[] = [
     name: 'Woodstock & Salt River Corridor UDZ',
     subcouncils: ['Subcouncil 16 (Central)'],
     description: 'Historic industrial-to-mixed-use regeneration corridor along Victoria Rd and Albert Rd through Woodstock and Salt River.',
+    boundaryQuality: 'indicative-approximate',
+    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
     geometry: {
       type: 'Polygon',
       coordinates: [[
@@ -88,6 +99,8 @@ export const COCT_UDZ_BOUNDARIES: UdzZoneBoundary[] = [
     name: 'Voortrekker Road Corridor & Bellville CBD UDZ',
     subcouncils: ['Subcouncil 6 (Bellville)', 'Subcouncil 4 (Parow)'],
     description: 'Primary transit-oriented urban regeneration corridor stretching from Maitland through Parow to Bellville Central Business District.',
+    boundaryQuality: 'indicative-approximate',
+    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
     geometry: {
       type: 'Polygon',
       coordinates: [[
diff --git a/src/registry/mapLayerRegistry.ts b/src/registry/mapLayerRegistry.ts
index e01af90..de5b565 100644
--- a/src/registry/mapLayerRegistry.ts
+++ b/src/registry/mapLayerRegistry.ts
@@ -88,6 +88,8 @@
  *   - 2026-09-13 (⚡ Bolt): Optimized layer lookups (resolveCanonicalId, getLayer, getLayersByCategory)
  *     from O(N) array iteration to O(1) static Map indexing (MAP_LAYER_BY_ID & MAP_LAYERS_BY_CATEGORY).
  *   - 2026-09-14: Registered cct-udz-boundary (CoCT Urban Development Zones) for SARS Section 13quad accelerated tax depreciation under zoning category.
+ *   - 2026-09-14 (UDZ Task 2): Relabeled cct-udz-boundary description as indicative/
+ *     approximate (no statutory demarcation precision claim); incentive meaning kept.
  *
  * AI AGENT NOTES:
  *   - Add new layers here only; do not edit useVectorLayer or
@@ -371,7 +373,7 @@ export const MAP_LAYER_REGISTRY: CanonicalLayerDefinition[] = [
       ],
       description: 'Promulgated SARS Section 13quad Urban Development Zones for accelerated depreciation'
     },
-    description: 'Statutory CoCT Urban Development Zone demarcations qualifying for accelerated tax depreciation under SARS Section 13quad.',
+    description: 'Indicative CoCT Urban Development Zone areas for SARS Section 13quad accelerated depreciation modelling — approximate boundaries, verify against the gazetted demarcation before relying.',
     sourceId: 'cct-udz-boundary',
     metadata: { statute: 'Income Tax Act Section 13quad', authority: 'SARS / CoCT' }
   },
diff --git a/src/services/tax/UdzTaxService.ts b/src/services/tax/UdzTaxService.ts
index a856e82..20757dd 100644
--- a/src/services/tax/UdzTaxService.ts
+++ b/src/services/tax/UdzTaxService.ts
@@ -42,6 +42,9 @@
  *     added support for polygon and multi-polygon parcel spatial intersection via
  *     turf.booleanIntersects, added Section 13quad(3) developer deemed cost calculation
  *     modes (55% new, 30% refurb), and clamped custom inputs safely.
+ *   - 2026-09-14 (UDZ Task 2): Propagate boundaryQuality ('indicative-approximate')
+ *     + provenanceNote from the matched/nearest zone into every UdzEligibilityResult
+ *     (eligible + outside paths) for UI, registry, and agent-evidence consumers.
  *
  * AI AGENT NOTES:
  *   - Calculations are deterministic and advisory-only per SARS rules.
@@ -123,6 +126,8 @@ export class UdzTaxService {
         zoneName: matchedZone.name,
         distanceMeters: 0,
         nearestZoneName: matchedZone.name,
+        boundaryQuality: matchedZone.boundaryQuality,
+        provenanceNote: matchedZone.provenanceNote,
         statutoryAct: SARS_UDZ_METADATA.actName,
         authority: 'City of Cape Town & South African Revenue Service (SARS)',
         gazettedNotice: SARS_UDZ_METADATA.gazettedNotice,
@@ -149,6 +154,8 @@ export class UdzTaxService {
       zoneName: null,
       distanceMeters: Math.round(minDistanceKm * 1000),
       nearestZoneName: nearestZone.name,
+      boundaryQuality: nearestZone.boundaryQuality,
+      provenanceNote: nearestZone.provenanceNote,
       statutoryAct: SARS_UDZ_METADATA.actName,
       authority: 'City of Cape Town & South African Revenue Service (SARS)',
       gazettedNotice: SARS_UDZ_METADATA.gazettedNotice,
diff --git a/src/types/tax.ts b/src/types/tax.ts
index 7bdcaf4..0cd27a4 100644
--- a/src/types/tax.ts
+++ b/src/types/tax.ts
@@ -36,6 +36,9 @@
  *   - 2026-09-14 (Review Hardening): Added UdzAcquisitionMode supporting Section 13quad(3)
  *     developer deemed cost ratios (55% new, 30% refurbishment), completed flag on
  *     SarsComplianceRequirement, and deemedQualifyingPercent on calculation results.
+ *   - 2026-09-14 (UDZ Task 2): Added boundaryQuality ('indicative-approximate' literal)
+ *     + provenanceNote to UdzZoneBoundary and UdzEligibilityResult — bundled polygons
+ *     are hand-drawn approximations, never statutory demarcations.
  *
  * AI AGENT NOTES:
  *   - Strictly adheres to SARS Section 13quad statutory rules.
@@ -90,6 +93,18 @@ export interface UdzZoneBoundary {
   name: string;
   subcouncils: string[];
   description: string;
+  /**
+   * Data-quality flag for the bundled polygon. The shipped geometries are
+   * hand-drawn approximations for advisory simulation — never statutory
+   * demarcations. Kept as a literal so any future official dataset import
+   * must consciously change this contract.
+   */
+  boundaryQuality: 'indicative-approximate';
+  /**
+   * Human-readable provenance pointer naming the official sources callers
+   * must verify against (Government Gazette notice + SARS UDZ page).
+   */
+  provenanceNote: string;
   geometry: {
     type: 'Polygon';
     coordinates: number[][][]; // [lon, lat][]
@@ -102,6 +117,13 @@ export interface UdzEligibilityResult {
   zoneName: string | null;
   distanceMeters: number; // 0 if inside
   nearestZoneName: string;
+  /**
+   * Provenance passthrough from the matched/nearest UdzZoneBoundary:
+   * bundled polygons are indicative approximations, not statutory demarcations.
+   */
+  boundaryQuality: 'indicative-approximate';
+  /** Provenance passthrough: verify-against-official-sources pointer. */
+  provenanceNote: string;
   statutoryAct: string;
   authority: string;
   gazettedNotice: string;
