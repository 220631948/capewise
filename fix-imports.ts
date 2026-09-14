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
 *     src files on disk matching ts or tsx extension.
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
}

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
