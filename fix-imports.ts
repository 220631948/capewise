/**
 * ============================================================
 * FILE: fix-imports.ts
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
 * FILE: fix-imports.ts
 * PURPOSE:
 *   One-off migration script that rewrites `@/src/` import path prefixes to
 *   `@/` across every `.ts`/`.tsx` file under `src/`. Removes the redundant
 *   `src` segment when the `@` alias already points at the src directory.
 *
 * RESPONSIBILITIES:
 *   - Recursively walks the `src` tree with a node-fs walker.
 *   - Rewrites `@/src/` -> `@/` in each TS/TSX file that contains it.
 *   - Logs each file it fixes.
 *
 * ARCHITECTURE ROLE:
 *   Manual/scratch migration tool, run with tsx. Not part of the build or
 *   test pipeline. Aligns files with the Vite alias `@` -> ./src
 *   (vite.config.ts resolve.alias) and the tsconfig path mapping.
 *
 * KEY ELEMENTS:
 *   - walk(dir, callback): recursive directory traversal
 *   - Inline main: walks `src`, filters .ts/.tsx, regex-replaces content
 *
 * DEPENDENCIES:
 *   - node built-ins: fs, path
 *
 * DATA FLOW:
 *   Input:
 *     src/**/*.ts and *.tsx files on disk.
 *   Output:
 *     In-place rewritten files (import specifiers only).
 *
 * CHANGE NOTES:
 *   - Destructive in-place rewrite; no backup or dry-run mode.
 *   - Only matches the exact `@/src/` prefix; other aliases untouched.
 *   - Runs synchronously via readFileSync/writeFileSync.
 *
 * AI AGENT NOTES:
 *   - Do not run in CI; intended as a one-time cleanup.
 *   - Verify the `@` alias is still configured before assuming `@/` resolves.
 *   - Re-running is idempotent once all matches are gone.
 * ============================================================
 */

import fs from 'fs';
import path from 'path';

function walk(dir: string, callback: (file: string) => void) {
  fs.readdirSync(dir).forEach( f => {
    let dirPath = path.join(dir, f);
    let isDirectory = fs.statSync(dirPath).isDirectory();
    isDirectory ? 
      walk(dirPath, callback) : callback(path.join(dir, f));
  });
};

walk('src', (file) => {
  if (file.endsWith('.ts') || file.endsWith('.tsx')) {
    let content = fs.readFileSync(file, 'utf8');
    if (content.includes('@/src/')) {
        console.log('Fixing:', file);
        let newContent = content.replace(/@\/src\//g, '@/');
        fs.writeFileSync(file, newContent);
    }
  }
});
