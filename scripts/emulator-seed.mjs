#!/usr/bin/env node

/**
 * ============================================================
 * FILE: scripts/emulator-seed.mjs
 * PURPOSE:
 *   Node script that seeds the local Firebase emulators (Auth +
 *   Firestore) with test users, tenants, roles, properties (ERFs),
 *   projects, drawings, deals and source catalog entries so the app
 *   is usable in local development.
 *
 * RESPONSIBILITIES:
 *   - Reset emulator data when run with --reset
 *   - Create auth users with custom claims (role, tenantId) via the Auth emulator
 *   - Write Firestore documents: tenants, user_profiles, properties, projects, drawings, deals, source catalog
 *
 * ARCHITECTURE ROLE:
 *   Developer tooling for the emulator environment; not part of the
 *   runtime application.
 *
 * KEY ELEMENTS:
 *   - main()
 *   - TENANTS (tenant-alpha, tenant-beta, tenant-companya) and users
 *     (capewise.dev test accounts + companya.com seeded credentials)
 *   - Emulator endpoints: Auth http://127.0.0.1:9099, Firestore http://127.0.0.1:18080
 *
 * DEPENDENCIES:
 *   - firebase-admin; emulator env vars (FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST)
 *
 * DATA FLOW:
 *   Input:
 *     CLI args (--reset), emulator connection env vars
 *   Output:
 *     Auth user creation + Firestore writes in the emulator
 *
 * CHANGE NOTES:
 *   - Requires running emulators (firebase emulators:start)
 *   - Firestore emulator port aligned to firebase.json (18080, not 8080)
 *   - Includes the three seeded production credentials (companya.com) so
 *     dev-login and signInWithPassword both work against the emulator
 *   - Starts with a #! shebang (node)
 *
 * AI AGENT NOTES:
 *   - Keep seeded users consistent with CI/emulator workflows
 * ============================================================
 */
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

// --- Configuration ---
const PROJECT_ID = "capewise-fd-dev";
const EMULATOR_AUTH = "http://127.0.0.1:9099";
const EMULATORFirestore = "http://127.0.0.1:18080";

const PERSONAL_UPGRADE_UID = process.env.DEV_TEST_PERSONAL_UID || "dev-personal-upgrade-uid";
const PERSONAL_UPGRADE_EMAIL = process.env.DEV_TEST_PERSONAL_EMAIL || "personal-upgrade-e2e@example.local";
const PERSONAL_UPGRADE_PASSWORD = process.env.DEV_TEST_PERSONAL_PASSWORD || process.env.SEED_USER_PASSWORD || "CHANGE_ME";
const PERSONAL_UPGRADE_TENANT_ID = `personal_${PERSONAL_UPGRADE_UID}`;

const ONBOARDING_UID = process.env.DEV_TEST_ONBOARDING_UID || "dev-onboarding-uid";
const ONBOARDING_EMAIL = process.env.DEV_TEST_ONBOARDING_EMAIL || "onboarding-e2e@example.local";
const ONBOARDING_PASSWORD = process.env.DEV_TEST_ONBOARDING_PASSWORD || process.env.SEED_USER_PASSWORD || "CHANGE_ME";

// Test tenants
const TENANTS = [
  { id: "tenant_companya", name: "Company A Properties", maxUsers: 50, workspaceType: "organization" },
  { id: "tenant-alpha", name: "Alpha Properties", maxUsers: 25, workspaceType: "organization" },
  { id: "tenant-beta", name: "Beta Developments", maxUsers: 10, workspaceType: "organization" },
  {
    id: PERSONAL_UPGRADE_TENANT_ID,
    name: "Personal Workspace",
    maxUsers: 1,
    workspaceType: "personal",
    ownerId: PERSONAL_UPGRADE_UID,
  },
];

// Test users — credentials sourced from DEV_TEST_* env vars (see .env.example).
// UIDs come from DEV_TEST_*_UID or fall back to deterministic dev UIDs.
const testAccount = (role) => {
  const key = { super_admin: 'SUPERADMIN', tenant_admin: 'TENANT_ADMIN', standard_user: 'USER' }[role];
  return {
    email: process.env[`DEV_TEST_${key}_EMAIL`] || `dev-${role}@example.local`,
    password: process.env[`DEV_TEST_${key}_PASSWORD`] || 'CHANGE_ME',
    uid: process.env[`DEV_TEST_${key}_UID`] || `dev-${role}-uid`,
    role,
  };
};

const USERS = [
  { ...testAccount('super_admin'), uid: process.env.DEV_TEST_SUPERADMIN_UID || "o2U7PpFq2ofuPvVXNtxF9foxZdw1", displayName: "Super Admin", tenantId: null, superadmin: true },
  { ...testAccount('tenant_admin'), uid: process.env.DEV_TEST_TENANT_ADMIN_UID || "eKcr8xABVOR2STqPaptsMP3nAUZ2", displayName: "Company A Admin", tenantId: "tenant_companya", superadmin: false },
  { ...testAccount('standard_user'), uid: process.env.DEV_TEST_USER_UID || "JknQAR4KwQat2hHELdVoMrUs6rk2", displayName: "Company A Analyst", tenantId: "tenant_companya", superadmin: false },
  {
    uid: "user-superadmin-001",
    email: "admin@capewise.dev",
    password: process.env.SEED_USER_PASSWORD || 'CHANGE_ME',
    displayName: "Super Admin",
    role: "super_admin",
    tenantId: "tenant-alpha",
    superadmin: true,
  },
  {
    uid: "user-tenantadmin-001",
    email: "tenantadmin@capewise.dev",
    password: process.env.SEED_USER_PASSWORD || 'CHANGE_ME',
    displayName: "Tenant Admin Alpha",
    role: "tenant_admin",
    tenantId: "tenant-alpha",
    superadmin: false,
  },
  {
    uid: "user-standard-001",
    email: "analyst@capewise.dev",
    password: process.env.SEED_USER_PASSWORD || 'CHANGE_ME',
    displayName: "Cape Town Analyst",
    role: "standard_user",
    tenantId: "tenant-alpha",
    superadmin: false,
  },
  {
    uid: "user-standard-002",
    email: "viewer@capewise.dev",
    password: process.env.SEED_USER_PASSWORD || 'CHANGE_ME',
    displayName: "Read Only User",
    role: "standard_user",
    tenantId: "tenant-alpha",
    superadmin: false,
  },
  {
    uid: "user-tenantadmin-002",
    email: "admin@beta.dev",
    password: process.env.SEED_USER_PASSWORD || 'CHANGE_ME',
    displayName: "Beta Admin",
    role: "tenant_admin",
    tenantId: "tenant-beta",
    superadmin: false,
  },
  {
    uid: PERSONAL_UPGRADE_UID,
    email: PERSONAL_UPGRADE_EMAIL,
    password: PERSONAL_UPGRADE_PASSWORD,
    displayName: "Personal Upgrade Analyst",
    role: "tenant_admin",
    tenantId: PERSONAL_UPGRADE_TENANT_ID,
    superadmin: false,
  },
  {
    uid: ONBOARDING_UID,
    email: ONBOARDING_EMAIL,
    password: ONBOARDING_PASSWORD,
    displayName: "First Run Analyst",
    role: "standard_user",
    tenantId: null,
    superadmin: false,
  },
];

// Deterministic tenant invitations for /join preview & redemption E2E suites
const TENANT_INVITES = [
  {
    code: "E2E-INVITE-VALID",
    tenantId: "tenant-alpha",
    tenantName: "Alpha Properties",
    role: "standard_user",
    email: null,
    targetEmail: null,
    active: true,
    usedCount: 0,
    maxUses: 5,
    claimedBy: [],
    createdByUid: "user-tenantadmin-001",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
    lastUsedAt: null,
    revokedAt: null,
    revokedByUid: null,
  },
  {
    code: "E2E-INVITE-UPGRADE",
    tenantId: "tenant-alpha",
    tenantName: "Alpha Properties",
    role: "standard_user",
    email: PERSONAL_UPGRADE_EMAIL,
    targetEmail: PERSONAL_UPGRADE_EMAIL,
    active: true,
    usedCount: 0,
    maxUses: 1,
    claimedBy: [],
    createdByUid: "user-tenantadmin-001",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
    lastUsedAt: null,
    revokedAt: null,
    revokedByUid: null,
  },
  {
    code: "E2E-INVITE-EXPIRED",
    tenantId: "tenant-alpha",
    tenantName: "Alpha Properties",
    role: "standard_user",
    email: null,
    targetEmail: null,
    active: true,
    usedCount: 0,
    maxUses: 1,
    claimedBy: [],
    createdByUid: "user-tenantadmin-001",
    createdAt: "2024-01-01T00:00:00.000Z",
    expiresAt: "2025-01-01T00:00:00.000Z",
    lastUsedAt: null,
    revokedAt: null,
    revokedByUid: null,
  },
  {
    code: "E2E-INVITE-REVOKED",
    tenantId: "tenant-alpha",
    tenantName: "Alpha Properties",
    role: "standard_user",
    email: null,
    targetEmail: null,
    active: false,
    usedCount: 0,
    maxUses: 1,
    claimedBy: [],
    createdByUid: "user-tenantadmin-001",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
    lastUsedAt: null,
    revokedAt: "2026-12-10T00:00:00.000Z",
    revokedByUid: "user-tenantadmin-001",
  },
  {
    code: "E2E-INVITE-EXHAUSTED",
    tenantId: "tenant-alpha",
    tenantName: "Alpha Properties",
    role: "standard_user",
    email: null,
    targetEmail: null,
    active: true,
    usedCount: 1,
    maxUses: 1,
    claimedBy: ["user-standard-001"],
    createdByUid: "user-tenantadmin-001",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
    lastUsedAt: "2026-12-02T00:00:00.000Z",
    revokedAt: null,
    revokedByUid: null,
  },
];

// Cape Town sample parcels (ERFs)
const SAMPLE_ERFS = [
  {
    id: "erf-1554",
    sg26Code: "C01600070000155400000",
    erfNumber: "1554",
    suburb: "GREEN POINT",
    municipality: "City of Cape Town",
    allotmentArea: "Green Point",
    zoning: "MU2",
    zoningCategory: "Commercial",
    address: "98 Somerset Road, Green Point, Cape Town",
    ownerName: "Test Property Holdings",
    lastValuation: 4850000,
    extentSqm: 512,
    extentM2: 512,
    center: { lat: -33.9115, lng: 18.4165 },
    status: "active",
  },
  {
    id: "erf-7821",
    sg26Code: "C01600070000782100000",
    erfNumber: "7821",
    suburb: "CLAREMONT",
    municipality: "City of Cape Town",
    allotmentArea: "Claremont",
    zoning: "GR1",
    zoningCategory: "Residential",
    address: "14 Klipfontein Road, Claremont, Cape Town",
    ownerName: "Claremont Estates Pty Ltd",
    lastValuation: 3200000,
    extentSqm: 845,
    extentM2: 845,
    center: { lat: -33.9812, lng: 18.4712 },
    status: "active",
  },
  {
    id: "erf-3390",
    sg26Code: "C01600070000339000000",
    erfNumber: "3390",
    suburb: "RONDEBOSCH",
    municipality: "City of Cape Town",
    allotmentArea: "Rondebosch",
    zoning: "SR2",
    zoningCategory: "Suburban Residential",
    address: "7 Main Road, Rondebosch, Cape Town",
    ownerName: "Rondebosch Living Trust",
    lastValuation: 2750000,
    extentSqm: 620,
    extentM2: 620,
    center: { lat: -33.9633, lng: 18.4744 },
    status: "active",
  },
];

// Sample projects
const SAMPLE_PROJECTS = [
  {
    id: "proj-greenpoint-review",
    title: "Green Point Development Review",
    description: "Analysis of mixed-use zoning potential in Green Point corridor",
    privacy: "shared",
    status: "active",
    tags: ["zoning", "commercial", "mixed-use"],
  },
  {
    id: "proj-claremont-res",
    title: "Claremont Residential Study",
    description: "Residential density assessment for GR1 zoned properties",
    privacy: "private",
    status: "active",
    tags: ["residential", "density"],
  },
];

// Sample drawings
const SAMPLE_DRAWINGS = [
  {
    id: "draw-somerset-buffer",
    title: "98 Somerset Road - 100m Buffer",
    geometryType: "Polygon",
    style: { strokeColor: "#0e98d9", strokeWidth: 2, fillColor: "#0e98d9", fillOpacity: 0.15 },
    privacy: "shared",
  },
  {
    id: "draw-klipfontein-route",
    title: "Klipfontein Road Corridor",
    geometryType: "LineString",
    style: { strokeColor: "#f59e0b", strokeWidth: 3, fillColor: "transparent", fillOpacity: 0 },
    privacy: "private",
  },
];

// Sample deals
const SAMPLE_DEALS = [
  {
    id: "deal-greenpoint-mix",
    parcelId: "erf-1554",
    projectName: "Green Point Mixed-Use",
    address: "98 Somerset Road, Green Point",
    stage: "prospect",
    value: 4850000,
    notes: "High potential MU2 zoning. Awaiting zoning confirmation.",
  },
  {
    id: "deal-claremont-res",
    parcelId: "erf-7821",
    projectName: "Claremont Residential Flip",
    address: "14 Klipfontein Road, Claremont",
    stage: "contacted",
    value: 3200000,
    notes: "Owner open to sale. Market analysis pending.",
  },
  {
    id: "deal-rondebosch-hold",
    parcelId: "erf-3390",
    projectName: "Rondebosch Long Hold",
    address: "7 Main Road, Rondebosch",
    stage: "offer",
    value: 2750000,
    notes: "Offer submitted at R2.6M. Awaiting counter.",
  },
];

// Tenant roles
const TENANT_ROLES = [
  {
    id: "owner",
    name: "Owner",
    description: "Full workspace control",
    permissions: ["read_map", "import_geojson", "create_annotations", "create_drawings", "verify_data", "export_data", "manage_users", "manage_billing"],
    permissionsMask: 255,
    color: "#0e98d9",
    isSystem: true,
  },
  {
    id: "analyst",
    name: "Analyst",
    description: "Analysis and data verification",
    permissions: ["read_map", "import_geojson", "create_annotations", "create_drawings", "verify_data", "export_data"],
    permissionsMask: 61,
    color: "#10b981",
    isSystem: true,
  },
  {
    id: "viewer",
    name: "Viewer",
    description: "Read-only access",
    permissions: ["read_map", "export_data"],
    permissionsMask: 33,
    color: "#6b7280",
    isSystem: true,
  },
];

// --- Helpers ---

function timestamp(date = new Date()) {
  return { _seconds: Math.floor(date.getTime() / 1000), _nanoseconds: 0 };
}

function now() {
  return FieldValue.serverTimestamp();
}

// --- Main ---

async function main() {
  const resetMode = process.argv.includes("--reset");

  console.log(`\n🌱 CapeWise Emulator Seed Script`);
  console.log(`   Project: ${PROJECT_ID}`);
  console.log(`   Mode: ${resetMode ? "RESET + SEED" : "SEED (append)"}`);
  console.log();

  // Initialize Firebase Admin with emulator connection
  process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:18080";
  process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";

  const app = initializeApp({ projectId: PROJECT_ID });
  const auth = getAuth(app);
  const db = getFirestore(app);

  // --- Reset Phase ---
  if (resetMode) {
    console.log("🗑️  Clearing Firestore collections...");
    const collections = await db.listCollections();
    for (const col of collections) {
      const docs = await col.listDocuments();
      if (docs.length > 0) {
        const batch = db.batch();
        for (const doc of docs) {
          // Delete subcollections recursively
          const subCols = await doc.listCollections();
          for (const subCol of subCols) {
            const subDocs = await subCol.listDocuments();
            for (const subDoc of subDocs) {
              batch.delete(subDoc);
            }
          }
          batch.delete(doc);
        }
        await batch.commit();
        console.log(`   ✓ Deleted ${docs.length} docs from ${col.id}`);
      }
    }

    console.log("🗑️  Clearing auth users...");
    const listUsers = await auth.listUsers();
    for (const user of listUsers.users) {
      await auth.deleteUser(user.uid);
    }
    console.log(`   ✓ Deleted ${listUsers.users.length} auth users`);
    console.log();
  }

  // --- Create Auth Users ---
  console.log("👤 Creating auth users...");
  const customClaims = {};
  for (const u of USERS) {
    try {
      await auth.createUser({
        uid: u.uid,
        email: u.email,
        password: u.password,
        displayName: u.displayName,
        emailVerified: true,
      });
      const claims = {
        role: u.role,
        tenantId: u.tenantId,
        superadmin: u.superadmin,
      };
      await auth.setCustomUserClaims(u.uid, claims);
      customClaims[u.uid] = claims;
      console.log(`   ✓ ${u.email} (${u.role}) → ${u.tenantId}`);
    } catch (err) {
      if (err.code === "auth/uid-already-exists") {
        console.log(`   ⊘ ${u.email} already exists, updating claims...`);
        await auth.setCustomUserClaims(u.uid, {
          role: u.role,
          tenantId: u.tenantId,
          superadmin: u.superadmin,
        });
      } else {
        console.error(`   ✗ ${u.email}: ${err.message}`);
      }
    }
  }
  console.log();

  // --- Create Tenants ---
  console.log("🏢 Creating tenants...");
  for (const t of TENANTS) {
    const ownerId =
      t.ownerId ||
      USERS.find((u) => u.tenantId === t.id && u.role === "tenant_admin")?.uid ||
      USERS[0].uid;
    await db.collection("tenants").doc(t.id).set({
      id: t.id,
      name: t.name,
      workspaceType: t.workspaceType || "organization",
      ownerId,
      ownerUid: ownerId,
      maxUsers: t.maxUsers,
      currentUsers: USERS.filter((u) => u.tenantId === t.id).length,
      status: "active",
      createdAt: now(),
      updatedAt: now(),
    });
    console.log(`   ✓ ${t.name} (${t.id}) [${t.workspaceType || "organization"}]`);
  }
  console.log();

  // --- Create Tenant Invitations ---
  console.log("✉️  Creating tenant invitations...");
  for (const inv of TENANT_INVITES) {
    await db.collection("tenant_invites").doc(inv.code).set(inv);
    console.log(`   ✓ ${inv.code} → ${inv.tenantName} (${inv.role})`);
  }
  console.log();

  // --- Create Tenant Roles ---
  console.log("🔐 Creating tenant roles...");
  for (const t of TENANTS) {
    for (const role of TENANT_ROLES) {
      await db.collection("tenants").doc(t.id).collection("roles").doc(role.id).set({
        ...role,
        createdAt: now(),
        updatedAt: now(),
      });
    }
    // Role config
    await db.collection("tenants").doc(t.id).collection("config").doc("roles").set({
      available: ["owner", "analyst", "viewer"],
      updatedAt: now(),
    });
    console.log(`   ✓ ${t.id}: 3 roles created`);
  }
  console.log();

  // --- Create User Documents ---
  console.log("📋 Creating user documents...");
  for (const u of USERS) {
    const baseFields = {
      uid: u.uid,
      email: u.email,
      displayName: u.displayName,
      photoURL: null,
      fullName: u.displayName,
      tenantId: u.tenantId,
      role: u.role,
      crudPermissions: [],
      status: "active",
      roles: [u.role],
      createdAt: now(),
      updatedAt: now(),
      lastLoginAt: now(),
    };

    // users/{uid}
    await db.collection("users").doc(u.uid).set(baseFields);

    // user_profiles/{uid}
    await db.collection("user_profiles").doc(u.uid).set({
      uid: u.uid,
      fullName: u.displayName,
      role: u.role,
      tenantId: u.tenantId,
      tenantName: TENANTS.find((t) => t.id === u.tenantId)?.name || "Unknown",
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: "satellite",
      preferredLayers: ["zoning", "municipal-valuations"],
      units: "metric",
      theme: "dark",
      notificationPreferences: { emailAlerts: true, productUpdates: false },
      createdAt: now(),
      updatedAt: now(),
    });

    // userPreferences/{uid}
    await db.collection("userPreferences").doc(u.uid).set({
      uid: u.uid,
      defaultViews: ["zoning", "municipal-valuations"],
      opacities: { zoning: 0.7, "municipal-valuations": 0.5 },
      mapTheme: "dark-intelligence",
      baseMap: "satellite",
      viewState: { latitude: -33.9249, longitude: 18.4241, zoom: 12, pitch: 0, bearing: 0 },
      createdAt: now(),
      updatedAt: now(),
    });

    console.log(`   ✓ ${u.email}: users + user_profiles + userPreferences`);
  }
  console.log();

  // --- Create Sample ERFs ---
  console.log("📍 Creating sample ERFs...");
  const computeZ13PointBucket = (center) => {
    if (!center || typeof center.lat !== "number" || typeof center.lng !== "number") return [];
    const { lat, lng } = center;
    if ((Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) || Math.abs(lat) > 85.05112878 || Math.abs(lng) > 180) {
      return [];
    }
    const n = Math.pow(2, 13);
    const x = Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n)));
    const latRad = (lat * Math.PI) / 180;
    const y = Math.min(
      n - 1,
      Math.max(0, Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n))
    );
    return [`z13/${x}/${y}`];
  };
  for (const erf of SAMPLE_ERFS) {
    await db.collection("erfs").doc(erf.id).set({
      ...erf,
      spatialBuckets: computeZ13PointBucket(erf.center),
      updatedAt: now(),
      provenance: {
        sourceId: "seed-script",
        sourceName: "Emulator Seed",
        recordId: erf.id,
        geometryType: "centroid",
        fetchedAt: now(),
        verifiedAt: now(),
        verificationStatus: "verified-integration",
        displayMode: "default",
      },
    });
    console.log(`   ✓ ERF ${erf.erfNumber}: ${erf.address}`);
  }
  console.log();

  // --- Create Sample Projects ---
  console.log("📁 Creating sample projects...");
  for (const p of SAMPLE_PROJECTS) {
    await db.collection("saved_projects").doc(p.id).set({
      ...p,
      ownerUid: USERS[2].uid, // assigned to analyst
      tenantId: "tenant-alpha",
      pinnedMapId: null,
      linkedSavedMapIds: [],
      bookmarkIds: [],
      sourceRefs: [],
      mapState: null,
      createdAt: now(),
      updatedAt: now(),
    });
    console.log(`   ✓ ${p.title}`);
  }
  console.log();

  // --- Create Sample Drawings ---
  console.log("✏️  Creating sample drawings...");
  for (const d of SAMPLE_DRAWINGS) {
    await db.collection("drawings").doc(d.id).set({
      ...d,
      ownerUid: USERS[2].uid,
      tenantId: "tenant-alpha",
      projectId: "proj-greenpoint-review",
      parcelId: d.id.includes("somerset") ? "erf-1554" : null,
      imageUrl: null,
      geometry: null, // Would be real GeoJSON in production
      sourceRefs: [],
      order: 0,
      createdAt: now(),
      updatedAt: now(),
    });
    console.log(`   ✓ ${d.title}`);
  }
  console.log();

  // --- Create Sample Deals ---
  console.log("💰 Creating sample deals...");
  for (const deal of SAMPLE_DEALS) {
    await db.collection("deals").doc(deal.id).set({
      ...deal,
      ownerUid: USERS[2].uid,
      tenantId: "tenant-alpha",
      createdAt: now(),
      updatedAt: now(),
    });
    console.log(`   ✓ ${deal.projectName} (R${deal.value.toLocaleString()})`);
  }
  console.log();

  // --- Create Source Catalog entries ---
  console.log("📚 Creating source catalog...");
  const sources = [
    { sourceId: "coct-open-data", name: "City of Cape Town Open Data", category: "cadastre", websiteUrl: "https://opendata.capetown.gov.za", licenseNote: "Open Data License", coverage: "City of Cape Town", qualityBadge: "official", verificationStatus: "verified-integration", isPublic: true, purposeDesc: "Municipal valuation rolls, zoning schemes, property data" },
    { sourceId: "wc-gov-geo", name: "Western Cape Government Geoportal", category: "cadastre", websiteUrl: "https://geoportal.westerncape.gov.za", licenseNote: "Open Data", coverage: "Western Cape", qualityBadge: "official", verificationStatus: "verified-integration", isPublic: true, purposeDesc: "Provincial cadastral and land use data" },
    { sourceId: "osm", name: "OpenStreetMap", category: "contextual", websiteUrl: "https://www.openstreetmap.org", licenseNote: "ODbL", coverage: "Global", qualityBadge: "community", verificationStatus: "verified-integration", isPublic: true, purposeDesc: "Basemap features, roads, buildings" },
  ];
  for (const s of sources) {
    await db.collection("source_catalog").doc(s.sourceId).set({
      ...s,
      retrievedAt: now(),
      verifiedAt: now(),
    });
  }
  console.log(`   ✓ ${sources.length} sources added`);
  console.log();

  // --- Summary ---
  console.log("═══════════════════════════════════════");
  console.log("✅ Seed complete!");
  console.log();
  console.log("Test accounts (login at http://localhost:5000):");
  for (const u of USERS) {
    console.log(`   ${u.email} / ${u.password}  [${u.role}]`);
  }
  console.log();
  console.log("Firestore data:");
  console.log(`   ${TENANTS.length} tenants`);
  console.log(`   ${USERS.length} users (with profiles + preferences)`);
  console.log(`   ${SAMPLE_ERFS.length} ERFs`);
  console.log(`   ${SAMPLE_PROJECTS.length} projects`);
  console.log(`   ${SAMPLE_DRAWINGS.length} drawings`);
  console.log(`   ${SAMPLE_DEALS.length} deals`);
  console.log(`   ${sources.length} source catalog entries`);
  console.log(`   ${TENANT_ROLES.length} roles × ${TENANTS.length} tenants`);
  console.log("═══════════════════════════════════════\n");
}

main().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
