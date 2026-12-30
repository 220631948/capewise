/**
 * ============================================================
 * FILE: scripts/qa/verify-statutory-citations.mjs
 * PURPOSE:
 *   Static CI validation gate for PermitWise statutory citations.
 *   Scans `src/services/permitwise/` to verify that:
 *     1. Every main-body MPBL section reference falls within the valid range
 *        (sections 1 to 142) and matches an allowlisted section in
 *        `src/services/permitwise/statutoryCitationRegistry.ts`.
 *     2. Known invalid statutory citations and false legal claims cause
 *        immediate CI failure.
 *     3. Built-in positive and negative self-tests prove the gate detects
 *        synthetic bad citations and accepts verified citations.
 *     4. `package.json` defines `citations:statutory` and wires it into
 *        `scripts.gates` so the gate cannot drift into a phantom script.
 *
 * RESPONSIBILITIES:
 *   - Parse allowlisted MPBL sections from `statutoryCitationRegistry.ts`
 *   - Scan production TypeScript modules under `src/services/permitwise/`
 *   - Export pure verification helpers for unit tests
 *   - Exit 0 on PASS, exit 1 on any violation or failed self-test
 *
 * ARCHITECTURE ROLE:
 *   Dedicated statutory citation QA gate registered as `npm run citations:statutory`
 *   and wired into `npm run gates` and `.github/workflows/ci.yml`.
 *   Separate from `scripts/qa/verify-citation-drift.mjs` (which guards instruction
 *   adapter heading citations).
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, node:child_process (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `src/services/permitwise/statutoryCitationRegistry.ts`,
 *           production files under `src/services/permitwise/`, and `package.json`
 *   Output: PASS/FAIL report on stdout; exit 0 on clean pass, exit 1 on failure
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extended gate to ban bare `Section 13 zoning certificate` strings,
 *     validate `CoCT MPBL Item <N>` references against `DMS_SCHEDULE_3_ZONE_USE_ITEMS`
 *     and `DMS_SCHEDULE_3_SUPPORTING_ITEMS`, and audit `data/statutory/coct-dms-2015.json`
 *     zone-to-item mappings with positive and negative self-tests.
 *   - 2026-12-28: Created alongside `src/services/permitwise/statutoryCitationRegistry.ts`.
 * ============================================================
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

export const MPBL_MIN_SECTION = 1;
export const MPBL_MAX_SECTION = 142;

export const REGISTRY_REL_PATH = 'src/services/permitwise/statutoryCitationRegistry.ts';
export const PERMITWISE_DIR_REL_PATH = 'src/services/permitwise';
export const DMS_SCHEDULE_REL_PATH = 'data/statutory/coct-dms-2015.json';

export const DEFAULT_ALLOWED_DMS_ITEMS = new Set([
  14, 21, 22, 24, 26, 34, 40, 46, 48, 50, 55, 59, 63, 67, 83, 86, 89, 126, 137, 139,
]);

/**
 * Known invalid statutory citations and false legal claims that must never
 * reappear in PermitWise production services.
 */
export const BANNED_STATUTORY_PATTERNS = [
  {
    id: 'nonexistent-mpbl-161',
    label: 'MPBL §161 (nonexistent section; main MPBL has 142 sections)',
    regex: /\bMPBL\s*(?:2015\s*)?(?:§|Section|s\.?)\s*161\b/i,
  },
  {
    id: 'misapplied-dms-161',
    label: 'DMS Section 161 (Chapter 16 HPOZ, not >25% slope geotechnical rule)',
    regex: /\bDMS\s*(?:Section|§)\s*161\b/i,
  },
  {
    id: 'conflated-nema-17',
    label: 'NEMA §17 (provincial environmental plans, not 100m coastal EIA triggers)',
    regex: /\bNEMA\s*(?:§|Section|s\.?)\s*17\b/i,
  },
  {
    id: 'nonexistent-coct-transport-bylaw',
    label: 'CoCT Transport By-Law (no standalone CoCT Transport By-Law exists)',
    regex: /\bCoCT\s+Transport\s+By-Law\b/i,
  },
  {
    id: 'false-uncompensated-land-surrender',
    label: 'uncompensated land surrender (conflicts with Constitution Section 25(2)-(3))',
    regex: /\buncompensated\s+land\s+surrender\b/i,
  },
  {
    id: 'misapplied-mpbl-42e',
    label: 'MPBL §42(e) (phased subdivision, not sewer capacity moratoriums)',
    regex: /\bMPBL\s*(?:2015\s*)?(?:§|Section|s\.?)\s*42\s*\(\s*e\s*\)/i,
  },
  {
    id: 'misapplied-mpbl-38-title-deed',
    label: 'CoCT MPBL 2015 s38 (misapplied title deed / conveyancer citation; use MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e))',
    regex: /\bCoCT\s+MPBL\s+2015\s+s38\b/i,
  },
  {
    id: 'misapplied-mpbl-39',
    label: 'MPBL s39 (not formal pre-application consultation; use MPBL Section 70)',
    regex: /\bMPBL\s*(?:2015\s*)?(?:§|Section|s\.?)\s*39\b/i,
  },
  {
    id: 'misapplied-section-13-zoning-certificate',
    label: 'Section 13 zoning certificate (MPBL Section 13 governs MSDF adoption; zoning certificates/clearances fall under MPBL Section 137)',
    regex: /\bSection\s+13\s+zoning\s+certificate\b/i,
  },
];

/**
 * Strip JS/TS line and block comments while preserving newline counts so line
 * numbers remain accurate for violation reporting.
 */
export function stripCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }

    if (inTemplate) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '`') inTemplate = false;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Extract all allowlisted main-body MPBL section numbers from
 * `statutoryCitationRegistry.ts` (`mpblSections: [...]`).
 */
export function extractAllowedMpblSectionsFromRegistry(registrySource) {
  const allowed = new Set();
  const outOfRange = [];
  const arrayPattern = /\bmpblSections\s*:\s*\[([^\]]*)\]/g;

  for (const match of registrySource.matchAll(arrayPattern)) {
    const rawItems = match[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const item of rawItems) {
      const num = Number(item);
      if (!Number.isInteger(num) || num < MPBL_MIN_SECTION || num > MPBL_MAX_SECTION) {
        outOfRange.push(item);
      } else {
        allowed.add(num);
      }
    }
  }

  return { allowed, outOfRange };
}

/**
 * Extract main-body MPBL section numbers from a single line of code.
 * Matches:
 *   - `MPBL §42(b)`, `MPBL Section 66`, `MPBL s42(i)`, `MPBL 2015 s65-66`, `MPBL 2015 s79-82`
 *   - `MPBL Sections 49, 50, and 66`, `MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)`
 * Deliberately ignores DMS Schedule 3 Items (`CoCT MPBL Item 21(a)` / `MPBL item 137`).
 */
export function extractMpblSectionsFromLine(line) {
  const sections = [];
  // Match MPBL [2015] followed by § / Section(s) / s. and a list/range of section numbers.
  const clauseRegex =
    /\bMPBL\s*(?:2015\s*)?(?:§|Sections?|s\.?)\s*(\d+(?:\([a-z0-9]+\)(?:-\([a-z0-9]+\))?(?:\([a-z0-9]+\))?)?(?:(?:\s*[-–]\s*\d+|\s*,\s*(?:and\s+)?\d+|\s+and\s+\d+)(?:\([a-z0-9]+\)(?:-\([a-z0-9]+\))?(?:\([a-z0-9]+\))?)?)*)/gi;

  for (const match of line.matchAll(clauseRegex)) {
    const expr = match[1];
    // Expand numeric ranges like 65-66 or 79-82 or 47-48, and individual numbers.
    const tokenRegex = /(\d+)(?:\([a-z0-9]+\)(?:-\([a-z0-9]+\))?(?:\([a-z0-9]+\))?)?(?:\s*[-–]\s*(\d+))?/gi;
    for (const tok of expr.matchAll(tokenRegex)) {
      const start = Number(tok[1]);
      const end = tok[2] ? Number(tok[2]) : start;
      if (Number.isInteger(start) && Number.isInteger(end)) {
        if (end >= start && end - start <= 20) {
          for (let n = start; n <= end; n += 1) {
            sections.push({ section: n, raw: match[0] });
          }
        } else {
          sections.push({ section: start, raw: match[0] });
          if (end !== start) sections.push({ section: end, raw: match[0] });
        }
      }
    }
  }

  return sections;
}

/**
 * Extract allowlisted DMS Schedule 3 zone-to-item mappings and supporting Item numbers
 * from `statutoryCitationRegistry.ts`.
 */
export function extractAllowedDmsSchedule3ZoneItemsFromRegistry(registrySource) {
  const zoneUseItems = new Map();
  const supportingItems = new Set();

  const mapMatch = registrySource.match(
    /export\s+const\s+DMS_SCHEDULE_3_ZONE_USE_ITEMS[\s\S]*?Object\.freeze\(\s*\{([\s\S]*?)\}\s*\)/
  );
  if (mapMatch) {
    const entryRegex = /\b([A-Z]{2,3}\d?)\s*:\s*(\d+)\b/g;
    for (const m of mapMatch[1].matchAll(entryRegex)) {
      zoneUseItems.set(m[1], Number(m[2]));
    }
  }

  const supportMatch = registrySource.match(
    /export\s+const\s+DMS_SCHEDULE_3_SUPPORTING_ITEMS[\s\S]*?Object\.freeze\(\s*\[([^\]]*)\]\s*\)/
  );
  if (supportMatch) {
    for (const raw of supportMatch[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const num = Number(raw);
      if (Number.isInteger(num) && num > 0) {
        supportingItems.add(num);
      }
    }
  }

  const allowedItems = new Set([...zoneUseItems.values(), ...supportingItems]);
  return { zoneUseItems, supportingItems, allowedItems };
}

/**
 * Extract DMS Schedule 3 `CoCT MPBL Item <N>` / `MPBL Item <N>` references from a single line of code.
 */
export function extractDmsSchedule3ItemsFromLine(line) {
  const items = [];
  const itemRegex = /\b(?:CoCT\s+)?MPBL\s+(?:Schedule\s+3\s*(?:\(DMS\)\s*)?)?Item\s+(\d+)\b/gi;
  for (const match of line.matchAll(itemRegex)) {
    const item = Number(match[1]);
    if (Number.isInteger(item)) {
      items.push({ item, raw: match[0] });
    }
  }
  return items;
}

/**
 * Validate every zone's use-entry `sectionReference` in `data/statutory/coct-dms-2015.json`
 * against the allowlisted `DMS_SCHEDULE_3_ZONE_USE_ITEMS` map.
 */
export function scanDmsScheduleZoneItems(scheduleDoc, zoneUseItems, relPath = DMS_SCHEDULE_REL_PATH) {
  const violations = [];
  const zones = scheduleDoc?.zones;
  if (!zones || typeof zones !== 'object') {
    violations.push({
      file: relPath,
      line: 1,
      kind: 'INVALID_DMS_SCHEDULE',
      ruleId: 'dms-schedule3-zone-items',
      message: 'DMS schedule JSON is missing `zones` object',
      text: '',
    });
    return violations;
  }

  const tiers = [
    ['primaryUses', 'a'],
    ['additionalUses', 'b'],
    ['consentUses', 'c'],
  ];

  for (const [zoneCode, zone] of Object.entries(zones)) {
    const expectedItem = zoneUseItems.get(zoneCode);
    if (expectedItem === undefined) {
      violations.push({
        file: relPath,
        line: 1,
        kind: 'UNMAPPED_DMS_ZONE',
        ruleId: 'dms-schedule3-zone-items',
        message: `Zone "${zoneCode}" is not allowlisted in DMS_SCHEDULE_3_ZONE_USE_ITEMS`,
        text: zoneCode,
      });
      continue;
    }

    for (const [tier, expectedSuffix] of tiers) {
      const entries = Array.isArray(zone?.[tier]) ? zone[tier] : [];
      for (const entry of entries) {
        const ref = typeof entry?.sectionReference === 'string' ? entry.sectionReference : '';
        const match = ref.match(/^CoCT MPBL Item (\d+)\(([a-c])\)/);
        if (!match) {
          violations.push({
            file: relPath,
            line: 1,
            kind: 'INVALID_DMS_ITEM_FORMAT',
            ruleId: 'dms-schedule3-zone-items',
            message: `Zone ${zoneCode} ${tier} "${entry?.useName}" has malformed sectionReference "${ref}"`,
            text: ref,
          });
          continue;
        }
        const actualItem = Number(match[1]);
        const actualSuffix = match[2];
        if (actualItem !== expectedItem || actualSuffix !== expectedSuffix) {
          violations.push({
            file: relPath,
            line: 1,
            kind: 'DMS_ZONE_ITEM_MISMATCH',
            ruleId: 'dms-schedule3-zone-items',
            message: `Zone ${zoneCode} ${tier} "${entry?.useName}" cites Item ${actualItem}(${actualSuffix}) instead of verified DMS Schedule 3 Item ${expectedItem}(${expectedSuffix})`,
            text: ref,
          });
        }
      }
    }
  }

  return violations;
}

/**
 * Scan source text for banned statutory patterns, invalid/unallowlisted MPBL section numbers,
 * and unallowlisted DMS Schedule 3 `CoCT MPBL Item <N>` citations.
 */
export function scanContentForStatutoryViolations(
  relPath,
  content,
  allowedMpblSections,
  allowedDmsItems = DEFAULT_ALLOWED_DMS_ITEMS
) {
  const violations = [];
  const stripped = stripCommentsPreserveLines(content);
  const lines = stripped.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNum = idx + 1;

    for (const rule of BANNED_STATUTORY_PATTERNS) {
      if (rule.regex.test(line)) {
        violations.push({
          file: relPath,
          line: lineNum,
          kind: 'BANNED_CITATION',
          ruleId: rule.id,
          message: `Banned statutory citation/claim: ${rule.label}`,
          text: line.trim().slice(0, 140),
        });
      }
    }

    const mpblRefs = extractMpblSectionsFromLine(line);
    for (const ref of mpblRefs) {
      if (ref.section < MPBL_MIN_SECTION || ref.section > MPBL_MAX_SECTION) {
        violations.push({
          file: relPath,
          line: lineNum,
          kind: 'OUT_OF_RANGE_MPBL_SECTION',
          ruleId: 'mpbl-section-range',
          message: `MPBL section ${ref.section} is outside valid range ${MPBL_MIN_SECTION}..${MPBL_MAX_SECTION} ("${ref.raw}")`,
          text: line.trim().slice(0, 140),
        });
      } else if (!allowedMpblSections.has(ref.section)) {
        violations.push({
          file: relPath,
          line: lineNum,
          kind: 'UNALLOWLISTED_MPBL_SECTION',
          ruleId: 'mpbl-section-allowlist',
          message: `MPBL section ${ref.section} is not allowlisted in statutoryCitationRegistry.ts ("${ref.raw}")`,
          text: line.trim().slice(0, 140),
        });
      }
    }

    const dmsItemRefs = extractDmsSchedule3ItemsFromLine(line);
    for (const ref of dmsItemRefs) {
      if (!allowedDmsItems.has(ref.item)) {
        violations.push({
          file: relPath,
          line: lineNum,
          kind: 'UNALLOWLISTED_DMS_ITEM',
          ruleId: 'dms-schedule3-item-allowlist',
          message: `DMS Schedule 3 Item ${ref.item} is not allowlisted in statutoryCitationRegistry.ts ("${ref.raw}")`,
          text: line.trim().slice(0, 140),
        });
      }
    }
  });

  return violations;
}

/**
 * Discover production source files under `src/services/permitwise/` (excluding tests).
 */
export function discoverPermitwiseSourceFiles(repoRoot = REPO_ROOT) {
  const dir = resolve(repoRoot, PERMITWISE_DIR_REL_PATH);
  if (!existsSync(dir)) return [];

  const results = [];
  const walk = (currentDir) => {
    for (const entry of readdirSync(currentDir)) {
      const fullPath = join(currentDir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        if (entry === '__tests__') continue;
        walk(fullPath);
      } else if (/\.[cm]?[jt]sx?$/.test(entry) && !/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry)) {
        results.push(relative(repoRoot, fullPath).replace(/\\/g, '/'));
      }
    }
  };

  walk(dir);
  return results.sort();
}

/**
 * Built-in positive and negative self-test proving the gate detects synthetic bad
 * citations and accepts verified citations (mirroring verify-citation-drift.mjs).
 */
export function runSelfTest(
  allowedMpblSections,
  allowedDmsItems = DEFAULT_ALLOWED_DMS_ITEMS,
  zoneUseItems = new Map([['GR4', 40], ['GB1', 59]])
) {
  const badSamples = [
    { name: 'MPBL §161', sample: "const s = 'City of Cape Town Municipal Planning By-Law MPBL §161';" },
    { name: 'DMS Section 161', sample: "const s = 'DMS Section 161: Slopes exceeding 25%';" },
    { name: 'NEMA §17', sample: "const s = 'NEMA §17 / Coastal Management';" },
    { name: 'CoCT Transport By-Law', sample: "const s = 'Roads Ordinance 19 of 1976 and CoCT Transport By-Law';" },
    { name: 'uncompensated land surrender', sample: "const s = 'requiring uncompensated land surrender prior to approval';" },
    { name: 'out-of-range MPBL Section 999', sample: "const s = 'MPBL Section 999';" },
    { name: 'Section 13 zoning certificate', sample: "const s = 'does not constitute a formal Section 13 zoning certificate';" },
    { name: 'wrong DMS Item 41(c)', sample: "const s = 'CoCT MPBL Item 41(c)';" },
    { name: 'wrong DMS Item 78(a)', sample: "const s = 'CoCT MPBL Item 78(a)';" },
  ];

  const badResults = badSamples.map(({ name, sample }) => {
    const hits = scanContentForStatutoryViolations(
      'synthetic-bad.ts',
      sample,
      allowedMpblSections,
      allowedDmsItems
    );
    return { name, detected: hits.length > 0 };
  });

  const syntheticBadScheduleHits = scanDmsScheduleZoneItems(
    {
      zones: {
        GR4: {
          primaryUses: [],
          additionalUses: [],
          consentUses: [{ useName: 'Hotel', sectionReference: 'CoCT MPBL Item 41(c)' }],
        },
      },
    },
    zoneUseItems,
    'synthetic-dms.json'
  );
  badResults.push({
    name: 'DMS zone-to-item mismatch (GR4 -> Item 41)',
    detected: syntheticBadScheduleHits.length > 0,
  });

  const validSample = [
    "const a = 'MPBL Section 66 & MPBL Section 99(2)(g)';",
    "const b = 'NEM:ICMA (Act 24 of 2008) Section 17; NEMA (Act 107 of 1998) Section 24(2)';",
    "const c = 'Constitution Section 25(2)-(3), Roads Ordinance 19 of 1976, and MPBL Sections 49, 50, and 66';",
    "const d = 'CoCT MPBL Schedule 3 (DMS) Item 126 & National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-H)';",
    "const e = 'MPBL Section 70 and MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)';",
    "const f = 'CoCT MPBL Item 40(c) and CoCT MPBL Item 59(a) and CoCT MPBL Item 24(a) and CoCT DMS Item 137';",
    ...(allowedMpblSections.has(137) ? ["const g = 'MPBL Section 137 zoning certificate';"] : []),
  ].join('\n');

  const validHits = scanContentForStatutoryViolations(
    'synthetic-good.ts',
    validSample,
    allowedMpblSections,
    allowedDmsItems
  );
  const syntheticGoodScheduleHits = scanDmsScheduleZoneItems(
    {
      zones: {
        GR4: {
          primaryUses: [],
          additionalUses: [],
          consentUses: [{ useName: 'Hotel', sectionReference: 'CoCT MPBL Item 40(c)' }],
        },
      },
    },
    zoneUseItems,
    'synthetic-dms-good.json'
  );
  const allValidHits = [...validHits, ...syntheticGoodScheduleHits];

  const positiveControlOk = badResults.every((r) => r.detected);
  const negativeControlOk = allValidHits.length === 0;

  return {
    ok: positiveControlOk && negativeControlOk,
    positiveControlOk,
    negativeControlOk,
    badResults,
    validHits: allValidHits,
  };
}

/**
 * Verify that `package.json` registers `citations:statutory` and includes it in `gates`.
 */
export function verifyPackageScriptRegistration(repoRoot = REPO_ROOT) {
  const pkgPath = resolve(repoRoot, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const scripts = pkg.scripts ?? {};
  const hasAlias = typeof scripts['citations:statutory'] === 'string' && scripts['citations:statutory'].includes('verify-statutory-citations.mjs');
  const wiredInGates = typeof scripts.gates === 'string' && scripts.gates.includes('npm run citations:statutory');
  return {
    ok: hasAlias && wiredInGates,
    hasAlias,
    wiredInGates,
    aliasValue: scripts['citations:statutory'] ?? null,
  };
}

/**
 * Run all statutory citation checks against a repository root.
 */
export function verifyStatutoryCitations(repoRoot = REPO_ROOT) {
  const registryAbsPath = resolve(repoRoot, REGISTRY_REL_PATH);
  if (!existsSync(registryAbsPath)) {
    return {
      ok: false,
      error: `Registry missing at ${REGISTRY_REL_PATH}`,
      allowedMpblSections: new Set(),
      registryOutOfRange: [],
      scannedFiles: [],
      violations: [],
      selfTest: { ok: false, positiveControlOk: false, negativeControlOk: false, badResults: [], validHits: [] },
      packageRegistration: { ok: false, hasAlias: false, wiredInGates: false, aliasValue: null },
    };
  }

  const registrySource = readFileSync(registryAbsPath, 'utf8');
  const { allowed: allowedMpblSections, outOfRange: registryOutOfRange } =
    extractAllowedMpblSectionsFromRegistry(registrySource);
  const { zoneUseItems, allowedItems: allowedDmsItems } =
    extractAllowedDmsSchedule3ZoneItemsFromRegistry(registrySource);

  const scannedFiles = discoverPermitwiseSourceFiles(repoRoot);
  const violations = [];

  for (const relPath of scannedFiles) {
    const content = readFileSync(resolve(repoRoot, relPath), 'utf8');
    violations.push(
      ...scanContentForStatutoryViolations(relPath, content, allowedMpblSections, allowedDmsItems)
    );
  }

  const dmsScheduleAbsPath = resolve(repoRoot, DMS_SCHEDULE_REL_PATH);
  if (existsSync(dmsScheduleAbsPath) && zoneUseItems.size > 0) {
    const scheduleDoc = JSON.parse(readFileSync(dmsScheduleAbsPath, 'utf8'));
    violations.push(...scanDmsScheduleZoneItems(scheduleDoc, zoneUseItems, DMS_SCHEDULE_REL_PATH));
  }

  const selfTest = runSelfTest(allowedMpblSections, allowedDmsItems, zoneUseItems);
  const packageRegistration = verifyPackageScriptRegistration(repoRoot);

  const ok =
    allowedMpblSections.size > 0 &&
    zoneUseItems.size > 0 &&
    registryOutOfRange.length === 0 &&
    violations.length === 0 &&
    selfTest.ok &&
    packageRegistration.ok;

  return {
    ok,
    error: null,
    allowedMpblSections,
    allowedDmsItems,
    zoneUseItems,
    registryOutOfRange,
    scannedFiles,
    violations,
    selfTest,
    packageRegistration,
  };
}

function main() {
  // Confirm git is reachable only for diagnostics if needed; scanning works cleanly on worktree files.
  let gitHead = '';
  try {
    gitHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    gitHead = 'unknown';
  }

  const result = verifyStatutoryCitations(REPO_ROOT);
  const allowedList = [...result.allowedMpblSections].sort((a, b) => a - b).join(', ');

  console.log(`[citations:statutory] Checking ${PERMITWISE_DIR_REL_PATH}/ (HEAD ${gitHead})`);
  console.log(`Check 1/4 - Registry allowlist (${REGISTRY_REL_PATH})`);
  console.log(`  Allowlisted MPBL sections (${result.allowedMpblSections.size}): [${allowedList}]`);
  if (result.error) {
    console.log(`  FAIL - ${result.error}`);
  } else if (result.registryOutOfRange.length > 0) {
    console.log(`  FAIL - Out-of-range MPBL sections in registry: ${result.registryOutOfRange.join(', ')}`);
  } else if (result.allowedMpblSections.size === 0) {
    console.log('  FAIL - Registry defines 0 allowlisted MPBL sections');
  } else {
    console.log(`  PASS - All allowlisted MPBL sections are within ${MPBL_MIN_SECTION}..${MPBL_MAX_SECTION}`);
  }

  console.log(`\nCheck 2/4 - Scan PermitWise production modules (${result.scannedFiles.length} file(s))`);
  if (result.violations.length === 0) {
    console.log('  PASS - 0 statutory citation violations found');
  } else {
    console.log(`  FAIL - ${result.violations.length} statutory citation violation(s) found:`);
    for (const v of result.violations) {
      console.log(`    ${v.file}:${v.line} [${v.ruleId}] ${v.message}`);
      console.log(`      ${v.text}`);
    }
  }

  console.log('\nCheck 3/4 - Built-in positive & negative self-test');
  console.log(`  self-test positive control (synthetic bad citations detected): ${result.selfTest.positiveControlOk ? 'PASS' : 'FAIL'}`);
  console.log(`  self-test negative control (verified citations pass): ${result.selfTest.negativeControlOk ? 'PASS' : 'FAIL'}`);

  console.log('\nCheck 4/4 - Gate alias registered in package.json & wired into npm run gates');
  if (result.packageRegistration.ok) {
    console.log(`  PASS - \`npm run citations:statutory\` -> ${result.packageRegistration.aliasValue}`);
  } else {
    if (!result.packageRegistration.hasAlias) {
      console.log('  FAIL - `citations:statutory` script missing or misconfigured in package.json');
    }
    if (!result.packageRegistration.wiredInGates) {
      console.log('  FAIL - `npm run citations:statutory` is not wired into `scripts.gates` in package.json');
    }
  }

  if (!result.ok) {
    console.log('\nFAIL - Statutory citation validation failed. Use verified entries from statutoryCitationRegistry.ts.');
    process.exit(1);
  }

  console.log('\nPASS - All PermitWise statutory citations are verified, in-range, and free of banned claims.');
  process.exit(0);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
