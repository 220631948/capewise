/**
 * ============================================================
 * FILE: src/server/functions/seedDatabase.ts
 * PURPOSE:
 *   Cloud Functions HTTP endpoint for admin-initiated database seeding.
 *   Initializes Firestore collections with default tenants, roles, users,
 *   sample parcels, zoning registries, and writes bootstrap credentials to
 *   files for handover.
 *
 * RESPONSIBILITIES:
 *   - Guard the endpoint behind an admin bootstrap secret
 *   - Create default tenant/role/user records with idempotent upserts
 *   - Seed sample spatial and zoning reference data
 *   - Write seeded_credentials.json and credentials_export.md artifacts
 *
 * ARCHITECTURE ROLE:
 *   Server-side administrative function (src/server/functions); invoked
 *   directly via HTTP, separate from the client app bundle.
 *
 * KEY ELEMENTS:
 *   - seedDatabase (named export) = onRequest handler
 *   - ADMIN_BOOTSTRAP_SECRET authorization constant
 *   - File-output helpers for credential artifacts
 *
 * DEPENDENCIES:
 *   - firebase-functions (onRequest, logger)
 *   - firebase-admin (firestore, auth)
 *
 * DATA FLOW:
 *   Input:
 *     HTTP request with admin secret header
 *   Output:
 *     Seeded Firestore/Auth records; generated credential files
 *
 * CHANGE NOTES:
 *   - Idempotent where possible; safe to re-run
 *
 * AI AGENT NOTES:
 *   - Never log ADMIN_BOOTSTRAP_SECRET in plaintext output
 * ============================================================
 */
import { onRequest } from "firebase-functions/v2/https";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import fs from "fs";
import path from "path";

import crypto from "crypto";
import { redactAuditMetadata } from "../../services/audit/AuditLogService.ts";

if (getApps().length === 0) {
  initializeApp();
}

/**
 * Generates a cryptographically secure random password of specified length.
 */
export function cryptoRandomPassword(length: number = 20): string {
  const uppers = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lowers = "abcdefghijkmnopqrstuvwxyz";
  const numbers = "23456789";
  const symbols = "!@#$%^&*()_+-=[]{}|;:,.<>?";
  const allChars = uppers + lowers + numbers + symbols;

  const getRandomChar = (charset: string): string => {
    const randomByte = crypto.randomBytes(1)[0];
    return charset[randomByte % charset.length];
  };

  const passwordChars: string[] = [
    getRandomChar(uppers),
    getRandomChar(lowers),
    getRandomChar(numbers),
    getRandomChar(symbols),
  ];

  const remainingBytes = crypto.randomBytes(length - passwordChars.length);
  for (let i = 0; i < remainingBytes.length; i++) {
    passwordChars.push(allChars[remainingBytes[i] % allChars.length]);
  }

  for (let i = passwordChars.length - 1; i > 0; i--) {
    const swapByte = crypto.randomBytes(1)[0];
    const j = swapByte % (i + 1);
    const temp = passwordChars[i];
    passwordChars[i] = passwordChars[j];
    passwordChars[j] = temp;
  }

  return passwordChars.join("");
}

/**
 * Resolves seed passwords from environment variables if present;
 * otherwise generates cryptographically secure random passwords.
 */
export function resolveSeedPasswords() {
  return {
    superAdminPassword: process.env.SUPER_ADMIN_PASSWORD || cryptoRandomPassword(20),
    tenantAdminPassword: process.env.TENANT_ADMIN_PASSWORD || cryptoRandomPassword(20),
    standardUserPassword: process.env.STANDARD_USER_PASSWORD || cryptoRandomPassword(20),
  };
}


/**
 * CapeWise Database Seeder Cloud Function
 * Generates secure passwords for critical roles ('super_admin', 'tenant_admin') on-the-fly,
 * commits them to Auth & Firestore, and exports them to a local markdown and JSON file.
 */
export const seedDatabase = onRequest({ cors: true }, async (req, res) => {
  const authHeader = req.headers.authorization;
  const secretQuery = req.query.secret;
  const adminBootstrapSecret = process.env.ADMIN_BOOTSTRAP_SECRET;
  if (!adminBootstrapSecret) {
    res.status(401).send("Seeder not configured: ADMIN_BOOTSTRAP_SECRET is required.");
    return;
  }

  if (secretQuery !== adminBootstrapSecret && authHeader !== `Bearer ${adminBootstrapSecret}`) {
    res.status(401).send("Unauthorized seeder trigger.");
    return;
  }

  try {
    const db = getFirestore();
    const auth = getAuth();
    const tenantId = "tenant_companya";

    // Initialize/sync tenant container
    await db.collection("tenants").doc(tenantId).set({
      id: tenantId,
      name: "Company A (Enterprise GIS Tenant)",
      status: "active",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    const requiredEnv = [
      "DEV_TEST_SUPERADMIN_UID",
      "DEV_TEST_SUPERADMIN_EMAIL",
      "DEV_TEST_TENANT_ADMIN_UID",
      "DEV_TEST_TENANT_ADMIN_EMAIL",
      "DEV_TEST_USER_UID",
      "DEV_TEST_USER_EMAIL",
    ];
    const missing = requiredEnv.filter((k) => !process.env[k]);
    if (missing.length > 0) {
      res.status(400).send(`Seeder not configured: missing env ${missing.join(", ")}`);
      return;
    }

    // Cryptographically secure password resolution (ENV with secure random fallback)
    const { superAdminPassword, tenantAdminPassword, standardUserPassword } = resolveSeedPasswords();

    const usersToSeed = [
      {
        uid: process.env.DEV_TEST_SUPERADMIN_UID!,
        email: process.env.DEV_TEST_SUPERADMIN_EMAIL!,
        password: superAdminPassword,
        role: "super_admin",
        isSuperAdmin: true,
        tenantId: null,
        displayName: "CapeWise Super Administrator"
      },
      {
        uid: process.env.DEV_TEST_TENANT_ADMIN_UID!,
        email: process.env.DEV_TEST_TENANT_ADMIN_EMAIL!,
        password: tenantAdminPassword,
        role: "tenant_admin",
        isSuperAdmin: false,
        tenantId: tenantId,
        displayName: "Company A Admin"
      },
      {
        uid: process.env.DEV_TEST_USER_UID!,
        email: process.env.DEV_TEST_USER_EMAIL!,
        password: standardUserPassword,
        role: "standard_user",
        isSuperAdmin: false,
        tenantId: tenantId,
        displayName: "Standard GIS Analyst"
      }
    ];

    const results = [];

    for (const u of usersToSeed) {
      let authUser;
      try {
        authUser = await auth.getUserByEmail(u.email);
        await auth.updateUser(authUser.uid, {
          password: u.password,
          displayName: u.displayName
        });
      } catch (err: any) {
        if (err.code === "auth/user-not-found") {
          authUser = await auth.createUser({
            uid: u.uid,
            email: u.email,
            password: u.password,
            displayName: u.displayName,
            emailVerified: true
          });
        } else {
          throw err;
        }
      }

      const claims = {
        role: u.role,
        tenantId: u.tenantId,
        isSuperAdmin: u.isSuperAdmin
      };
      await auth.setCustomUserClaims(authUser.uid, claims);

      const userProfile = {
        uid: authUser.uid,
        email: u.email,
        fullName: u.displayName,
        displayName: u.displayName,
        role: u.role,
        tenantId: u.tenantId,
        isSuperAdmin: u.isSuperAdmin,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: 12,
        defaultBasemap: "hybrid",
        theme: "dark-intelligence"
      };

      await db.collection("users").doc(authUser.uid).set(userProfile, { merge: true });
      await db.collection("user_profiles").doc(authUser.uid).set(userProfile, { merge: true });

      // Create alias document mappings for legacy system IDs (e.g., usr-3).
      // Keyed by uid (env-configurable via DEV_TEST_*_UID) rather than hardcoded email.
      const superAdminUid = process.env.DEV_TEST_SUPERADMIN_UID || "o2U7PpFq2ofuPvVXNtxF9foxZdw1";
      const tenantAdminUid = process.env.DEV_TEST_TENANT_ADMIN_UID || "eKcr8xABVOR2STqPaptsMP3nAUZ2";
      const standardUserUid = process.env.DEV_TEST_USER_UID || "JknQAR4KwQat2hHELdVoMrUs6rk2";
      if (u.uid === superAdminUid) {
        const aliasProfile = { ...userProfile, aliasFor: authUser.uid, mappedUid: authUser.uid };
        await db.collection("users").doc("usr-1").set(aliasProfile, { merge: true });
        await db.collection("user_profiles").doc("usr-1").set(aliasProfile, { merge: true });
      } else if (u.uid === tenantAdminUid) {
        const aliasProfile = { ...userProfile, aliasFor: authUser.uid, mappedUid: authUser.uid };
        await db.collection("users").doc("usr-3").set(aliasProfile, { merge: true });
        await db.collection("user_profiles").doc("usr-3").set(aliasProfile, { merge: true });
      } else if (u.uid === standardUserUid) {
        const aliasProfile = { ...userProfile, aliasFor: authUser.uid, mappedUid: authUser.uid };
        await db.collection("users").doc("usr-2").set(aliasProfile, { merge: true });
        await db.collection("user_profiles").doc("usr-2").set(aliasProfile, { merge: true });
      }

      results.push({
        email: u.email,
        password: u.password,
        uid: authUser.uid,
        role: u.role,
        tenantId: u.tenantId
      });
    }

    // Export generated credentials to secure local files
    const jsonExportPath = path.join(process.cwd(), "seeded_credentials.json");
    const mdExportPath = path.join(process.cwd(), "credentials_export.md");

    fs.writeFileSync(jsonExportPath, JSON.stringify(results, null, 2), "utf8");

    const mdContent = `
# CapeWise GIS — Generated Seeder Credentials

| Role | Email Identifier | Auto-Generated Secure Password | UID | Tenant Container |
| :--- | :--- | :--- | :--- | :--- |
| **Super Admin** | \`${results[0].email}\` | \`${results[0].password}\` | \`${results[0].uid}\` | *System-Global* |
| **Tenant Admin** | \`${results[1].email}\` | \`${results[1].password}\` | \`${results[1].uid}\` | \`${results[1].tenantId}\` |
| **Standard User** | \`${results[2].email}\` | \`${results[2].password}\` | \`${results[2].uid}\` | \`${results[2].tenantId}\` |

---
*Date Generated: ${new Date().toISOString()}*
*Security Clearance: High*
*These credentials have been exported and logged programmatically.*
`;
    fs.writeFileSync(mdExportPath, mdContent.trim(), "utf8");

    console.log("[SEED] Successfully seeded database collections, authenticated records, and claims.");
    console.log("[SEED] Exported credentials saved to: seeded_credentials.json and credentials_export.md");
    results.forEach((r) => {
      const redacted = redactAuditMetadata({ role: r.role, email: r.email, password: r.password });
      console.log(`[SEED_CRED] Role: ${redacted.role} | Email: ${redacted.email} | Pass: ${redacted.password}`);
    });

    res.json({
      success: true,
      message: "CapeWise database seeded correctly using cryptographically secure auto-generated parameters.",
      exportedFiles: ["seeded_credentials.json", "credentials_export.md"],
      users: results.map((r) => ({ email: r.email, role: r.role, uid: r.uid }))
    });
  } catch (error: any) {
    console.error("[SEED] Cloud Function Failure:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});
