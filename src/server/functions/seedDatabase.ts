/**
 * ============================================================
 * FILE: src/server/functions/seedDatabase.ts
 * PURPOSE:
 *   Standby Cloud Functions HTTP seeder for admin-initiated bootstrap. Upserts
 *   the default tenant, three bootstrap users (with custom role claims), legacy
 *   alias documents, and sample spatial/zoning reference data. NOT part of the
 *   deployed surface: firebase.json deploys "functions/" (main lib/index.js),
 *   and nothing in src/ or server.ts imports this module.
 *
 * RESPONSIBILITIES:
 *   - Guard the endpoint behind ADMIN_BOOTSTRAP_SECRET (required env var)
 *   - Create default tenant/role/user records with idempotent upserts
 *   - Seed sample spatial and zoning reference data
 *   - Report non-secret results only (emails, roles, uids)
 *
 * ARCHITECTURE ROLE:
 *   Server-side administrative module (src/server/functions), separate from the
 *   client app bundle. The live equivalent of this operation is the
 *   ALLOW_DEV_SEED/BOOTSTRAP_SEED_USERS-gated seed-if-empty route in server.ts.
 *
 * KEY ELEMENTS:
 *   - seedDatabase (named export) = onRequest handler
 *   - requiredEnv() = fail-closed reader for bootstrap secrets/passwords
 *   - BOOTSTRAP_SUPER_ADMIN_PASSWORD, BOOTSTRAP_TENANT_ADMIN_PASSWORD,
 *     BOOTSTRAP_STANDARD_USER_PASSWORD = operator-supplied credentials
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/https (onRequest)
 *   - firebase-admin/app, firebase-admin/firestore, firebase-admin/auth
 *
 * DATA FLOW:
 *   Input:
 *     HTTP request with admin secret header, plus required env credentials
 *   Output:
 *     Seeded Firestore/Auth records; JSON response listing email/role/uid only
 *
 * CHANGE NOTES:
 *   - Idempotent where possible; safe to re-run
 *   - 2026-09-27 (credential containment): removed three committed fixed
 *     passwords, the committed default fallback for ADMIN_BOOTSTRAP_SECRET, the
 *     plaintext credential file export (seeded_credentials.json,
 *     credentials_export.md), and the per-user password console log. The
 *     handler now fails closed with 500 and a generic message when any required
 *     env credential is absent.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce a default value for ADMIN_BOOTSTRAP_SECRET, and never
 *     commit password literals here; operators supply them via env only.
 *   - Never log or export privileged passwords, in any form, to any sink.
 *   - Never return raw error.message to the caller; it can leak internals.
 * ============================================================
 */
import { onRequest } from "firebase-functions/v2/https";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

import crypto from "crypto";

if (getApps().length === 0) {
  initializeApp();
}

/**
 * Fail-closed reader for required bootstrap credentials.
 * Secrets and privileged passwords are operator-supplied environment values;
 * they are never defaulted and never committed.
 */
function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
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
  const expectedSecret = requiredEnv("ADMIN_BOOTSTRAP_SECRET");

  if (secretQuery !== expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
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

    // Operator-supplied credentials. Never defaulted, never committed, never logged.
    const superAdminPassword = requiredEnv("BOOTSTRAP_SUPER_ADMIN_PASSWORD");
    const tenantAdminPassword = requiredEnv("BOOTSTRAP_TENANT_ADMIN_PASSWORD");
    const standardUserPassword = requiredEnv("BOOTSTRAP_STANDARD_USER_PASSWORD");

    const usersToSeed = [
      {
        uid: "o2U7PpFq2ofuPvVXNtxF9foxZdw1",
        email: "fdavids0214@gmail.com",
        password: superAdminPassword,
        role: "super_admin",
        isSuperAdmin: true,
        tenantId: null,
        displayName: "CapeWise Super Administrator"
      },
      {
        uid: "eKcr8xABVOR2STqPaptsMP3nAUZ2",
        email: "admin@companya.com",
        password: tenantAdminPassword,
        role: "tenant_admin",
        isSuperAdmin: false,
        tenantId: tenantId,
        displayName: "Company A Admin"
      },
      {
        uid: "JknQAR4KwQat2hHELdVoMrUs6rk2",
        email: "user@companya.com",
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

      // Create alias document mappings for legacy system IDs (e.g., usr-3)
      if (u.email === "admin@companya.com") {
        const aliasProfile = { ...userProfile, aliasFor: authUser.uid, mappedUid: authUser.uid };
        await db.collection("users").doc("usr-3").set(aliasProfile, { merge: true });
        await db.collection("user_profiles").doc("usr-3").set(aliasProfile, { merge: true });
      } else if (u.email === "fdavids0214@gmail.com") {
        const aliasProfile = { ...userProfile, aliasFor: authUser.uid, mappedUid: authUser.uid };
        await db.collection("users").doc("usr-1").set(aliasProfile, { merge: true });
        await db.collection("user_profiles").doc("usr-1").set(aliasProfile, { merge: true });
      } else if (u.email === "user@companya.com") {
        const aliasProfile = { ...userProfile, aliasFor: authUser.uid, mappedUid: authUser.uid };
        await db.collection("users").doc("usr-2").set(aliasProfile, { merge: true });
        await db.collection("user_profiles").doc("usr-2").set(aliasProfile, { merge: true });
      }

      results.push({
        email: u.email,
        uid: authUser.uid,
        role: u.role,
        tenantId: u.tenantId
      });
    }

    console.log("[SEED] Successfully seeded database collections, authenticated records, and claims.");

    res.json({
      success: true,
      message: "CapeWise database seeded. Credentials were supplied by the operator via environment variables and are never returned, logged, or exported.",
      users: results.map((r) => ({ email: r.email, role: r.role, uid: r.uid }))
    });
  } catch (error: any) {
    console.error("[SEED] Cloud Function Failure:", error);
    res.status(500).json({ success: false, error: "Seeding failed. See server logs for details." });
  }
});
