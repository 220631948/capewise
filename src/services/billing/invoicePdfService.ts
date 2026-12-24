/**
 * ============================================================
 * FILE: src/services/billing/invoicePdfService.ts
 * PURPOSE:
 *   Server-side A4 South African VAT tax invoice PDF generator built with pdf-lib,
 *   aligned with the vector PDF layout architecture of src/services/dossierPdfService.ts.
 *
 * RESPONSIBILITIES:
 *   - Resolve supplier legal & SARS VAT registration metadata from server environment
 *   - Render a structured A4 PDF tax invoice with supplier details, buyer billing profile,
 *     payment gateway reference, line item table, and 15% SA VAT breakdown
 *   - Sanitize invoice numbers for safe Content-Disposition PDF filenames
 *
 * ARCHITECTURE ROLE:
 *   Pure domain PDF generator consumed by GET /api/billing/invoices/:invoiceId/pdf.
 *   Uses only pdf-lib and pure billing catalog helpers with zero network or browser I/O.
 *
 * KEY ELEMENTS:
 *   - SupplierBillingConfig, TaxInvoicePdfInput
 *   - resolveSupplierBillingConfig, sanitizeInvoiceFilename, generateTaxInvoicePdf
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, StandardFonts, rgb)
 *   - ./planCatalog.js (PLAN_CATALOG, calculateVatBreakdownZar)
 *   - ./types.js (PaymentTransactionRecord, TenantBillingProfile)
 *
 * DATA FLOW:
 *   Input: PaymentTransactionRecord + workspace name + optional TenantBillingProfile + SupplierBillingConfig
 *   Output: Uint8Array containing a valid A4 PDF document
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial SARS-ready A4 PDF tax invoice generator using bundled pdf-lib.
 * ============================================================
 */

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { PLAN_CATALOG, calculateVatBreakdownZar } from './planCatalog.js';
import type { PaymentTransactionRecord, TenantBillingProfile } from './types.js';

export interface SupplierBillingConfig {
  legalName: string;
  vatNumber: string;
  registrationNumber: string;
  address: string;
  email: string;
}

export interface TaxInvoicePdfInput {
  transaction: PaymentTransactionRecord;
  workspaceName: string;
  billingProfile?: TenantBillingProfile | null;
  supplier?: Partial<SupplierBillingConfig>;
  generatedAt?: Date;
}

// CapeWise Canonical Palette (matching src/services/dossierPdfService.ts)
const primaryColor = rgb(0.05, 0.60, 0.85); // Primary Blue #0e98d9
const surfaceDark = rgb(0.08, 0.12, 0.16);
const surfaceLight = rgb(0.96, 0.97, 0.98);
const textDark = rgb(0.10, 0.14, 0.18);
const textMuted = rgb(0.42, 0.46, 0.52);
const dividerColor = rgb(0.85, 0.88, 0.92);
const successGreen = rgb(0.10, 0.60, 0.35);
const warningAmber = rgb(0.70, 0.45, 0.05);
const errorRed = rgb(0.75, 0.15, 0.15);
const whiteColor = rgb(1, 1, 1);

export function resolveSupplierBillingConfig(
  env: Record<string, string | undefined> = process.env
): SupplierBillingConfig {
  return {
    legalName:
      env.BILLING_SUPPLIER_LEGAL_NAME?.trim() || 'CapeWise Urban Property Intelligence (Pty) Ltd',
    vatNumber: env.BILLING_SUPPLIER_VAT_NUMBER?.trim() || '4000000000 (Pending SARS VAT Update)',
    registrationNumber: env.BILLING_SUPPLIER_REG_NUMBER?.trim() || 'South Africa',
    address:
      env.BILLING_SUPPLIER_ADDRESS?.trim() || 'Cape Town, Western Cape, South Africa',
    email: env.BILLING_SUPPLIER_EMAIL?.trim() || 'billing@capewise.co.za',
  };
}

export function sanitizeInvoiceFilename(invoiceNumber: string): string {
  const cleaned = String(invoiceNumber || 'invoice')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
  return `${cleaned || 'invoice'}.pdf`;
}

function formatZarPdf(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `R ${safe.toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDatePdf(iso?: string | null): string {
  if (!iso) return 'N/A';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return String(iso);
  return parsed.toISOString().slice(0, 10);
}

/**
 * WinAnsi safe text sanitizer so pdf-lib standard fonts never throw on unsupported Unicode chars.
 */
function safePdfText(value: string, maxLength = 120): string {
  const normalized = String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function wrapLines(text: string, maxCharsPerLine: number): string[] {
  const clean = safePdfText(text, 240);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

export async function generateTaxInvoicePdf(input: TaxInvoicePdfInput): Promise<Uint8Array> {
  const { transaction, workspaceName, billingProfile } = input;
  const defaultSupplier = resolveSupplierBillingConfig();
  const supplier: SupplierBillingConfig = {
    legalName: input.supplier?.legalName?.trim() || defaultSupplier.legalName,
    vatNumber: input.supplier?.vatNumber?.trim() || defaultSupplier.vatNumber,
    registrationNumber: input.supplier?.registrationNumber?.trim() || defaultSupplier.registrationNumber,
    address: input.supplier?.address?.trim() || defaultSupplier.address,
    email: input.supplier?.email?.trim() || defaultSupplier.email,
  };

  const vat = calculateVatBreakdownZar(transaction.amountZar);
  const subtotalZar = transaction.subtotalZar ?? vat.subtotalZar;
  const vatZar = transaction.vatZar ?? vat.vatZar;
  const grossZar = vat.grossZar;
  const invoiceNumber =
    transaction.invoiceNumber?.trim() || `CW-${transaction.id.slice(-8).toUpperCase()}`;
  const description =
    transaction.description?.trim() ||
    (transaction.planId && PLAN_CATALOG[transaction.planId]
      ? `CapeWise ${PLAN_CATALOG[transaction.planId].name} Monthly Subscription`
      : 'CapeWise Subscription Payment');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Tax Invoice ${invoiceNumber}`);
  pdfDoc.setAuthor(supplier.legalName);
  pdfDoc.setSubject(`CapeWise Subscription Tax Invoice ${invoiceNumber}`);
  pdfDoc.setCreator('CapeWise Billing Engine');
  pdfDoc.setCreationDate(input.generatedAt ?? new Date());

  // A4 portrait dimensions in points (210mm x 297mm)
  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const marginX = 42;
  const contentWidth = width - marginX * 2;

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // 1. Header Banner
  const bannerHeight = 86;
  page.drawRectangle({
    x: 0,
    y: height - bannerHeight,
    width,
    height: bannerHeight,
    color: surfaceDark,
  });
  page.drawRectangle({
    x: 0,
    y: height - bannerHeight,
    width,
    height: 4,
    color: primaryColor,
  });

  page.drawText('CAPEWISE', {
    x: marginX,
    y: height - 38,
    size: 20,
    font: fontBold,
    color: whiteColor,
  });
  page.drawText('URBAN PROPERTY INTELLIGENCE', {
    x: marginX,
    y: height - 54,
    size: 8.5,
    font: fontRegular,
    color: primaryColor,
  });

  const titleText = 'TAX INVOICE';
  const titleWidth = fontBold.widthOfTextAtSize(titleText, 20);
  page.drawText(titleText, {
    x: width - marginX - titleWidth,
    y: height - 38,
    size: 20,
    font: fontBold,
    color: whiteColor,
  });

  const invLabel = safePdfText(`Invoice No: ${invoiceNumber}`);
  const invLabelWidth = fontRegular.widthOfTextAtSize(invLabel, 9.5);
  page.drawText(invLabel, {
    x: width - marginX - invLabelWidth,
    y: height - 56,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.84, 0.89, 0.94),
  });

  // 2. Invoice Metadata Strip
  let cursorY = height - bannerHeight - 28;
  const statusLabel =
    transaction.status === 'succeeded'
      ? 'PAID'
      : transaction.status === 'pending'
        ? 'PENDING'
        : 'FAILED';
  const statusColor =
    transaction.status === 'succeeded'
      ? successGreen
      : transaction.status === 'pending'
        ? warningAmber
        : errorRed;

  page.drawRectangle({
    x: marginX,
    y: cursorY - 38,
    width: contentWidth,
    height: 48,
    color: surfaceLight,
    borderColor: dividerColor,
    borderWidth: 0.75,
  });

  const metaCols = [
    { label: 'INVOICE DATE', value: formatDatePdf(transaction.createdAt), x: marginX + 12 },
    { label: 'PAYMENT REF', value: safePdfText(transaction.gatewayPaymentId, 28), x: marginX + 135 },
    { label: 'GATEWAY', value: safePdfText((transaction.gatewayId || 'payfast').toUpperCase(), 16), x: marginX + 320 },
    { label: 'STATUS', value: statusLabel, x: marginX + 435, color: statusColor },
  ];

  for (const col of metaCols) {
    page.drawText(col.label, {
      x: col.x,
      y: cursorY - 8,
      size: 7.5,
      font: fontBold,
      color: textMuted,
    });
    page.drawText(col.value, {
      x: col.x,
      y: cursorY - 24,
      size: 10,
      font: fontBold,
      color: col.color ?? textDark,
    });
  }

  // 3. Supplier ("From") and Buyer ("Bill To") Columns
  cursorY -= 68;
  const colMidX = marginX + contentWidth / 2 + 12;

  page.drawText('SUPPLIER DETAILS', {
    x: marginX,
    y: cursorY,
    size: 8.5,
    font: fontBold,
    color: primaryColor,
  });
  page.drawText('BILL TO', {
    x: colMidX,
    y: cursorY,
    size: 8.5,
    font: fontBold,
    color: primaryColor,
  });

  let supplierY = cursorY - 16;
  page.drawText(safePdfText(supplier.legalName, 54), {
    x: marginX,
    y: supplierY,
    size: 10.5,
    font: fontBold,
    color: textDark,
  });
  supplierY -= 15;
  page.drawText(safePdfText(`VAT Reg No: ${supplier.vatNumber}`, 54), {
    x: marginX,
    y: supplierY,
    size: 9,
    font: fontRegular,
    color: textDark,
  });
  supplierY -= 14;
  for (const addrLine of wrapLines(supplier.address, 44)) {
    page.drawText(addrLine, {
      x: marginX,
      y: supplierY,
      size: 8.5,
      font: fontRegular,
      color: textMuted,
    });
    supplierY -= 12;
  }
  page.drawText(safePdfText(`Email: ${supplier.email}`, 48), {
    x: marginX,
    y: supplierY,
    size: 8.5,
    font: fontRegular,
    color: textMuted,
  });

  let buyerY = cursorY - 16;
  const buyerCompany = billingProfile?.companyName?.trim() || workspaceName || transaction.tenantId;
  page.drawText(safePdfText(buyerCompany, 50), {
    x: colMidX,
    y: buyerY,
    size: 10.5,
    font: fontBold,
    color: textDark,
  });
  buyerY -= 15;

  if (billingProfile?.vatNumber?.trim()) {
    page.drawText(safePdfText(`Buyer VAT No: ${billingProfile.vatNumber.trim()}`, 48), {
      x: colMidX,
      y: buyerY,
      size: 9,
      font: fontRegular,
      color: textDark,
    });
    buyerY -= 14;
  }

  if (billingProfile?.billingAddress?.trim()) {
    for (const addrLine of wrapLines(billingProfile.billingAddress, 42)) {
      page.drawText(addrLine, {
        x: colMidX,
        y: buyerY,
        size: 8.5,
        font: fontRegular,
        color: textMuted,
      });
      buyerY -= 12;
    }
  }

  if (billingProfile?.billingEmail?.trim()) {
    page.drawText(safePdfText(`Email: ${billingProfile.billingEmail.trim()}`, 48), {
      x: colMidX,
      y: buyerY,
      size: 8.5,
      font: fontRegular,
      color: textMuted,
    });
    buyerY -= 12;
  }

  page.drawText(safePdfText(`Workspace: ${workspaceName || transaction.tenantId}`, 48), {
    x: colMidX,
    y: buyerY,
    size: 8.5,
    font: fontRegular,
    color: textMuted,
  });
  buyerY -= 12;
  page.drawText(safePdfText(`Account Ref: ${transaction.tenantId}`, 48), {
    x: colMidX,
    y: buyerY,
    size: 8.5,
    font: fontRegular,
    color: textMuted,
  });

  // 4. Line Items Table
  cursorY = Math.min(supplierY, buyerY) - 34;

  // Table header background
  page.drawRectangle({
    x: marginX,
    y: cursorY - 22,
    width: contentWidth,
    height: 24,
    color: surfaceDark,
  });

  const colDescX = marginX + 10;
  const colQtyX = marginX + 245;
  const colExclX = marginX + 300;
  const colVatX = marginX + 382;
  const colTotalX = marginX + 445;

  const headerY = cursorY - 14;
  page.drawText('DESCRIPTION', { x: colDescX, y: headerY, size: 8, font: fontBold, color: whiteColor });
  page.drawText('QTY', { x: colQtyX, y: headerY, size: 8, font: fontBold, color: whiteColor });
  page.drawText('EXCL. VAT', { x: colExclX, y: headerY, size: 8, font: fontBold, color: whiteColor });
  page.drawText('VAT (15%)', { x: colVatX, y: headerY, size: 8, font: fontBold, color: whiteColor });
  page.drawText('TOTAL (ZAR)', { x: colTotalX, y: headerY, size: 8, font: fontBold, color: whiteColor });

  // Item row
  const rowY = cursorY - 46;
  page.drawRectangle({
    x: marginX,
    y: rowY - 10,
    width: contentWidth,
    height: 34,
    color: surfaceLight,
    borderColor: dividerColor,
    borderWidth: 0.5,
  });

  page.drawText(safePdfText(description, 40), {
    x: colDescX,
    y: rowY + 4,
    size: 9.5,
    font: fontBold,
    color: textDark,
  });
  page.drawText('1', {
    x: colQtyX + 4,
    y: rowY + 4,
    size: 9.5,
    font: fontRegular,
    color: textDark,
  });
  page.drawText(formatZarPdf(subtotalZar), {
    x: colExclX,
    y: rowY + 4,
    size: 9.5,
    font: fontRegular,
    color: textDark,
  });
  page.drawText(formatZarPdf(vatZar), {
    x: colVatX,
    y: rowY + 4,
    size: 9.5,
    font: fontRegular,
    color: textDark,
  });
  page.drawText(formatZarPdf(grossZar), {
    x: colTotalX,
    y: rowY + 4,
    size: 9.5,
    font: fontBold,
    color: textDark,
  });

  // 5. Totals Summary Box (Right-aligned)
  const summaryBoxWidth = 230;
  const summaryBoxX = width - marginX - summaryBoxWidth;
  let summaryY = rowY - 38;

  const drawSummaryRow = (label: string, value: string, bold = false, highlight = false) => {
    if (highlight) {
      page.drawRectangle({
        x: summaryBoxX,
        y: summaryY - 8,
        width: summaryBoxWidth,
        height: 26,
        color: surfaceDark,
      });
    }
    const font = bold ? fontBold : fontRegular;
    const textColor = highlight ? whiteColor : textDark;
    const size = highlight ? 10.5 : 9.5;
    page.drawText(label, {
      x: summaryBoxX + 10,
      y: summaryY,
      size,
      font,
      color: highlight ? whiteColor : textMuted,
    });
    const valWidth = font.widthOfTextAtSize(value, size);
    page.drawText(value, {
      x: summaryBoxX + summaryBoxWidth - 10 - valWidth,
      y: summaryY,
      size,
      font,
      color: textColor,
    });
    summaryY -= highlight ? 30 : 20;
  };

  drawSummaryRow('Subtotal (Excl. VAT)', formatZarPdf(subtotalZar));
  drawSummaryRow('South African VAT (15%)', formatZarPdf(vatZar));
  drawSummaryRow('Total Paid (ZAR)', formatZarPdf(grossZar), true, true);

  // 6. Payment Confirmation Note
  const noteY = summaryY - 24;
  page.drawLine({
    start: { x: marginX, y: noteY + 14 },
    end: { x: width - marginX, y: noteY + 14 },
    thickness: 0.75,
    color: dividerColor,
  });
  page.drawText('TAX & PAYMENT NOTES', {
    x: marginX,
    y: noteY - 2,
    size: 8.5,
    font: fontBold,
    color: textDark,
  });
  page.drawText(
    'All amounts are denominated in South African Rand (ZAR) and include 15% Value-Added Tax (VAT).',
    {
      x: marginX,
      y: noteY - 16,
      size: 8.5,
      font: fontRegular,
      color: textMuted,
    }
  );
  page.drawText(
    `Payment settled via ${(transaction.gatewayId || 'PayFast').toUpperCase()} (Reference: ${safePdfText(transaction.gatewayPaymentId, 48)}).`,
    {
      x: marginX,
      y: noteY - 29,
      size: 8.5,
      font: fontRegular,
      color: textMuted,
    }
  );

  // 7. Footer
  const footerY = 36;
  page.drawLine({
    start: { x: marginX, y: footerY + 16 },
    end: { x: width - marginX, y: footerY + 16 },
    thickness: 0.5,
    color: dividerColor,
  });
  page.drawText(
    safePdfText(`${supplier.legalName} | VAT: ${supplier.vatNumber} | ${supplier.email}`, 95),
    {
      x: marginX,
      y: footerY + 4,
      size: 7.5,
      font: fontRegular,
      color: textMuted,
    }
  );
  const pageStamp = `Page 1 of 1 | Generated ${formatDatePdf((input.generatedAt ?? new Date()).toISOString())}`;
  const stampWidth = fontRegular.widthOfTextAtSize(pageStamp, 7.5);
  page.drawText(pageStamp, {
    x: width - marginX - stampWidth,
    y: footerY + 4,
    size: 7.5,
    font: fontRegular,
    color: textMuted,
  });

  return pdfDoc.save();
}
