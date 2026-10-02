# Task 1 Brief — CW-PAR-004-ENH Static Map Thumbnail Fallback (P0)

## TASK
Add server-side static cadastral thumbnail fallback for PDF dossier export when client WebGL capture fails.

## PURPOSE
WF-EXP-001 is 70%: mobile/low-GPU blank maps. Close reliability gap without changing dossier UX on desktop.

## USER VALUE
Due-diligence lead gets 100% reliable PDF with boundary overview, honest fallback label.

## SCOPE
- `server.ts`: add `GET /api/map/static-thumbnail?bbox=minLng,minLat,maxLng,maxLat&width&height` returning PNG (MapLibre headless or placeholder grid + bbox + erf label). Cache 1h, rate-limit, tenant-agnostic (no PII), validate EPSG:4326 bounds, reject [0,0].
- `src/utils/pdfGenerator.ts`: try WebGL canvas capture first; on timeout/error fetch static-thumbnail with parcel bbox; embed with caption "Static overview (WebGL unavailable)"; keep streetview static logic untouched.
- FILE header (§10) update on touched files; no new deps.

## OUT OF SCOPE
- Full server render of styling/3D, StreetView changes, valuation logic, new pages, dep upgrades.

## FILES / MODULES
- server.ts (/api/map/static-thumbnail, near /api/streetview/static ~2255)
- src/utils/pdfGenerator.ts (capture + fallback)
- Test: extend existing pdf/utils test or add `src/utils/__tests__/pdfFallback.test.ts` if harness exists; else manual verification script.

## INTERFACES
- Request: bbox EPSG:4326 [lng,lat], width 300-1200, height 200-800. Response: image/png + Cache-Control public,max-age=3600.
- Frontend: `getDossierMapImage(bbox, canvasEl): Promise<dataURL>` — canvas first, static second, placeholder third.

## DEPENDENCIES
- None new. Uses Express + existing mapsLimiter. No Firestore, no auth change.

## ACCEPTANCE CRITERIA
- [ ] Desktop dossier unchanged when WebGL works.
- [ ] Forced WebGL failure (disable canvas) yields static PNG in PDF with caption.
- [ ] Invalid bbox ([0,0], out-of-range) returns 400 structured error.
- [ ] No hardcoded rates; tokens surface-*/primary-*; FILE headers truthful.
- [ ] `npx eslint --quiet` on touched files + `npx tsc --noEmit` pass.

## TEST REQUIREMENTS
- Unit: bbox validator rejects Null Island/out-of-range; fallback selector picks static on canvas error.
- Manual: generate dossier for 5 Retreat Rd Cafda Village; screenshot evidence.

## SECURITY / GIS / A11Y / PERF
- SEC: no PII in URL logs beyond bbox; rate-limit; no SAS leak. GIS: EPSG:4326 order [lng,lat], validate. A11Y: caption + alt. PERF: <800ms p95 static, no main-thread block.

## EVIDENCE
- Dossier PDF before/after, network log of /api/map/static-thumbnail, lint/tsc output.

## STOP CONDITIONS
- If headless render needs new native dep (canvas/sharp) not installed, implement grid-placeholder PNG via pure Node (no dep) and note limitation. Do NOT add binary deps.
