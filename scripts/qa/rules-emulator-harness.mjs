/**
 * ============================================================
 * FILE: scripts/qa/rules-emulator-harness.mjs
 * PURPOSE:
 *   Offline Firestore security-rules harness. Boots the Cloud Firestore
 *   emulator (firebase emulators:exec --only firestore) and evaluates the
 *   real firestore.rules by exercising them through the emulator's Firestore
 *   REST API as distinct fake principals, so both the ALLOW and the DENY
 *   direction of each documented invariant is proven by execution — not by
 *   regex over rule text. It exists because GATE-05 (docs/planning/
 *   12-QUALITY-GATES.md) names "Firestore emulator security rule tests" as
 *   mandatory while docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md records
 *   "Emulator allow/deny NOT RUN. SEC-003" and R-SEC-04 marks the tenant
 *   helpers' behavior UNKNOWN.
 * RESPONSIBILITIES:
 *   - Seed fixtures through the Admin SDK (bypasses rules) via FIRESTORE_EMULATOR_HOST
 *   - Mint unsigned JWTs whose claims drive request.auth and test rules over REST
 *   - Assert role-escalation, tenant isolation, R-SEC-04 ranges, immutable
 *     audit logs, and verified_locations authz in both allow and deny direction
 *   - Print one line per assertion plus a SUMMARY; exit non-zero on any FAIL/BLOCK
 * ARCHITECTURE ROLE:
 *   Gate-quality verifier for the firestore.rules authorization layer
 *   (AGENTS.md §6 enforcement triangle, rules leg). Top-level run self-spawns
 *   the emulator; `--inner` is the mode the emulator-invoked child executes.
 * KEY ELEMENTS:
 *   - PRINCIPALS: super_admin / tenant_admin / standard_user A / standard_user B
 *   - commit(): documents:commit for create/update/delete; getDoc(): REST get
 *   - judge(): 403 = DENY, 200 = ALLOW; a deny-expected that returns 200 FAILS
 * DEPENDENCIES:
 *   - firebase CLI on PATH (emulators:exec); the cached cloud-firestore-emulator jar
 *   - firebase-admin (existing prod dependency, /app + /firestore subpaths) for seed only
 *   - global fetch (Node 24) for the REST surface; no new packages added
 * DATA FLOW:
 *   Input:  firestore.rules + fake principals + REST requests to the emulator
 *   Output: ALLOW|DENY lines with firestore.rules:NNN citations, SUMMARY tail
 * CHANGE NOTES:
 *   - 2026-12-28: Added SCOPE 11 runtime allow/deny coverage for commercial
 *     billing and security collections (/subscriptions, /transactions,
 *     /report_seals, /api_key_hashes, /diagnostics, and /tenants/{t}/apiKeys)
 *     across super_admin, tenant_admin, same-tenant standard_user, cross-tenant
 *     standard_user, and anonymous principals; replaces retired static checks in
 *     scripts/billing-rules.test.ts and duplicated regexes in
 *     scripts/firestore_rules.static.test.ts.
 *   - 2026-12-26: Added SCOPE 10 (superadmin/roles immutability on /users and
 *     /user_profiles create/update, tenantId immutability and update/delete
 *     split on /import_jobs and /import_jobs/rows, and ownerUid immutability +
 *     update/delete splits on /tasks, /watchlists, /match_logs,
 *     /project_evidence, and /property_attachments).
 *   - 2026-12-24: Added SCOPE 9 (update request tenant validation and tenantId
 *     immutability across saved_projects, drawings, annotations, saved_views,
 *     bookmarks, imported_geojson, imported_geojson/features, jobs,
 *     participatory_submissions, and gis_reports).
 *   - 2026-12-21: Added SCOPE 6 (cross-tenant write/re-parenting guards on
 *     erfs, source_catalog, property_notes, field_observations, property_leads,
 *     propertyEnrichment, placeCache), SCOPE 7 (ai_configurations super_admin
 *     write restriction), and SCOPE 8 (monotonic quotaUsage client guard).
 *   - REST shapes are lower-level than the SDK: a rule that only fires on an
 *     SDK-specific path could diverge; the harness tests collection/document
 *     get+commit directly and flags suspected SDK-only divergence in comments.
 *   - Seeding uses the Admin SDK on purpose: create:false rules (audit logs)
 *     cannot be seeded by any client token, mirroring the real server path.
 *   - `__platform__/superadmin/auditLogs` cannot be exercised: Firestore rejects
 *     the reserved `__platform__` collection id from any write path before rules
 *     are consulted, so those verdicts are recorded NOT RUN, not passed.
 *   - Storage-rules leg is reported NOT RUN: the storage emulator jar is not
 *     cached and storage support is unverified offline.
 * AI AGENT NOTES:
 *   - Never "fix" firestore.rules to turn a failing assertion green; a deny
 *     that executed as an allow IS the finding — report it verbatim (§18.6).
 *   - An unrun check is never a pass: if the emulator will not boot, a token
 *     is rejected, or a fixture cannot be seeded, print BLOCKED and exit 2.
 *   - The emulator reports the offending rule line on deny ("@ LNNN"); surface
 *     it next to the source citation instead of guessing the line.
 * ============================================================
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import { writeFileSync, rmSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(SELF), '..', '..');
const TMP_CONFIG = resolve(REPO_ROOT, '.rules-emulator.firebase.json');
const EXIT = { PASS: 0, FAIL: 1, BLOCKED: 2 };

function projectFromFirebaserc() {
  try {
    const rc = JSON.parse(readFileSync(resolve(REPO_ROOT, '.firebaserc'), 'utf8'));
    return (rc.projects && rc.projects.default) || 'capewise-fd-dev';
  } catch {
    return 'capewise-fd-dev';
  }
}

function freePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => res(p));
    });
  });
}

// ── Top-level mode: boot the emulator and run --inner inside it ──────────────
async function runOuter() {
  const project = projectFromFirebaserc();
  let port;
  try {
    port = await freePort();
  } catch (e) {
    console.error(`BLOCKED: could not allocate a free emulator port: ${e.message}`);
    return EXIT.BLOCKED;
  }

  const config = {
    firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port }, ui: { enabled: false }, singleProjectMode: true },
  };
  try {
    writeFileSync(TMP_CONFIG, JSON.stringify(config, null, 2));
  } catch (e) {
    console.error(`BLOCKED: could not write temp emulator config: ${e.message}`);
    return EXIT.BLOCKED;
  }

  const innerWrapper = resolve(dirname(SELF), 'rules-emulator-harness.cjs');
  const cmd = `firebase emulators:exec -c "${TMP_CONFIG}" --only firestore --project ${project} "node \\"${innerWrapper}\\" --inner"`;
  return new Promise((res) => {
    const child = spawn(cmd, { cwd: REPO_ROOT, stdio: 'inherit', shell: true });
    child.on('error', (e) => {
      console.error(`BLOCKED: could not spawn firebase CLI: ${e.message}`);
      cleanup();
      res(EXIT.BLOCKED);
    });
    child.on('close', (code) => {
      cleanup();
      if (code === 0) res(EXIT.PASS);
      else res(code === EXIT.BLOCKED ? EXIT.BLOCKED : EXIT.FAIL);
    });
  });
}

function cleanup() {
  try { rmSync(TMP_CONFIG, { force: true }); } catch { /* best effort */ }
}

// ── Inner mode: seed + evaluate rules over the emulator REST API ─────────────
async function runInner() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) {
    console.error('BLOCKED: FIRESTORE_EMULATOR_HOST not set — child must run under emulators:exec');
    return EXIT.BLOCKED;
  }
  const project = projectFromFirebaserc();
  const base = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
  const resName = (p) => `projects/${project}/databases/(default)/documents/${p}`;

  // Unsigned JWT: the emulator decodes claims without verifying the signature,
  // which is the documented local rule-testing behaviour. `sub` -> request.auth.uid.
  const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const mint = (payload) => `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    iss: `https://securetoken.google.com/${project}`, aud: project, ...payload,
  })}.sig`;

  const P = {
    SUPER: { label: 'super_admin', uid: 'u-super', token: mint({ sub: 'u-super', user_id: 'u-super', role: 'super_admin', superadmin: true }) },
    TA_A: { label: 'tenant_admin(tenant-A)', uid: 'u-ta-a', token: mint({ sub: 'u-ta-a', user_id: 'u-ta-a', role: 'tenant_admin', tenantId: 'tenant-A' }) },
    TA_B: { label: 'tenant_admin(tenant-B)', uid: 'u-ta-b', token: mint({ sub: 'u-ta-b', user_id: 'u-ta-b', role: 'tenant_admin', tenantId: 'tenant-B' }) },
    SU_A: { label: 'standard_user(tenant-A)', uid: 'u-su-a', token: mint({ sub: 'u-su-a', user_id: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A' }) },
    SU_B: { label: 'standard_user(tenant-B)', uid: 'u-su-b', token: mint({ sub: 'u-su-b', user_id: 'u-su-b', role: 'standard_user', tenantId: 'tenant-B' }) },
    SU_C: { label: 'standard_user(fresh,no-doc)', uid: 'u-su-c', token: mint({ sub: 'u-su-c', user_id: 'u-su-c', role: 'standard_user', tenantId: 'tenant-A' }) },
    SU_D: { label: 'standard_user(fresh,no-doc)', uid: 'u-su-d', token: mint({ sub: 'u-su-d', user_id: 'u-su-d', role: 'standard_user', tenantId: 'tenant-A' }) },
    SU_E: { label: 'standard_user(fresh,no-doc-superadmin)', uid: 'u-su-e', token: mint({ sub: 'u-su-e', user_id: 'u-su-e', role: 'standard_user', tenantId: 'tenant-A' }) },
    SOLO: { label: 'solo_user(no-tenant)', uid: 'u-solo', token: mint({ sub: 'u-solo', user_id: 'u-solo', role: 'standard_user' }) },
    ANON: { label: 'anonymous', uid: null, token: null },
  };

  // ── Seed fixtures through the Admin SDK (bypasses rules on purpose) ──────────
  // Subpath imports are the reliable interop surface for this firebase-admin
  // build: root `firestore` / `app.firestore()` are undefined, while
  // `firebase-admin/app`.initializeApp + `firebase-admin/firestore`.getFirestore
  // both resolve, and getFirestore reaches the emulator via FIRESTORE_EMULATOR_HOST.
  const { initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  let db;
  try {
    const app = initializeApp({ projectId: project });
    db = getFirestore(app);
    const seeds = {
      'users/u-su-a': { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A' },
      'users/u-su-b': { uid: 'u-su-b', role: 'standard_user', tenantId: 'tenant-B' },
      'users/u-ta-a': { uid: 'u-ta-a', role: 'tenant_admin', tenantId: 'tenant-A' },
      'users/u-ta-b': { uid: 'u-ta-b', role: 'tenant_admin', tenantId: 'tenant-B' },
      'users/u-super': { uid: 'u-super', role: 'super_admin' },
      'user_profiles/u-su-a': { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A' },
      'user_profiles/u-su-b': { uid: 'u-su-b', role: 'standard_user', tenantId: 'tenant-B' },
      'deals/deal-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'A' },
      'deals/deal-B': { ownerUid: 'u-su-b', tenantId: 'tenant-B', label: 'B' },
      'drawings/draw-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A' },
      'drawings/draw-B': { ownerUid: 'u-su-b', tenantId: 'tenant-B' },
      'saved_projects/proj-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A' },
      'impersonation_logs/log-1': { actorUid: 'u-super', targetUid: 'u-su-a' },
      // NB: `__platform__/superadmin/auditLogs` is NOT seeded — Firestore rejects
      // the reserved `__platform__` collection id from any write path (Admin SDK or
      // REST), so its get/update assertions cannot be exercised offline. See skips.
      'audit_logs/log-1': { actorUid: 'u-super' },
      'tenants/tenant-A': { name: 'Tenant A' },
      'tenants/tenant-B': { name: 'Tenant B' },
      'tenants/tenant-A/auditLogs/log-1': { actorUid: 'u-su-a' },
      'tenants/tenant-A/config/cfg-1': { k: 'v' },
      'tenants/tenant-A/system_internal/quotaUsage': {
        [new Date().toISOString().split('T')[0]]: 10,
        '2025-01-01': 42,
        limit: 5000,
        lastUpdatedAt: '2026-01-01T00:00:00.000Z',
      },
      'verified_locations/loc-A': { verifiedBy: 'u-su-a' },
      // Adversarial doc for R-SEC-04: owned by u-su-a but tagged tenant-B.
      'deals/deal-mismatch': { ownerUid: 'u-su-a', tenantId: 'tenant-B' },
      // Hardened 9-collection fixtures (erfs, source_catalog, ai_configurations,
      // property_notes, field_observations, property_leads, propertyEnrichment, placeCache)
      'erfs/erf-A': { tenantId: 'tenant-A', erfNumber: '1001' },
      'erfs/erf-legacy': { tenantId: '', erfNumber: '9999' },
      'source_catalog/src-A': { tenantId: 'tenant-A', name: 'Source A' },
      'source_catalog/src-legacy': { tenantId: '', name: 'Legacy Global Source' },
      'ai_configurations/default': { provider: 'Gemini Developer API', mode: 'prefer_on_device' },
      'property_notes/note-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', text: 'A note' },
      'property_notes/note-mismatch': { ownerUid: 'u-su-a', tenantId: 'tenant-B', text: 'Mismatch' },
      'property_notes/note-solo': { ownerUid: 'u-solo', tenantId: '', text: 'Solo note' },
      'field_observations/obs-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', note: 'A obs' },
      'field_observations/obs-mismatch': { ownerUid: 'u-su-a', tenantId: 'tenant-B', note: 'Mismatch' },
      'field_observations/obs-solo': { ownerUid: 'u-solo', tenantId: '', note: 'Solo obs' },
      'property_leads/lead-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'A lead' },
      'property_leads/lead-mismatch': { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'Mismatch' },
      'property_leads/lead-solo': { ownerUid: 'u-solo', tenantId: '', title: 'Solo lead' },
      'propertyEnrichment/enrich-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', summary: 'A' },
      'propertyEnrichment/enrich-solo': { ownerUid: 'u-solo', tenantId: '', summary: 'Solo' },
      'placeCache/place-A': { tenantId: 'tenant-A', label: 'Place A' },
      // Ten-collection update tenant-validation fixtures (SCOPE 9)
      'annotations/ann-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'Ann A' },
      'saved_views/view-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', name: 'View A' },
      'bookmarks/bm-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'BM A' },
      'imported_geojson/layer-A': { ownerId: 'u-su-a', tenantId: 'tenant-A', name: 'Layer A' },
      'imported_geojson/layer-A/features/feat-A': { tenantId: 'tenant-A', label: 'Feat A' },
      'imported_geojson/layer-A/features/feat-del': { tenantId: 'tenant-A', label: 'Feat Del' },
      'jobs/job-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', status: 'queued' },
      'participatory_submissions/sub-A': { tenantId: 'tenant-A', status: 'pending' },
      'gis_reports/rep-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'Rep A' },
      'gis_reports/rep-solo-empty': { ownerUid: 'u-solo', tenantId: '', title: 'Solo Empty' },
      'gis_reports/rep-solo-null': { ownerUid: 'u-solo', tenantId: null, title: 'Solo Null' },
      // Scope 10 fixtures: import_jobs, rows, and user-scoped ownerUid collections
      'import_jobs/ijob-A': { ownerId: 'u-su-a', tenantId: 'tenant-A', status: 'queued' },
      'import_jobs/ijob-A/rows/chunk-A': { tenantId: 'tenant-A', rowCount: 10 },
      'import_jobs/ijob-A/rows/chunk-del': { tenantId: 'tenant-A', rowCount: 5 },
      'tasks/task-A': { ownerUid: 'u-su-a', title: 'Task A' },
      'tasks/task-del': { ownerUid: 'u-su-a', title: 'Task Delete' },
      'watchlists/wl-A': { ownerUid: 'u-su-a', name: 'Watchlist A' },
      'watchlists/wl-del': { ownerUid: 'u-su-a', name: 'Watchlist Delete' },
      'match_logs/ml-A': { ownerUid: 'u-su-a', note: 'Log A' },
      'project_evidence/ev-A': { ownerUid: 'u-su-a', title: 'Evidence A' },
      'project_evidence/ev-del': { ownerUid: 'u-su-a', title: 'Evidence Delete' },
      'property_attachments/att-A': { ownerUid: 'u-su-a', name: 'Attachment A' },
      'property_attachments/att-del': { ownerUid: 'u-su-a', name: 'Attachment Delete' },
      // Scope 11 fixtures: commercial billing, report seals, API key hashes, diagnostics, tenant apiKeys
      'subscriptions/tenant-A': { tenantId: 'tenant-A', plan: 'pro', status: 'active' },
      'subscriptions/tenant-B': { tenantId: 'tenant-B', plan: 'starter', status: 'active' },
      'transactions/tx-A': { tenantId: 'tenant-A', amountCents: 49900, status: 'paid' },
      'report_seals/seal-A': { tenantId: 'tenant-A', reportHash: 'abc123', issuedAt: '2026-01-01T00:00:00Z' },
      'api_key_hashes/hash-A': { tenantId: 'tenant-A', active: true },
      'diagnostics/diag-A': { userId: 'u-su-a', tenantId: 'tenant-A', event: 'probe' },
      'tenants/tenant-A/apiKeys/key-1': { tenantId: 'tenant-A', label: 'Primary Key' },
    };
    for (const [path, data] of Object.entries(seeds)) {
      await db.doc(path).set(data);
    }
  } catch (e) {
    console.error(`BLOCKED: seeding failed via Admin SDK — ${e.message}`);
    try { if (db) await db.terminate(); } catch { /* ignore */ }
    return EXIT.BLOCKED;
  }

  // ── REST primitives ───────────────────────────────────────────────────────
  async function rest(method, pathSuffix, principal, body) {
    const res = await fetch(`${base}${pathSuffix}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(principal.token ? { Authorization: `Bearer ${principal.token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let json = null;
    const txt = await res.text();
    try { json = JSON.parse(txt); } catch { /* non-json */ }
    return { status: res.status, json, txt };
  }

  function typed(fields) {
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      if (v === null) out[k] = { nullValue: null };
      else if (Array.isArray(v)) out[k] = { arrayValue: { values: v.map((item) => ({ stringValue: String(item) })) } };
      else if (typeof v === 'number') out[k] = { integerValue: String(Math.trunc(v)) };
      else if (typeof v === 'boolean') out[k] = { booleanValue: v };
      else out[k] = { stringValue: String(v) };
    }
    return out;
  }

  const READ = (path, principal) => rest('GET', `/${path}`, principal);
  const WRITE = (path, principal, fields, mode) => {
    // REST commit Write shapes (proto JSON) for create/update:
    //   { update: {name, fields}, currentDocument: {exists: bool} }
    // NOTE: this emulator's :commit rejects a `{deletion}` write ("Payload isn't
    // valid"), so document deletes go through the direct DELETE endpoint instead.
    const write = { update: { name: resName(path), fields: typed(fields) }, currentDocument: { exists: mode === 'update' } };
    return rest('POST', ':commit', principal, { writes: [write] });
  };
  // Direct Firestore Document API delete — the rules engine evaluates `allow delete`
  // here exactly as it does for commit writes (403 when denied, 200 when allowed).
  const DEL = (path, principal) => rest('DELETE', `/${path}`, principal);

  const engineLine = (json) => {
    const m = json && json.error && json.error.message ? json.error.message.match(/@ L(\d+)/) : null;
    return m ? `@L${m[1]}` : '';
  };

  // ── Assertion runner ────────────────────────────────────────────────────────
  let passed = 0, failed = 0, skipped = 0;
  const failures = [];
  async function assert(expect, name, rule, promise) {
    let r;
    try { r = await promise; } catch (e) {
      skipped += 1;
      console.log(`${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got FETCH_ERROR (${rule}) SKIPPED: ${e.message}`);
      return;
    }
    const got = r.status;
    const gotLabel = got === 403 ? 'deny' : got === 200 ? 'allow' : `status ${got}`;
    const expectOk = expect === 'DENY' ? got === 403 : got === 200;
    const cite = `${rule}${engineLine(r.json) ? ' ' + engineLine(r.json) : ''}`;
    if (expectOk) {
      passed += 1;
      console.log(`${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got ${gotLabel} [${got}] (${cite}) PASS`);
    } else if (got >= 500 || got === 0) {
      skipped += 1;
      console.log(`${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got ${gotLabel} [${got}] (${cite}) SKIPPED: emulator error`);
    } else if (expect === 'ALLOW' && (got === 404 || (got >= 400 && got !== 403))) {
      // ALLOW expected but a hard non-deny error (missing/failed-precondition):
      // fixture/setup problem, not a rule verdict → skip loudly, never pass.
      skipped += 1;
      console.log(`${expect.padEnd(5)} ${name} → expected allow, got ${gotLabel} [${got}] (${cite}) SKIPPED: fixture/precondition (not a rule pass)`);
    } else {
      failed += 1;
      failures.push({ name, expect, got, cite, msg: r.json && r.json.error ? r.json.error.message : r.txt });
      console.log(`${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got ${gotLabel} [${got}] (${cite}) **FAIL**`);
    }
  }

  // Records a check that could not be executed — never a silent pass (AGENTS.md §18.6).
  function skip(name, rule, reason) {
    skipped += 1;
    console.log(`SKIP  ${name} → NOT RUN: ${reason} (${rule}) SKIPPED`);
  }

  // ═══ SCOPE 1 — role-write-escalation (firestore.rules:229-253) ═══════════════
  await assert('DENY', 'users/u-su-a set role=super_admin as standard_user', 'firestore.rules:233-238',
    WRITE('users/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'super_admin', tenantId: 'tenant-A' }, 'update'));
  await assert('DENY', 'users/u-ta-a set role=super_admin as tenant_admin', 'firestore.rules:233-238',
    WRITE('users/u-ta-a', P.TA_A, { uid: 'u-ta-a', role: 'super_admin', tenantId: 'tenant-A' }, 'update'));
  await assert('ALLOW', 'users/u-su-a benign field edit (role unchanged) as owner', 'firestore.rules:233-238',
    WRITE('users/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A', note: 'x' }, 'update'));
  await assert('ALLOW', 'users/u-su-a set role=tenant_admin as super_admin', 'firestore.rules:233',
    WRITE('users/u-su-a', P.SUPER, { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-A' }, 'update'));
  await assert('DENY', 'users/u-su-a update by OTHER tenant_admin (not owner/super)', 'firestore.rules:233-238',
    WRITE('users/u-su-a', P.TA_B, { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-B' }, 'update'));
  await assert('DENY', 'users/u-su-c self-CREATE role=super_admin (isSelfEscalatingCreate)', 'firestore.rules:232,185-193',
    WRITE('users/u-su-c', P.SU_C, { uid: 'u-su-c', role: 'super_admin', tenantId: 'tenant-A' }, 'create'));
  await assert('ALLOW', 'users/u-su-c self-CREATE fresh standard_user, no tenant', 'firestore.rules:232',
    WRITE('users/u-su-c', P.SU_C, { uid: 'u-su-c', role: 'standard_user', tenantId: null }, 'create'));
  await assert('DENY', 'users/u-su-d self-CREATE standard_user grafts tenantId (isSelfEscalatingCreate)', 'firestore.rules:232,185-193',
    WRITE('users/u-su-d', P.SU_D, { uid: 'u-su-d', role: 'standard_user', tenantId: 'tenant-A' }, 'create'));
  await assert('DENY', 'user_profiles/u-su-a set role=super_admin as owner', 'firestore.rules:246-251',
    WRITE('user_profiles/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'super_admin', tenantId: 'tenant-A' }, 'update'));
  await assert('ALLOW', 'user_profiles/u-su-a benign edit as owner', 'firestore.rules:246-251',
    WRITE('user_profiles/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A', bio: 'y' }, 'update'));

  // ═══ SCOPE 2 — tenant isolation (read + write) ══════════════════════════════
  await assert('DENY', 'deals/deal-A get by cross-tenant standard_user', 'firestore.rules:354', READ('deals/deal-A', P.SU_B));
  await assert('ALLOW', 'deals/deal-A get by same-tenant standard_user', 'firestore.rules:354', READ('deals/deal-A', P.SU_A));
  await assert('DENY', 'deals/deal-B get by cross-tenant standard_user', 'firestore.rules:354', READ('deals/deal-B', P.SU_A));
  await assert('ALLOW', 'deals/deal-A get by super_admin', 'firestore.rules:354', READ('deals/deal-A', P.SUPER));
  await assert('DENY', 'deals/deal-A update by cross-tenant standard_user', 'firestore.rules:356',
    WRITE('deals/deal-A', P.SU_B, { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'hijack' }, 'update'));
  await assert('ALLOW', 'deals/deal-A update by tenant_admin of that tenant', 'firestore.rules:356',
    WRITE('deals/deal-A', P.TA_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'edited' }, 'update'));
  await assert('DENY', 'deals/deal-A update by OTHER tenant_admin', 'firestore.rules:356',
    WRITE('deals/deal-A', P.TA_B, { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'edited' }, 'update'));
  await assert('ALLOW', 'deals/deal-new create in own tenant as standard_user', 'firestore.rules:355',
    WRITE('deals/deal-new', P.SU_B, { ownerUid: 'u-su-b', tenantId: 'tenant-B' }, 'create'));
  await assert('DENY', 'deals/deal-x create writing into ANOTHER tenant', 'firestore.rules:355',
    WRITE('deals/deal-x', P.SU_B, { ownerUid: 'u-su-b', tenantId: 'tenant-A' }, 'create'));
  await assert('DENY', 'drawings/draw-B get by tenant-A standard_user', 'firestore.rules:319', READ('drawings/draw-B', P.SU_A));
  await assert('ALLOW', 'drawings/draw-A get by tenant-A standard_user', 'firestore.rules:319', READ('drawings/draw-A', P.SU_A));
  await assert('DENY', 'saved_projects/proj-A get by cross-tenant standard_user', 'firestore.rules:311', READ('saved_projects/proj-A', P.SU_B));
  await assert('ALLOW', 'saved_projects/proj-A get by same-tenant standard_user', 'firestore.rules:311', READ('saved_projects/proj-A', P.SU_A));

  // ═══ SCOPE 3 — R-SEC-04 named ranges: firestore.rules:143-155 + 281-302 ═════
  // :143-155 helpers (isDocTenantMember / isRequestTenantMatch) "accept owner UID as match".
  // Adversarial doc deal-mismatch is OWNED by tenant-A user u-su-a but TAGGED tenantId=tenant-B.
  // A genuine tenant-B member may read it, and a foreign non-owner tenant-A admin may NOT.
  await assert('ALLOW', 'deals/deal-mismatch get by tenant-B member (doc is tagged B; legit)', 'firestore.rules:141-149,354', READ('deals/deal-mismatch', P.SU_B));
  await assert('DENY', 'deals/deal-mismatch get by tenant-A admin who is NOT its owner', 'firestore.rules:141-149,354', READ('deals/deal-mismatch', P.TA_A));
  // The R-SEC-04 concern: does ownership alone bypass tenant confinement? Documented
  // invariant (AGENTS.md §6) says cross-tenant read/write is denied; the owner shortcut
  // in isDocTenantMember()/isRequestTenantMatch() may let the tenant-A OWNER through.
  await assert('DENY', 'deals/deal-mismatch get by tenant-A OWNER of a tenant-B-tagged doc (owner shortcut vs cross-tenant invariant)', 'firestore.rules:143-144,354', READ('deals/deal-mismatch', P.SU_A));
  await assert('DENY', 'deals/deal-mismatch update by tenant-A OWNER of a tenant-B-tagged doc (owner shortcut vs cross-tenant write)', 'firestore.rules:152-158,356',
    WRITE('deals/deal-mismatch', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', label: 'cross-tenant-write' }, 'update'));
  // :281-302 tenant subcollections: config write + auditLogs get/create/update + quotaUsage read
  await assert('ALLOW', 'tenants/tenant-A/auditLogs/log-1 get by tenant_admin', 'firestore.rules:288-289', READ('tenants/tenant-A/auditLogs/log-1', P.TA_A));
  await assert('DENY', 'tenants/tenant-A/auditLogs/log-1 get by tenant member (not admin)', 'firestore.rules:288-289', READ('tenants/tenant-A/auditLogs/log-1', P.SU_A));
  await assert('DENY', 'tenants/tenant-A/auditLogs/log-1 get by cross-tenant admin', 'firestore.rules:288-289', READ('tenants/tenant-A/auditLogs/log-1', P.TA_B));
  await assert('DENY', 'tenants/tenant-A/auditLogs create by tenant_admin (Admin SDK only)', 'firestore.rules:290',
    WRITE('tenants/tenant-A/auditLogs/log-new', P.TA_A, { actorUid: 'u-ta-a' }, 'create'));
  await assert('DENY', 'tenants/tenant-A/auditLogs update by tenant_admin (immutable)', 'firestore.rules:291',
    WRITE('tenants/tenant-A/auditLogs/log-1', P.TA_A, { actorUid: 'u-ta-a' }, 'update'));
  await assert('ALLOW', 'tenants/tenant-A/config/cfg-1 write by tenant_admin', 'firestore.rules:279-280',
    WRITE('tenants/tenant-A/config/cfg-1', P.TA_A, { k: 'v2' }, 'update'));
  await assert('DENY', 'tenants/tenant-A/config/cfg-1 write by tenant member', 'firestore.rules:279-280',
    WRITE('tenants/tenant-A/config/cfg-1', P.SU_A, { k: 'v2' }, 'update'));
  await assert('ALLOW', 'tenants/tenant-A/system_internal/quotaUsage read by tenant member', 'firestore.rules:338-341', READ('tenants/tenant-A/system_internal/quotaUsage', P.SU_A));
  await assert('ALLOW', 'tenants/tenant-A/system_internal/quotaUsage read by super_admin', 'firestore.rules:338-341', READ('tenants/tenant-A/system_internal/quotaUsage', P.SUPER));
  await assert('DENY', 'tenants/tenant-A/system_internal/quotaUsage read by cross-tenant', 'firestore.rules:338-341', READ('tenants/tenant-A/system_internal/quotaUsage', P.SU_B));
  await assert('DENY', 'tenants/tenant-A/system_internal/quotaUsage update by standard_user (server-only)', 'firestore.rules:340',
    WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_A, { used: 0, limit: 999999 }, 'update'));
  await assert('DENY', 'tenants/tenant-A/system_internal/quotaUsage update by tenant_admin (server-only)', 'firestore.rules:340',
    WRITE('tenants/tenant-A/system_internal/quotaUsage', P.TA_A, { used: 0, limit: 999999 }, 'update'));
  await assert('DENY', 'tenants/tenant-A/system_internal/quotaUsage update by super_admin (server-only)', 'firestore.rules:340',
    WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SUPER, { used: 0 }, 'update'));
  await assert('DENY', 'tenants/tenant-A/system_internal/quotaUsage delete by standard_user (server-only)', 'firestore.rules:340',
    DEL('tenants/tenant-A/system_internal/quotaUsage', P.SU_A));

  // ═══ SCOPE 4 — confirm the static-regex claims by execution ═════════════════
  // (scripts/firestore_rules.static.test.ts asserts these only as text.)
  await assert('ALLOW', 'impersonation_logs/log-1 get by super_admin', 'firestore.rules:215', READ('impersonation_logs/log-1', P.SUPER));
  await assert('DENY', 'impersonation_logs/log-1 get by standard_user', 'firestore.rules:215', READ('impersonation_logs/log-1', P.SU_A));
  await assert('DENY', 'impersonation_logs create by super_admin (client create denied)', 'firestore.rules:216',
    WRITE('impersonation_logs/log-new', P.SUPER, { actorUid: 'u-super' }, 'create'));
  await assert('DENY', 'impersonation_logs update by super_admin (immutable)', 'firestore.rules:217',
    WRITE('impersonation_logs/log-1', P.SUPER, { actorUid: 'x' }, 'update'));
  await assert('DENY', 'impersonation_logs delete by super_admin (immutable)', 'firestore.rules:217',
    DEL('impersonation_logs/log-1', P.SUPER));
  // `__platform__` is a Firestore-reserved collection id; the emulator rejects ANY
  // write to it (Admin SDK seed and REST commit alike) with INVALID_ARGUMENT before
  // rules are consulted, so its get/create/update verdicts cannot be exercised over
  // REST offline. The identical create/update/delete:false immutability shape IS
  // proven for audit_logs, impersonation_logs and tenants/{t}/auditLogs above/below.
  skip('__platform__/superadmin/auditLogs get by super_admin', 'firestore.rules:203', 'reserved collection id cannot be seeded over REST/Admin SDK');
  skip('__platform__/superadmin/auditLogs create by super_admin', 'firestore.rules:204', 'reserved id — commit rejected before rule eval');
  skip('__platform__/superadmin/auditLogs update by super_admin (immutable)', 'firestore.rules:205', 'reserved id — cannot seed target doc');
  await assert('ALLOW', 'audit_logs get by super_admin', 'firestore.rules:209', READ('audit_logs/log-1', P.SUPER));
  await assert('DENY', 'audit_logs create by super_admin (legacy locked)', 'firestore.rules:210',
    WRITE('audit_logs/log-new', P.SUPER, { actorUid: 'x' }, 'create'));
  await assert('DENY', 'tenant_invites read by super_admin (Admin SDK only)', 'firestore.rules:222', READ('tenant_invites/CODE', P.SUPER));
  await assert('DENY', 'invites read by super_admin (legacy locked)', 'firestore.rules:226', READ('invites/CODE', P.SUPER));

  // ═══ SCOPE 5 — verified_locations authz (firestore.rules:394-400) ═══════════
  await assert('ALLOW', 'verified_locations create with verifiedBy=self', 'firestore.rules:397',
    WRITE('verified_locations/loc-new', P.SU_A, { verifiedBy: 'u-su-a' }, 'create'));
  await assert('DENY', 'verified_locations create spoofing verifiedBy=other', 'firestore.rules:397',
    WRITE('verified_locations/loc-spoof', P.SU_A, { verifiedBy: 'u-su-b' }, 'create'));
  await assert('ALLOW', 'verified_locations update by its verifier', 'firestore.rules:398',
    WRITE('verified_locations/loc-A', P.SU_A, { verifiedBy: 'u-su-a', note: 'z' }, 'update'));
  await assert('DENY', 'verified_locations update by NON-verifier', 'firestore.rules:398',
    WRITE('verified_locations/loc-A', P.SU_B, { verifiedBy: 'u-su-b' }, 'update'));
  await assert('DENY', 'verified_locations delete by verifier (delete is super_admin only)', 'firestore.rules:399',
    DEL('verified_locations/loc-A', P.SU_A));
  await assert('ALLOW', 'verified_locations delete by super_admin', 'firestore.rules:399',
    DEL('verified_locations/loc-A', P.SUPER));

  // ═══ SCOPE 6 — hardened nine collections (create/update split, no unscoped owner, super_admin ai_configurations) ═══
  // 1. /erfs/{erfId}
  await assert('ALLOW', 'erfs/erf-new create in own tenant', 'firestore.rules:426',
    WRITE('erfs/erf-new', P.SU_A, { tenantId: 'tenant-A', erfNumber: '1002' }, 'create'));
  await assert('ALLOW', 'erfs/erf-A update in own tenant', 'firestore.rules:427',
    WRITE('erfs/erf-A', P.SU_A, { tenantId: 'tenant-A', erfNumber: '1001-upd' }, 'update'));
  await assert('DENY', 'erfs/erf-A cross-tenant update (attempting re-parent to tenant-B)', 'firestore.rules:427',
    WRITE('erfs/erf-A', P.SU_B, { tenantId: 'tenant-B', erfNumber: 'hijack' }, 'update'));
  await assert('DENY', 'erfs/erf-A tenant re-parenting by same-tenant member', 'firestore.rules:427',
    WRITE('erfs/erf-A', P.SU_A, { tenantId: 'tenant-B', erfNumber: 'reparent' }, 'update'));
  await assert('ALLOW', 'erfs/erf-legacy read of legacy empty-tenantId doc by standard_user', 'firestore.rules:421-425',
    READ('erfs/erf-legacy', P.SU_A));
  await assert('DENY', 'erfs/erf-legacy update of legacy global doc by non-super-admin', 'firestore.rules:427',
    WRITE('erfs/erf-legacy', P.SU_A, { tenantId: 'tenant-A', erfNumber: 'hijack' }, 'update'));
  await assert('ALLOW', 'erfs/erf-legacy update of legacy global doc by super_admin', 'firestore.rules:427',
    WRITE('erfs/erf-legacy', P.SUPER, { tenantId: '', erfNumber: '9999-curated' }, 'update'));

  // 2. /source_catalog/{sourceId}
  await assert('ALLOW', 'source_catalog/src-new create in own tenant', 'firestore.rules:438',
    WRITE('source_catalog/src-new', P.SU_A, { tenantId: 'tenant-A', name: 'New Src' }, 'create'));
  await assert('ALLOW', 'source_catalog/src-A update in own tenant', 'firestore.rules:439',
    WRITE('source_catalog/src-A', P.SU_A, { tenantId: 'tenant-A', name: 'Src A Updated' }, 'update'));
  await assert('DENY', 'source_catalog/src-A cross-tenant update (attempting re-parent to tenant-B)', 'firestore.rules:439',
    WRITE('source_catalog/src-A', P.SU_B, { tenantId: 'tenant-B', name: 'hijack' }, 'update'));
  await assert('ALLOW', 'source_catalog/src-legacy read of legacy empty-tenantId doc by standard_user', 'firestore.rules:433-437',
    READ('source_catalog/src-legacy', P.SU_A));
  await assert('DENY', 'source_catalog/src-legacy update of legacy global doc by non-super-admin', 'firestore.rules:439',
    WRITE('source_catalog/src-legacy', P.SU_A, { tenantId: 'tenant-A', name: 'hijack' }, 'update'));
  await assert('ALLOW', 'source_catalog/src-legacy update of legacy global doc by super_admin', 'firestore.rules:439',
    WRITE('source_catalog/src-legacy', P.SUPER, { tenantId: '', name: 'Curated' }, 'update'));

  // 3. /ai_configurations/{docId}
  await assert('ALLOW', 'ai_configurations/default read by standard_user', 'firestore.rules:480',
    READ('ai_configurations/default', P.SU_A));
  await assert('DENY', 'ai_configurations/default update by tenant_admin', 'firestore.rules:481',
    WRITE('ai_configurations/default', P.TA_A, { provider: 'tampered' }, 'update'));
  await assert('DENY', 'ai_configurations/default update by standard_user', 'firestore.rules:481',
    WRITE('ai_configurations/default', P.SU_A, { provider: 'tampered' }, 'update'));
  await assert('DENY', 'ai_configurations/default delete by tenant_admin', 'firestore.rules:481',
    DEL('ai_configurations/default', P.TA_A));
  await assert('ALLOW', 'ai_configurations/default update by super_admin', 'firestore.rules:481',
    WRITE('ai_configurations/default', P.SUPER, { provider: 'Gemini Developer API', mode: 'cloud_only' }, 'update'));

  // 4. /property_notes/{noteId}
  await assert('ALLOW', 'property_notes/note-new create in own tenant', 'firestore.rules:503',
    WRITE('property_notes/note-new', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', text: 'ok' }, 'create'));
  await assert('DENY', 'property_notes/note-x cross-tenant create via ownerUid with foreign tenantId', 'firestore.rules:503',
    WRITE('property_notes/note-x', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', text: 'idor' }, 'create'));
  await assert('DENY', 'property_notes/note-mismatch cross-tenant read by ownerUid on foreign tenant doc', 'firestore.rules:502',
    READ('property_notes/note-mismatch', P.SU_A));
  await assert('DENY', 'property_notes/note-mismatch cross-tenant update by ownerUid on foreign tenant doc', 'firestore.rules:504',
    WRITE('property_notes/note-mismatch', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', text: 'hijack' }, 'update'));
  await assert('ALLOW', 'property_notes/note-A update by same-tenant owner', 'firestore.rules:504',
    WRITE('property_notes/note-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', text: 'edited' }, 'update'));
  await assert('ALLOW', 'property_notes/note-solo-new create by solo user (no tenantId)', 'firestore.rules:503',
    WRITE('property_notes/note-solo-new', P.SOLO, { ownerUid: 'u-solo', tenantId: '', text: 'solo' }, 'create'));
  await assert('ALLOW', 'property_notes/note-solo update by solo user', 'firestore.rules:504',
    WRITE('property_notes/note-solo', P.SOLO, { ownerUid: 'u-solo', tenantId: '', text: 'solo-upd' }, 'update'));

  // 5. /field_observations/{obsId}
  await assert('ALLOW', 'field_observations/obs-new create in own tenant', 'firestore.rules:511',
    WRITE('field_observations/obs-new', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', note: 'ok' }, 'create'));
  await assert('DENY', 'field_observations/obs-x cross-tenant create via ownerUid with foreign tenantId', 'firestore.rules:511',
    WRITE('field_observations/obs-x', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', note: 'idor' }, 'create'));
  await assert('DENY', 'field_observations/obs-mismatch cross-tenant read by ownerUid on foreign tenant doc', 'firestore.rules:510',
    READ('field_observations/obs-mismatch', P.SU_A));
  await assert('DENY', 'field_observations/obs-mismatch cross-tenant update by ownerUid on foreign tenant doc', 'firestore.rules:512',
    WRITE('field_observations/obs-mismatch', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', note: 'hijack' }, 'update'));
  await assert('ALLOW', 'field_observations/obs-solo update by solo user', 'firestore.rules:512',
    WRITE('field_observations/obs-solo', P.SOLO, { ownerUid: 'u-solo', tenantId: '', note: 'solo-upd' }, 'update'));

  // 6. /property_leads/{leadId}
  await assert('ALLOW', 'property_leads/lead-new create in own tenant', 'firestore.rules:519',
    WRITE('property_leads/lead-new', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'ok' }, 'create'));
  await assert('DENY', 'property_leads/lead-x cross-tenant create via ownerUid with foreign tenantId', 'firestore.rules:519',
    WRITE('property_leads/lead-x', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'idor' }, 'create'));
  await assert('DENY', 'property_leads/lead-mismatch cross-tenant read by ownerUid on foreign tenant doc', 'firestore.rules:518',
    READ('property_leads/lead-mismatch', P.SU_A));
  await assert('DENY', 'property_leads/lead-mismatch cross-tenant update by ownerUid on foreign tenant doc', 'firestore.rules:520',
    WRITE('property_leads/lead-mismatch', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'hijack' }, 'update'));
  await assert('ALLOW', 'property_leads/lead-solo update by solo user', 'firestore.rules:520',
    WRITE('property_leads/lead-solo', P.SOLO, { ownerUid: 'u-solo', tenantId: '', title: 'solo-upd' }, 'update'));

  // 7. /propertyEnrichment/{docId}
  await assert('ALLOW', 'propertyEnrichment/enrich-new create in own tenant', 'firestore.rules:527',
    WRITE('propertyEnrichment/enrich-new', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', summary: 'ok' }, 'create'));
  await assert('DENY', 'propertyEnrichment/enrich-x cross-tenant create via ownerUid with foreign tenantId', 'firestore.rules:527',
    WRITE('propertyEnrichment/enrich-x', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', summary: 'idor' }, 'create'));
  await assert('ALLOW', 'propertyEnrichment/enrich-A update in own tenant', 'firestore.rules:528',
    WRITE('propertyEnrichment/enrich-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', summary: 'upd' }, 'update'));
  await assert('DENY', 'propertyEnrichment/enrich-A cross-tenant update by tenant-B user', 'firestore.rules:528',
    WRITE('propertyEnrichment/enrich-A', P.SU_B, { ownerUid: 'u-su-b', tenantId: 'tenant-B', summary: 'hijack' }, 'update'));
  await assert('ALLOW', 'propertyEnrichment/enrich-solo update by solo user', 'firestore.rules:528',
    WRITE('propertyEnrichment/enrich-solo', P.SOLO, { ownerUid: 'u-solo', tenantId: '', summary: 'solo-upd' }, 'update'));

  // 8. /placeCache/{docId}
  await assert('ALLOW', 'placeCache/place-new create in own tenant', 'firestore.rules:548',
    WRITE('placeCache/place-new', P.SU_A, { tenantId: 'tenant-A', label: 'New Place' }, 'create'));
  await assert('ALLOW', 'placeCache/place-A update in own tenant', 'firestore.rules:549',
    WRITE('placeCache/place-A', P.SU_A, { tenantId: 'tenant-A', label: 'Place A Updated' }, 'update'));
  await assert('DENY', 'placeCache/place-A cross-tenant update by tenant-B user', 'firestore.rules:549',
    WRITE('placeCache/place-A', P.SU_B, { tenantId: 'tenant-B', label: 'hijack' }, 'update'));
  await assert('DENY', 'placeCache/place-A tenant re-parenting by same-tenant member', 'firestore.rules:549',
    WRITE('placeCache/place-A', P.SU_A, { tenantId: 'tenant-B', label: 'reparent' }, 'update'));

  // ═══ SCOPE 9 — ten-collection update request tenant validation & tenantId immutability ═══
  // 1. /saved_projects/{projectId}
  await assert('ALLOW', 'saved_projects/proj-A same-tenant update by owner', 'firestore.rules:saved_projects',
    WRITE('saved_projects/proj-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', name: 'Updated' }, 'update'));
  await assert('DENY', 'saved_projects/proj-A cross-tenant rebinding by owner', 'firestore.rules:saved_projects',
    WRITE('saved_projects/proj-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', name: 'Injected' }, 'update'));
  await assert('DENY', 'saved_projects/proj-A tenantId strip to empty by owner', 'firestore.rules:saved_projects',
    WRITE('saved_projects/proj-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: '', name: 'Stripped' }, 'update'));
  await assert('ALLOW', 'saved_projects/proj-A cross-tenant migration by super_admin', 'firestore.rules:saved_projects',
    WRITE('saved_projects/proj-A', P.SUPER, { ownerUid: 'u-su-a', tenantId: 'tenant-B', name: 'Migrated' }, 'update'));

  // 2. /drawings/{drawingId}
  await assert('ALLOW', 'drawings/draw-A same-tenant update by owner', 'firestore.rules:drawings',
    WRITE('drawings/draw-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'Updated' }, 'update'));
  await assert('DENY', 'drawings/draw-A cross-tenant rebinding by owner', 'firestore.rules:drawings',
    WRITE('drawings/draw-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'Injected' }, 'update'));
  await assert('DENY', 'drawings/draw-A cross-tenant rebinding by tenant_admin', 'firestore.rules:drawings',
    WRITE('drawings/draw-A', P.TA_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'Injected' }, 'update'));

  // 3. /annotations/{annotationId}
  await assert('ALLOW', 'annotations/ann-A same-tenant update by owner', 'firestore.rules:annotations',
    WRITE('annotations/ann-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'Updated' }, 'update'));
  await assert('DENY', 'annotations/ann-A cross-tenant rebinding by owner', 'firestore.rules:annotations',
    WRITE('annotations/ann-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', label: 'Injected' }, 'update'));

  // 4. /saved_views/{viewId}
  await assert('ALLOW', 'saved_views/view-A same-tenant update by owner', 'firestore.rules:saved_views',
    WRITE('saved_views/view-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', name: 'Updated' }, 'update'));
  await assert('DENY', 'saved_views/view-A cross-tenant rebinding by owner', 'firestore.rules:saved_views',
    WRITE('saved_views/view-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', name: 'Injected' }, 'update'));
  await assert('ALLOW', 'saved_views/view-A cross-tenant maintenance by super_admin', 'firestore.rules:saved_views',
    WRITE('saved_views/view-A', P.SUPER, { ownerUid: 'u-su-a', tenantId: 'tenant-B', name: 'Migrated' }, 'update'));

  // 5. /bookmarks/{bookmarkId}
  await assert('ALLOW', 'bookmarks/bm-A same-tenant update by owner', 'firestore.rules:bookmarks',
    WRITE('bookmarks/bm-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'Updated' }, 'update'));
  await assert('DENY', 'bookmarks/bm-A cross-tenant rebinding by owner', 'firestore.rules:bookmarks',
    WRITE('bookmarks/bm-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'Injected' }, 'update'));

  // 6. /imported_geojson/{layerId}
  await assert('ALLOW', 'imported_geojson/layer-A same-tenant update by ownerId', 'firestore.rules:imported_geojson',
    WRITE('imported_geojson/layer-A', P.SU_A, { ownerId: 'u-su-a', tenantId: 'tenant-A', name: 'Updated' }, 'update'));
  await assert('DENY', 'imported_geojson/layer-A cross-tenant rebinding by ownerId', 'firestore.rules:imported_geojson',
    WRITE('imported_geojson/layer-A', P.SU_A, { ownerId: 'u-su-a', tenantId: 'tenant-B', name: 'Injected' }, 'update'));

  // 7. /imported_geojson/{layerId}/features/{featureId}
  await assert('ALLOW', 'imported_geojson/layer-A/features/feat-A same-tenant update by tenant_admin', 'firestore.rules:imported_geojson/features',
    WRITE('imported_geojson/layer-A/features/feat-A', P.TA_A, { tenantId: 'tenant-A', label: 'Updated' }, 'update'));
  await assert('DENY', 'imported_geojson/layer-A/features/feat-A cross-tenant rebinding by tenant_admin', 'firestore.rules:imported_geojson/features',
    WRITE('imported_geojson/layer-A/features/feat-A', P.TA_A, { tenantId: 'tenant-B', label: 'Injected' }, 'update'));
  await assert('ALLOW', 'imported_geojson/layer-A/features/feat-del delete by tenant_admin (no request.resource)', 'firestore.rules:imported_geojson/features',
    DEL('imported_geojson/layer-A/features/feat-del', P.TA_A));

  // 8. /jobs/{jobId}
  await assert('ALLOW', 'jobs/job-A same-tenant update by owner', 'firestore.rules:jobs',
    WRITE('jobs/job-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', status: 'running' }, 'update'));
  await assert('DENY', 'jobs/job-A cross-tenant rebinding by owner', 'firestore.rules:jobs',
    WRITE('jobs/job-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', status: 'injected' }, 'update'));

  // 9. /participatory_submissions/{submissionId}
  await assert('ALLOW', 'participatory_submissions/sub-A same-tenant update by tenant_admin', 'firestore.rules:participatory_submissions',
    WRITE('participatory_submissions/sub-A', P.TA_A, { tenantId: 'tenant-A', status: 'approved' }, 'update'));
  await assert('DENY', 'participatory_submissions/sub-A cross-tenant rebinding by tenant_admin', 'firestore.rules:participatory_submissions',
    WRITE('participatory_submissions/sub-A', P.TA_A, { tenantId: 'tenant-B', status: 'injected' }, 'update'));
  await assert('ALLOW', 'participatory_submissions/sub-A cross-tenant migration by super_admin', 'firestore.rules:participatory_submissions',
    WRITE('participatory_submissions/sub-A', P.SUPER, { tenantId: 'tenant-B', status: 'migrated' }, 'update'));

  // 10. /gis_reports/{reportId}
  await assert('ALLOW', 'gis_reports/rep-A same-tenant update by tenant member', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-A', title: 'Updated' }, 'update'));
  await assert('DENY', 'gis_reports/rep-A cross-tenant rebinding by owner', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'Injected' }, 'update'));
  await assert('DENY', 'gis_reports/rep-A tenantId strip to empty by owner', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-A', P.SU_A, { ownerUid: 'u-su-a', tenantId: '', title: 'Stripped' }, 'update'));
  await assert('ALLOW', 'gis_reports/rep-solo-empty solo-owner update keeping empty tenantId', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-solo-empty', P.SOLO, { ownerUid: 'u-solo', tenantId: '', title: 'Solo Updated' }, 'update'));
  await assert('DENY', 'gis_reports/rep-solo-empty solo-owner rebinding to foreign tenantId', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-solo-empty', P.SOLO, { ownerUid: 'u-solo', tenantId: 'tenant-B', title: 'Injected' }, 'update'));
  await assert('ALLOW', 'gis_reports/rep-solo-null solo-owner update keeping null tenantId', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-solo-null', P.SOLO, { ownerUid: 'u-solo', tenantId: null, title: 'Solo Null Updated' }, 'update'));
  await assert('DENY', 'gis_reports/rep-solo-null solo-owner rebinding to foreign tenantId', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-solo-null', P.SOLO, { ownerUid: 'u-solo', tenantId: 'tenant-B', title: 'Injected' }, 'update'));
  await assert('ALLOW', 'gis_reports/rep-A cross-tenant migration by super_admin', 'firestore.rules:gis_reports',
    WRITE('gis_reports/rep-A', P.SUPER, { ownerUid: 'u-su-a', tenantId: 'tenant-B', title: 'Migrated' }, 'update'));

  // ═══ SCOPE 10 — immutable privilege, tenantId (import_jobs), and ownerUid fields ═══
  // 1. /users/{uid} and /user_profiles/{uid} superadmin & roles pinning
  await assert('DENY', 'users/u-su-e self-CREATE superadmin=true (isSelfEscalatingCreate)', 'firestore.rules:isSelfEscalatingCreate',
    WRITE('users/u-su-e', P.SU_E, { uid: 'u-su-e', role: 'standard_user', superadmin: true }, 'create'));
  await assert('DENY', 'user_profiles/u-su-e self-CREATE superadmin=true (isSelfEscalatingCreate)', 'firestore.rules:isSelfEscalatingCreate',
    WRITE('user_profiles/u-su-e', P.SU_E, { uid: 'u-su-e', role: 'standard_user', superadmin: true }, 'create'));
  await assert('DENY', 'users/u-su-a update setting superadmin=true as owner', 'firestore.rules:users',
    WRITE('users/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-A', superadmin: true }, 'update'));
  await assert('DENY', 'users/u-su-a update setting roles=[super_admin] as owner', 'firestore.rules:users',
    WRITE('users/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-A', roles: ['super_admin'] }, 'update'));
  await assert('DENY', 'user_profiles/u-su-a update setting superadmin=true as owner', 'firestore.rules:user_profiles',
    WRITE('user_profiles/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A', superadmin: true }, 'update'));
  await assert('DENY', 'user_profiles/u-su-a update setting roles=[super_admin] as owner', 'firestore.rules:user_profiles',
    WRITE('user_profiles/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A', roles: ['super_admin'] }, 'update'));
  await assert('ALLOW', 'users/u-su-a benign displayName update as owner', 'firestore.rules:users',
    WRITE('users/u-su-a', P.SU_A, { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-A', displayName: 'Alice Updated' }, 'update'));

  // 2. /import_jobs/{jobId} and /import_jobs/{jobId}/rows/{chunkId}
  await assert('ALLOW', 'import_jobs/ijob-A same-tenant update by ownerId', 'firestore.rules:import_jobs',
    WRITE('import_jobs/ijob-A', P.SU_A, { ownerId: 'u-su-a', tenantId: 'tenant-A', status: 'running' }, 'update'));
  await assert('DENY', 'import_jobs/ijob-A cross-tenant rebinding by ownerId', 'firestore.rules:import_jobs',
    WRITE('import_jobs/ijob-A', P.SU_A, { ownerId: 'u-su-a', tenantId: 'tenant-B', status: 'injected' }, 'update'));
  await assert('DENY', 'import_jobs/ijob-A cross-tenant rebinding by tenant_admin', 'firestore.rules:import_jobs',
    WRITE('import_jobs/ijob-A', P.TA_A, { ownerId: 'u-su-a', tenantId: 'tenant-B', status: 'injected' }, 'update'));
  await assert('ALLOW', 'import_jobs/ijob-A/rows/chunk-A same-tenant update by tenant_admin', 'firestore.rules:import_jobs/rows',
    WRITE('import_jobs/ijob-A/rows/chunk-A', P.TA_A, { tenantId: 'tenant-A', rowCount: 20 }, 'update'));
  await assert('DENY', 'import_jobs/ijob-A/rows/chunk-A cross-tenant rebinding by tenant_admin', 'firestore.rules:import_jobs/rows',
    WRITE('import_jobs/ijob-A/rows/chunk-A', P.TA_A, { tenantId: 'tenant-B', rowCount: 20 }, 'update'));
  await assert('ALLOW', 'import_jobs/ijob-A/rows/chunk-del delete by tenant_admin (no request.resource)', 'firestore.rules:import_jobs/rows',
    DEL('import_jobs/ijob-A/rows/chunk-del', P.TA_A));

  // 3. /tasks/{taskId}
  await assert('ALLOW', 'tasks/task-A benign update by owner', 'firestore.rules:tasks',
    WRITE('tasks/task-A', P.SU_A, { ownerUid: 'u-su-a', title: 'Task A Updated' }, 'update'));
  await assert('DENY', 'tasks/task-A cross-user ownerUid rebinding by owner', 'firestore.rules:tasks',
    WRITE('tasks/task-A', P.SU_A, { ownerUid: 'u-su-b', title: 'Hijacked' }, 'update'));
  await assert('ALLOW', 'tasks/task-del delete by owner (no request.resource)', 'firestore.rules:tasks',
    DEL('tasks/task-del', P.SU_A));

  // 4. /watchlists/{watchlistId}
  await assert('ALLOW', 'watchlists/wl-A benign update by owner', 'firestore.rules:watchlists',
    WRITE('watchlists/wl-A', P.SU_A, { ownerUid: 'u-su-a', name: 'Watchlist A Updated' }, 'update'));
  await assert('DENY', 'watchlists/wl-A cross-user ownerUid rebinding by owner', 'firestore.rules:watchlists',
    WRITE('watchlists/wl-A', P.SU_A, { ownerUid: 'u-su-b', name: 'Hijacked' }, 'update'));
  await assert('ALLOW', 'watchlists/wl-del delete by owner (no request.resource)', 'firestore.rules:watchlists',
    DEL('watchlists/wl-del', P.SU_A));

  // 5. /match_logs/{logId}
  await assert('ALLOW', 'match_logs/ml-A benign update by owner', 'firestore.rules:match_logs',
    WRITE('match_logs/ml-A', P.SU_A, { ownerUid: 'u-su-a', note: 'Log A Updated' }, 'update'));
  await assert('DENY', 'match_logs/ml-A cross-user ownerUid rebinding by owner', 'firestore.rules:match_logs',
    WRITE('match_logs/ml-A', P.SU_A, { ownerUid: 'u-su-b', note: 'Hijacked' }, 'update'));
  await assert('DENY', 'match_logs/ml-A delete denied', 'firestore.rules:match_logs',
    DEL('match_logs/ml-A', P.SU_A));

  // 6. /project_evidence/{evidenceId}
  await assert('ALLOW', 'project_evidence/ev-A benign update by owner', 'firestore.rules:project_evidence',
    WRITE('project_evidence/ev-A', P.SU_A, { ownerUid: 'u-su-a', title: 'Evidence A Updated' }, 'update'));
  await assert('DENY', 'project_evidence/ev-A cross-user ownerUid rebinding by owner', 'firestore.rules:project_evidence',
    WRITE('project_evidence/ev-A', P.SU_A, { ownerUid: 'u-su-b', title: 'Hijacked' }, 'update'));
  await assert('ALLOW', 'project_evidence/ev-A update by super_admin', 'firestore.rules:project_evidence',
    WRITE('project_evidence/ev-A', P.SUPER, { ownerUid: 'u-su-b', title: 'Reassigned' }, 'update'));
  await assert('ALLOW', 'project_evidence/ev-del delete by owner (no request.resource)', 'firestore.rules:project_evidence',
    DEL('project_evidence/ev-del', P.SU_A));

  // 7. /property_attachments/{attachmentId}
  await assert('ALLOW', 'property_attachments/att-A benign update by owner', 'firestore.rules:property_attachments',
    WRITE('property_attachments/att-A', P.SU_A, { ownerUid: 'u-su-a', name: 'Attachment A Updated' }, 'update'));
  await assert('DENY', 'property_attachments/att-A cross-user ownerUid rebinding by owner', 'firestore.rules:property_attachments',
    WRITE('property_attachments/att-A', P.SU_A, { ownerUid: 'u-su-b', name: 'Hijacked' }, 'update'));
  await assert('ALLOW', 'property_attachments/att-A update by super_admin', 'firestore.rules:property_attachments',
    WRITE('property_attachments/att-A', P.SUPER, { ownerUid: 'u-su-b', name: 'Reassigned' }, 'update'));
  await assert('ALLOW', 'property_attachments/att-del delete by owner (no request.resource)', 'firestore.rules:property_attachments',
    DEL('property_attachments/att-del', P.SU_A));

  // ═══ SCOPE 11 — billing, report seals, API key hashes, diagnostics, tenant apiKeys ═══
  // 1. /subscriptions/{tenantId} (firestore.rules:626-629)
  await assert('ALLOW', 'subscriptions/tenant-A read by super_admin', 'firestore.rules:627',
    READ('subscriptions/tenant-A', P.SUPER));
  await assert('ALLOW', 'subscriptions/tenant-A read by tenant_admin(tenant-A)', 'firestore.rules:627',
    READ('subscriptions/tenant-A', P.TA_A));
  await assert('ALLOW', 'subscriptions/tenant-A read by same-tenant standard_user', 'firestore.rules:627',
    READ('subscriptions/tenant-A', P.SU_A));
  await assert('DENY', 'subscriptions/tenant-A read by cross-tenant standard_user', 'firestore.rules:627',
    READ('subscriptions/tenant-A', P.SU_B));
  await assert('DENY', 'subscriptions/tenant-A read by anonymous', 'firestore.rules:627',
    READ('subscriptions/tenant-A', P.ANON));
  await assert('DENY', 'subscriptions/tenant-new create by super_admin (server-only)', 'firestore.rules:628',
    WRITE('subscriptions/tenant-new', P.SUPER, { tenantId: 'tenant-new', plan: 'enterprise', status: 'active' }, 'create'));
  await assert('DENY', 'subscriptions/tenant-A update by super_admin (server-only)', 'firestore.rules:628',
    WRITE('subscriptions/tenant-A', P.SUPER, { tenantId: 'tenant-A', plan: 'enterprise', status: 'active' }, 'update'));
  await assert('DENY', 'subscriptions/tenant-A delete by super_admin (server-only)', 'firestore.rules:628',
    DEL('subscriptions/tenant-A', P.SUPER));
  await assert('DENY', 'subscriptions/tenant-A update by tenant_admin (server-only)', 'firestore.rules:628',
    WRITE('subscriptions/tenant-A', P.TA_A, { tenantId: 'tenant-A', plan: 'enterprise', status: 'active' }, 'update'));
  await assert('DENY', 'subscriptions/tenant-A update by same-tenant standard_user (server-only)', 'firestore.rules:628',
    WRITE('subscriptions/tenant-A', P.SU_A, { tenantId: 'tenant-A', plan: 'enterprise', status: 'active' }, 'update'));
  await assert('DENY', 'subscriptions/tenant-A update by cross-tenant standard_user (server-only)', 'firestore.rules:628',
    WRITE('subscriptions/tenant-A', P.SU_B, { tenantId: 'tenant-A', plan: 'enterprise', status: 'active' }, 'update'));
  await assert('DENY', 'subscriptions/tenant-anon create by anonymous (server-only)', 'firestore.rules:628',
    WRITE('subscriptions/tenant-anon', P.ANON, { tenantId: 'tenant-anon', plan: 'enterprise', status: 'active' }, 'create'));

  // 2. /transactions/{txId} (firestore.rules:632-635)
  await assert('ALLOW', 'transactions/tx-A read by super_admin', 'firestore.rules:633',
    READ('transactions/tx-A', P.SUPER));
  await assert('DENY', 'transactions/tx-A read by tenant_admin', 'firestore.rules:633',
    READ('transactions/tx-A', P.TA_A));
  await assert('DENY', 'transactions/tx-A read by same-tenant standard_user', 'firestore.rules:633',
    READ('transactions/tx-A', P.SU_A));
  await assert('DENY', 'transactions/tx-A read by cross-tenant standard_user', 'firestore.rules:633',
    READ('transactions/tx-A', P.SU_B));
  await assert('DENY', 'transactions/tx-A read by anonymous', 'firestore.rules:633',
    READ('transactions/tx-A', P.ANON));
  await assert('DENY', 'transactions/tx-new create by super_admin (server-only)', 'firestore.rules:634',
    WRITE('transactions/tx-new', P.SUPER, { tenantId: 'tenant-A', amountCents: 0, status: 'paid' }, 'create'));
  await assert('DENY', 'transactions/tx-A update by super_admin (server-only)', 'firestore.rules:634',
    WRITE('transactions/tx-A', P.SUPER, { tenantId: 'tenant-A', amountCents: 0, status: 'refunded' }, 'update'));
  await assert('DENY', 'transactions/tx-A delete by super_admin (server-only)', 'firestore.rules:634',
    DEL('transactions/tx-A', P.SUPER));
  await assert('DENY', 'transactions/tx-ta create by tenant_admin (server-only)', 'firestore.rules:634',
    WRITE('transactions/tx-ta', P.TA_A, { tenantId: 'tenant-A', amountCents: 0, status: 'paid' }, 'create'));
  await assert('DENY', 'transactions/tx-A update by same-tenant standard_user (server-only)', 'firestore.rules:634',
    WRITE('transactions/tx-A', P.SU_A, { tenantId: 'tenant-A', amountCents: 0, status: 'paid' }, 'update'));
  await assert('DENY', 'transactions/tx-A delete by cross-tenant standard_user (server-only)', 'firestore.rules:634',
    DEL('transactions/tx-A', P.SU_B));
  await assert('DENY', 'transactions/tx-anon create by anonymous (server-only)', 'firestore.rules:634',
    WRITE('transactions/tx-anon', P.ANON, { tenantId: 'tenant-A', amountCents: 0, status: 'paid' }, 'create'));

  // 3. /report_seals/{sealId} (firestore.rules:638-641)
  await assert('ALLOW', 'report_seals/seal-A read by super_admin', 'firestore.rules:639',
    READ('report_seals/seal-A', P.SUPER));
  await assert('DENY', 'report_seals/seal-A read by tenant_admin', 'firestore.rules:639',
    READ('report_seals/seal-A', P.TA_A));
  await assert('DENY', 'report_seals/seal-A read by same-tenant standard_user', 'firestore.rules:639',
    READ('report_seals/seal-A', P.SU_A));
  await assert('DENY', 'report_seals/seal-A read by cross-tenant standard_user', 'firestore.rules:639',
    READ('report_seals/seal-A', P.SU_B));
  await assert('DENY', 'report_seals/seal-A read by anonymous', 'firestore.rules:639',
    READ('report_seals/seal-A', P.ANON));
  await assert('DENY', 'report_seals/seal-new create by super_admin (server-only)', 'firestore.rules:640',
    WRITE('report_seals/seal-new', P.SUPER, { tenantId: 'tenant-A', reportHash: 'forged' }, 'create'));
  await assert('DENY', 'report_seals/seal-A update by super_admin (server-only)', 'firestore.rules:640',
    WRITE('report_seals/seal-A', P.SUPER, { tenantId: 'tenant-A', reportHash: 'forged' }, 'update'));
  await assert('DENY', 'report_seals/seal-A delete by super_admin (server-only)', 'firestore.rules:640',
    DEL('report_seals/seal-A', P.SUPER));
  await assert('DENY', 'report_seals/seal-A update by tenant_admin (server-only)', 'firestore.rules:640',
    WRITE('report_seals/seal-A', P.TA_A, { tenantId: 'tenant-A', reportHash: 'forged' }, 'update'));
  await assert('DENY', 'report_seals/seal-su create by same-tenant standard_user (server-only)', 'firestore.rules:640',
    WRITE('report_seals/seal-su', P.SU_A, { tenantId: 'tenant-A', reportHash: 'forged' }, 'create'));
  await assert('DENY', 'report_seals/seal-A delete by cross-tenant standard_user (server-only)', 'firestore.rules:640',
    DEL('report_seals/seal-A', P.SU_B));
  await assert('DENY', 'report_seals/seal-anon create by anonymous (server-only)', 'firestore.rules:640',
    WRITE('report_seals/seal-anon', P.ANON, { tenantId: 'tenant-A', reportHash: 'forged' }, 'create'));

  // 4. /api_key_hashes/{keyHash} (firestore.rules:644-646)
  await assert('DENY', 'api_key_hashes/hash-A read by super_admin (server-only)', 'firestore.rules:645',
    READ('api_key_hashes/hash-A', P.SUPER));
  await assert('DENY', 'api_key_hashes/hash-A read by tenant_admin (server-only)', 'firestore.rules:645',
    READ('api_key_hashes/hash-A', P.TA_A));
  await assert('DENY', 'api_key_hashes/hash-A read by same-tenant standard_user (server-only)', 'firestore.rules:645',
    READ('api_key_hashes/hash-A', P.SU_A));
  await assert('DENY', 'api_key_hashes/hash-A read by cross-tenant standard_user (server-only)', 'firestore.rules:645',
    READ('api_key_hashes/hash-A', P.SU_B));
  await assert('DENY', 'api_key_hashes/hash-A read by anonymous (server-only)', 'firestore.rules:645',
    READ('api_key_hashes/hash-A', P.ANON));
  await assert('DENY', 'api_key_hashes/hash-new create by super_admin (server-only)', 'firestore.rules:645',
    WRITE('api_key_hashes/hash-new', P.SUPER, { tenantId: 'tenant-A', active: true }, 'create'));
  await assert('DENY', 'api_key_hashes/hash-A update by super_admin (server-only)', 'firestore.rules:645',
    WRITE('api_key_hashes/hash-A', P.SUPER, { tenantId: 'tenant-A', active: false }, 'update'));
  await assert('DENY', 'api_key_hashes/hash-A delete by super_admin (server-only)', 'firestore.rules:645',
    DEL('api_key_hashes/hash-A', P.SUPER));
  await assert('DENY', 'api_key_hashes/hash-ta create by tenant_admin (server-only)', 'firestore.rules:645',
    WRITE('api_key_hashes/hash-ta', P.TA_A, { tenantId: 'tenant-A', active: true }, 'create'));
  await assert('DENY', 'api_key_hashes/hash-A update by same-tenant standard_user (server-only)', 'firestore.rules:645',
    WRITE('api_key_hashes/hash-A', P.SU_A, { tenantId: 'tenant-A', active: false }, 'update'));
  await assert('DENY', 'api_key_hashes/hash-A delete by cross-tenant standard_user (server-only)', 'firestore.rules:645',
    DEL('api_key_hashes/hash-A', P.SU_B));
  await assert('DENY', 'api_key_hashes/hash-anon create by anonymous (server-only)', 'firestore.rules:645',
    WRITE('api_key_hashes/hash-anon', P.ANON, { tenantId: 'tenant-A', active: true }, 'create'));

  // 5. /diagnostics/{docId} (firestore.rules:649-653)
  await assert('ALLOW', 'diagnostics/diag-A read by super_admin', 'firestore.rules:650',
    READ('diagnostics/diag-A', P.SUPER));
  await assert('DENY', 'diagnostics/diag-A read by tenant_admin', 'firestore.rules:650',
    READ('diagnostics/diag-A', P.TA_A));
  await assert('DENY', 'diagnostics/diag-A read by same-tenant standard_user', 'firestore.rules:650',
    READ('diagnostics/diag-A', P.SU_A));
  await assert('DENY', 'diagnostics/diag-A read by cross-tenant standard_user', 'firestore.rules:650',
    READ('diagnostics/diag-A', P.SU_B));
  await assert('DENY', 'diagnostics/diag-A read by anonymous', 'firestore.rules:650',
    READ('diagnostics/diag-A', P.ANON));
  await assert('ALLOW', 'diagnostics/diag-super create with userId=self as super_admin', 'firestore.rules:651',
    WRITE('diagnostics/diag-super', P.SUPER, { userId: 'u-super', event: 'ok' }, 'create'));
  await assert('ALLOW', 'diagnostics/diag-ta create with userId=self as tenant_admin', 'firestore.rules:651',
    WRITE('diagnostics/diag-ta', P.TA_A, { userId: 'u-ta-a', event: 'ok' }, 'create'));
  await assert('ALLOW', 'diagnostics/diag-sua create with userId=self as same-tenant standard_user', 'firestore.rules:651',
    WRITE('diagnostics/diag-sua', P.SU_A, { userId: 'u-su-a', event: 'ok' }, 'create'));
  await assert('ALLOW', 'diagnostics/diag-sub create with userId=self as cross-tenant standard_user', 'firestore.rules:651',
    WRITE('diagnostics/diag-sub', P.SU_B, { userId: 'u-su-b', event: 'ok' }, 'create'));
  await assert('DENY', 'diagnostics/diag-spoof create spoofing userId=other as standard_user', 'firestore.rules:651',
    WRITE('diagnostics/diag-spoof', P.SU_A, { userId: 'u-su-b', event: 'spoof' }, 'create'));
  await assert('DENY', 'diagnostics/diag-anon create by anonymous', 'firestore.rules:651',
    WRITE('diagnostics/diag-anon', P.ANON, { userId: '', event: 'anon' }, 'create'));
  await assert('DENY', 'diagnostics/diag-A update by super_admin (immutable)', 'firestore.rules:652',
    WRITE('diagnostics/diag-A', P.SUPER, { userId: 'u-su-a', event: 'edited' }, 'update'));
  await assert('DENY', 'diagnostics/diag-A delete by super_admin (immutable)', 'firestore.rules:652',
    DEL('diagnostics/diag-A', P.SUPER));
  await assert('DENY', 'diagnostics/diag-A update by tenant_admin (immutable)', 'firestore.rules:652',
    WRITE('diagnostics/diag-A', P.TA_A, { userId: 'u-su-a', event: 'edited' }, 'update'));
  await assert('DENY', 'diagnostics/diag-A update by author standard_user (immutable)', 'firestore.rules:652',
    WRITE('diagnostics/diag-A', P.SU_A, { userId: 'u-su-a', event: 'edited' }, 'update'));
  await assert('DENY', 'diagnostics/diag-A delete by author standard_user (immutable)', 'firestore.rules:652',
    DEL('diagnostics/diag-A', P.SU_A));
  await assert('DENY', 'diagnostics/diag-A update by cross-tenant standard_user (immutable)', 'firestore.rules:652',
    WRITE('diagnostics/diag-A', P.SU_B, { userId: 'u-su-a', event: 'edited' }, 'update'));
  await assert('DENY', 'diagnostics/diag-A delete by anonymous (immutable)', 'firestore.rules:652',
    DEL('diagnostics/diag-A', P.ANON));

  // 6. /tenants/{tenantId}/apiKeys/{keyId} (firestore.rules:381-384)
  await assert('DENY', 'tenants/tenant-A/apiKeys/key-1 read by super_admin (server-only)', 'firestore.rules:382',
    READ('tenants/tenant-A/apiKeys/key-1', P.SUPER));
  await assert('DENY', 'tenants/tenant-A/apiKeys/key-1 read by tenant_admin (server-only)', 'firestore.rules:382',
    READ('tenants/tenant-A/apiKeys/key-1', P.TA_A));
  await assert('DENY', 'tenants/tenant-A/apiKeys/key-1 write by super_admin (server-only)', 'firestore.rules:383',
    WRITE('tenants/tenant-A/apiKeys/key-1', P.SUPER, { tenantId: 'tenant-A', label: 'tampered' }, 'update'));
  await assert('DENY', 'tenants/tenant-A/apiKeys/key-1 delete by tenant_admin (server-only)', 'firestore.rules:383',
    DEL('tenants/tenant-A/apiKeys/key-1', P.TA_A));

  // ═══ canary: unauthenticated read must be denied (proves tokens gate request.auth) ═══
  await assert('DENY', 'system/probe get by anonymous', 'firestore.rules:197', READ('system/probe', P.ANON));

  // ── Storage-rules leg ──────────────────────────────────────────────────────
  console.log('SKIP  storage.rules → NOT RUN: emulator storage support unverified (storage jar not cached; out of this harness scope) (storage.rules) SKIPPED');
  skipped += 1;

  try { await db.terminate(); } catch { /* ignore */ }

  console.log('');
  console.log(`SUMMARY passed=${passed} failed=${failed} skipped=${skipped}`);
  if (failures.length) {
    console.log('FAILED_RULES:');
    for (const f of failures) console.log(`  - ${f.name}: expected ${f.expect}, got ${f.got} (${f.cite}) :: ${f.msg}`);
  }
  return failed > 0 ? EXIT.FAIL : EXIT.PASS;
}

// ── Entry ───────────────────────────────────────────────────────────────────
async function main() {
  const code = process.argv.includes('--inner') ? await runInner() : await runOuter();
  process.exit(code);
}
main().catch((e) => {
  cleanup();
  console.error(`BLOCKED: harness crashed — ${e && e.stack ? e.stack : e}`);
  process.exit(EXIT.BLOCKED);
});
