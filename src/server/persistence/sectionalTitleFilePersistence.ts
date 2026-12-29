/**
 * ============================================================
 * FILE: src/server/persistence/sectionalTitleFilePersistence.ts
 * PURPOSE:
 *   Durable, atomic JSON file-backed persistence adapter for
 *   SectionalTitleStore on Node.js servers so tenant-scoped sectional
 *   title schemes and unit rosters survive server restarts.
 *
 * RESPONSIBILITIES:
 *   - Load persisted SectionalTitleSnapshot JSON on server startup.
 *   - Atomically write snapshot updates via temp file + rename.
 *   - Resolve storage path from SECTIONAL_TITLE_STORE_PATH or a local
 *     default directory (.capewise-data/sectional-title-store.json).
 *
 * ARCHITECTURE ROLE:
 *   Server-only persistence module wired into sectionalTitleStore from
 *   server.ts. Kept separate from SectionalTitleStore.ts so the store
 *   remains browser-safe for client bundles.
 *
 * KEY ELEMENTS:
 *   - createFileSectionalTitlePersistence(filePath?)
 *   - resolveSectionalTitleStorePath(explicitPath?)
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *   - ../../services/property/SectionalTitleStore
 *
 * DATA FLOW:
 *   Input:  SectionalTitleSnapshot on save(); filesystem path on load()
 *   Output: Persisted JSON file on disk; hydrated SectionalTitleSnapshot
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation to eliminate volatile in-memory-only
 *     sectional title scheme loss across server restarts.
 * ============================================================
 */

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type {
  SectionalTitlePersistenceAdapter,
  SectionalTitleSnapshot,
} from '../../services/property/SectionalTitleStore.ts';

const DEFAULT_STORE_RELATIVE_PATH = '.capewise-data/sectional-title-store.json';

export function resolveSectionalTitleStorePath(explicitPath?: string): string {
  const configured = explicitPath?.trim() || process.env.SECTIONAL_TITLE_STORE_PATH?.trim();
  if (configured) {
    return resolve(configured);
  }
  return resolve(process.cwd(), DEFAULT_STORE_RELATIVE_PATH);
}

/**
 * Create an atomic JSON file-backed persistence adapter for SectionalTitleStore.
 */
export function createFileSectionalTitlePersistence(
  explicitPath?: string
): SectionalTitlePersistenceAdapter {
  const filePath = resolveSectionalTitleStorePath(explicitPath);

  return {
    load(): SectionalTitleSnapshot | null {
      try {
        const raw = readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          (parsed as Partial<SectionalTitleSnapshot>).version !== 1 ||
          !Array.isArray((parsed as Partial<SectionalTitleSnapshot>).schemes)
        ) {
          return null;
        }
        return parsed as SectionalTitleSnapshot;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') {
          return null;
        }
        console.warn(
          '[SectionalTitlePersistence] Failed to load persisted schemes:',
          err instanceof Error ? err.message : String(err)
        );
        return null;
      }
    },

    save(snapshot: SectionalTitleSnapshot): void {
      const dir = dirname(filePath);
      mkdirSync(dir, { recursive: true });
      const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
      try {
        writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), {
          encoding: 'utf8',
          mode: 0o600,
        });
        renameSync(tmpPath, filePath);
      } catch (err) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup errors
        }
        console.warn(
          '[SectionalTitlePersistence] Failed to persist schemes:',
          err instanceof Error ? err.message : String(err)
        );
      }
    },
  };
}
