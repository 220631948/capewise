/**
 * ============================================================
 * FILE: src/services/solar/pvgisCache.ts
 * PURPOSE:
 *   Deterministic parameter-hash cache with in-memory store, filesystem
 *   persistence, configurable 30-day TTL, and last-known-good fallback to
 *   prevent JRC API rate limits and bans (PBI-047, Decisions D-20, D-21, D-36).
 *
 * RESPONSIBILITIES:
 *   - Canonical parameter hashing using crypto.createHash('sha256'):
 *     hash(`${lat.toFixed(4)}_${lon.toFixed(4)}_${startyear}_${endyear}`)
 *   - Enforce 30-day default TTL (PVGIS_CACHE_TTL_MS).
 *   - Provide getLastKnownGood(key) to return expired records when upstream
 *     API fails or offline mode requires degradation rather than failure.
 *   - Provide get, set, has, getStats, and clear methods.
 *
 * ARCHITECTURE ROLE:
 *   Cache layer for PVGIS adapter (src/services/solar/pvgisAdapter.ts).
 *
 * KEY ELEMENTS:
 *   - computeParameterHash
 *   - PvgisCache, CacheEntry, CacheStats
 *   - PVGIS_CACHE_TTL_MS
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *   - node:fs (existsSync, readFileSync, writeFileSync, mkdirSync)
 *   - node:path (join)
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const PVGIS_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days default (Decision D-36)

export interface CacheEntry<T = any> {
  key: string;
  data: T;
  cachedAtMs: number;
  ttlMs: number;
  expiresAtMs: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  inMemorySize: number;
  diskHits: number;
}

export interface PvgisCacheOptions {
  ttlMs?: number;
  cacheDir?: string;
  persistToDisk?: boolean;
}

/**
 * Computes deterministic SHA-256 parameter hash for PVGIS TMY queries.
 * Precision: latitude and longitude are formatted to 4 decimal places.
 */
export function computeParameterHash(
  lat: number,
  lon: number,
  startyear = 2005,
  endyear = 2020
): string {
  const normalizedKey = `${lat.toFixed(4)}_${lon.toFixed(4)}_${startyear}_${endyear}`;
  return createHash('sha256').update(normalizedKey).digest('hex');
}

export class PvgisCache<T = any> {
  private readonly memoryStore = new Map<string, CacheEntry<T>>();
  private readonly ttlMs: number;
  private readonly cacheDir?: string;
  private readonly persistToDisk: boolean;
  private stats: CacheStats = {
    hits: 0,
    misses: 0,
    inMemorySize: 0,
    diskHits: 0,
  };

  constructor(options: PvgisCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? PVGIS_CACHE_TTL_MS;
    this.cacheDir = options.cacheDir;
    this.persistToDisk = options.persistToDisk ?? Boolean(options.cacheDir);
  }

  /**
   * Retrieves an active (unexpired) entry.
   * Returns null if missing or expired.
   */
  get(key: string, nowMs = Date.now()): T | null {
    // 1. Check in-memory store
    const memEntry = this.memoryStore.get(key);
    if (memEntry) {
      if (nowMs < memEntry.expiresAtMs) {
        this.stats.hits++;
        return memEntry.data;
      }
      // Expired in memory: do not delete (keep for getLastKnownGood fallback)
      this.stats.misses++;
      return null;
    }

    // 2. Check disk store if enabled
    if (this.persistToDisk && this.cacheDir) {
      const diskEntry = this.readFromDisk(key);
      if (diskEntry) {
        this.memoryStore.set(key, diskEntry);
        this.stats.inMemorySize = this.memoryStore.size;
        if (nowMs < diskEntry.expiresAtMs) {
          this.stats.hits++;
          this.stats.diskHits++;
          return diskEntry.data;
        }
        this.stats.misses++;
        return null;
      }
    }

    this.stats.misses++;
    return null;
  }

  /**
   * Returns the cached data regardless of whether TTL has expired.
   * Essential for Decision D-21 & D-36: last-known-good fallback when upstream API is down.
   */
  getLastKnownGood(key: string): T | null {
    const memEntry = this.memoryStore.get(key);
    if (memEntry) {
      return memEntry.data;
    }

    if (this.persistToDisk && this.cacheDir) {
      const diskEntry = this.readFromDisk(key);
      if (diskEntry) {
        this.memoryStore.set(key, diskEntry);
        this.stats.inMemorySize = this.memoryStore.size;
        return diskEntry.data;
      }
    }

    return null;
  }

  /**
   * Stores entry in memory and optionally writes to disk.
   */
  set(key: string, data: T, nowMs = Date.now()): void {
    const entry: CacheEntry<T> = {
      key,
      data,
      cachedAtMs: nowMs,
      ttlMs: this.ttlMs,
      expiresAtMs: nowMs + this.ttlMs,
    };

    this.memoryStore.set(key, entry);
    this.stats.inMemorySize = this.memoryStore.size;

    if (this.persistToDisk && this.cacheDir) {
      this.writeToDisk(key, entry);
    }
  }

  /**
   * Checks if a valid, unexpired entry exists for the key without incrementing hit stats.
   */
  has(key: string, nowMs = Date.now()): boolean {
    const memEntry = this.memoryStore.get(key);
    if (memEntry) {
      return nowMs < memEntry.expiresAtMs;
    }
    if (this.persistToDisk && this.cacheDir) {
      const diskEntry = this.readFromDisk(key);
      if (diskEntry) {
        return nowMs < diskEntry.expiresAtMs;
      }
    }
    return false;
  }

  /**
   * Returns current cache statistics.
   */
  getStats(): CacheStats {
    return {
      ...this.stats,
      inMemorySize: this.memoryStore.size,
    };
  }

  /**
   * Clears in-memory store and resets stats.
   */
  clear(): void {
    this.memoryStore.clear();
    this.stats = {
      hits: 0,
      misses: 0,
      inMemorySize: 0,
      diskHits: 0,
    };
  }

  private readFromDisk(key: string): CacheEntry<T> | null {
    if (!this.cacheDir) return null;
    const filePath = join(this.cacheDir, `${key}.json`);
    try {
      if (!existsSync(filePath)) return null;
      const raw = readFileSync(filePath, 'utf8');
      return JSON.parse(raw) as CacheEntry<T>;
    } catch {
      return null;
    }
  }

  private writeToDisk(key: string, entry: CacheEntry<T>): void {
    if (!this.cacheDir) return;
    try {
      if (!existsSync(this.cacheDir)) {
        mkdirSync(this.cacheDir, { recursive: true });
      }
      const filePath = join(this.cacheDir, `${key}.json`);
      writeFileSync(filePath, JSON.stringify(entry), 'utf8');
    } catch {
      // Gracefully continue if disk write fails
    }
  }
}
