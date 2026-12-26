<!--
FILE: functions/AGENTS.md
PURPOSE: Scoped instructions for the separate Cloud Functions package — its own manifest, runtime and build output.
LAST-VERIFIED: 2026-12-26
CHANGE NOTES:
  - 2026-12-26: Documented that functions/lib/ is gitignored compiled output, must be built before local Functions emulator runs, and aligned local verification commands with CI jobs.functions-build.
  - 2026-10-28: Refreshed for current state; confirmed Functions runtime nodejs24 per firebase.json and separate package structure.
  - 2026-10-09: created so the §20.3 registry matches the files on disk; functions/ is a second npm package, not a folder of the app.
-->

# functions/ — Subsystem Instructions

Subsystem-local conventions only. Root [`../AGENTS.md`](../AGENTS.md) decides every conflict, and the
cross-cutting contracts stay owned there: tenancy and roles (§6), secrets (§6/§17), EPSG:4326 interchange
(§3), token contract (§7), `FILE:` headers (§8). Do not restate them here.

## What this directory is

A **separate npm package** with its own `functions/package.json` and its own dependency resolution — not a
folder of the application bundle. The inspected root manifest declares no npm workspaces, so nothing is
hoisted between the two. Verify `functions/package.json` before assuming a version, script or runtime.

## Boundaries

- `functions/lib/` is **gitignored compiled output** (ignored in root `.gitignore`, never committed). Never
  hand-edit it and never document it (§8). Run `npm --prefix functions run build` to generate `functions/lib/`
  before starting the local Firebase Functions emulator; `firebase deploy --only functions` runs
  `npm --prefix functions ci` and `npm --prefix functions run build` automatically via `firebase.json`
  `functions.predeploy`.
- The Functions runtime is declared in `firebase.json`; deploy with `--only functions`, separately from
  hosting. Root §12 owns the deploy surface — do not restate the runtime string here.
- `@google/genai` is declared in both manifests; `@google/generative-ai` was not found in either at the
  last inspection. Re-check both manifests and the imports before any dependency change (root §14).

## Working rules

- Server-side authorization is not inherited from the SPA: a callable or trigger that reads tenant data
  must scope by `tenantId` itself. UI hiding is never authority (root §6, §19.7).
- No secret, service-account key or raw PII in source, logs or commit messages. `GEMINI_API_KEY` and
  friends stay server-side and unprefixed (root §14).
- Any external host reached from here is a separate egress decision from the agent-core `tool.egress` /
  `server.ts` `allowedDomains` pair (root §13) — check whether that contract also applies before adding one.

## Verify before claiming done

```bash
npm --prefix functions ci
npm --prefix functions run build
test -z "$(git ls-files functions/lib)"
node -e 'const p = JSON.parse(require("node:fs").readFileSync("firebase.json", "utf8"))?.functions?.predeploy; const req = ["npm --prefix functions ci", "npm --prefix functions run build"]; if (!Array.isArray(p) || req.some((c) => !p.includes(c)) || p.indexOf(req[0]) > p.indexOf(req[1])) process.exit(1);'
npx tsc --noEmit             # application typecheck, unchanged
```

Paste the output tail. An unrun check is never a pass (root §18.6).
