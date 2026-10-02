# Task 1 brief — HTTP compression middleware (P0 transfer)

## TASK

Add gzip/deflate compression to the Express server so the ~4.5MB uncompressed
/app/map transfer collapses, lifting LCP/Speed-Index.

## PURPOSE

Lighthouse shows zero content-encoding on assets (vendor-gis 1035KB vs ~289KB
gzipped at build). This is the single largest measured lever.

## USER VALUE

Dramatically faster map loads on real networks, especially mobile CPUs.

## SCOPE

- `npm install compression` + `npm install -D @types/compression`
  (package.json + package-lock.json change — both allowlisted, commit them).
- `server.ts`: mount compression FIRST among response middleware (before static
  + API routes) with a filter that SKIPS already-compressed/binary types:
  `application/x-protobuf` (vector tiles), images, video, font woff2, and any
  `Content-Encoding` already set. Default threshold OK; document choice in §10
  header CHANGE NOTES (+ DEPENDENCIES line).
- After `npm run build`, restart the campaign server:
  `pkill -f "node dist/server.cjs" <only :3001 — verify with PORT in cmdline!>`
  then `PORT=3001 NODE_ENV=production node dist/server.cjs` in background,
  curl-prove `http://localhost:3001/app/map` = 200. NEVER touch :3000
  (external agent's server). If unsure which process is which, STOP BLOCKED.
- Curl-prove gzip: `curl -sH "Accept-Encoding: gzip" -o /dev/null -w
  "%{size_download}" http://localhost:3001/assets/<a vendor js>` must be
  ~25-35% of the identity size; and a `.pbf` tile URL must NOT gain
  Content-Encoding (find one via server route `/api/tiles/...` or skip with a
  unit-level filter test — do what is feasible, report honestly).
- Gates: tsc, eslint server.ts, build green, diff-check clean.
- Commit ONLY allowlisted files:
  `perf(map): enable HTTP compression, skip binary tile/image types (task 1)`.

## OUT OF SCOPE

Brotli tuning, CDN config, chunk splitting (Task 2), touching :3000,
vite.config, pushing/merging, non-allowlisted files.

## FILES / MODULES (allowlist)

- `server.ts`
- `package.json`
- `package-lock.json`

## INTERFACES

No API contract changes (transparent encoding + Vary). Clients unaffected.

## DEPENDENCIES

New: `compression`, `@types/compression` (dev).

## ACCEPTANCE CRITERIA

1. gzip proven by curl numbers on a vendor chunk (report both sizes).
2. pbf/images provably uncompressed (curl header or filter reasoning + test).
3. :3001 serves current build, 200 on /app/map; :3000 untouched (prove via
   `ps` showing its original PID/start-time intact — record, don't touch).
4. tsc/eslint/build/diff-check green; allowlist-only commit.

## TEST / SECURITY / GIS / A11Y / PERFORMANCE

Tests: curl evidence (no unit framework for middleware; honest E2E numbers).
Security: compression-only, no body inspection; CRIME/BREACH n/a (no secrets in
these bodies; note it). GIS/A11y: none. Performance: THIS IS the perf task —
report byte deltas.

## EVIDENCE REQUIREMENTS

Byte counts before/after, pbf header proof, :3001 PID + 200 proof, SHA.

## STOP CONDITIONS

- Pre-start status clean or BLOCKED. `npm install` must not fight a concurrent
  lockfile edit — if package.json/lock dirty at start, BLOCKED.
- If esbuild bundling breaks on the new dep, report (don't vendor it manually).
- Never kill :3000; never commit outside allowlist; never push.
