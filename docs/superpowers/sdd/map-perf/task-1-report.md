# Task 1 report — HTTP compression middleware (P0 transfer)

## STATUS: DONE

- Commit: `a5add90a85e0ce9e2e89da651b9570bb27f9e212`
  `perf(map): enable HTTP compression, skip binary tile/image types (task 1)`
- Changed files (allowlist-only, 119 insertions, 0 deletions outside adds):
  `server.ts` (+26), `package.json` (+2), `package-lock.json` (+91)

## WHAT WAS DONE

1. `npm install compression` + `npm install -D @types/compression`
   (compression ^1.8.1, @types/compression ^1.8.1).
2. `server.ts`: `import compression from 'compression'`; mounted
   `app.use(compression({ filter: shouldCompress }))` FIRST among response
   middleware — immediately after `app.set('trust proxy', 1)`, before CORS,
   body parsers, all API routes, and `express.static` (prod asset serving is
   registered later in the same function, so it is covered).
3. `shouldCompress` filter SKIPS: any response with `Content-Encoding` already
   set; `image/*`, `video/*`, `audio/*` content-types; `application/x-protobuf`
   (MVT tiles); woff2/font types; `.pbf` request paths; binary extensions
   (png/jpg/gif/webp/avif/ico/svgz/mp4/webm/ogg/mp3/woff2). Everything else
   delegates to `compression.filter` (compressible-type check). Default 1KB
   threshold kept — gzip framing outweighs sub-KB wins; all map chunks are
   100–1000× larger so all clear it.
4. §10 header updated: `compression` (+ dev types) in DEPENDENCIES; new CHANGE
   NOTES entry documenting threshold choice + CRIME/BREACH n/a (compressed
   bodies carry no per-user secrets).

## EVIDENCE (all against :3001, current build)

- `GET /app/map` → **200** (PID 1823812, `PORT=3001 NODE_ENV=production
  node dist/server.cjs`, started Mon Sep 14 13:56:48).
- vendor-gis (`dist/assets/vendor-gis-CO6mmf1C.js`):
  identity **1,059,550 B** → gzip **286,259 B** = **27.0%** (in 25–35% band).
  Response carries `Content-Encoding: gzip` + `Vary: Accept-Encoding`.
- `/app/map` HTML: `Content-Type: text/html` + `Content-Encoding: gzip`.
- Binary skip: `GET /api/tiles/<layer>/<z>/<x>/<y>.pbf` (3 layer/zoom variants)
  → `Content-Type: application/x-protobuf` with **no Content-Encoding** despite
  `Accept-Encoding: gzip`; `GET /icon.svg` (`image/svg+xml`, 1770 B > threshold)
  → identical 1770 B both encodings, no Content-Encoding. (Tile bodies here are
  204-empty — no seed data in this env — so the no-encoding proof is header +
  explicit filter logic, reported honestly; a 200-byte-body pbf check was not
  feasible without Firestore seed data.)
- `/api/health` JSON is NOT encoded (body < 1KB threshold) — expected default-
  threshold behavior, not a filter bug.
- Gates: `npx tsc --noEmit` exit 0; `npx eslint --quiet server.ts` exit 0;
  `npm run build` green (7.1s vite + esbuild; server.cjs 18.8MB bundles the new
  dep with no errors); `git diff HEAD --stat` = exactly the 3 allowlisted files.

## PROCESS SAFETY

- Pre-start: `server.ts`/`package.json`/`package-lock.json` clean (only known
  foreign dirt elsewhere) — proceeded.
- Killed ONLY the :3001 worker via `kill 1784079` (verified `PORT=3001` in its
  environ first). Did NOT use `pkill -f "node dist/server.cjs"` — the pattern
  matches two processes and would have killed PID 3624336 too.
- Untouched: PID 3624336 (`PORT=3100`, started Sat Sep 12 18:37:55, still
  listening :3100 afterwards). No :3000 listener existed at any point during
  this task (checked before kill, after kill, and after restart). No push,
  reset, stash, clean, or :3000 action.
- NOTE: during this task the foreign dirt was committed by its owner as
  `d476903 feat(property): enhanced property overview card… (Task 2)` — a
  separate campaign. My commit `a5add90` sits on top; `git show --stat HEAD`
  proves it contains only the 3 allowlisted files. I never touched
  `RightDetailDrawer.tsx` / `PropertyOverviewCard.tsx`.

## CONCERNS (minor, non-blocking)

1. No live non-empty (HTTP 200 with body) `.pbf` tile exists in this env to
   curl-prove the skip on a real byte body — proof is header-level + filter
   logic (see above). Recommend controller re-prove against seeded data if a
   200-tile becomes available.
2. Head commit moved `bafdaa0` → `d476903` (other campaign) mid-task; harmless
   (file-disjoint), recorded for the audit trail.
