<!--
FILE: docs/plans/2026-10-07-feat-rep-001-due-diligence-dossier.md
PURPOSE: Execution-ready (TDD) implementation plan for the Evidence-Sealed Property Due Diligence Dossier —
  `PBI-007` / `FEAT-REP-001`, carrying `PBI-006` / `FEAT-REP-002` / `ENAB-006` / `ENAB-007` as embedded tasks.
  It is the first revenue artifact of the 13-week overlay (`MS-05`, `docs/planning/10-DELIVERY-WAVES.md` §4 row
  `MS-05`, measured 2026-10-08 at `:235`).
LAST-VERIFIED: 2026-10-08
CHANGE NOTES:
  - 2026-10-08: extended in place with **Addendum A (Tasks 3–9)**. A code-versus-requirement diff of Tasks 1–2
    against `docs/planning/05`/`06`/`10`/`11`/`12`/`13`/`14` and the live surface showed the *evidence seal* itself
    was still unowned: Tasks 1–2 hash a client-supplied subset of fields, in the browser, into a registry that does
    not exist, behind a verification URL that does not resolve. Every current-state statement below cites
    `file:line` measured 2026-10-08.
  - Authored under a planning-only mandate: NO application code, schema, Firestore rule, config or dependency was
    modified to produce this extension. `qrcode` and `vitest` are absent from `package.json` (verified 2026-10-08),
    so no step below requires either; see A.3.
-->

# FEAT-REP-001 Evidence-Sealed Property Due Diligence Dossier Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the publication-grade Evidence-Sealed Property Due Diligence Dossier PDF pipeline with cryptographic SHA-256 seal generation, dynamic vector QR verification, and canonical `coctFY2025()` statutory rates embedding.

**Architecture:** Extend `dossierPdfService.ts` into a multi-page compiler using `pdf-lib`. Generate an immutable SHA-256 digest of the canonical parcel dataset registered in Firestore `/report_seals`, embed a vector QR code linking to `capewise.co.za/verify/:sealId`, and stream binary PDF responses guarded by `requireEntitlement`.

**Tech Stack:** TypeScript, Node.js, `pdf-lib`, `qrcode`, Turf.js, Firestore, Express.

## Global Constraints
- Target PDF output must be valid PDF/A compliant under 4.0MB.
- All spatial coordinates interchange in WGS84 (`EPSG:4326`) `[longitude, latitude]`.
- All rates math must delegate strictly to `SpatialComputationService.coctFY2025()`.
- Natural person title deed owner names and ID numbers must be stripped via `scrubParcelData()`.
- Public verification endpoint `/api/reports/verify/:sealId` must remain unauthenticated for public QR scans.
- Unpaid exports must receive a translucent diagonal watermark across all pages.

---

### Task 1: Cryptographic Seal & QR Code Generation Service

**Files:**
- Create: `src/services/reports/ReportSealService.ts`
- Create: `src/services/reports/types.ts`
- Test: `src/services/reports/__tests__/ReportSealService.test.ts`

**Interfaces:**
- Consumes: None (Pure cryptography & QR generator).
- Produces: `ReportSealService.generateSeal(payload: SealDataPayload): Promise<SealResult>`
- Produces: `ReportSealService.generateQrCodeBuffer(url: string): Promise<Buffer>`

- [ ] **Step 1: Write the failing test**

```typescript
// src/services/reports/__tests__/ReportSealService.test.ts
import { describe, it, expect, vi } from 'vitest';
import { ReportSealService } from '../ReportSealService';

describe('ReportSealService', () => {
  it('generates a deterministic SHA-256 seal hash from property payload', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnThis(),
      doc: vi.fn().mockReturnThis(),
      set: vi.fn().mockResolvedValue(true),
    };

    const service = new ReportSealService(mockDb as any);
    const payload = {
      erfNumber: '1234',
      allotmentArea: 'Camps Bay',
      valuationZar: 4500000,
      monthlyRatesZar: 2850.50,
      zoningCode: 'SR1',
      tenantId: 'tenant_123',
    };

    const seal = await service.generateSeal(payload);
    expect(seal.sealId).toHaveLength(64); // 64 hex characters (SHA-256)
    expect(seal.verificationUrl).toBe(`https://capewise.co.za/verify/${seal.sealId}`);
    expect(mockDb.collection).toHaveBeenCalledWith('report_seals');
  });

  it('generates a valid QR code PNG buffer for verification URL', async () => {
    const service = new ReportSealService({} as any);
    const qrBuffer = await service.generateQrCodeBuffer('https://capewise.co.za/verify/CW-123456');
    expect(qrBuffer).toBeInstanceOf(Buffer);
    expect(qrBuffer.length).toBeGreaterThan(100);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/services/reports/__tests__/ReportSealService.test.ts`  
Expected: FAIL with "Cannot find module '../ReportSealService'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/services/reports/types.ts
export interface SealDataPayload {
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  tenantId: string;
}

export interface SealResult {
  sealId: string;
  shortCode: string;
  verificationUrl: string;
  generatedAt: string;
}

// src/services/reports/ReportSealService.ts
import crypto from 'crypto';
import QRCode from 'qrcode';
import { SealDataPayload, SealResult } from './types';

export class ReportSealService {
  constructor(private firestore: any) {}

  async generateSeal(payload: SealDataPayload): Promise<SealResult> {
    const canonicalString = JSON.stringify({
      erf: payload.erfNumber,
      area: payload.allotmentArea,
      val: payload.valuationZar,
      rates: payload.monthlyRatesZar,
      zoning: payload.zoningCode,
      tenant: payload.tenantId,
    });

    const sealId = crypto.createHash('sha256').update(canonicalString).digest('hex');
    const shortCode = `CW-${sealId.slice(0, 8).toUpperCase()}`;
    const verificationUrl = `https://capewise.co.za/verify/${sealId}`;
    const generatedAt = new Date().toISOString();

    if (this.firestore && this.firestore.collection) {
      await this.firestore.collection('report_seals').doc(sealId).set({
        id: sealId,
        shortCode,
        erfNumber: payload.erfNumber,
        allotmentArea: payload.allotmentArea,
        valuationZar: payload.valuationZar,
        monthlyRatesZar: payload.monthlyRatesZar,
        zoningCode: payload.zoningCode,
        tenantId: payload.tenantId,
        verificationUrl,
        generatedAt,
      });
    }

    return { sealId, shortCode, verificationUrl, generatedAt };
  }

  async generateQrCodeBuffer(url: string): Promise<Buffer> {
    return QRCode.toBuffer(url, {
      type: 'png',
      width: 150,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/services/reports/__tests__/ReportSealService.test.ts`  
Expected: PASS (2 tests green)

- [ ] **Step 5: Commit**

```bash
git add src/services/reports/
git commit -m "feat(reports): implement ReportSealService with SHA-256 digest and QR code generation"
```

---

### Task 2: Multi-Page PDF Assembly Pipeline with Watermark & QR Embed

**Files:**
- Create: `src/services/reports/DossierPdfGenerator.ts`
- Test: `src/services/reports/__tests__/DossierPdfGenerator.test.ts`

**Interfaces:**
- Consumes: `ReportSealService`, `SpatialComputationService.coctFY2025()`
- Produces: `DossierPdfGenerator.compileDossier(data: DossierInputData): Promise<Uint8Array>`

- [ ] **Step 1: Write the failing test**

```typescript
// src/services/reports/__tests__/DossierPdfGenerator.test.ts
import { describe, it, expect, vi } from 'vitest';
import { DossierPdfGenerator } from '../DossierPdfGenerator';

describe('DossierPdfGenerator', () => {
  it('assembles a multi-page PDF document containing statutory rates and seal metadata', async () => {
    const mockSealService = {
      generateSeal: vi.fn().mockResolvedValue({
        sealId: 'a1b2c3d4e5f6',
        shortCode: 'CW-A1B2C3D4',
        verificationUrl: 'https://capewise.co.za/verify/a1b2c3d4e5f6',
        generatedAt: '2026-10-07T12:00:00Z',
      }),
      generateQrCodeBuffer: vi.fn().mockResolvedValue(Buffer.from('fake_png_data')),
    };

    const generator = new DossierPdfGenerator(mockSealService as any);
    const input = {
      erfNumber: '5432',
      allotmentArea: 'Constantia',
      extentM2: 1250,
      valuationZar: 6500000,
      zoningCode: 'Single Residential 1',
      tenantId: 'tenant_pro',
      isWatermarked: false,
    };

    const pdfBytes = await generator.compileDossier(input);
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.length).toBeGreaterThan(1000);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/services/reports/__tests__/DossierPdfGenerator.test.ts`  
Expected: FAIL with "Cannot find module '../DossierPdfGenerator'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/services/reports/DossierPdfGenerator.ts
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { ReportSealService } from './ReportSealService';
import { coctFY2025 } from '../SpatialComputationService';

export interface DossierInputData {
  erfNumber: string;
  allotmentArea: string;
  extentM2: number;
  valuationZar: number;
  zoningCode: string;
  tenantId: string;
  isWatermarked?: boolean;
}

export class DossierPdfGenerator {
  constructor(private sealService: ReportSealService) {}

  async compileDossier(data: DossierInputData): Promise<Uint8Array> {
    const ratesResult = coctFY2025(data.valuationZar, data.zoningCode);
    const seal = await this.sealService.generateSeal({
      erfNumber: data.erfNumber,
      allotmentArea: data.allotmentArea,
      valuationZar: data.valuationZar,
      monthlyRatesZar: ratesResult.monthlyPropertyRatesZar,
      zoningCode: data.zoningCode,
      tenantId: data.tenantId,
    });

    const pdfDoc = await PDFDocument.create();
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

    // Page 1: Property Overview & Statutory Valuation
    const page1 = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page1.getSize();

    // Header banner
    page1.drawRectangle({
      x: 0,
      y: height - 80,
      width,
      height: 80,
      color: rgb(0.01, 0.52, 0.78), // Brand Blue
    });
    page1.drawText('CAPEWISE PROPERTY DUE DILIGENCE DOSSIER', {
      x: 40,
      y: height - 48,
      size: 16,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    // Property Schedule
    let y = height - 120;
    page1.drawText(`Erf Number: ERF ${data.erfNumber} ${data.allotmentArea.toUpperCase()}`, {
      x: 40,
      y,
      size: 14,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= 25;
    page1.drawText(`Cadastral Extent: ${data.extentM2.toLocaleString()} m² | Zoning: ${data.zoningCode}`, {
      x: 40,
      y,
      size: 11,
      font: fontRegular,
      color: rgb(0.3, 0.3, 0.3),
    });

    // Statutory Rates Section
    y -= 45;
    page1.drawText('STATUTORY VALUATION & RATES (GV2025 ROLL)', {
      x: 40,
      y,
      size: 12,
      font: fontBold,
      color: rgb(0.01, 0.52, 0.78),
    });
    y -= 20;
    page1.drawText(`Municipal Valuation: R ${data.valuationZar.toLocaleString()}`, { x: 40, y, size: 10, font: fontRegular });
    y -= 18;
    page1.drawText(`Monthly Property Rates: R ${ratesResult.monthlyPropertyRatesZar.toFixed(2)} (coctFY2025 single-source math)`, { x: 40, y, size: 10, font: fontRegular });
    y -= 18;
    page1.drawText(`Statutory Residential Rebate Applied: R 300,000`, { x: 40, y, size: 10, font: fontRegular });

    // Watermark if requested
    if (data.isWatermarked) {
      page1.drawText('SAMPLE — UNVERIFIED PREVIEW', {
        x: 80,
        y: height / 2,
        size: 32,
        font: fontBold,
        color: rgb(0.85, 0.2, 0.2),
        opacity: 0.35,
        rotate: { type: 'degrees', angle: 45 },
      });
    }

    // Embed QR code and seal in footer
    const qrBuffer = await this.sealService.generateQrCodeBuffer(seal.verificationUrl);
    const qrImage = await pdfDoc.embedPng(qrBuffer);
    page1.drawImage(qrImage, { x: 40, y: 30, width: 45, height: 45 });

    page1.drawText(`Cryptographic Proof: ${seal.shortCode} | SHA-256 Digest: ${seal.sealId.slice(0, 24)}...`, {
      x: 95,
      y: 55,
      size: 8,
      font: fontBold,
      color: rgb(0.2, 0.2, 0.2),
    });
    page1.drawText(`Verify authentic municipal baseline at: ${seal.verificationUrl}`, {
      x: 95,
      y: 42,
      size: 7,
      font: fontRegular,
      color: rgb(0.4, 0.4, 0.4),
    });

    return pdfDoc.save();
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/services/reports/__tests__/DossierPdfGenerator.test.ts`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/reports/DossierPdfGenerator.ts src/services/reports/__tests__/
git commit -m "feat(reports): implement DossierPdfGenerator with coctFY2025 rates and embedded QR seal"
```

---

## Addendum A — The Evidence Seal (Tasks 3–9, added 2026-10-08)

> **Read this first if you are picking up the dossier campaign with zero prior context.** Tasks 1–2 above were
> authored 2026-10-07 against the feature specs, not against the code that has shipped since. They are **kept
> verbatim and are not superseded as scope** — they still describe the PDF layout work and the QR embed. What they
> do **not** do is specify the *evidence seal*: the per-document provenance and hash binding that makes a dossier
> defensible enough to charge money for. Addendum A closes exactly that, in dependency order, and is the half of
> `MS-05` that `docs/planning/15-NEXT-WORK-QUEUE.md:33` dispatches to this file.
>
> **Citation freshness warning (measured while authoring, 2026-10-08):** `docs/planning/05`, `06`, `07`, `10`, `13`
> and `14` were being edited by parallel tasks in this same campaign and their line numbers moved during writing.
> Every `file:line` below was re-verified against the state on the table at authoring time; an executor MUST re-run
> the quoted anchor (`grep -n` the ID or the phrase) before treating a line number as current. `file:line` cites for
> source code are stable measurements of `server.ts` / `src/**` as read on 2026-10-08.

### A.0 What "evidence-sealed" means here (definition, testable)

A dossier is evidence-sealed only when all six properties hold. Each maps to an existing mandate; none is invented
in this plan:

| # | Property | Mandate (verified 2026-10-08) | Owned by |
|---|---|---|---|
| P1 | **Coverage** — every numeric/statutory assertion *printed* in the document is inside the sealed canonical payload | `docs/planning/05-PRODUCT-BACKLOG.md:150-159` (PBI-007 AC) + `docs/architecture/provenance-model.md:41` (D9) | Task 3 |
| P2 | **Provenance** — each sealed assertion names its authoritative source, retrieval time and evidence label, or is explicitly `[general knowledge]` | `docs/planning/12-QUALITY-GATES.md:31` (GATE-12, "Export preflight validator") + `docs/planning/10-DELIVERY-WAVES.md:272` ("PDF export provenance is `MS-05` work") | Tasks 4, 5 |
| P3 | **Source truth** — the sealed values are resolved by the server from municipal data, not asserted by the caller | `docs/planning/10-DELIVERY-WAVES.md:272`; `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:20-22` (DATA-001/002/003) | Task 4 |
| P4 | **Durability** — the seal outlives the process that minted it and is identical across API instances | `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md:85` (`/report_seals` registry) + `docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md:101` (FR-FEAT-REP-009) | Task 6 |
| P5 | **Verifiability** — a third party can resolve the printed seal publicly without an account and see the sealed snapshot | `docs/planning/10-DELIVERY-WAVES.md:235` ("public `/verify/:sealId` resolves") + `FEAT-REP-002:103` (FR-FEAT-REP-011) | Task 7 |
| P6 | **Non-forgeability / privacy** — the client cannot mint, edit or enumerate seals, and the registry carries no natural-person data | `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md:26` (`RISK-001`) + `docs/planning/12-QUALITY-GATES.md:24` (GATE-05) + `FEAT-REP-002:232` | Tasks 6, 8 |

**Deliberately out of scope:** payment, PSP choice, entitlement/quota enforcement, watermark gating, and route-auth
parity. See A.2.

**The limit of what a seal proves (state this on the verification page, do not overclaim):** hashing proves that a
file matches a recorded payload; it does not certify the underlying facts or confer court admissibility — verbatim
mirror limit quoted at `docs/planning/05-PRODUCT-BACKLOG.md:207` (`08:267`), and the reason P2/P3 (provenance and
source truth) are separate properties from P1 (coverage) rather than consequences of the digest.

### A.1 Gap evidence — what Tasks 1–2 do not cover (FACT, measured 2026-10-08)

The live sealing surface is `POST /api/planning/dossier/generate` (`server.ts:6302`) and the public reader
`GET /api/planning/dossier/verify/:sha256` (`server.ts:6514`), consumed by
`src/services/suitabilityDossierService.ts:138` and `:162`. Against P1–P6:

1. **Coverage fails today (P1).** The digest is taken over `canonicalObject` (`server.ts:6356-6369`, hashed at
   `:6371-6372`), whose keys are `dossierId, erfNumber, suburb, extentM2, zoningCode, valuationZar, monthlyRatesZar,
   suitabilityScore, suitabilityTier, coordinates, tenantId, timestamp`. The same document *prints* at least three
   assertions that are not in that set: `EST. UTILITIES / MO` (`server.ts:6422`, value computed at `:6351`),
   `PROJECTED YIELD … UNITS` (`server.ts:6444`, `score.estimatedHousingYieldUnits`), and every MCDA criteria row
   (`server.ts:6451-6457`: `criterion`, `rawScore`, `weight`, `contributionNote`). A PDF edited after generation in
   any of those cells still verifies as `status: 'valid'`. `FEAT-REP-002:42` (JTBD 3) promises the opposite.
2. **Source truth fails today (P3).** `server.ts:6305-6310` takes `erfNumber`, `suburb`, `zoningCode`, `extentM2`
   and `valuationZar` straight from `req.body` with defaults (`'1042'`, `'Cape Town Metro'`, `'GB1'`, `750`,
   `3500000`) and the PDF presents them under a `VALUATION (GV2025)` / `ZONING CODE` heading (`server.ts:6419-6420`).
   The server's parcel resolver `resolvePlanningParcel` (`server.ts:6012-6018`) silently returns
   `CADASTRE_PARCELS_STORE[0]` for any id it cannot find, and `CADASTRE_PARCELS_STORE` is a six-record in-repo
   fixture (`src/source_connectors/cctOpenDataClient.ts:208`, literal `valuationZar`s at `:223,244,265,286,307,328`),
   while `getDynamicFallbackRecord` synthesises an erf number from `Math.random()` and a default valuation of
   `2200000` (`src/source_connectors/cctOpenDataClient.ts:591-606`). No Drizzle table holds the valuation roll
   (`src/db/schema.ts` defines only `users`, `property_notes`, `field_observations`, `property_leads` at `:43,51,67,81`),
   and `createEngine` is constructed without `parcelLookup` (`server.ts:4898`; `parcelLookup` exists only as an
   optional dep at `src/agent-core/types.ts:166`). So today's seal attests the caller's own numbers.
3. **Provenance is absent from the artifact (P2).** `src/utils/pdfGenerator.ts` (556 lines, the PDF the map panel
   actually downloads, `src/components/map/ReportGeneratorPanel.tsx:151-159`) contains **zero** matches for
   `provenance|disclaimer|seal|sha256` (grep, 2026-10-08) — no source citation and no statutory disclaimer, which
   GATE-12 (`docs/planning/12-QUALITY-GATES.md:31`) requires on *all* PDF exports. `src/services/dossierPdfService.ts`
   has a disclaimer (`:38-39` exported, duplicated inline at `:250-254`) and **no seal**. The server route has a
   third layout (`server.ts:6375-6476`) and stamps `PAGE 1 OF 1` (`:6474`), while PBI-007's AC demands a
   "publication-grade multi-page PDF" (`docs/planning/05-PRODUCT-BACKLOG.md:158 (§3 `PBI-007` AC)`). Tasks 1–2 would add a **fourth**
   divergent generator at `src/services/reports/DossierPdfGenerator.ts`.
4. **Durability fails today (P4).** The registry is a process-local `Map`
   (`server.ts:6226 const DOSSIER_VERIFICATION_LEDGER = new Map<string, VerificationLedgerRecord>()`, written at
   `:6489`, read at `:6522`). It is emptied by every restart or redeploy, is not shared between App Service
   instances (`AGENTS.md` §12: the API is one Express process on Azure App Service), and grows unbounded.
   `report_seals` appears **nowhere** in `src/` or `server.ts` (grep, 2026-10-08) and has no `match /` block in
   `firestore.rules` (463 lines; the collection blocks run `:187-457` and stop at `diagnostics`).
5. **Verifiability is broken as specified (P5).** Task 1 emits
   `https://capewise.co.za/verify/${sealId}` (this file, Task 1 Step 3) and the same origin is printed in
   `docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md:22,80`. There is **no** `/verify/:sealId`
   route in the client (`src/App.tsx:206-215` is the whole public group; no verify entry; grep `verify` over `src/`
   returns service-layer hits only), and the canonical public origin is itself an open blocker
   (`docs/planning/10-DELIVERY-WAVES.md:253` gap **G-2**: `capewise.co.za` returned HTTP `000`; live origin is
   `capewise-fd-dev.web.app`). No server env var for a public origin exists today (`server.ts` has only the CORS
   allowlist at `:612` and `:623`). A paid document whose QR 404s is not sellable.
6. **The seal is minted in the browser (P6).** Task 1 Step 3 places `ReportSealService` under `src/services/reports/`
   — a client-bundled location — and it `import crypto from 'crypto'` plus `QRCode.toBuffer(...)`; both are Node-only
   APIs in a Vite browser bundle, and `qrcode` is **not** a dependency (`package.json` dependencies/devDependencies
   checked 2026-10-08). Even if it compiled, a client-minted digest written by the client into a public ledger is
   forgeable by the client, which is precisely the tamper property the product sells
   (`docs/planning/02-CURRENT-CAPABILITY-MATRIX.md:52` `CAP-023`: "PDF reports can be modified without detection").
   The repo already owns the correct substrate: an isomorphic digest `sha256Sync`
   (`src/utils/cryptoUtils.ts:34`), a deterministic preflight + immutable-snapshot engine
   (`src/services/ReportPreflightService.ts:62` `runPreflight`, `:209` `generateSnapshot` with `contentHashSha256`,
   `:277` `verifySnapshotIntegrity`), a provenance-per-layer contract
   (`src/services/PropertySpatialContextService.ts:68-76` `DossierProvenanceItem`, trail built at `:255`), and a
   de-fabrication dossier model already under test (`src/services/dossierModel.ts:217` `buildDossierModel`, asserted
   by `scripts/test-dossier-trust.ts`). **Addendum A composes these; it does not re-implement them.**

### A.2 Scope boundary — IDs deliberately NOT restated

| Existing ID | Owns | Where | This plan |
|---|---|---|---|
| `PBI-001` / `ENAB-001` / `IMP-001` | Route authorization parity for every `/api/*` incl. `/api/context/property-dossier` (`server.ts:3508`) and `/api/planning/dossier/generate` | `docs/plans/2026-10-08-pbi-001-route-authorization-parity.md` | **Cross-reference only.** No task here adds or changes a guard. |
| `PBI-002` / `ENAB-002` | Invite seeding / escalation closure (`server.ts:7107-7128` per `CONFLICT-009`) | `docs/plans/2026-10-08-pbi-002-invite-seeding-escalation-closure.md` | Not touched. |
| `PBI-005` / `ENAB-005` / `GATE-15` | `requireEntitlement`, quota decrement, `402 Payment Required`. Verified absent: grep `requireEntitlement` over `server.ts` → 0 hits (2026-10-08) | `docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md` | Tasks 3–9 assume it; the `isWatermarked` / `tenantId` inputs arrive **from** it, never computed here. |
| `ENAB-009` | Watermark injection policy for unpaid tiers | `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md:36` | Task 5 only renders the flag it is given. |
| `PBI-004` / `ENAB-004` / `RES-005` | Payment processing and merchant selection. `RES-005` (PayFast vs Stripe vs Peach Payments) is **OPEN** — `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:32` and its header note `:11-12`; `docs/planning/10-DELIVERY-WAVES.md:233` states "`RES-005` must close first"; the recorded contradiction is `CONFLICT-011` (`docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md:197`) | billing plan | **No PSP is assumed anywhere below.** `MS-05`'s "real-money transaction yields an unwatermarked link" acceptance clause (`docs/planning/10-DELIVERY-WAVES.md:235`) is **NOT OWNED by this plan** and stays blocked on `MS-03`/`MS-04`. |
| `IMP-005` / `PBI-003` / `CONFLICT-006` | Reconciliation of the disclosed inline rate factors. Verified sites today: `server.ts:6276, 6349, 6589, 6672` + label `:6755` (`AGENTS.md` §5's `5991/6114/6397/6480/6563` are stale line numbers, content unchanged) | statutory reconciliation track | **Not fixed here** (out of scope, `AGENTS.md` §11 change-scope discipline). Task 5 only makes the seal *disclose* which method produced the sealed figure, so the reconciliation is verifiable when it happens. No new inline factor is introduced by any task below. |
| `MS-06` / **G-2** | Canonical public origin decision | `docs/planning/10-DELIVERY-WAVES.md:236, 253` | Task 7 fails closed until the operator sets it; no domain is invented. |
| Pricing | Any R-value for a dossier | `RES-011` records four incompatible live figures (`docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:118-129`) | No price appears below. |
| `PBI-023` | **Evidence-Copilot Output Governance (claim-level citation & dating)** — the backlog already owns claim-level source+date labelling and the `scrubParcelData`-before-model rule for report-draft output (`docs/planning/05-PRODUCT-BACKLOG.md:78`, spec `:191-199`) | `05-PRODUCT-BACKLOG.md` (added 2026-10-08) | Task 5's provenance table and Task 8's scrub assertion **reuse** that rule; they do not define a second claim-citation scheme. If `PBI-023` lands first, its citation shape wins. |
| `PBI-024` | **Dossier Version History & Change Log** — explicitly "extends `PBI-006` / `ENAB-007` seal registry" (`docs/planning/05-PRODUCT-BACKLOG.md:208`), `WAVE-4`, `PROPOSED` | `05-PRODUCT-BACKLOG.md` | Not built here. Task 6's registry is what it will extend, which is why Task 6 stores the whole canonical JSON and not just a digest. |
| `PBI-025` | **Segment-Aware Onboarding & Verified Sample Dossier** (depends `PBI-007`, `docs/planning/05-PRODUCT-BACKLOG.md:80`) | `05-PRODUCT-BACKLOG.md` | The `unattested` response contract from Task 4 is what a "verified sample dossier" must consume; no onboarding work is specified here. |

### A.3 Defects in Tasks 1–2 that Addendum A works around (recorded, not rewritten)

- Tasks 1–2 run their tests with `npx vitest run …`. **Vitest is not a dependency** of this repository
  (`package.json` devDependencies checked 2026-10-08; the real scripts are `test:quality` =
  `tsx src/services/planning/capewise-quality.regression.test.ts`, and there is no `npm test`). Same finding and
  same correction already adopted by `docs/plans/2026-10-08-pbi-001-route-authorization-parity.md:15-17`. Every step
  below therefore uses `npx tsx <file>` with `node:test` + `node:assert/strict`, or the existing
  `capewise-quality.regression.test.ts` runner.
- Task 1's `crypto`/`qrcode` import placement (A.1 §6) is a browser-bundle defect. Task 5 relocates seal+QR to the
  server compilation step; no QR raster library is required (see Task 5 step "QR without a new dependency").
- Tasks 1–2 create `src/services/reports/types.ts`, duplicating the existing contracts in `src/types/dossier.ts:54-118`
  (`DossierMetadata`, `CryptographicVerificationCertificate`, `VerificationLedgerRecord`). Task 3 extends the
  existing file instead (§I "diverging duplicate logic", `AGENTS.md` §9).
- No step below should be read as approving Vitest or `qrcode` for Tasks 1–2; if an implementer prefers to re-base
  Tasks 1–2 onto the harnesses named here, that is in-scope tidying of the same plan file, not new scope.

### A.4 Open questions Addendum A cannot close (must be reported, not guessed)

1. **UNRESOLVED — registry retention vs expiry.** `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md:85` lists
   `expiresAt`; `FEAT-REP-002:157` says "Retention: Permanent immutable record"; `FEAT-REP-002:82` requires
   "Detection of expired or unverified seal queries". Tasks 6–7 implement `expiresAt: string | null` with `null`
   (= permanent) as the default and surface it verbatim, and add no expiry policy. The policy decision belongs to
   `PO/GTM`.
2. **UNRESOLVED — `DB-ENT-027` identifier collision.** `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md:68-76`
   (`SPEC-UPDATE-008`, `ACCEPTED`) asks `05-BACKEND-SCHEMA.md` to add `DB-ENT-027: report_seals`, but
   `docs/specifications/05-BACKEND-SCHEMA.md:178` already binds `DB-ENT-027` to `ai_configurations/{docId}`
   (and `:848` again), while `FEAT-REP-002:301` traces the seal to `DB-ENT-027`. Task 6 Step 6 does the schema-doc
   work but **must not mint a colliding entity id**; it raises the renumber for decision.
3. **UNRESOLVED — archived PDF copy location.** `FEAT-REP-001:272` specifies Azure Blob `dossiers/{tenantId}/{sealId}.pdf`,
   but the only minting route in production confines SAS tokens to `users/{uid}/…`
   (`server.ts:5531 assertUserBlobPath`, used at `:5562`; `AGENTS.md` §12). No task here stores document copies;
   the digest+registry is the evidence. Widening the SAS path is a security-boundary change needing explicit
   approval.
4. **HYPOTHESIS — esbuild resolves the `@/` alias inside the server bundle.** Evidence: `server.ts:224` imports
   `src/services/PropertySpatialContextService.ts`, which itself uses `@/` imports at `:59-66`, and that route serves
   production (`AGENTS.md` §12). `tsconfig.json:18-19` declares `baseUrl` + `paths`. Settling test: `npm run build`
   after the first step that adds a `@/` import to a server-reachable module; if it fails, use relative imports (the
   steps below specify relative imports by default, which needs no such assumption).

### A.5 Global constraints for Tasks 3–9

- Interchange stays WGS84 `[longitude, latitude]`; `[0,0]` is rejected with a structured error (already enforced on
  this route at `server.ts:6322-6324`; `AGENTS.md` §3, `GATE-03` at `docs/planning/12-QUALITY-GATES.md:22`).
- Sealing is **server-side only**. No browser module may compute, persist, or return a seal id that the registry
  accepts.
- A seal is minted **only** for a snapshot the server resolved itself and can attribute; anything else must render
  as `unattested` and be refused by the seal step (never silently attested).
- No new dependency. `pdf-lib ^1.17.1` is already present; Node `crypto` is available server-side
  (`server.ts:6372` already uses it).
- No secrets, tenant identifiers, user identifiers or natural-person fields in any publicly readable response.
- Verification URL origin comes from operator configuration; absent → fail closed with a structured error, never a
  guessed domain.
- Do not weaken any existing guard, limiter, or disclaimer while editing this path.

---

- [ ] ### Task 3 — Sealed-snapshot contract: close the coverage hole (P1)

**Problem:** the digest covers fewer assertions than the document prints, so "verified authentic" is a partial
claim presented as a total one.
**Evidence:** `server.ts:6356-6369` (sealed keys) vs `server.ts:6422`, `:6444`, `:6451-6457` (printed but unsealed);
`FEAT-REP-002:42` (JTBD 3), `FEAT-REP-001:307` (§26 Anti-Tampering), `docs/planning/05-PRODUCT-BACKLOG.md:150-159`.
**Root cause:** `canonicalObject` was written as an ad-hoc literal beside the layout code, so the two drift with no
contract between them — the classic diverging-duplicate-logic failure (`AGENTS.md` §9 §I).
**Files / modules:**
- Modify: `src/types/dossier.ts` (add `SealedCanonicalSnapshot`, `SEALED_SNAPSHOT_FIELDS`, keep `:54-118` intact)
- Create: `src/server/dossierSeal.ts` (server-only, pure: field list + canonicaliser + digest; relative imports)
- Test: `scripts/test-dossier-seal.ts` (`node:test` + `node:assert/strict`, run with `npx tsx`)
- Reference for style: `src/server/authGuard.ts` (existing server-only module), `scripts/test-dossier-trust.ts` (existing tsx suite)
**Interfaces:**
- Produces `buildSealedSnapshot(input: SealedSnapshotInput): { canonicalJson: string; sha256Digest: string; snapshot: SealedCanonicalSnapshot }`
- Produces `const SEALED_SNAPSHOT_FIELDS: readonly string[]` — the single list the renderer (Task 5) and the verifier
  (Task 7) both consume.
**Dependencies:** none (pure). Precedes Tasks 4–9.
**Expected impact:** every assertion printed by the paid document is inside the digest; Tasks 5/7 can prove coverage
mechanically instead of by inspection.
**Regression risk:** Medium — changing the canonical field set changes existing digests. Old in-memory ledger
entries (`server.ts:6226`) become non-verifiable; they are already non-durable (A.1 §4), so no user-visible artefact
regresses. Recorded in the DoD as an explicit note.
**Validation procedure:**
```bash
npx tsx scripts/test-dossier-seal.ts        # exit 0
npx tsc --noEmit                            # 0 errors
npx eslint "src/" --quiet                   # 0 errors
npm run test:quality                        # unchanged green (this task adds no server.ts edit yet)
```
**Tests required:** determinism (same input → same digest, key order stable); completeness (a snapshot missing any
`SEALED_SNAPSHOT_FIELDS` member throws); non-coverage proof turned positive (adding `utilityEstimateZar` /
`estimatedHousingYieldUnits` / `criteriaBreakdown` changes the digest); `[0,0]` and out-of-range coordinates
rejected; `extentM2`/`valuationZar` NaN rejected (never coerced to 0).
**Rollback:** delete `src/server/dossierSeal.ts` + the added interfaces; no runtime path depends on them until
Task 4/5 land, so revert is a clean `git revert` of one commit.
**Definition of Done:** the three commands above pasted; `SEALED_SNAPSHOT_FIELDS` is the only place the sealed key
set is written; header of `src/server/dossierSeal.ts` carries the `AGENTS.md` §8 `FILE:` skeleton.
**Priority:** `P0` inside `MS-05` (blocks Tasks 4–9) | **Complexity:** `M`

- [ ] **Step 1 — write the failing test**

```typescript
// scripts/test-dossier-seal.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSealedSnapshot, SEALED_SNAPSHOT_FIELDS } from '../src/server/dossierSeal.ts';

const BASE = {
  erfNumber: '1029', suburb: 'Retreat', extentM2: 540, zoningCode: 'SR1',
  valuationZar: 1450000, monthlyRatesZar: 601.25, statutoryMethod: 'coctFY2025()' as const,
  utilityEstimateZar: 850, suitabilityScore: 71, suitabilityTier: 'MODERATE',
  estimatedHousingYieldUnits: 4,
  criteriaBreakdown: [{ criterion: 'CONTEXT', rawScore: 80, weight: 0.2, contributionNote: 'walk access' }],
  coordinates: [18.4877, -34.0547] as [number, number],
  provenance: [{ layer: 'Statutory Municipal Cadastre & Valuation', source: 'CoCT Open Data Portal',
    license: 'OGL-CCT', attribution: 'City of Cape Town Open Data Portal', retrievedAt: '2026-10-08T08:00:00Z',
    confidence: 'CONFIRMED' as const }],
  rollYear: 'GV2025', generatedAt: '2026-10-08T08:00:00Z', tenantId: 'tenant-a',
};

test('digest is deterministic for identical input', () => {
  assert.equal(buildSealedSnapshot(BASE).sha256Digest, buildSealedSnapshot({ ...BASE }).sha256Digest);
});
test('every sealed field is present in the canonical json', () => {
  const { canonicalJson } = buildSealedSnapshot(BASE);
  for (const f of SEALED_SNAPSHOT_FIELDS) assert.ok(canonicalJson.includes(`"${f}"`), `missing sealed field ${f}`);
});
test('printed assertions that were previously unsealed now change the digest', () => {
  const d0 = buildSealedSnapshot(BASE).sha256Digest;
  assert.notEqual(d0, buildSealedSnapshot({ ...BASE, utilityEstimateZar: 9999 }).sha256Digest);
  assert.notEqual(d0, buildSealedSnapshot({ ...BASE, estimatedHousingYieldUnits: 99 }).sha256Digest);
  assert.notEqual(d0, buildSealedSnapshot({ ...BASE,
    criteriaBreakdown: [{ ...BASE.criteriaBreakdown[0], rawScore: 11 }] }).sha256Digest);
});
test('Null Island and out-of-range coordinates are refused, never sealed', () => {
  assert.throws(() => buildSealedSnapshot({ ...BASE, coordinates: [0, 0] }), /NULL_ISLAND/);
  assert.throws(() => buildSealedSnapshot({ ...BASE, coordinates: [181, -34] }), /EPSG4326_RANGE/);
});
test('NaN bulk figures refuse to seal instead of coercing to zero', () => {
  assert.throws(() => buildSealedSnapshot({ ...BASE, valuationZar: NaN }), /NOT_FINITE/);
});
```

- [ ] **Step 2 — run it and confirm it fails**

Run: `npx tsx scripts/test-dossier-seal.ts`
Expected: non-zero exit, tsx module-resolution error naming `src/server/dossierSeal.ts` (exact wording is
tsx-version-dependent; the non-zero exit is the assertion).

- [ ] **Step 3 — implement the contract**

Add to `src/types/dossier.ts` (append; do not restate `:54-118`):

```typescript
/** Canonical field list bound into every dossier digest. SINGLE SOURCE — renderer and verifier consume it. */
export const SEALED_SNAPSHOT_FIELDS = [
  'erfNumber', 'suburb', 'extentM2', 'zoningCode', 'rollYear', 'valuationZar', 'monthlyRatesZar',
  'statutoryMethod', 'utilityEstimateZar', 'suitabilityScore', 'suitabilityTier',
  'estimatedHousingYieldUnits', 'criteriaBreakdown', 'coordinates', 'provenance', 'generatedAt', 'tenantId',
] as const;

export interface SealedCanonicalSnapshot {
  erfNumber: string;
  suburb: string;
  extentM2: number;
  zoningCode: string;
  /** `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:21` — GV2025 roll baseline. */
  rollYear: 'GV2025';
  valuationZar: number;
  monthlyRatesZar: number;
  /** Provenance of the rates figure. Discloses method; does not restate statutory factors (see A.2 `IMP-005`). */
  statutoryMethod: 'coctFY2025()' | 'inline-factors(server.ts:6349)';
  utilityEstimateZar: number;
  suitabilityScore: number;
  suitabilityTier: string;
  estimatedHousingYieldUnits: number;
  criteriaBreakdown: Array<{ criterion: string; rawScore: number; weight: number; contributionNote: string }>;
  /** EPSG:4326 [lng, lat]; `[0,0]` rejected. */
  coordinates: [number, number];
  /** Reuses the existing per-layer contract at `src/services/PropertySpatialContextService.ts:68-76`. */
  provenance: Array<{
    layer: string; source: string; license: string; attribution: string;
    retrievedAt: string; confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED';
  }>;
  generatedAt: string;
  tenantId: string;
}
```

Create `src/server/dossierSeal.ts`:

```typescript
import crypto from 'node:crypto';
import { SEALED_SNAPSHOT_FIELDS, type SealedCanonicalSnapshot } from '../types/dossier.ts';

export type SealedSnapshotInput = SealedCanonicalSnapshot;
export interface BuiltSeal { canonicalJson: string; sha256Digest: string; snapshot: SealedCanonicalSnapshot }

/** Recursive key sorter: JSON.stringify's replacer array (`server.ts:6371`) fixes top-level order only. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as object).sort().map(k =>
      [k, canonical((value as Record<string, unknown>)[k])]));
  }
  return value;
}

export function buildSealedSnapshot(input: SealedSnapshotInput): BuiltSeal {
  const missing = SEALED_SNAPSHOT_FIELDS.filter(f => input[f as keyof SealedSnapshotInput] === undefined);
  if (missing.length) throw Object.assign(new Error(`Sealed snapshot incomplete: ${missing.join(', ')}`), { code: 'SEAL_FIELDS_MISSING' });
  const [lng, lat] = input.coordinates;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) throw Object.assign(new Error('Coordinates must be finite numbers'), { code: 'NOT_FINITE' });
  if (lng === 0 && lat === 0) throw Object.assign(new Error('Null Island [0,0] is not a valid dossier anchor'), { code: 'NULL_ISLAND' });
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) throw Object.assign(new Error(`[${lng}, ${lat}] violates EPSG:4326 limits`), { code: 'EPSG4326_RANGE' });
  for (const n of [input.extentM2, input.valuationZar, input.monthlyRatesZar, input.utilityEstimateZar]) {
    if (!Number.isFinite(n)) throw Object.assign(new Error('Bulk or statutory figure is not finite'), { code: 'NOT_FINITE' });
  }
  const canonicalJson = JSON.stringify(canonical(input));
  return { canonicalJson, sha256Digest: crypto.createHash('sha256').update(canonicalJson).digest('hex'), snapshot: input };
}
```

- [ ] **Step 4 — run to green, then the gates**

Run: `npx tsx scripts/test-dossier-seal.ts` → PASS (5 tests); then the four commands in *Validation procedure*.
- [ ] **Step 5 — commit (implementation session only; this document is not a commit)**

`git add src/types/dossier.ts src/server/dossierSeal.ts scripts/test-dossier-seal.ts && git commit -m "feat(reports): add sealed canonical snapshot contract for dossier seal coverage"`

---

- [ ] ### Task 4 — Server-resolved, attributable snapshot; fail closed when unresolvable (P2, P3)

**Problem:** the paid document seals caller-supplied values and, where the server does resolve a parcel, it can
substitute a fixture; the provenance trail already claims `CONFIRMED` statutory cadastre unconditionally.
**Evidence:** body-derived inputs `server.ts:6305-6310` (defaults `'1042'` / `3500000` / `750` / `'GB1'`) printed at
`server.ts:6419-6420`; silent first-record fallback `server.ts:6012-6018`; six-record fixture
`src/source_connectors/cctOpenDataClient.ts:208` (`:223,244,265,286,307,328`); synthesised erf and valuation
`src/source_connectors/cctOpenDataClient.ts:591-606`; unconditional cadastre confidence
`src/services/PropertySpatialContextService.ts:255-264`; server note that the roll is not wired server-side
`server.ts:1677-1680` ("server-side valuation not wired; client-side coctFY2025 used in dossier").
**Root cause:** the dossier route predates the sealing requirement and was built against fixtures for the demo path;
`resolvePlanningParcel` was written for pre-screening (`server.ts:6024`), where a sample parcel is acceptable.
**Files / modules:**
- Modify: `server.ts` — inside `POST /api/planning/dossier/generate` (`:6302`), replace body-derived fact gathering
  with a resolver, and construct the Task 3 snapshot from it.
- Modify: `src/services/PropertySpatialContextService.ts` — the cadastre item (`:255-264`) becomes conditional on
  whether the layer actually resolved (existing `DataLifecycleState` at `:73` is the vehicle; `INFERRED` when the
  value came from a caller or a fallback).
- Create: `scripts/test-dossier-snapshot.mjs` — live HTTP probe against `npx tsx server.ts` (dev identity path).
**Interfaces:** consumes `buildSealedSnapshot` (Task 3), `assemblePropertyDossier` (existing,
`server.ts:3539`), `coctFY2025` (`src/services/SpatialComputationService.ts:924`, relative import — see A.4 §4).
**Dependencies:** Task 3. Data: `DATA-001`/`DATA-002`/`DATA-003` are `CURRENT`
(`docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:20-22`) but **only reachable through the existing connectors**;
there is no roll table in Postgres (`src/db/schema.ts:43-81`), so a full-roll resolution is not available today.
**Expected impact:** the document can no longer attest a number the server did not obtain; unverifiable parcels are
returned as `unattested` and are refused a seal (Task 6 enforces) instead of being sold.
**Regression risk:** **High on availability, low on correctness** — strict resolution will start returning errors for
parcels that today "succeed" on defaults, and `SpatialSuitabilityStudioDrawer` (consumer of
`suitabilityDossierService.ts:138`) will see them. Mitigation: keep the legacy body-derived behaviour for the
`suitability/evaluate` route (`server.ts:6229`) untouched; only the *paid dossier* path tightens. The
`resolvePlanningParcel` fallback stays for the four pre-screen/potential consumers
(`server.ts:6024, 6052, 6068, 6082`) — do not change shared code for one caller.
**Validation procedure:**
```bash
npx tsx server.ts &                         # dev; note resolvePlanningTenant dev identity at :5977
node scripts/test-dossier-snapshot.mjs      # scenarios below; exit non-zero on any failure
npx tsc --noEmit && npx eslint "src/" server.ts --quiet
```
Probe scenarios (real assertions, not narration):
- Unknown erf `99999999` → response `attestation: 'unattested'` and **no** `sha256Digest`; PDF not returned.
- Known fixture parcel (`1029`/Retreat) resolved through the connector → attested, digest present, `provenance[].confidence !== 'CONFIRMED'` for any layer that came from the fixture store, with the label text `sample/unattested`.
- Body-injected `valuationZar` for a parcel whose roll value differs → the sealed value is the server's, never the caller's.
- `coordinates: [0,0]` → `400` with `code: 'NULL_ISLAND'` (regression of existing `server.ts:6322`).
**Tests required:** the four probes above as a script; plus two permanent invariants appended to
`src/services/planning/capewise-quality.regression.test.ts` using its existing `check()` (`:123`) and `readRepo()`
(`:136`) helpers — (a) the dossier route no longer contains `raw.valuationZar` in a sealed branch, (b) no paid branch
calls `getDynamicFallbackRecord`.
**Rollback:** feature-flag the resolver (`DOSSIER_STRICT_SNAPSHOT=1`) and revert the flag first, code second;
`git revert` the single commit restores today's behaviour exactly (no persisted state depends on it yet).
**Definition of Done:** probes pasted; regression additions run green via `npm run test:quality`; no new
`attested` response exists without a `provenance` entry per sealed assertion; `unattested` responses are
distinguishable by `code` and carry a `message` safe to show a buyer (`AGENTS.md` §9 §J).
**Priority:** `P0` (this is decision **D9** enforced on the revenue artifact — `docs/architecture/provenance-model.md:41`) | **Complexity:** `L`

- [ ] **Step 1** — write `scripts/test-dossier-snapshot.mjs` covering the four probes (fails against current code:
  today unknown erven return a sealed PDF).
- [ ] **Step 2** — in `server.ts` add `resolveDossierParcelSnapshot(erfNumber, coordinates)` next to the route,
  returning `{ snapshot, attestation, gaps } | null`; source order: live connector → connector cache → `null`
  (never `CADASTRE_PARCELS_STORE[0]`, never `getDynamicFallbackRecord`).
- [ ] **Step 3** — build the Task 3 snapshot from the resolver output; when `attestation !== 'attested'`, respond
  `200` with `{ success: false, attestation: 'unattested', code: 'PARCEL_NOT_ATTESTABLE', message }` per
  `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md:292` (empty-state text is already specified:
  *"Property valuation not gazetted on GV2025 roll; supplementary roll inspection required."*).
- [ ] **Step 4** — make `PropertySpatialContextService.ts:255-264` confidence conditional.
- [ ] **Step 5** — add the two `capewise-quality` checks; run `npm run test:quality`.
- [ ] **Step 6** — re-run Step 1 to green; commit.

---

- [ ] ### Task 5 — One server-compiled, multi-page, provenance-labelled artifact (P1, P2)

**Problem:** four layout paths, one page, no per-assertion citation table, and a seal minted nowhere near the bytes.
**Evidence:** `server.ts:6375-6476` inline layout stamping `PAGE 1 OF 1` (`:6474`);
`src/services/dossierPdfService.ts` (no seal, disclaimer duplicated at `:250-254` vs exported `:38-39`);
`src/utils/pdfGenerator.ts` with zero disclaimer/provenance matches and live use at
`src/components/map/ReportGeneratorPanel.tsx:151-159`; Tasks 1–2 would add
`src/services/reports/DossierPdfGenerator.ts`. Multi-page requirement:
`docs/planning/05-PRODUCT-BACKLOG.md:158 (§3 `PBI-007` AC)` and `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md:328-330`.
**Root cause:** the seal contract did not exist (Task 3), so each surface grew its own document.
**Files / modules:**
- Modify: `src/services/dossierPdfService.ts` — accept the sealed snapshot and emit ≥2 pages (Page 1 cadastral +
  statutory rates + MCDA; Page 2 zoning parameters, environmental flags, **Evidence & Provenance table**, seal
  block). `buildDossierPdfDocument` is already Node-safe (`:15` header claim; verify in Step 0).
- Modify: `server.ts:6375-6476` — delete the inline layout, call the shared builder, embed the QR.
- Create: `src/server/dossierQr.ts` — QR **without a new dependency** (see Step 3).
- Test: extend `scripts/test-dossier-trust.ts` (already the dossier de-fabrication suite; header lines 1-48) with
  seal/coverage assertions.
**Interfaces:** consumes `buildSealedSnapshot` (Task 3), `SEALED_SNAPSHOT_FIELDS` (coverage list),
`DOSSIER_STATUTORY_DISCLAIMER` (`src/services/dossierPdfService.ts:38`), `sha256Sync` (`src/utils/cryptoUtils.ts:34`)
for the document-byte digest, `coctFY2025` only where a *new* computation is required
(`src/services/SpatialComputationService.ts:924`).
**Dependencies:** Tasks 3–4. Watermark/entitlement inputs come from `PBI-005` (A.2) — this task renders the flags it
receives and must not infer them.
**Expected impact:** one printable artifact per seal; every printed number traceable to a sealed field and a named
source; GATE-12 satisfied on the paid path; the fourth generator never gets built.
**Regression risk:** Medium — replacing the inline layout changes pagination and text positions, which the
`suitability` demo screenshots (`artifacts/screenshots/05-statutory-dossier-full-audit.png`) will not match. Keep
`src/utils/pdfGenerator.ts` (the map panel's quick "Export PDF Summary") as the explicitly **unsealed preview** and
label it as such (Step 5) — renaming or deleting it is out of scope.
**Validation procedure:**
```bash
npx tsx scripts/test-dossier-trust.ts        # extended assertions green
npx tsc --noEmit && npx eslint "src/" server.ts --quiet
npm run build                                # dist/server.cjs bundles the moved layout
npm run security:scan                        # zero findings
```
**Tests required:** (a) PDF page count ≥ 2 and `%PDF` header present; (b) every `SEALED_SNAPSHOT_FIELDS` member
appears as a printed label or in the provenance table — i.e. renderer coverage == digest coverage; (c) the
disclaimer text of `src/services/dossierPdfService.ts:38` appears on **every** page and the single-source constant
is used (no second literal copy — the `:250-254` duplication is removed in this task because it is the file being
edited); (d) map snapshot embed falls back to the placeholder chain without inventing imagery
(`src/utils/pdfGenerator.ts` header, "AI AGENT NOTES"); (e) forbidden approval claims never appear
(`capewise-quality.regression.test.ts:117` `FORBIDDEN_CLAIMS`); (f) document-byte digest recorded and reproducible.
**Rollback:** the inline layout is deleted in one commit; `git revert` restores it exactly. Gate the shared builder
behind `DOSSIER_SHARED_LAYOUT` so a partial deploy can flip back without a redeploy.
**Definition of Done:** DoD commands pasted; the plan's own Task 2 target file `src/services/reports/DossierPdfGenerator.ts`
is **not** created; `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md:70-79` "Current
Limitations" updated by the docs pass.
**Priority:** `P0` | **Complexity:** `L`

- [ ] **Step 0** — confirm `buildDossierPdfDocument` runs under Node today with no `window` reference in its body
  (`src/services/dossierPdfService.ts:44-269`; the `window` guard lives in `downloadDossierPdf` at `:277`):
  `npx tsx -e "import('../src/services/dossierPdfService.ts').then(async m => console.log((await m.buildDossierPdfDocument({erfNumber:'1029',suburb:'Retreat',coordinates:[18.4877,-34.0547]})).length))"`
  If this throws, stop: the shared-builder premise is wrong and Task 5 must instead keep compilation in `server.ts`.
- [ ] **Step 1 — QR without a new dependency.** `qrcode` is not installed (A.3). Node has no QR encoder; options
  recorded for decision, not adopted: (i) add `qrcode` — a new dependency needing `AGENTS.md` §9 §L justification;
  (ii) render the verification **URL as text plus a barcode-free short code** and keep the QR out of `MS-05`;
  (iii) generate an SVG QR in `src/server/dossierQr.ts` with a self-contained encoder. **PROPOSED CHANGE, not
  applied:** (iii) keeps zero new dependencies and satisfies `FR-FEAT-REP-010` (`FEAT-REP-002:102`) only if the
  error-correction level is tested at M. Settle before Step 3; do not proceed on an assumption.
- [ ] **Step 2** — extend the builder with the Page 2 sections and the **Evidence & Provenance table** rendered
  from `snapshot.provenance`, using the existing attribution strings
  (`src/services/PropertySpatialContextService.ts:260, 278, 305`) and the `DATA-001`/`DATA-002` mandatory
  attribution/disclaimer lines (`docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:40, 51`).
- [ ] **Step 3** — seal block on page 1 prints: full digest, `statutoryMethod`, `generatedAt`, document-byte
  digest (Task 6 stores it), verification URL **only if** the origin is configured (Task 7); otherwise the literal
  line `Verification origin not configured — document is sealed but not publicly resolvable`.
- [ ] **Step 4** — replace `server.ts:6375-6476` with the builder call; keep `res.json({ ... pdfBase64 })`
  response shape (`:6491-6507`) so `suitabilityDossierService.ts:151` and its download path (`:184-199`) are unchanged.
- [ ] **Step 5** — label the unsealed quick export: in `src/utils/pdfGenerator.ts` add the existing exported
  `DOSSIER_STATUTORY_DISCLAIMER` and a `PREVIEW — NOT CRYPTOGRAPHICALLY SEALED` stamp, and assert it in
  `scripts/test-dossier-trust.ts`. (This closes the GATE-12 gap on the free path without pretending it is the paid one.)
- [ ] **Step 6** — run the validation commands; commit.

---

- [ ] ### Task 6 — Durable, tamper-evident seal registry (P4, P6)

**Problem:** the ledger is an in-process `Map`, the Firestore collection does not exist, and nothing binds the seal
to the document's bytes.
**Evidence:** `server.ts:6226` / `:6489` / `:6522`; zero `report_seals` matches in `src/` or `server.ts` and no
`match /` block in `firestore.rules` (collection blocks `:187-457`); document bytes are hashed nowhere
(`server.ts:6476-6477` saves then base64-encodes only). Requirement: `FEAT-REP-002:101` (FR-FEAT-REP-009),
`docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md:85`, `docs/planning/13-TRACEABILITY-MATRIX.md:32`.
**Root cause:** the sealing feature was prototyped inside one request (`AGENTS.md` §12: single Express process, and
App Service can run more than one instance) and the registry enabler (`ENAB-007`) is still `PLANNED`
(`docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md:34`).
**Files / modules:**
- Create: `src/server/dossierSealRegistry.ts` — `registerSeal(...)`, `lookupSeal(digest)`, Admin-SDK write to
  `/report_seals/{digest}`, idempotent on identical canonical JSON.
- Modify: `server.ts` — dossier route writes the registry (pattern precedent: `adminApp.firestore()…set()` at
  `server.ts:1847`, `adminApp` initialised at `:341/:520/:564`); the verify route reads the registry and keeps the
  in-memory Map **only** as a same-process fast path (or removes it; see Step 4).
- Modify: `firestore.rules` — add a server-only `/report_seals/{sealId}` block.
- Modify: `docs/specifications/05-BACKEND-SCHEMA.md` — §5 entity row (see A.4 §2 collision — raise, do not mint).
**Interfaces:** `registerSeal({ sha256Digest, canonicalJson, pdfSha256, pdfByteLength, tenantId, userId, generatedAt,
expiresAt: null, reportType: 'due_diligence_dossier' })` — field superset of `FEAT-REP-002:164-182`
(`ReportSealRecord`), keeping `shortCode` display-only.
**Dependencies:** Tasks 3–5. Not `PBI-005`: the registry does not gate payment, it records evidence.
**Expected impact:** seals survive restarts and are identical across instances; the document itself is bound
(`pdfSha256`), which is what makes `RISK-001`'s trigger ("user exports PDF with unmasked identity") and post-sale
tampering both detectable.
**Regression risk:** Medium — `adminApp` is null in dev without credentials (`server.ts:5971-5975` fails closed in
production). Step 2 defines the degradation contract; the paid path must **refuse to sell** rather than mint an
unregistered seal. Existing `VerificationLedgerRecord` (`src/types/dossier.ts:111-118`) stays for the fast path.
**Validation procedure:**
```bash
npx tsc --noEmit && npx eslint "src/" server.ts --quiet
npm run test:quality            # includes the new firestore.rules + server.ts static assertions
node scripts/test-dossier-snapshot.mjs --persist   # restart the server between generate and verify
```
**Tests required:** (a) generate → restart reader → verify still `valid` (the decisive durability test: run the
server, generate, kill, restart, verify the same digest); (b) identical input twice yields one registry doc, not two
(idempotency), and a *different* digest for the same erf is allowed to coexist; (c) registry doc contains **no** key
matching `/owner|name|email|idNumber|phone/i` (Task 8's privacy invariant); (d) `firestore.rules` denies client
`read`/`write` on `/report_seals` — expressed as a `readRepo('firestore.rules')` static assertion in
`capewise-quality.regression.test.ts` (precedent: `:374` asserts route text invariants the same way) plus a
security-rules test if the emulator is available (never claim an emulator run that did not happen).
**Rollback:** keep the Map write behind `SEAL_REGISTRY=firestore|memory`; `git revert` restores memory-only. No
migration to reverse (new collection).
**Definition of Done:** restart-persistence test pasted; rules block merged with the two new assertions green;
`AGENTS.md` §8 header on both new files; schema-doc row added **or** the `DB-ENT-027` collision explicitly recorded
as an open item in the commit body.
**Priority:** `P0` | **Complexity:** `M`

- [ ] **Step 1** — write the failing persistence probe (fails today: a restart empties `server.ts:6226`).
- [ ] **Step 2** — implement `dossierSealRegistry.ts`; when `adminApp` is unavailable return
  `{ ok: false, code: 'SEAL_REGISTRY_UNAVAILABLE' }` and make the route respond `503` with the structured contract
  (`AGENTS.md` §9 §J), **not** a sealed-looking `200`.
- [ ] **Step 3** — compute `pdfSha256 = sha256Sync(Buffer.from(pdfBytes).toString('base64'))` over the exact bytes
  returned to the client (`server.ts:6476-6477`) and print it in the Task 5 seal block. Note the base64 step is for
  transport only — hash the byte content, and state in the header comment which representation is canonical, or a
  future transport change silently breaks verification.
- [ ] **Step 4** — read path: verify route queries the registry first, then the Map; delete the Map if no remaining
  consumer needs it (grep `DOSSIER_VERIFICATION_LEDGER` — currently `:6226, :6489, :6522, :6524`).
- [ ] **Step 5** — `firestore.rules` block (append inside `match /databases/{database}/documents`, after `:457`):

```
    // ─── Report Seals (server-minted evidence ledger; no client access) ───
    // Written only by the Express backend via Admin SDK, which bypasses rules by
    // design; clients must never read, forge, or enumerate seals.
    match /report_seals/{sealId} {
      allow read, write: if false;
    }
```

- [ ] **Step 6** — documentation pass: `05-BACKEND-SCHEMA.md` §5 entity + `FEAT-REP-002:61-66` "Current CapeWise
  State", which still asserts "zero cryptographic hashing, zero seal database collections, and zero public
  verification routes exist" — **stale**: `server.ts:6372` hashes and `:6514` is a public verify route. Correct it in
  the same commit (AGENTS.md §2 documentation mandate).

---

- [ ] ### Task 7 — Public verification that actually resolves (P5)

**Problem:** the printed URL has no route, the origin is undecided, and the reader accepts a *prefix* as proof.
**Evidence:** QR/`verificationUrl` target `capewise.co.za/verify/…` (this file Task 1 Step 3;
`FEAT-REP-002:22, 80, 250`); no such client route (`src/App.tsx:206-215` public group); origin undecided
(`docs/planning/10-DELIVERY-WAVES.md:253` **G-2**, `:236` `MS-06`); reader accepts `digest.length >= 8`
(`server.ts:6517-6519`) and resolves by `k.startsWith(digest)` (`server.ts:6522-6529`), then echoes the record's
**full** `metadata` (`:6550`).
**Root cause:** the verify endpoint was built for the studio UI's own lookups
(`src/services/suitabilityDossierService.ts:158-179`), not for an unauthenticated third party holding a printed
fragment.
**Files / modules:** `server.ts` verify route (`:6514-6555`); new public page `src/pages/public/VerifyReportPage.tsx`
(the exact path already named in `FEAT-REP-002:72`); `src/App.tsx` public group; lazy-route registration consistent
with `AGENTS.md` §9 §C.
**Interfaces:** `GET /api/planning/dossier/verify/:sealId` keeps its path (already implemented and consumed at
`suitabilityDossierService.ts:162`) and returns the `CryptographicVerificationCertificate` shape
(`src/types/dossier.ts:78-86`) plus the sealed snapshot fields — **only** those, no `tenantId`/`userId`.
**Dependencies:** Task 6 (registry) and Task 3 (field list drives the rendered table). Blocked on **G-2** for the
origin string (A.4).
**Expected impact:** `MS-05`'s "public `/verify/:sealId` resolves" becomes true and provable; a truncated or edited
digest can no longer resolve to someone else's record.
**Regression risk:** Low-Medium — tightening to full-digest equality breaks the studio UI if it passes a truncated
value. Check the only in-repo caller (`suitabilityDossierService.ts:158-162` passes `sha256Digest` whole) and the
caller of *that* before merging; the PDF prints the full digest at `server.ts:6404`, so the human path is safe.
**Validation procedure:**
```bash
npx tsc --noEmit && npx eslint "src/" server.ts --quiet
node scripts/test-dossier-snapshot.mjs --verify   # 1) full digest → valid  2) digest minus last char → 404
npx playwright test e2e-verification/verification.spec.ts --grep "seal"   # only if that spec is extended (Playwright lives in e2e-verification/ only)
npm run build
```
**Tests required:** (a) full-digest equality, no prefix acceptance — assert the response for a 63-char truncation is
the `FEAT-REP-002:104` unverified message; (b) 404 body contains no `metadata` at all
(current `:6533-6541` is clean, but `:6550` leaks the whole record on success — assert allow-list instead of block-list);
(c) the route is listed public in the Task-1-of-`PBI-001` policy table **without** editing that plan here
(cross-reference `docs/plans/2026-10-08-pbi-001-route-authorization-parity.md` §2); (d) page renders
`role="status"`/`aria-live="polite"` per `FEAT-REP-002:227`, and the conversion banner
(`FEAT-REP-002:150`) is present but asserts nothing numeric; (e) GATE-07 contrast for the new page
(`node scripts/qa/a11y-assert.mjs`, `docs/planning/12-QUALITY-GATES.md:26`).
**Rollback:** additive route + additive page; reverting restores the current endpoint. Keep one release printing
both old and new URL forms if any PDF is already in circulation — record that decision, do not assume volume.
**Definition of Done:** the two probe outcomes pasted; `npm run build` tail; the origin env var name
(**PROPOSED** `PUBLIC_VERIFICATION_ORIGIN`, server-only, no `VITE_` prefix per `AGENTS.md` §9 §G) recorded in
`docs/engineering/domains/cloud-and-deployment.md` by the docs pass; **`MS-05` acceptance may not be signed while
the origin is unset** — that is G-2, owned by `PO/GTM`.
**Priority:** `P1` (`P0` for the *launch* clause of `MS-05`) | **Complexity:** `M`

---

- [ ] ### Task 8 — POPIA and AI-adjacency attestation on the sealed path (P6)

**Problem:** nothing proves the registry, the PDF, or the optional AI appendix is free of natural-person data, and
the scrub guard exists only for the LLM path.
**Evidence:** `scrubParcelData` is defined at `src/services/geminiService.ts:122` and called at `:338` and
`src/components/map/ai/EmbeddedAiIntelligenceView.tsx:131` — grep over `src/` + `server.ts` (2026-10-08) returns **no
other** call site, so no dossier or report path uses it. Requirement: `RISK-001` and its trigger event "User exports
PDF with unmasked natural person identity" (`docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md:26`);
`RES-002` (status `CURRENT`, `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:29`) success criteria *"Standard
operating procedure embedded into `scrubParcelData` filter with automated unit tests"* (`:76`);
`FEAT-REP-001:129, 306`; `AGENTS.md` §6.
**Root cause:** PII scrubbing was implemented where the LLM risk was seen, and the paid artifact arrived later.
**Files / modules:** `src/server/dossierSealRegistry.ts` (field allow-list), `src/services/dossierPdfService.ts`
(Tasks 5's snapshot never carries owner fields — assert), `src/services/geminiService.ts` (compose, do not modify),
`scripts/test-dossier-seal.ts` (new privacy assertions).
**Interfaces:** a single `PUBLIC_SEAL_FIELDS` allow-list used by both the registry writer and the verify response
serialiser (Task 7) — privacy by construction rather than by review.
**Dependencies:** Tasks 3, 5, 6.
**Expected impact:** the paid artifact cannot carry a natural-person name/ID, and cannot assert a numeric via an LLM
without the PII filter and the `AI-generated insight` label (`AGENTS.md` §14 guardrails;
`FEAT-REP-001:286` disclaimer text).
**Regression risk:** Low — additive allow-list. Risk of *over*-scrubbing the statutory snapshot (erf number is not
PII and must stay); the test pins both directions.
**Validation procedure:** `npx tsx scripts/test-dossier-seal.ts` and `npm run test:quality`; plus
`npm run security:scan` (no new PII-shaped literals).
**Tests required:** (a) registry doc and verify response contain only allow-listed keys; (b) a synthetic parcel
carrying `ownerName`/`idNumber` produces a sealed snapshot with those keys **absent** and a `gaps` note instead of a
value; (c) if the AI advisory appendix is included, the payload passed to the LLM went through `scrubParcelData`
(assert by injecting a parcel with a natural-person name and asserting it never appears in the PDF bytes or the
request body captured in a test double), and the appendix carries the
`FEAT-REP-001:286` "AI-generated analytical insight. Advisory only…" line; (d) D9 check — no numeric valuation,
zoning code, area, or coordinate in the appendix that is not present in the sealed snapshot.
**Rollback:** delete the allow-list module usage; the registry and verify serialiser revert independently.
**Definition of Done:** four assertions green with output pasted; `RISK-001` mitigation column verified against
code by the docs pass (not restated here).
**Priority:** `P0` (legal) | **Complexity:** `S`

---

- [ ] ### Task 9 — `MS-05` acceptance harness: 100 sealed dossiers, end to end

**Problem:** `MS-05`'s acceptance is a countable statement that nothing in the repository can currently produce or
prove; `capewise-quality.regression.test.ts` (1,020 lines) has **zero** dossier/seal checks (grep 2026-10-08).
**Evidence:** `docs/planning/10-DELIVERY-WAVES.md:235` ("100 generated PDFs carry verifiable SHA-256 seals; public
`/verify/:sealId` resolves; … statutory disclaimers present (`GATE-12`)"), `GATE-11`
(`docs/planning/12-QUALITY-GATES.md:30`), and the wave exit criterion "Generating 100 test PDFs with verifiable
cryptographic seals" (`docs/planning/10-DELIVERY-WAVES.md:107`).
**Root cause:** not a defect — an absent verification surface.
**Files / modules:** create `scripts/verify-dossier-seal-batch.ts` (tsx, follows `scripts/poc6-demo.ts` and
`scripts/test-dossier-trust.ts` conventions; no new dependency); append permanent invariants to
`src/services/planning/capewise-quality.regression.test.ts`.
**Interfaces:** consumes the running server (`npx tsx server.ts`), `SEALED_SNAPSHOT_FIELDS`, the registry, the
verify route.
**Dependencies:** Tasks 3–8. **Cannot be signed off** while `RES-005` (merchant) or G-2 (origin) is open for the
two clauses that depend on them; the harness must print those two as `BLOCKED: <id>` rather than skipping them.
**Expected impact:** `MS-05` evidence exists as a reproducible command with a pasteable tail, per `AGENTS.md` §10
(PROPOSED → VERIFIED RESULT).
**Regression risk:** None to product code (scripts + test additions only). Runtime risk: 100 sequential generations
against `planningLimiter` (`server.ts:5936`) will 429 — the harness must honour `Retry-After` and use a bounded
concurrency of 2, and must not raise the limiter to make itself pass.
**Validation procedure:**
```bash
npx tsx scripts/verify-dossier-seal-batch.ts --count 100
npx tsc --noEmit && npx eslint "src/" server.ts scripts --quiet
npm run test:quality && npm run build && npm run security:scan
```
**Tests required (the harness's own pass criteria, all measured, none narrated):**
1. 100/100 generations return a 64-hex digest **or** an explicit `PARCEL_NOT_ATTESTABLE` — a sealed-but-empty or
   missing digest is a failure, and the count of attested generations is reported separately.
2. 100/100 digests resolve `status: 'valid'` through the public endpoint **after a server restart**.
3. Digest determinism: regenerating snapshot-identical parcels reproduces the digest (the `timestamp`/`dossierId`
   per-request fields from `server.ts:6357-6368` must NOT be in the sealed set — Task 3 puts `generatedAt` in
   instead; assert this explicitly, it is the easiest silent break).
4. Coverage: for each PDF, every `SEALED_SNAPSHOT_FIELDS` label appears in the extracted text; page count ≥ 2; size
   ≤ 4.5MB (`FEAT-REP-001:128`) and the PBI-007 "<4MB" line (`docs/planning/05-PRODUCT-BACKLOG.md:158 (§3 `PBI-007` AC)`) reported as
   a conflict, not silently averaged.
5. Disclaimer present on every page; `FORBIDDEN_CLAIMS` absent (`capewise-quality.regression.test.ts:117`).
6. Latency reported as measured percentiles against the spec figures `<4000ms` (`FEAT-REP-001:128`) and
   seal generation `<50ms` (`FEAT-REP-002:109`) — **no hour estimate and no invented budget**.
7. A deliberate tamper case: mutate one printed figure in a copy of the PDF and confirm the verifier's stated
   snapshot no longer matches, and that the mismatch is *visible to a reader* (this is the P1 property, tested from
   the outside).
**Rollback:** delete the script and the added checks; nothing else depends on them.
**Definition of Done:** the command tail pasted into the `.ai-memory/` completion note (`AGENTS.md` §11 step 2), the
`MS-05` row reported clause-by-clause as `PASS` / `FAIL` / `BLOCKED: <existing-id>`, and `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md:52`
(`CAP-023`) promoted only by the docs pass with evidence, never by this plan.
**Priority:** `P1` | **Complexity:** `M`

---

### A.6 Definition of Done for Addendum A (whole)

1. Tasks 3–9 individually green in the order 3 → 4 → 5 → 6 → 7 → 8 → 9 (8 may run in parallel with 7).
2. Gates with pasted tails: `npx tsc --noEmit`, `npx eslint "src/" server.ts --quiet`, `npm run test:quality`,
   `npm run build`, `npm run security:scan`. No `npm test` (does not exist), no Vitest, no `qrcode`.
3. `GATE-01` `GATE-02` `GATE-03` `GATE-05` `GATE-11` `GATE-12` `GATE-14` satisfied with evidence; `GATE-15`
   explicitly **not** claimed here (owned by `PBI-005`).
4. `MS-05` acceptance reported per clause; two clauses remain blocked by `RES-005` and **G-2** and are reported as
   blocked, not waived.
5. Docs pass (AGENTS.md §11): `FEAT-REP-001` §7/§8, `FEAT-REP-002` §7 (stale "zero hashing / zero routes" claim),
   `02-CURRENT-CAPABILITY-MATRIX.md` `CAP-023`, `06-TECHNICAL-ENABLER-BACKLOG.md` `ENAB-007` status,
   `docs/specifications/05-BACKEND-SCHEMA.md` §5 (collision raised, not minted), `FILE:` headers on every touched
   file, and this plan's `LAST-VERIFIED:`.
6. Session note under `.ai-memory/product/` (gitignored; never committed).

### A.7 Verification performed while authoring this addendum (2026-10-08)

Read/measured: `docs/planning/{05,06,07,08,10,11,12,13,14,15}` `.md`, `docs/features/reports-evidence/FEAT-REP-001…002`,
`docs/architecture/provenance-model.md`, `server.ts` (`:6012-6018`, `:6195-6555`, `:1677-1680`, `:3508`, `:5531/5562`,
`:5936`, `:5965-6010`, `:612/623`, `:1847`, `:212/224`), `src/services/{dossierPdfService,dossierModel,ReportPreflightService,
suitabilityDossierService,SpatialComputationService,PropertySpatialContextService,geminiService,cryptoUtils(utils/)}.ts*`,
`src/types/{dossier,evidence}.ts`, `src/source_connectors/cctOpenDataClient.ts`, `src/components/map/ReportGeneratorPanel.tsx`,
`src/components/report/*`, `src/App.tsx`, `src/db/{schema.ts}`, `firestore.rules`, `package.json`,
`src/services/planning/capewise-quality.regression.test.ts`, `scripts/test-dossier-trust.ts`.
Commands actually run: `grep`/`sed`/`wc` inspections and a `package.json` read via `node -e` (dependency and script
presence). **NOT RUN:** `npx tsc --noEmit`, `npx eslint`, `npm run test:quality`, `npm run build`,
`npm run security:scan` — this is a documentation-only change under an explicit no-execution mandate; each command
is instead pinned inside the task that will need it. **NOT VERIFIED (absence, not disproof):** any runtime behaviour
of `/api/planning/dossier/*` (no server was started); whether `qrcode` would resolve transitively (it is not
declared); whether App Service currently runs >1 instance (deployment count not observable from the repo);
`DATA-002` reachability from the server process (no live roll query was attempted).

---
*End of Implementation Plan FEAT-REP-001*
