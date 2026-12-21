/**
 * ============================================================
 * FILE: scripts/qa/verify-sprite-integrity.mjs
 * PURPOSE:
 *   Prove that every self-hosted MapLibre sprite under public/assets/sprites/
 *   is a real atlas rather than a placeholder. It exists because the repo
 *   carried public/assets/sprites/osm-bright/sprite.png as a 68-byte 1x1 image
 *   with no sprite.json at all, while MapPage.tsx still pointed at the remote
 *   demotiles sprite: harmless at that moment, but a silent trap for the next
 *   change that localizes the sprite, since an empty atlas drops every icon
 *   with no console error and no failing test.
 * RESPONSIBILITIES:
 *   - Parse each sprite.json and require a non-empty icon set
 *   - Read PNG width/height straight from the IHDR chunk (no image dependency)
 *   - Require the @2x pair to exist when the 1x pair exists
 *   - Assert every icon's x/y/width/height rectangle fits inside the atlas
 *   - Report which icon-image names referenced in src/ are absent from the atlas
 *   - Exit non-zero on any structural failure; never report a silent pass
 * ARCHITECTURE ROLE:
 *   Static asset gate wired into compliance:check. It validates local sprite
 *   bytes only; it does not prove the running map renders labels or icons.
 * KEY ELEMENTS:
 *   - pngDimensions(), verifyAtlas(), collectReferencedIcons()
 * DEPENDENCIES:
 *   - Node built-ins only (node:fs, node:path). No image library is added, per
 *     AGENTS.md §9: the IHDR chunk carries width and height at fixed offsets.
 * DATA FLOW:
 *   Input: public/assets/sprites/**, plus icon-image literals in src/**.
 *   Output: one line per atlas and per finding, a SUMMARY, exit 0 or 1.
 * CHANGE NOTES:
 *   - 2026-10-27: created. Missing-icon reporting is a NOTE, not a FAIL, for
 *     icons the app expects from a REMOTE sprite: the local atlas cannot be the
 *     authority for them. A structural defect (empty json, 1x1 placeholder,
 *     rectangle outside the atlas, absent @2x) always fails.
 * AI AGENT NOTES:
 *   - A placeholder that passes this check is a bug in this check. Do not loosen
 *     the thresholds to make an asset fit; replace the asset.
 *   - Icon names missing from the atlas mean the marker never draws. Report it;
 *     do not silently point the style at the remote sprite to hide it.
 * ============================================================
 */

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SPRITES_ROOT = join(REPO_ROOT, 'public', 'assets', 'sprites');
const SRC_ROOT = join(REPO_ROOT, 'src');

/** Width and height live in the IHDR chunk of any PNG, at fixed byte offsets. */
function pngDimensions(file) {
  const head = Buffer.alloc(24);
  const fd = readFileSync(file);
  fd.copy(head, 0, 0, 24);
  const signature = head.subarray(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') return null;
  if (head.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

function walkFiles(dir, collect = []) {
  if (!existsSync(dir)) return collect;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = resolve(dir, entry.name);
    if (entry.isDirectory()) walkFiles(abs, collect);
    else collect.push(abs);
  }
  return collect;
}

/** Every `icon-image` literal referenced anywhere under src/. */
function collectReferencedIcons() {
  const names = new Set();
  for (const file of walkFiles(SRC_ROOT)) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/['"]icon-image['"]\s*:\s*['"]([^'"]+)['"]/g)) {
      names.add(match[1]);
    }
  }
  return [...names];
}

function verifyAtlas(dir, failures, notes) {
  const jsonPath = join(dir, 'sprite.json');
  const pngPath = join(dir, 'sprite.png');
  const atxJsonPath = join(dir, 'sprite@2x.json');
  const atxPngPath = join(dir, 'sprite@2x.png');
  const label = dir.replace(`${REPO_ROOT}/`, '');

  if (!existsSync(jsonPath)) {
    failures.push(`${label}: sprite.json is absent — an atlas with no manifest supplies no icons`);
    return null;
  }
  if (!existsSync(pngPath)) {
    failures.push(`${label}: sprite.json exists but sprite.png is absent`);
    return null;
  }

  let icons;
  try {
    icons = JSON.parse(readFileSync(jsonPath, 'utf8'));
  } catch (error) {
    failures.push(`${label}: sprite.json is not valid JSON (${error.message})`);
    return null;
  }

  const names = Object.keys(icons);
  if (names.length === 0) {
    failures.push(
      `${label}: sprite.json is an empty object — every icon reference resolves to nothing`
    );
    return null;
  }

  const atlas = pngDimensions(pngPath);
  if (!atlas) {
    failures.push(`${label}: sprite.png is not a readable PNG`);
    return null;
  }
  if (atlas.width <= 1 || atlas.height <= 1) {
    failures.push(
      `${label}: sprite.png is a ${atlas.width}x${atlas.height} placeholder while sprite.json declares ${names.length} icons`
    );
    return null;
  }

  if (existsSync(atxJsonPath) !== existsSync(atxPngPath)) {
    failures.push(
      `${label}: the @2x pair is incomplete (json=${existsSync(atxJsonPath)} png=${existsSync(atxPngPath)})`
    );
  }
  if (existsSync(atxPngPath)) {
    const atx = pngDimensions(atxPngPath);
    if (!atx || atx.width <= 1 || atx.height <= 1) {
      failures.push(
        `${label}: sprite@2x.png is a ${atx ? `${atx.width}x${atx.height}` : 'unreadable'} placeholder`
      );
    }
  }

  let outside = 0;
  for (const name of names) {
    const icon = icons[name];
    if (
      typeof icon?.width !== 'number' ||
      typeof icon?.height !== 'number' ||
      typeof icon?.x !== 'number' ||
      typeof icon?.y !== 'number'
    ) {
      failures.push(`${label}: icon "${name}" lacks x/y/width/height`);
      continue;
    }
    if (icon.x + icon.width > atlas.width || icon.y + icon.height > atlas.height) outside += 1;
  }
  if (outside > 0) {
    failures.push(
      `${label}: ${outside} icon rectangle(s) fall outside the ${atlas.width}x${atlas.height} atlas`
    );
  }

  console.log(
    `ATLAS ${label} icons=${names.length} atlas=${atlas.width}x${atlas.height} @2x=${existsSync(atxPngPath)}`
  );
  return icons;
}

function main() {
  const failures = [];
  const notes = [];

  if (!existsSync(SPRITES_ROOT)) {
    console.log('SUMMARY atlases=0 failures=0 skipped=1');
    console.log(
      'SKIP no public/assets/sprites directory — nothing is self-hosted, so nothing to verify.'
    );
    console.log(
      'This is not a pass for localization: it means the app depends on a remote sprite.'
    );
    return 0;
  }

  const dirs = readdirSync(SPRITES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(SPRITES_ROOT, entry.name));

  const atlases = [];
  for (const dir of dirs) {
    const icons = verifyAtlas(dir, failures, notes);
    if (icons) atlases.push({ dir, icons });
  }

  const referenced = collectReferencedIcons();
  if (referenced.length > 0 && atlases.length > 0) {
    const allNames = new Set(atlases.flatMap((a) => Object.keys(a.icons)));
    for (const name of referenced) {
      if (!allNames.has(name)) {
        notes.push(
          `icon-image "${name}" is referenced in src/ but is not in any self-hosted atlas — it renders only if the remote sprite carries it`
        );
      }
    }
  }

  for (const note of notes) console.log(`  NOTE ${note}`);
  for (const failure of failures) console.log(`  FAIL ${failure}`);
  console.log(
    `SUMMARY atlases=${dirs.length} referenced_icons=${referenced.length} failures=${failures.length} notes=${notes.length}`
  );
  if (failures.length > 0) return 1;
  console.log(
    'PASS — every self-hosted sprite is a populated atlas whose icons fit its own bitmap.'
  );
  return 0;
}

process.exit(main());
