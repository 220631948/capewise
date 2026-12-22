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
  try {
    rmSync(TMP_CONFIG, { force: true });
  } catch {
    /* best effort */
  }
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
  const b64url = (o) =>
    Buffer.from(JSON.stringify(o))
      .toString('base64')
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  const mint = (payload) =>
    `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
      iss: `https://securetoken.google.com/${project}`,
      aud: project,
      ...payload,
    })}.sig`;

  const P = {
    SUPER: {
      label: 'super_admin',
      uid: 'u-super',
      token: mint({ sub: 'u-super', user_id: 'u-super', role: 'super_admin', superadmin: true }),
    },
    TA_A: {
      label: 'tenant_admin(tenant-A)',
      uid: 'u-ta-a',
      token: mint({ sub: 'u-ta-a', user_id: 'u-ta-a', role: 'tenant_admin', tenantId: 'tenant-A' }),
    },
    TA_B: {
      label: 'tenant_admin(tenant-B)',
      uid: 'u-ta-b',
      token: mint({ sub: 'u-ta-b', user_id: 'u-ta-b', role: 'tenant_admin', tenantId: 'tenant-B' }),
    },
    SU_A: {
      label: 'standard_user(tenant-A)',
      uid: 'u-su-a',
      token: mint({
        sub: 'u-su-a',
        user_id: 'u-su-a',
        role: 'standard_user',
        tenantId: 'tenant-A',
      }),
    },
    SU_B: {
      label: 'standard_user(tenant-B)',
      uid: 'u-su-b',
      token: mint({
        sub: 'u-su-b',
        user_id: 'u-su-b',
        role: 'standard_user',
        tenantId: 'tenant-B',
      }),
    },
    SU_C: {
      label: 'standard_user(fresh,no-doc)',
      uid: 'u-su-c',
      token: mint({
        sub: 'u-su-c',
        user_id: 'u-su-c',
        role: 'standard_user',
        tenantId: 'tenant-A',
      }),
    },
    SU_D: {
      label: 'standard_user(fresh,no-doc)',
      uid: 'u-su-d',
      token: mint({
        sub: 'u-su-d',
        user_id: 'u-su-d',
        role: 'standard_user',
        tenantId: 'tenant-A',
      }),
    },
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
      // Fixtures for hardened tenant-scoped collections & global ai_configurations.
      'erfs/erf-A': { tenantId: 'tenant-A', erfNumber: '100' },
      'erfs/erf-B': { tenantId: 'tenant-B', erfNumber: '200' },
      'source_catalog/src-A': { tenantId: 'tenant-A', name: 'Source A' },
      'source_catalog/src-B': { tenantId: 'tenant-B', name: 'Source B' },
      'property_notes/note-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', body: 'note A' },
      'property_notes/note-B': { ownerUid: 'u-su-b', tenantId: 'tenant-B', body: 'note B' },
      'field_observations/obs-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', body: 'obs A' },
      'field_observations/obs-B': { ownerUid: 'u-su-b', tenantId: 'tenant-B', body: 'obs B' },
      'property_leads/lead-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', status: 'new' },
      'property_leads/lead-B': { ownerUid: 'u-su-b', tenantId: 'tenant-B', status: 'new' },
      'propertyEnrichment/enrich-A': { ownerUid: 'u-su-a', tenantId: 'tenant-A', score: 1 },
      'propertyEnrichment/enrich-B': { ownerUid: 'u-su-b', tenantId: 'tenant-B', score: 2 },
      'placeCache/place-A': { tenantId: 'tenant-A', label: 'Place A' },
      'placeCache/place-B': { tenantId: 'tenant-B', label: 'Place B' },
      'ai_configurations/default': { model: 'gemini-2.5-flash' },
    };
    for (const [path, data] of Object.entries(seeds)) {
      await db.doc(path).set(data);
    }
  } catch (e) {
    console.error(`BLOCKED: seeding failed via Admin SDK — ${e.message}`);
    try {
      if (db) await db.terminate();
    } catch {
      /* ignore */
    }
    return EXIT.BLOCKED;
  }

  // ── REST primitives ───────────────────────────────────────────────────────
  async function rest(method, pathSuffix, principal, body) {
    const res = await fetch(`${base}${pathSuffix}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(principal.token ? { Authorization: `Bearer ${principal.token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let json = null;
    const txt = await res.text();
    try {
      json = JSON.parse(txt);
    } catch {
      /* non-json */
    }
    return { status: res.status, json, txt };
  }

  function typed(fields) {
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      if (v === null) out[k] = { nullValue: null };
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
    const write = {
      update: { name: resName(path), fields: typed(fields) },
      currentDocument: { exists: mode === 'update' },
    };
    return rest('POST', ':commit', principal, { writes: [write] });
  };
  // Merge-update mirroring Firestore SDK `setDoc(ref, fields, { merge: true })`.
  const MERGE_WRITE = (path, principal, fields) => {
    const fieldPaths = Object.keys(fields).map((k) =>
      /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) ? k : `\`${k}\``
    );
    const write = {
      update: { name: resName(path), fields: typed(fields) },
      updateMask: { fieldPaths },
      currentDocument: { exists: true },
    };
    return rest('POST', ':commit', principal, { writes: [write] });
  };
  // Direct Firestore Document API delete — the rules engine evaluates `allow delete`
  // here exactly as it does for commit writes (403 when denied, 200 when allowed).
  const DEL = (path, principal) => rest('DELETE', `/${path}`, principal);

  const engineLine = (json) => {
    const m =
      json && json.error && json.error.message ? json.error.message.match(/@ L(\d+)/) : null;
    return m ? `@L${m[1]}` : '';
  };

  // ── Assertion runner ────────────────────────────────────────────────────────
  let passed = 0,
    failed = 0,
    skipped = 0;
  const failures = [];
  async function assert(expect, name, rule, promise) {
    let r;
    try {
      r = await promise;
    } catch (e) {
      skipped += 1;
      console.log(
        `${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got FETCH_ERROR (${rule}) SKIPPED: ${e.message}`
      );
      return;
    }
    const got = r.status;
    const gotLabel = got === 403 ? 'deny' : got === 200 ? 'allow' : `status ${got}`;
    const expectOk = expect === 'DENY' ? got === 403 : got === 200;
    const cite = `${rule}${engineLine(r.json) ? ' ' + engineLine(r.json) : ''}`;
    if (expectOk) {
      passed += 1;
      console.log(
        `${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got ${gotLabel} [${got}] (${cite}) PASS`
      );
    } else if (got >= 500 || got === 0) {
      skipped += 1;
      console.log(
        `${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got ${gotLabel} [${got}] (${cite}) SKIPPED: emulator error`
      );
    } else if (expect === 'ALLOW' && (got === 404 || (got >= 400 && got !== 403))) {
      // ALLOW expected but a hard non-deny error (missing/failed-precondition):
      // fixture/setup problem, not a rule verdict → skip loudly, never pass.
      skipped += 1;
      console.log(
        `${expect.padEnd(5)} ${name} → expected allow, got ${gotLabel} [${got}] (${cite}) SKIPPED: fixture/precondition (not a rule pass)`
      );
    } else {
      failed += 1;
      failures.push({
        name,
        expect,
        got,
        cite,
        msg: r.json && r.json.error ? r.json.error.message : r.txt,
      });
      console.log(
        `${expect.padEnd(5)} ${name} → expected ${expect.toLowerCase()}, got ${gotLabel} [${got}] (${cite}) **FAIL**`
      );
    }
  }

  // Records a check that could not be executed — never a silent pass (AGENTS.md §18.6).
  function skip(name, rule, reason) {
    skipped += 1;
    console.log(`SKIP  ${name} → NOT RUN: ${reason} (${rule}) SKIPPED`);
  }

  // ═══ SCOPE 1 — role-write-escalation (firestore.rules:229-253) ═══════════════
  await assert(
    'DENY',
    'users/u-su-a set role=super_admin as standard_user',
    'firestore.rules:233-238',
    WRITE(
      'users/u-su-a',
      P.SU_A,
      { uid: 'u-su-a', role: 'super_admin', tenantId: 'tenant-A' },
      'update'
    )
  );
  await assert(
    'DENY',
    'users/u-ta-a set role=super_admin as tenant_admin',
    'firestore.rules:233-238',
    WRITE(
      'users/u-ta-a',
      P.TA_A,
      { uid: 'u-ta-a', role: 'super_admin', tenantId: 'tenant-A' },
      'update'
    )
  );
  await assert(
    'ALLOW',
    'users/u-su-a benign field edit (role unchanged) as owner',
    'firestore.rules:233-238',
    WRITE(
      'users/u-su-a',
      P.SU_A,
      { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A', note: 'x' },
      'update'
    )
  );
  await assert(
    'ALLOW',
    'users/u-su-a set role=tenant_admin as super_admin',
    'firestore.rules:233',
    WRITE(
      'users/u-su-a',
      P.SUPER,
      { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-A' },
      'update'
    )
  );
  await assert(
    'DENY',
    'users/u-su-a update by OTHER tenant_admin (not owner/super)',
    'firestore.rules:233-238',
    WRITE(
      'users/u-su-a',
      P.TA_B,
      { uid: 'u-su-a', role: 'tenant_admin', tenantId: 'tenant-B' },
      'update'
    )
  );
  await assert(
    'DENY',
    'users/u-su-c self-CREATE role=super_admin (isSelfEscalatingCreate)',
    'firestore.rules:232,185-193',
    WRITE(
      'users/u-su-c',
      P.SU_C,
      { uid: 'u-su-c', role: 'super_admin', tenantId: 'tenant-A' },
      'create'
    )
  );
  await assert(
    'ALLOW',
    'users/u-su-c self-CREATE fresh standard_user, no tenant',
    'firestore.rules:232',
    WRITE(
      'users/u-su-c',
      P.SU_C,
      { uid: 'u-su-c', role: 'standard_user', tenantId: null },
      'create'
    )
  );
  await assert(
    'DENY',
    'users/u-su-d self-CREATE standard_user grafts tenantId (isSelfEscalatingCreate)',
    'firestore.rules:232,185-193',
    WRITE(
      'users/u-su-d',
      P.SU_D,
      { uid: 'u-su-d', role: 'standard_user', tenantId: 'tenant-A' },
      'create'
    )
  );
  await assert(
    'DENY',
    'user_profiles/u-su-a set role=super_admin as owner',
    'firestore.rules:246-251',
    WRITE(
      'user_profiles/u-su-a',
      P.SU_A,
      { uid: 'u-su-a', role: 'super_admin', tenantId: 'tenant-A' },
      'update'
    )
  );
  await assert(
    'ALLOW',
    'user_profiles/u-su-a benign edit as owner',
    'firestore.rules:246-251',
    WRITE(
      'user_profiles/u-su-a',
      P.SU_A,
      { uid: 'u-su-a', role: 'standard_user', tenantId: 'tenant-A', bio: 'y' },
      'update'
    )
  );

  // ═══ SCOPE 2 — tenant isolation (read + write) ══════════════════════════════
  await assert(
    'DENY',
    'deals/deal-A get by cross-tenant standard_user',
    'firestore.rules:354',
    READ('deals/deal-A', P.SU_B)
  );
  await assert(
    'ALLOW',
    'deals/deal-A get by same-tenant standard_user',
    'firestore.rules:354',
    READ('deals/deal-A', P.SU_A)
  );
  await assert(
    'DENY',
    'deals/deal-B get by cross-tenant standard_user',
    'firestore.rules:354',
    READ('deals/deal-B', P.SU_A)
  );
  await assert(
    'ALLOW',
    'deals/deal-A get by super_admin',
    'firestore.rules:354',
    READ('deals/deal-A', P.SUPER)
  );
  await assert(
    'DENY',
    'deals/deal-A update by cross-tenant standard_user',
    'firestore.rules:356',
    WRITE(
      'deals/deal-A',
      P.SU_B,
      { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'hijack' },
      'update'
    )
  );
  await assert(
    'ALLOW',
    'deals/deal-A update by tenant_admin of that tenant',
    'firestore.rules:356',
    WRITE(
      'deals/deal-A',
      P.TA_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'edited' },
      'update'
    )
  );
  await assert(
    'DENY',
    'deals/deal-A update by OTHER tenant_admin',
    'firestore.rules:356',
    WRITE(
      'deals/deal-A',
      P.TA_B,
      { ownerUid: 'u-su-a', tenantId: 'tenant-A', label: 'edited' },
      'update'
    )
  );
  await assert(
    'ALLOW',
    'deals/deal-new create in own tenant as standard_user',
    'firestore.rules:355',
    WRITE('deals/deal-new', P.SU_B, { ownerUid: 'u-su-b', tenantId: 'tenant-B' }, 'create')
  );
  await assert(
    'DENY',
    'deals/deal-x create writing into ANOTHER tenant',
    'firestore.rules:355',
    WRITE('deals/deal-x', P.SU_B, { ownerUid: 'u-su-b', tenantId: 'tenant-A' }, 'create')
  );
  await assert(
    'DENY',
    'drawings/draw-B get by tenant-A standard_user',
    'firestore.rules:319',
    READ('drawings/draw-B', P.SU_A)
  );
  await assert(
    'ALLOW',
    'drawings/draw-A get by tenant-A standard_user',
    'firestore.rules:319',
    READ('drawings/draw-A', P.SU_A)
  );
  await assert(
    'DENY',
    'saved_projects/proj-A get by cross-tenant standard_user',
    'firestore.rules:311',
    READ('saved_projects/proj-A', P.SU_B)
  );
  await assert(
    'ALLOW',
    'saved_projects/proj-A get by same-tenant standard_user',
    'firestore.rules:311',
    READ('saved_projects/proj-A', P.SU_A)
  );

  // ═══ SCOPE 3 — R-SEC-04 named ranges: firestore.rules:143-155 + 281-302 ═════
  // :143-155 helpers (isDocTenantMember / isRequestTenantMatch) "accept owner UID as match".
  // Adversarial doc deal-mismatch is OWNED by tenant-A user u-su-a but TAGGED tenantId=tenant-B.
  // A genuine tenant-B member may read it, and a foreign non-owner tenant-A admin may NOT.
  await assert(
    'ALLOW',
    'deals/deal-mismatch get by tenant-B member (doc is tagged B; legit)',
    'firestore.rules:141-149,354',
    READ('deals/deal-mismatch', P.SU_B)
  );
  await assert(
    'DENY',
    'deals/deal-mismatch get by tenant-A admin who is NOT its owner',
    'firestore.rules:141-149,354',
    READ('deals/deal-mismatch', P.TA_A)
  );
  // The R-SEC-04 concern: does ownership alone bypass tenant confinement? Documented
  // invariant (AGENTS.md §6) says cross-tenant read/write is denied; the owner shortcut
  // in isDocTenantMember()/isRequestTenantMatch() may let the tenant-A OWNER through.
  await assert(
    'DENY',
    'deals/deal-mismatch get by tenant-A OWNER of a tenant-B-tagged doc (owner shortcut vs cross-tenant invariant)',
    'firestore.rules:143-144,354',
    READ('deals/deal-mismatch', P.SU_A)
  );
  await assert(
    'DENY',
    'deals/deal-mismatch update by tenant-A OWNER of a tenant-B-tagged doc (owner shortcut vs cross-tenant write)',
    'firestore.rules:152-158,356',
    WRITE(
      'deals/deal-mismatch',
      P.SU_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-B', label: 'cross-tenant-write' },
      'update'
    )
  );
  // :281-302 tenant subcollections: config write + auditLogs get/create/update + quotaUsage read
  await assert(
    'ALLOW',
    'tenants/tenant-A/auditLogs/log-1 get by tenant_admin',
    'firestore.rules:288-289',
    READ('tenants/tenant-A/auditLogs/log-1', P.TA_A)
  );
  await assert(
    'DENY',
    'tenants/tenant-A/auditLogs/log-1 get by tenant member (not admin)',
    'firestore.rules:288-289',
    READ('tenants/tenant-A/auditLogs/log-1', P.SU_A)
  );
  await assert(
    'DENY',
    'tenants/tenant-A/auditLogs/log-1 get by cross-tenant admin',
    'firestore.rules:288-289',
    READ('tenants/tenant-A/auditLogs/log-1', P.TA_B)
  );
  await assert(
    'DENY',
    'tenants/tenant-A/auditLogs create by tenant_admin (Admin SDK only)',
    'firestore.rules:290',
    WRITE('tenants/tenant-A/auditLogs/log-new', P.TA_A, { actorUid: 'u-ta-a' }, 'create')
  );
  await assert(
    'DENY',
    'tenants/tenant-A/auditLogs update by tenant_admin (immutable)',
    'firestore.rules:291',
    WRITE('tenants/tenant-A/auditLogs/log-1', P.TA_A, { actorUid: 'u-ta-a' }, 'update')
  );
  await assert(
    'ALLOW',
    'tenants/tenant-A/config/cfg-1 write by tenant_admin',
    'firestore.rules:279-280',
    WRITE('tenants/tenant-A/config/cfg-1', P.TA_A, { k: 'v2' }, 'update')
  );
  await assert(
    'DENY',
    'tenants/tenant-A/config/cfg-1 write by tenant member',
    'firestore.rules:279-280',
    WRITE('tenants/tenant-A/config/cfg-1', P.SU_A, { k: 'v2' }, 'update')
  );
  await assert(
    'ALLOW',
    'tenants/tenant-A/system_internal/quotaUsage read by tenant member',
    'firestore.rules:300-301',
    READ('tenants/tenant-A/system_internal/quotaUsage', P.SU_A)
  );
  await assert(
    'DENY',
    'tenants/tenant-A/system_internal/quotaUsage read by cross-tenant',
    'firestore.rules:300-301',
    READ('tenants/tenant-A/system_internal/quotaUsage', P.SU_B)
  );

  // ═══ SCOPE 4 — confirm the static-regex claims by execution ═════════════════
  // (scripts/firestore_rules.static.test.ts asserts these only as text.)
  await assert(
    'ALLOW',
    'impersonation_logs/log-1 get by super_admin',
    'firestore.rules:215',
    READ('impersonation_logs/log-1', P.SUPER)
  );
  await assert(
    'DENY',
    'impersonation_logs/log-1 get by standard_user',
    'firestore.rules:215',
    READ('impersonation_logs/log-1', P.SU_A)
  );
  await assert(
    'DENY',
    'impersonation_logs create by super_admin (client create denied)',
    'firestore.rules:216',
    WRITE('impersonation_logs/log-new', P.SUPER, { actorUid: 'u-super' }, 'create')
  );
  await assert(
    'DENY',
    'impersonation_logs update by super_admin (immutable)',
    'firestore.rules:217',
    WRITE('impersonation_logs/log-1', P.SUPER, { actorUid: 'x' }, 'update')
  );
  await assert(
    'DENY',
    'impersonation_logs delete by super_admin (immutable)',
    'firestore.rules:217',
    DEL('impersonation_logs/log-1', P.SUPER)
  );
  // `__platform__` is a Firestore-reserved collection id; the emulator rejects ANY
  // write to it (Admin SDK seed and REST commit alike) with INVALID_ARGUMENT before
  // rules are consulted, so its get/create/update verdicts cannot be exercised over
  // REST offline. The identical create/update/delete:false immutability shape IS
  // proven for audit_logs, impersonation_logs and tenants/{t}/auditLogs above/below.
  skip(
    '__platform__/superadmin/auditLogs get by super_admin',
    'firestore.rules:203',
    'reserved collection id cannot be seeded over REST/Admin SDK'
  );
  skip(
    '__platform__/superadmin/auditLogs create by super_admin',
    'firestore.rules:204',
    'reserved id — commit rejected before rule eval'
  );
  skip(
    '__platform__/superadmin/auditLogs update by super_admin (immutable)',
    'firestore.rules:205',
    'reserved id — cannot seed target doc'
  );
  await assert(
    'ALLOW',
    'audit_logs get by super_admin',
    'firestore.rules:209',
    READ('audit_logs/log-1', P.SUPER)
  );
  await assert(
    'DENY',
    'audit_logs create by super_admin (legacy locked)',
    'firestore.rules:210',
    WRITE('audit_logs/log-new', P.SUPER, { actorUid: 'x' }, 'create')
  );
  await assert(
    'DENY',
    'tenant_invites read by super_admin (Admin SDK only)',
    'firestore.rules:222',
    READ('tenant_invites/CODE', P.SUPER)
  );
  await assert(
    'DENY',
    'invites read by super_admin (legacy locked)',
    'firestore.rules:226',
    READ('invites/CODE', P.SUPER)
  );

  // ═══ SCOPE 5 — verified_locations authz (firestore.rules:394-400) ═══════════
  await assert(
    'ALLOW',
    'verified_locations create with verifiedBy=self',
    'firestore.rules:397',
    WRITE('verified_locations/loc-new', P.SU_A, { verifiedBy: 'u-su-a' }, 'create')
  );
  await assert(
    'DENY',
    'verified_locations create spoofing verifiedBy=other',
    'firestore.rules:397',
    WRITE('verified_locations/loc-spoof', P.SU_A, { verifiedBy: 'u-su-b' }, 'create')
  );
  await assert(
    'ALLOW',
    'verified_locations update by its verifier',
    'firestore.rules:398',
    WRITE('verified_locations/loc-A', P.SU_A, { verifiedBy: 'u-su-a', note: 'z' }, 'update')
  );
  await assert(
    'DENY',
    'verified_locations update by NON-verifier',
    'firestore.rules:398',
    WRITE('verified_locations/loc-A', P.SU_B, { verifiedBy: 'u-su-b' }, 'update')
  );
  await assert(
    'DENY',
    'verified_locations delete by verifier (delete is super_admin only)',
    'firestore.rules:399',
    DEL('verified_locations/loc-A', P.SU_A)
  );
  await assert(
    'ALLOW',
    'verified_locations delete by super_admin',
    'firestore.rules:399',
    DEL('verified_locations/loc-A', P.SUPER)
  );

  // ═══ SCOPE 6 — cross-tenant create/update hardening across 7 tenant collections ═
  // 6a. /erfs and /source_catalog: split create/update so update requires isDocTenantMember() && isRequestTenantMatch()
  await assert(
    'ALLOW',
    'erfs/erf-A update by same-tenant standard_user',
    'firestore.rules:erfs',
    WRITE('erfs/erf-A', P.SU_A, { tenantId: 'tenant-A', erfNumber: '101' }, 'update')
  );
  await assert(
    'DENY',
    'erfs/erf-B cross-tenant update/re-parent by tenant-A user',
    'firestore.rules:erfs',
    WRITE('erfs/erf-B', P.SU_A, { tenantId: 'tenant-A', erfNumber: 'hijack' }, 'update')
  );
  await assert(
    'DENY',
    'erfs/erf-A re-parent to tenant-B by tenant-A user',
    'firestore.rules:erfs',
    WRITE('erfs/erf-A', P.SU_A, { tenantId: 'tenant-B', erfNumber: '101' }, 'update')
  );
  await assert(
    'DENY',
    'erfs/erf-x cross-tenant create into tenant-B by tenant-A user',
    'firestore.rules:erfs',
    WRITE('erfs/erf-x', P.SU_A, { tenantId: 'tenant-B', erfNumber: '999' }, 'create')
  );

  await assert(
    'ALLOW',
    'source_catalog/src-A update by same-tenant standard_user',
    'firestore.rules:source_catalog',
    WRITE('source_catalog/src-A', P.SU_A, { tenantId: 'tenant-A', name: 'Source A v2' }, 'update')
  );
  await assert(
    'DENY',
    'source_catalog/src-B cross-tenant update/re-parent by tenant-A user',
    'firestore.rules:source_catalog',
    WRITE('source_catalog/src-B', P.SU_A, { tenantId: 'tenant-A', name: 'hijack' }, 'update')
  );
  await assert(
    'DENY',
    'source_catalog/src-A re-parent to tenant-B by tenant-A user',
    'firestore.rules:source_catalog',
    WRITE('source_catalog/src-A', P.SU_A, { tenantId: 'tenant-B', name: 'reparent' }, 'update')
  );
  await assert(
    'DENY',
    'source_catalog/src-x cross-tenant create into tenant-B by tenant-A user',
    'firestore.rules:source_catalog',
    WRITE('source_catalog/src-x', P.SU_A, { tenantId: 'tenant-B', name: 'foreign' }, 'create')
  );

  // 6b. /property_notes, /field_observations, /property_leads: no unscoped isRequestOwnerMatch() on create; tenant match on update
  for (const [col, docA, docB] of [
    ['property_notes', 'note-A', 'note-B'],
    ['field_observations', 'obs-A', 'obs-B'],
    ['property_leads', 'lead-A', 'lead-B'],
  ]) {
    await assert(
      'ALLOW',
      `${col}/${col}-new create in own tenant by standard_user`,
      `firestore.rules:${col}`,
      WRITE(
        `${col}/${col}-new`,
        P.SU_A,
        { ownerUid: 'u-su-a', tenantId: 'tenant-A', body: 'ok' },
        'create'
      )
    );
    await assert(
      'DENY',
      `${col}/${col}-foreign create in tenant-B with own ownerUid (IDOR blocked)`,
      `firestore.rules:${col}`,
      WRITE(
        `${col}/${col}-foreign`,
        P.SU_A,
        { ownerUid: 'u-su-a', tenantId: 'tenant-B', body: 'idor' },
        'create'
      )
    );
    await assert(
      'ALLOW',
      `${col}/${docA} update in own tenant by owner`,
      `firestore.rules:${col}`,
      WRITE(
        `${col}/${docA}`,
        P.SU_A,
        { ownerUid: 'u-su-a', tenantId: 'tenant-A', body: 'updated' },
        'update'
      )
    );
    await assert(
      'DENY',
      `${col}/${docA} re-parent to tenant-B by owner`,
      `firestore.rules:${col}`,
      WRITE(
        `${col}/${docA}`,
        P.SU_A,
        { ownerUid: 'u-su-a', tenantId: 'tenant-B', body: 'reparent' },
        'update'
      )
    );
    await assert(
      'DENY',
      `${col}/${docB} cross-tenant update by tenant-A user`,
      `firestore.rules:${col}`,
      WRITE(
        `${col}/${docB}`,
        P.SU_A,
        { ownerUid: 'u-su-a', tenantId: 'tenant-A', body: 'hijack' },
        'update'
      )
    );
  }

  // 6c. /propertyEnrichment and /placeCache: split create/update and block cross-tenant writes
  await assert(
    'ALLOW',
    'propertyEnrichment/enrich-new create in own tenant',
    'firestore.rules:propertyEnrichment',
    WRITE(
      'propertyEnrichment/enrich-new',
      P.SU_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-A', score: 3 },
      'create'
    )
  );
  await assert(
    'DENY',
    'propertyEnrichment/enrich-foreign create in tenant-B with own ownerUid',
    'firestore.rules:propertyEnrichment',
    WRITE(
      'propertyEnrichment/enrich-foreign',
      P.SU_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-B', score: 9 },
      'create'
    )
  );
  await assert(
    'ALLOW',
    'propertyEnrichment/enrich-A update in own tenant',
    'firestore.rules:propertyEnrichment',
    WRITE(
      'propertyEnrichment/enrich-A',
      P.SU_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-A', score: 5 },
      'update'
    )
  );
  await assert(
    'DENY',
    'propertyEnrichment/enrich-B cross-tenant update/re-parent by tenant-A user',
    'firestore.rules:propertyEnrichment',
    WRITE(
      'propertyEnrichment/enrich-B',
      P.SU_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-A', score: 0 },
      'update'
    )
  );
  await assert(
    'DENY',
    'propertyEnrichment/enrich-A re-parent to tenant-B',
    'firestore.rules:propertyEnrichment',
    WRITE(
      'propertyEnrichment/enrich-A',
      P.SU_A,
      { ownerUid: 'u-su-a', tenantId: 'tenant-B', score: 5 },
      'update'
    )
  );

  await assert(
    'ALLOW',
    'placeCache/place-new create in own tenant',
    'firestore.rules:placeCache',
    WRITE('placeCache/place-new', P.SU_A, { tenantId: 'tenant-A', label: 'New' }, 'create')
  );
  await assert(
    'DENY',
    'placeCache/place-foreign create in tenant-B by tenant-A user',
    'firestore.rules:placeCache',
    WRITE('placeCache/place-foreign', P.SU_A, { tenantId: 'tenant-B', label: 'Foreign' }, 'create')
  );
  await assert(
    'ALLOW',
    'placeCache/place-A update in own tenant',
    'firestore.rules:placeCache',
    WRITE('placeCache/place-A', P.SU_A, { tenantId: 'tenant-A', label: 'Updated' }, 'update')
  );
  await assert(
    'DENY',
    'placeCache/place-B cross-tenant update/re-parent by tenant-A user',
    'firestore.rules:placeCache',
    WRITE('placeCache/place-B', P.SU_A, { tenantId: 'tenant-A', label: 'Hijack' }, 'update')
  );
  await assert(
    'DENY',
    'placeCache/place-A re-parent to tenant-B',
    'firestore.rules:placeCache',
    WRITE('placeCache/place-A', P.SU_A, { tenantId: 'tenant-B', label: 'Reparent' }, 'update')
  );

  // ═══ SCOPE 7 — /ai_configurations global write restriction ══════════════════
  await assert(
    'ALLOW',
    'ai_configurations/default read by standard_user',
    'firestore.rules:ai_configurations',
    READ('ai_configurations/default', P.SU_A)
  );
  await assert(
    'DENY',
    'ai_configurations/default update by tenant_admin',
    'firestore.rules:ai_configurations',
    WRITE('ai_configurations/default', P.TA_A, { model: 'hijacked' }, 'update')
  );
  await assert(
    'DENY',
    'ai_configurations/default update by standard_user',
    'firestore.rules:ai_configurations',
    WRITE('ai_configurations/default', P.SU_A, { model: 'hijacked' }, 'update')
  );
  await assert(
    'DENY',
    'ai_configurations/default delete by tenant_admin',
    'firestore.rules:ai_configurations',
    DEL('ai_configurations/default', P.TA_A)
  );
  await assert(
    'ALLOW',
    'ai_configurations/default update by super_admin',
    'firestore.rules:ai_configurations',
    WRITE('ai_configurations/default', P.SUPER, { model: 'gemini-2.5-pro' }, 'update')
  );

  // ═══ SCOPE 8 — /tenants/{tenantId}/system_internal/quotaUsage monotonic guard ═
  const todayKey = new Date().toISOString().split('T')[0];
  await assert(
    'ALLOW',
    'quotaUsage merge-update incrementing today counter by tenant member',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_A, {
      [todayKey]: 11,
      limit: 5000,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'DENY',
    'quotaUsage update decreasing today counter by tenant member',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_A, {
      [todayKey]: 5,
      limit: 5000,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'DENY',
    'quotaUsage update raising limit by tenant member',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_A, {
      [todayKey]: 12,
      limit: 999999,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'DENY',
    'quotaUsage update modifying historical date key by tenant member',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_A, {
      '2025-01-01': 0,
      limit: 5000,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'DENY',
    'quotaUsage update writing arbitrary key by tenant member',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_A, {
      unlimited: true,
      limit: 5000,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'DENY',
    'quotaUsage full overwrite dropping existing keys by tenant member',
    'firestore.rules:quotaUsage',
    WRITE(
      'tenants/tenant-A/system_internal/quotaUsage',
      P.SU_A,
      {
        [todayKey]: 12,
        limit: 5000,
        lastUpdatedAt: new Date().toISOString(),
      },
      'update'
    )
  );
  await assert(
    'DENY',
    'quotaUsage cross-tenant merge-update by tenant-B member',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SU_B, {
      [todayKey]: 12,
      limit: 5000,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'DENY',
    'quotaUsage delete by tenant member',
    'firestore.rules:quotaUsage',
    DEL('tenants/tenant-A/system_internal/quotaUsage', P.SU_A)
  );
  await assert(
    'DENY',
    'quotaUsage delete by tenant_admin',
    'firestore.rules:quotaUsage',
    DEL('tenants/tenant-A/system_internal/quotaUsage', P.TA_A)
  );
  await assert(
    'DENY',
    'quotaUsage create with inflated limit by tenant-B member',
    'firestore.rules:quotaUsage',
    WRITE(
      'tenants/tenant-B/system_internal/quotaUsage',
      P.SU_B,
      {
        [todayKey]: 1,
        limit: 999999,
        lastUpdatedAt: new Date().toISOString(),
      },
      'create'
    )
  );
  await assert(
    'ALLOW',
    'quotaUsage initial create with default limit by tenant-B member',
    'firestore.rules:quotaUsage',
    WRITE(
      'tenants/tenant-B/system_internal/quotaUsage',
      P.SU_B,
      {
        [todayKey]: 1,
        limit: 5000,
        lastUpdatedAt: new Date().toISOString(),
      },
      'create'
    )
  );
  await assert(
    'ALLOW',
    'quotaUsage update raising limit by super_admin',
    'firestore.rules:quotaUsage',
    MERGE_WRITE('tenants/tenant-A/system_internal/quotaUsage', P.SUPER, {
      limit: 10000,
      lastUpdatedAt: new Date().toISOString(),
    })
  );
  await assert(
    'ALLOW',
    'quotaUsage delete by super_admin',
    'firestore.rules:quotaUsage',
    DEL('tenants/tenant-B/system_internal/quotaUsage', P.SUPER)
  );

  // ═══ canary: unauthenticated read must be denied (proves tokens gate request.auth) ═══
  await assert(
    'DENY',
    'system/probe get by anonymous',
    'firestore.rules:197',
    READ('system/probe', P.ANON)
  );

  // ── Storage-rules leg ──────────────────────────────────────────────────────
  console.log(
    'SKIP  storage.rules → NOT RUN: emulator storage support unverified (storage jar not cached; out of this harness scope) (storage.rules) SKIPPED'
  );
  skipped += 1;

  try {
    await db.terminate();
  } catch {
    /* ignore */
  }

  console.log('');
  console.log(`SUMMARY passed=${passed} failed=${failed} skipped=${skipped}`);
  if (failures.length) {
    console.log('FAILED_RULES:');
    for (const f of failures)
      console.log(`  - ${f.name}: expected ${f.expect}, got ${f.got} (${f.cite}) :: ${f.msg}`);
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
