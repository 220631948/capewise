/**
 * ============================================================
 * FILE: setup-local.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's . layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: setup-local.ts
 * PURPOSE:
 *   Local environment validation helper for CapeWise. Checks whether
 *   `.env.local` exists and whether the required environment keys
 *   (GEMINI_API_KEY, FIREBASE_CONFIG, DATABASE_URL) are present and not left
 *   as PLACEHOLDER, printing a per-key status report.
 *
 * RESPONSIBILITIES:
 *   - Resolves .env.local and .env.example relative to the CWD.
 *   - Warns if .env.local is missing, with a copy hint.
 *   - Validates each required key exists and is non-placeholder.
 *   - Prints a final "End of Validation" summary.
 *
 * ARCHITECTURE ROLE:
 *   Manual/scratch developer tool, run via tsx. Documents the expected
 *   environment contract for onboarding a developer to the repo. It is
 *   read-only with respect to the filesystem.
 *
 * KEY ELEMENTS:
 *   - async function validateEnv()
 *   - requiredKeys array: ['GEMINI_API_KEY', 'FIREBASE_CONFIG', 'DATABASE_URL']
 *
 * DEPENDENCIES:
 *   - node built-ins: fs (existsSync, readFileSync), path (resolve)
 *
 * DATA FLOW:
 *   Input:
 *     .env.local contents on disk.
 *   Output:
 *     Console diagnostics only (no file writes).
 *
 * CHANGE NOTES:
 *   - The "PostgreSQL basic connectivity check if pg is installed" comment is
 *     aspirational; no pg check is actually implemented.
 *   - Uses emoji glyphs in console output for visual status.
 *
 * AI AGENT NOTES:
 *   - Keep requiredKeys in sync with server.ts and AGENTS.md env requirements
 *     if the env contract changes.
 *   - Read-only script; safe to run at any time.
 * ============================================================
 */


import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Validates the current local environment against the applet's expectations.
 */
async function validateEnv() {
  console.log("--- 🚀 CapeWise Local Setup Helper ---");
  
  const envFile = resolve(process.cwd(), '.env.local');
  const envExample = resolve(process.cwd(), '.env.example');

  if (!existsSync(envFile)) {
    console.warn("⚠️  Warning: .env.local file not found. Copy .env.example to .env.local and configure.");
  } else {
    console.log("✅ .env.local found.");
    
    // Check required keys
    const requiredKeys = ['GEMINI_API_KEY', 'FIREBASE_CONFIG', 'DATABASE_URL'];
    const envContent = readFileSync(envFile, 'utf-8');
    
    for (const key of requiredKeys) {
        if (!envContent.includes(`${key}=`) || envContent.includes(`${key}=PLACEHOLDER`)) {
            console.error(`❌ Missing or invalid key: ${key}`);
        } else {
            console.log(`✅ ${key} is configured.`);
        }
    }
  }

  // Check PostgreSQL (basic connectivity check if pg is installed)
  console.log("--- End of Validation ---");
}

validateEnv();
