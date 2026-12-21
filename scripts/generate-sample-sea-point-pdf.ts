/**
 * ============================================================
 * FILE: scripts/generate-sample-sea-point-pdf.ts
 * PURPOSE:
 *   Deterministic offline generator for the public, static, manually
 *   redacted Sea Point SAMPLE PDF (public/samples/capewise-sample-sea-point.pdf)
 *   used in Priority 1A (PBI-NEXT-1) checkout and drawer previews.
 *
 * RESPONSIBILITIES:
 *   - Compute illustrative FY2026/27 post-SAPOA residential rates using
 *     canonical computeCoctRates({ taxYear: '2026_27_POST_SAPOA' })
 *   - Stamp unambiguous SAMPLE / REDACTED watermarks and synthetic ERF ID
 *   - Respect WD_STAT_01_NO_PI_CLEARED (never print unqualified NO-PI warranties)
 *   - Write vector PDF bytes cleanly to public/samples/capewise-sample-sea-point.pdf
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url
 *   - pdf-lib (PDFDocument, StandardFonts, rgb, degrees)
 *   - ../src/services/SpatialComputationService (computeCoctRates)
 *   - ../src/services/dossierPdfService (DOSSIER_STATUTORY_DISCLAIMER)
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import { computeCoctRates } from '../src/services/SpatialComputationService';
import { DOSSIER_STATUTORY_DISCLAIMER } from '../src/services/dossierPdfService';
import { WD_STAT_01_NO_PI_CLEARED } from '../src/config/complianceFlags';

const PRIMARY_BLUE = rgb(0.055, 0.596, 0.851);
const TEXT_DARK = rgb(0.059, 0.09, 0.165);
const TEXT_MUTED = rgb(0.392, 0.455, 0.545);
const SURFACE_BG = rgb(0.969, 0.98, 0.988);
const BORDER_COLOR = rgb(0.796, 0.835, 0.882);
const WATERMARK_COLOR = rgb(0.84, 0.88, 0.92);

function wrapTextLines(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function buildSampleSeaPointPdfBytes(): Promise<Uint8Array> {
  const rates = computeCoctRates({
    marketValueZar: 4_500_000,
    category: 'residential',
    taxYear: '2026_27_POST_SAPOA',
  });

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('CapeWise SAMPLE - Redacted Sea Point Example (Non-Statutory)');
  pdfDoc.setAuthor('CapeWise Spatial Intelligence Engine');
  pdfDoc.setSubject(
    `SAMPLE Tier 1 & Tier 2 Preview | ERF 0000-SAMPLE Sea Point | ${rates.taxYear}`
  );
  pdfDoc.setKeywords(['SAMPLE', 'REDACTED', 'Sea Point', rates.taxYear, 'Tier 1', 'Tier 2']);
  pdfDoc.setCreationDate(new Date('2026-11-11T00:00:00.000Z'));

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const [pageWidth, pageHeight] = [595.28, 841.89];

  const drawWatermarkAndFooter = (page: ReturnType<PDFDocument['addPage']>, pageNum: number) => {
    page.drawText('SAMPLE - REDACTED SEA POINT EXAMPLE', {
      x: 78,
      y: 260,
      size: 28,
      font: fontBold,
      color: WATERMARK_COLOR,
      rotate: degrees(38),
      opacity: 0.45,
    });

    page.drawLine({
      start: { x: 36, y: 42 },
      end: { x: pageWidth - 36, y: 42 },
      thickness: 0.6,
      color: BORDER_COLOR,
    });

    page.drawText(
      `PUBLIC SAMPLE ILLUSTRATION - OWNER IDENTITIES REDACTED - NOT A STATUTORY ZONING CERTIFICATE   |   Page ${pageNum} of 2`,
      {
        x: 36,
        y: 26,
        size: 7.5,
        font: fontRegular,
        color: TEXT_MUTED,
      }
    );
  };

  // =========================================================================
  // PAGE 1: Tier 1 (R199) Official Property & Valuation Fact Pack Preview
  // =========================================================================
  const page1 = pdfDoc.addPage([pageWidth, pageHeight]);

  page1.drawRectangle({
    x: 0,
    y: pageHeight - 76,
    width: pageWidth,
    height: 76,
    color: PRIMARY_BLUE,
  });

  page1.drawText('CAPEWISE - SAMPLE DOSSIER (SEA POINT EXAMPLE)', {
    x: 36,
    y: pageHeight - 32,
    size: 14,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  page1.drawText(
    'SAMPLE - REDACTED SEA POINT EXAMPLE (NON-STATUTORY)  |  PAGE 1: TIER 1 FACT PACK (R199)',
    {
      x: 36,
      y: pageHeight - 52,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.95, 0.98, 1),
    }
  );

  let y = pageHeight - 104;

  // Redacted Cadastral Card
  page1.drawRectangle({
    x: 36,
    y: y - 92,
    width: pageWidth - 72,
    height: 92,
    color: SURFACE_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 0.8,
  });

  page1.drawText('ERF 0000-SAMPLE (Sea Point Illustration)', {
    x: 48,
    y: y - 22,
    size: 12,
    font: fontBold,
    color: TEXT_DARK,
  });

  const metadataRows = [
    ['SG26 Identifier:', 'REDACTED-SAMPLE'],
    ['Registered Owner:', 'REDACTED (SAMPLE - No owner PI displayed)'],
    ['Illustrative Extent:', '480 m2 (Illustrative residential parcel extent)'],
    ['DMS 2015 Zoning:', 'SR1 / GR2 Illustrative Sample Precinct'],
    [
      'POPIA Status Gate:',
      WD_STAT_01_NO_PI_CLEARED
        ? 'Legal clearance recorded'
        : 'Owner details redacted in sample preview (WD-STAT-01 pending counsel sign-off)',
    ],
  ];

  let rowY = y - 40;
  for (const [label, val] of metadataRows) {
    page1.drawText(label, { x: 48, y: rowY, size: 8.5, font: fontBold, color: TEXT_DARK });
    page1.drawText(val, { x: 155, y: rowY, size: 8.5, font: fontRegular, color: TEXT_MUTED });
    rowY -= 12;
  }

  y -= 118;

  // Post-SAPOA Municipal Rates Breakdown (computeCoctRates)
  page1.drawText(`TIER 1 RATES PREVIEW (${rates.taxYear} - Post-SAPOA Uniform Residential Rate)`, {
    x: 36,
    y,
    size: 10,
    font: fontBold,
    color: TEXT_DARK,
  });
  y -= 16;

  const rateLines = [
    `Illustrative GV2025 Market Value: R ${rates.marketValueZar.toLocaleString('en-US')}`,
    `Residential Threshold Reduction (up to R8,000,000 cap): - R ${rates.exemptValueZar.toLocaleString('en-US')}`,
    `Rateable Value: R ${rates.rateableValueZar.toLocaleString('en-US')}`,
    `City Amended Rate Factor (2026/27): ${rates.rateFactor.toFixed(5)}`,
    `Indicative Annual Property Rates: R ${Math.round(rates.annualRatesZar).toLocaleString('en-US')} / yr (R ${Math.round(rates.monthlyRatesZar).toLocaleString('en-US')} / mo)`,
    `Fixed Water & Refuse Availability Tariffs: Excluded (Pending Annexure 6 schedule sign-off)`,
  ];

  for (const line of rateLines) {
    page1.drawText(`- ${line}`, { x: 44, y, size: 8.8, font: fontRegular, color: TEXT_DARK });
    y -= 14;
  }

  y -= 14;
  page1.drawText('DMS 2015 BASE ZONING SUMMARY (FACTUAL RECORD SCOPE)', {
    x: 36,
    y,
    size: 10,
    font: fontBold,
    color: TEXT_DARK,
  });
  y -= 16;

  const baseScopeLines = [
    'Base Zoning Classification: SR1 / GR2 Illustrative Sample Precinct (Municipal Open Data)',
    'Primary Use & Fact Pack Scope: Factual property identity, valuation roll history & SAPOA rates only',
    'Advisory Omissions (Section 41 Safe Harbor): 3D massing, departures & hazard screening reserved for Tier 2',
    'Services Risk Telemetry: Reported honestly as Unknown / Not Assessed (never fabricated)',
  ];
  for (const line of baseScopeLines) {
    page1.drawText(`- ${line}`, { x: 44, y, size: 8.8, font: fontRegular, color: TEXT_DARK });
    y -= 14;
  }

  y -= 16;
  page1.drawText('STATUTORY & CLEAN-ROOM ADVISORY NOTICE', {
    x: 36,
    y,
    size: 9.5,
    font: fontBold,
    color: TEXT_DARK,
  });
  y -= 14;
  for (const line of wrapTextLines(DOSSIER_STATUTORY_DISCLAIMER, 96)) {
    page1.drawText(line, { x: 36, y, size: 8, font: fontRegular, color: TEXT_MUTED });
    y -= 11;
  }

  drawWatermarkAndFooter(page1, 1);

  // =========================================================================
  // PAGE 2: Tier 2 (R450) PermitWise Feasibility & Sealed Report Preview
  // =========================================================================
  const page2 = pdfDoc.addPage([pageWidth, pageHeight]);

  page2.drawRectangle({
    x: 0,
    y: pageHeight - 76,
    width: pageWidth,
    height: 76,
    color: TEXT_DARK,
  });

  page2.drawText('CAPEWISE - SAMPLE TIER 2 FEASIBILITY PREVIEW (R450)', {
    x: 36,
    y: pageHeight - 32,
    size: 14,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  page2.drawText(
    'SAMPLE - REDACTED SEA POINT EXAMPLE (NON-STATUTORY)  |  PAGE 2: PERMITWISE FEASIBILITY',
    {
      x: 36,
      y: pageHeight - 52,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.85, 0.9, 0.96),
    }
  );

  let y2 = pageHeight - 108;
  page2.drawText('INCLUDED IN TIER 2 BEYOND TIER 1 (ERF 0000-SAMPLE ILLUSTRATION)', {
    x: 36,
    y: y2,
    size: 10.5,
    font: fontBold,
    color: TEXT_DARK,
  });
  y2 -= 20;

  const tier2Sections = [
    [
      '1. DMS 2015 Buildable Floor Area & 3D Envelope Summary',
      'Illustrative SR1/GR2 floor factor, maximum permissible coverage, height ceiling (wall-plate & top-of-roof metres), and building-line street/common setbacks.',
    ],
    [
      '2. Section 42 Departure Delta Analysis (MPBL Schedule 3)',
      'Structured variance check highlighting where conceptual massing exceeds base scheme parameters and would require Section 42(b) / 42(c) departure consent.',
    ],
    [
      '3. Environmental Hazard & Overlay Screening',
      'Flood-line & catchment exposure screening, coastal setback caveats, and statutory hard-blocker flags (Section 34 NHRA / HPOZ / split-zoning).',
    ],
    [
      '4. Tamper-Evident Cryptographic Seal (/verify/:sealId)',
      'Every paid report records a SHA-256 content fingerprint and public verification short code (CW-SAMPLE00) so recipients can confirm report integrity.',
    ],
  ];

  for (const [heading, body] of tier2Sections) {
    page2.drawText(heading, { x: 36, y: y2, size: 9.5, font: fontBold, color: PRIMARY_BLUE });
    y2 -= 14;
    for (const line of wrapTextLines(body, 94)) {
      page2.drawText(line, { x: 44, y: y2, size: 8.5, font: fontRegular, color: TEXT_DARK });
      y2 -= 12;
    }
    y2 -= 10;
  }

  drawWatermarkAndFooter(page2, 2);

  return await pdfDoc.save();
}

const currentFile = fs.realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === currentFile) {
  buildSampleSeaPointPdfBytes()
    .then((bytes) => {
      const outPath = path.resolve(
        path.dirname(currentFile),
        '../public/samples/capewise-sample-sea-point.pdf'
      );
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, bytes);
      console.log(`Generated static sample PDF: ${outPath} (${bytes.length} bytes)`);
    })
    .catch((err) => {
      console.error('Failed to generate static sample PDF:', err);
      process.exitCode = 1;
    });
}
