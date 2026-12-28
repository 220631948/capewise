/**
 * ============================================================
 * FILE: src/services/feasibility/proformaXlsxWriter.ts
 * PURPOSE:
 *   Zero-dependency, browser- and Node-compatible OpenXML (.xlsx)
 *   multi-sheet workbook generator for Investment Committee (IC)
 *   development proforma packs.
 *
 * RESPONSIBILITIES:
 *   - Package OOXML spreadsheet XML parts into a spec-compliant ZIP
 *     archive (store mode + IEEE 802.3 CRC-32) as a Uint8Array
 *   - Neutralize spreadsheet formula-injection prefixes on string cells
 *   - Render multi-sheet IC workbooks:
 *       1. Executive Summary (Site, Bulk, RLV, Margin, YoC, IRR)
 *       2. Cost Stack & DCs (Hard/Soft Capex, PT1/PT2 Relief, CoCT DCs)
 *       3. Sensitivity Matrix (3x3 Construction Cost vs GDV Shocks)
 *       4. Parcels & Provenance (Assembled Erven + Statutory Disclaimer)
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported ONLY inside async buildAssemblyXlsx() in
 *   src/services/proformaExportService.ts so eager MapPage and
 *   RightDetailDrawer bundles never pull XLSX serialization code.
 *
 * KEY ELEMENTS:
 *   - buildProformaXlsxWorkbook(payload): Uint8Array
 *   - createXlsxArchive(sheets): Uint8Array
 *
 * DEPENDENCIES:
 *   - @/services/dossierStatutoryConstants (DOSSIER_STATUTORY_DISCLAIMER)
 *   - @/services/proformaExportService (type AssemblyExportPayload)
 *
 * DATA FLOW:
 *   Input:  AssemblyExportPayload (with optional DevelopmentFeasibilityResult)
 *   Output: Valid .xlsx binary Uint8Array (PK\x03\x04 ZIP header)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created pure OOXML XLSX writer with zero third-party deps
 *     to avoid SheetJS CVE exposure and preserve lazy chunk boundaries.
 * ============================================================
 */

import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import type { AssemblyExportPayload } from '@/services/proformaExportService';

export type XlsxCellValue = string | number | boolean | null | undefined;

export interface XlsxSheetDefinition {
  name: string;
  rows: ReadonlyArray<ReadonlyArray<XlsxCellValue>>;
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
}

function columnIndexToLetters(colIndex: number): string {
  let n = colIndex + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function buildWorksheetXml(rows: ReadonlyArray<ReadonlyArray<XlsxCellValue>>): string {
  const rowXmlParts: string[] = [];

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const rowNumber = r + 1;
    const cellParts: string[] = [];

    for (let c = 0; c < row.length; c++) {
      const value = row[c];
      if (value === null || value === undefined || value === '') {
        continue;
      }

      const ref = `${columnIndexToLetters(c)}${rowNumber}`;
      const styleAttr = r === 0 ? ' s="1"' : '';

      if (typeof value === 'number' && Number.isFinite(value)) {
        cellParts.push(`<c r="${ref}"${styleAttr}><v>${value}</v></c>`);
      } else if (typeof value === 'boolean') {
        cellParts.push(`<c r="${ref}" t="b"${styleAttr}><v>${value ? 1 : 0}</v></c>`);
      } else {
        let str = String(value);
        if (FORMULA_PREFIX_RE.test(str)) {
          str = `'${str}`;
        }
        cellParts.push(
          `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(str)}</t></is></c>`
        );
      }
    }

    rowXmlParts.push(`<row r="${rowNumber}">${cellParts.join('')}</row>`);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<sheetData>${rowXmlParts.join('')}</sheetData>`,
    '</worksheet>',
  ].join('');
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function buildZipStore(entries: ReadonlyArray<ZipEntry>): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (store)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, data);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central dir signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Compression: store
    cv.setUint16(12, 0, true); // Mod time
    cv.setUint16(14, 0, true); // Mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralChunks.reduce((sum, c) => sum + c.length, 0);

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Central dir start disk
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true); // Comment length

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let pos = 0;

  for (const chunk of localChunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  output.set(eocd, pos);

  return output;
}

/**
 * Generates a valid multi-sheet OOXML .xlsx binary buffer from sheet definitions.
 */
export function createXlsxArchive(sheets: ReadonlyArray<XlsxSheetDefinition>): Uint8Array {
  const encoder = new TextEncoder();
  const safeSheets = sheets.map((s, idx) => ({
    name: sanitizeSheetName(s.name, idx),
    rows: s.rows,
  }));

  const sheetOverrides = safeSheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    sheetOverrides,
    '</Types>',
  ].join('');

  const rootRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join('');

  const workbookSheetsXml = safeSheets
    .map(
      (sheet, idx) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    `<sheets>${workbookSheetsXml}</sheets>`,
    '</workbook>',
  ].join('');

  const workbookRelItems = safeSheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');
  const stylesRelId = `rId${safeSheets.length + 1}`;

  const workbookRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    workbookRelItems,
    `<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('');

  const stylesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts>',
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>',
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>',
    '</styleSheet>',
  ].join('');

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
  ];

  safeSheets.forEach((sheet, idx) => {
    entries.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: encoder.encode(buildWorksheetXml(sheet.rows)),
    });
  });

  return buildZipStore(entries);
}

/**
 * Builds an IC-ready multi-sheet XLSX workbook for Site Assembly or Single-Parcel
 * development feasibility proforma exports.
 */
export function buildProformaXlsxWorkbook(payload: AssemblyExportPayload): Uint8Array {
  const generatedAt = payload.generatedAt ?? new Date().toISOString();
  const feasibility = payload.feasibility ?? null;

  // Sheet 1: Executive Summary
  const summaryRows: XlsxCellValue[][] = [
    ['Section', 'Metric', 'Value', 'Unit / Notes'],
    ['Metadata', 'Generated At', generatedAt, 'CapeWise ZAR Development Proforma'],
    ['Site', 'Assembled Parcels', payload.parcels.length, 'Erven'],
    ['Site', 'Combined Land Area', Math.round(payload.combinedAreaSqm), 'm2'],
    ['Site', 'Combined Perimeter', Math.round(payload.combinedPerimeterMeters), 'm'],
    ['Bulk', 'As-Is Zoning', payload.asIsScenario.zoningCode, `FAR ${payload.asIsScenario.far}`],
    ['Bulk', 'Proposed Zoning', payload.proposedScenario.zoningCode, `FAR ${payload.proposedScenario.far}`],
    ['Bulk', 'Permissible GLA (Proposed)', payload.proposedScenario.permissibleGlaSqm, `m2 (+${payload.comparison.glaPercentageLift}%)`],
    ['Bulk', 'Estimated Residential Units', payload.proposedScenario.estimatedResidentialUnits, 'units'],
  ];

  if (feasibility) {
    const m = feasibility.metrics;
    summaryRows.push(
      ['', '', '', ''],
      ['Financial Returns', 'Gross Development Value (GDV)', m.grossDevelopmentValueZar, `ZAR (${feasibility.inputs.valuationMode})`],
      ['Financial Returns', 'Blended GDV Rate', m.blendedGdvRatePerSqmZar, 'ZAR / m2'],
      ['Financial Returns', 'Total Non-Land Development Cost', feasibility.costStack.totalNonLandDevelopmentCostZar, 'ZAR'],
      ['Financial Returns', 'Residual Land Value (RLV)', m.residualLandValueZar, 'ZAR'],
      ['Financial Returns', 'Residual Land Value per m2 Land', m.residualLandValuePerSqmZar, 'ZAR / m2'],
      ['Financial Returns', 'Asking Land Price', m.askingLandPriceZar ?? 'Evaluated at RLV', 'ZAR'],
      ['Financial Returns', 'Land Bid Surplus / (Deficit)', m.landBidSurplusZar ?? 0, 'ZAR'],
      ['Financial Returns', 'Total Development Cost (incl. Land Basis)', feasibility.costStack.totalDevelopmentCostZar, 'ZAR'],
      ['Financial Returns', 'Net Development Profit', m.netDevelopmentProfitZar, 'ZAR'],
      ['Financial Returns', 'Development Margin', m.developmentMarginPercent, '% of GDV'],
      ['Financial Returns', 'Return on Cost (RoC)', m.returnOnCostPercent, '% of TDC'],
      ['Financial Returns', 'Stabilized Annual NOI', m.annualStabilizedNoiZar, 'ZAR / year'],
      ['Financial Returns', 'Stabilized Yield-on-Cost (YoC)', m.yieldOnCostPercent, '%'],
      ['Financial Returns', 'Equity Multiple', m.equityMultiple ?? 'N/A', 'x'],
      ['Financial Returns', 'Annualized IRR (Newton-Raphson)', m.annualizedIrrPercent ?? 'Non-convergent / Negative', '% p.a.']
    );
  }

  summaryRows.push(
    ['', '', '', ''],
    ['Disclaimer', 'Statutory Advisory', DOSSIER_STATUTORY_DISCLAIMER, 'Advisory Only']
  );

  // Sheet 2: Cost Stack & CoCT Development Charges
  const costRows: XlsxCellValue[][] = [
    ['Category', 'Line Item', 'Amount (ZAR)', 'Basis / Provenance'],
  ];

  if (feasibility) {
    const c = feasibility.costStack;
    const p = feasibility.parkingRelief;
    const dc = feasibility.developmentCharges;

    costRows.push(
      ['Hard Capex', 'Base Construction Capex', c.baseConstructionCapexZar, `${feasibility.inputs.permissibleGlaSqm} m2 x R ${feasibility.inputs.constructionCostPerSqmZar}/m2`],
      ['Hard Capex', 'Structured / Basement Parking Capex', c.parkingCapexZar, `${p.effectiveBayRequirement} bays (${p.parkingZone}) vs ${p.standardBayRequirement} standard`],
      ['Parking Relief', 'PT1/PT2 Parking Capex Savings', p.parkingReliefSavingsZar, `${p.baysSaved} bays saved (${p.citation})`],
      ['Soft Costs', 'Professional Fees', c.professionalFeesZar, `${feasibility.inputs.professionalFeesPercent}% of hard capex`],
      ['Soft Costs', 'Escalation', c.escalationZar, `${feasibility.inputs.escalationPercent}% of hard capex`],
      ['Soft Costs', 'Contingency', c.contingencyZar, `${feasibility.inputs.contingencyPercent}% of hard capex`],
      ['Municipal', 'CoCT Development Charges (Total)', c.coctDevelopmentChargesZar, `${dc.version} (${dc.provenance})`],
      ['Municipal', 'Holding-Period Municipal Rates', c.holdingMunicipalRatesZar, `${c.totalHoldingMonths} mo x R ${c.monthlyMunicipalRatesZar}/mo via SpatialComputationService.coctFY2025()`],
      ['Sales & Finance', 'Marketing & Sales Commission', c.marketingAndSalesZar, `${feasibility.inputs.marketingSalesPercent}% of GDV`],
      ['Sales & Finance', 'Development Finance Interest', c.financeInterestZar, `${feasibility.inputs.debtLtvPercent}% LTV @ ${feasibility.inputs.debtInterestRatePercent}% p.a.`],
      ['Subtotal', 'Total Non-Land Development Cost', c.totalNonLandDevelopmentCostZar, 'ZAR'],
      ['Land', 'Land Cost Basis', c.landCostBasisZar, 'ZAR'],
      ['Total', 'Total Development Cost (TDC)', c.totalDevelopmentCostZar, 'ZAR'],
      ['', '', '', ''],
      ['CoCT DC Breakdown', 'Engineering Service Class', 'Charge (ZAR)', 'Rate & Chargeable GLA']
    );

    for (const item of dc.breakdown) {
      costRows.push([
        'CoCT DC',
        item.label,
        item.chargeZar,
        `R ${item.ratePerSqmZar}/m2 x ${item.chargeableGlaSqm} m2 (${item.unitBasis})`,
      ]);
    }

    costRows.push(
      ['', '', '', ''],
      ['Use-Mix GDV', 'Category', 'Effective GDV (ZAR)', 'Allocation & Rate']
    );
    for (const mix of feasibility.useMixBreakdown) {
      costRows.push([
        'Use-Mix',
        mix.category,
        mix.effectiveGdvZar,
        `${mix.allocationPercent}% (${mix.allocatedGlaSqm} m2) | Sales R ${mix.salesRatePerSqmZar}/m2 | Rent R ${mix.monthlyRentalPerSqmZar}/m2/mo`,
      ]);
    }
  } else {
    costRows.push(['Notice', 'Financial proforma not attached', 0, 'Open Financial Proforma tab to populate cost stack']);
  }

  // Sheet 3: 3x3 Sensitivity Matrix
  const sensitivityRows: XlsxCellValue[][] = [
    [
      'Construction Cost Shock (%)',
      'GDV Sales/Rent Shock (%)',
      'Construction Cost (ZAR/m2)',
      'Adjusted GDV (ZAR)',
      'Residual Land Value (ZAR)',
      'Dev Margin (%)',
      'Return on Cost (%)',
      'Yield-on-Cost (%)',
      'Annualized IRR (%)',
    ],
  ];

  if (feasibility) {
    for (const cell of feasibility.sensitivity.cells) {
      sensitivityRows.push([
        cell.costShockPercent,
        cell.gdvShockPercent,
        cell.adjustedConstructionCostPerSqmZar,
        cell.adjustedGdvZar,
        cell.residualLandValueZar,
        cell.developmentMarginPercent,
        cell.returnOnCostPercent,
        cell.yieldOnCostPercent,
        cell.annualizedIrrPercent ?? 'N/A',
      ]);
    }
  }

  // Sheet 4: Parcels & Provenance
  const parcelRows: XlsxCellValue[][] = [
    ['Erf Number', 'Suburb', 'Municipality', 'Current Zoning', 'Area (m2)', 'Municipal Valuation (ZAR)'],
    ...payload.parcels.map((parcel) => [
      parcel.erfNumber,
      parcel.suburb,
      parcel.municipality,
      parcel.currentZoning,
      Math.round(parcel.areaSqm),
      parcel.currentValuationZar,
    ]),
    ['', '', '', '', '', ''],
    ['Statutory Advisory', DOSSIER_STATUTORY_DISCLAIMER, '', '', '', ''],
  ];

  return createXlsxArchive([
    { name: 'Executive Summary', rows: summaryRows },
    { name: 'Cost Stack & DCs', rows: costRows },
    { name: 'Sensitivity Matrix', rows: sensitivityRows },
    { name: 'Parcels & Provenance', rows: parcelRows },
  ]);
}
