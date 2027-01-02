/**
 * ============================================================
 * FILE: src/services/billing/TaxInvoicePdfService.ts
 * PURPOSE:
 *   Server-side SARS VAT Act Section 20 compliant A4 PDF tax invoice
 *   generator for CapeWise workspace subscriptions and self-serve
 *   commercial parcel dossiers.
 *
 * RESPONSIBILITIES:
 *   - Resolve CapeWise supplier legal entity, company registration number,
 *     VAT registration number, and physical address from server env vars
 *   - Fail closed with SupplierTaxConfigError when supplier VAT registration
 *     is unconfigured (never fabricate VAT registration details)
 *   - Render A4 PDF tax invoices exclusively through PdfDocumentEngine with
 *     TAX INVOICE heading, sequential invoice number, issue date, supplier &
 *     customer details, line items, 15% VAT breakdown, and ZAR gross total
 *   - Normalize TransactionLedger records and commercial order records into
 *     structured TaxInvoiceDocumentInput payloads
 *
 * ARCHITECTURE ROLE:
 *   Server-only billing PDF service consumed by src/server/routes/taxInvoiceRoutes.ts.
 *   Uses dynamic `await import('pdf-lib')` so client lazy-chunk boundaries stay intact.
 *
 * KEY ELEMENTS:
 *   - SupplierTaxProfile, CustomerTaxProfile, TaxInvoiceDocumentInput
 *   - SupplierTaxConfigError, resolveSupplierTaxProfile
 *   - TaxInvoicePdfService, generateTaxInvoicePdf
 *   - buildSubscriptionTaxInvoiceInput, buildCommercialOrderTaxInvoiceInput
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamic import at runtime)
 *   - ../pdf/pdfDocumentEngine.ts (PdfDocumentEngine, PdfDrawRecord)
 *   - ./planCatalog.ts (PLAN_CATALOG, calculateVatBreakdownZar)
 *   - ./types.ts (PaymentTransactionRecord)
 *
 * DATA FLOW:
 *   Input: TaxInvoiceDocumentInput + server environment configuration
 *   Output: Uint8Array PDF bytes + PdfDrawRecord layout telemetry
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for server-side SARS PDF tax invoices and billing profiles.
 * ============================================================
 */

import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
} from '../pdf/pdfDocumentEngine.ts';
import { PLAN_CATALOG, calculateVatBreakdownZar } from './planCatalog.ts';
import type { PaymentTransactionRecord } from './types.ts';

export const SUPPLIER_VAT_NOT_CONFIGURED_CODE = 'SUPPLIER_VAT_NOT_CONFIGURED';
export const TRANSACTION_NOT_PAID_CODE = 'TRANSACTION_NOT_PAID';

const SETTLED_TRANSACTION_STATUSES = new Set(['succeeded', 'complete', 'paid']);

/**
 * Returns true only for settled payment statuses eligible for a SARS Section 20
 * tax invoice (`succeeded`, `complete`, `paid`, case-insensitive).
 */
export function isSettledTransactionStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false;
  return SETTLED_TRANSACTION_STATUSES.has(status.trim().toLowerCase());
}

export class UnsettledTransactionError extends Error {
  public readonly code = TRANSACTION_NOT_PAID_CODE;
  public readonly statusCode = 409;

  constructor(
    message = 'Tax invoice is only available for completed paid transactions'
  ) {
    super(message);
    this.name = 'UnsettledTransactionError';
  }
}

export interface SupplierTaxProfile {
  legalName: string;
  companyRegistrationNumber?: string;
  vatNumber: string;
  physicalAddress: string;
  billingEmail?: string;
}

export interface CustomerTaxProfile {
  legalName?: string;
  workspaceName?: string;
  vatNumber?: string;
  billingAddress?: string;
  email?: string;
  tenantId?: string;
}

export interface TaxInvoiceLineItem {
  description: string;
  quantity: number;
  unitPriceExclZar: number;
  vatZar: number;
  totalInclZar: number;
}

export interface TaxInvoiceDocumentInput {
  invoiceNumber: string;
  issueDateIso: string;
  status: string;
  paymentReference: string;
  paymentGateway: string;
  currency?: string;
  supplier: SupplierTaxProfile;
  customer: CustomerTaxProfile;
  lineItems: TaxInvoiceLineItem[];
  subtotalZar: number;
  vatZar: number;
  totalZar: number;
  notes?: string;
}

export interface GeneratedTaxInvoicePdf {
  pdfBytes: Uint8Array;
  drawRecords: readonly PdfDrawRecord[];
  filename: string;
}

export class SupplierTaxConfigError extends Error {
  public readonly code = SUPPLIER_VAT_NOT_CONFIGURED_CODE;
  public readonly statusCode = 503;

  constructor(
    message = 'Tax invoice generation is unavailable because supplier VAT registration details are not configured on this server.'
  ) {
    super(message);
    this.name = 'SupplierTaxConfigError';
  }
}

export function sanitizeInvoiceFilename(invoiceNumber: string): string {
  const cleaned = String(invoiceNumber || 'tax-invoice')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const base = cleaned || 'tax-invoice';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

export function formatInvoiceZar(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `R ${safe.toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatInvoiceDate(iso?: string | null): string {
  if (!iso) return 'N/A';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return String(iso);
  }
  return parsed.toISOString().slice(0, 10);
}

/**
 * Resolves CapeWise supplier identity and VAT registration from server environment
 * variables. Throws SupplierTaxConfigError when CAPEWISE_VAT_NUMBER is missing.
 */
export function resolveSupplierTaxProfile(
  env: Record<string, string | undefined> = process.env
): SupplierTaxProfile {
  const vatNumber = String(env.CAPEWISE_VAT_NUMBER || '').trim();
  if (!vatNumber) {
    throw new SupplierTaxConfigError(
      'Tax invoice PDF generation is unavailable because CapeWise supplier VAT registration (CAPEWISE_VAT_NUMBER) is not configured on this server.'
    );
  }

  const legalName =
    String(env.CAPEWISE_LEGAL_NAME || '').trim() ||
    'CapeWise Urban Property Intelligence (Pty) Ltd';
  const companyRegistrationNumber =
    String(env.CAPEWISE_COMPANY_REG_NUMBER || '').trim() || undefined;
  const physicalAddress =
    String(env.CAPEWISE_PHYSICAL_ADDRESS || '').trim() ||
    'Cape Town, Western Cape, South Africa';
  const billingEmail =
    String(env.CAPEWISE_BILLING_EMAIL || '').trim() || undefined;

  return {
    legalName,
    companyRegistrationNumber,
    vatNumber,
    physicalAddress,
    billingEmail,
  };
}

export function buildSubscriptionTaxInvoiceInput(params: {
  transaction: PaymentTransactionRecord;
  supplier: SupplierTaxProfile;
  tenant?: {
    id?: string;
    name?: string;
    billingLegalName?: string;
    billingVatNumber?: string;
    billingAddress?: string;
    contactEmail?: string;
  } | null;
}): TaxInvoiceDocumentInput {
  const { transaction, supplier, tenant } = params;
  if (!isSettledTransactionStatus(transaction.status)) {
    throw new UnsettledTransactionError();
  }
  const vat = calculateVatBreakdownZar(transaction.amountZar);
  const subtotalZar =
    typeof transaction.subtotalZar === 'number' && Number.isFinite(transaction.subtotalZar)
      ? Math.round(transaction.subtotalZar * 100) / 100
      : vat.subtotalZar;
  const vatZar =
    typeof transaction.vatZar === 'number' && Number.isFinite(transaction.vatZar)
      ? Math.round(transaction.vatZar * 100) / 100
      : vat.vatZar;
  const totalZar = vat.grossZar;

  const invoiceNumber =
    transaction.invoiceNumber || `CW-${transaction.id.slice(-8).toUpperCase()}`;
  const description =
    transaction.description ||
    (transaction.planId
      ? `CapeWise ${PLAN_CATALOG[transaction.planId]?.name || transaction.planId} Plan Subscription`
      : 'CapeWise Subscription Payment');

  return {
    invoiceNumber,
    issueDateIso: transaction.createdAt || new Date().toISOString(),
    status: String(transaction.status).trim().toUpperCase(),
    paymentReference: transaction.gatewayPaymentId || transaction.id,
    paymentGateway: String(transaction.gatewayId || 'payfast').toUpperCase(),
    currency: transaction.currency || 'ZAR',
    supplier,
    customer: {
      legalName: tenant?.billingLegalName?.trim() || undefined,
      workspaceName: tenant?.name?.trim() || undefined,
      vatNumber: tenant?.billingVatNumber?.trim() || undefined,
      billingAddress: tenant?.billingAddress?.trim() || undefined,
      email: tenant?.contactEmail?.trim() || undefined,
      tenantId: transaction.tenantId,
    },
    lineItems: [
      {
        description,
        quantity: 1,
        unitPriceExclZar: subtotalZar,
        vatZar,
        totalInclZar: totalZar,
      },
    ],
    subtotalZar,
    vatZar,
    totalZar,
    notes:
      'Issued in accordance with Section 20 of the South African Value-Added Tax Act (No. 89 of 1991). All amounts are stated in South African Rand (ZAR) inclusive of 15% VAT.',
  };
}

export function buildCommercialOrderTaxInvoiceInput(params: {
  order: {
    reference: string;
    orderId?: string;
    pspReference?: string;
    sealId?: string;
    shortCode?: string;
    amountZar: number;
    status?: string;
    buyerEmail?: string;
    buyerName?: string;
    erfNumber?: string;
    suburb?: string;
    profile?: string;
    paidAt?: string;
    createdAt?: string;
    invoiceNumber?: string;
    gatewayId?: string;
  };
  supplier: SupplierTaxProfile;
}): TaxInvoiceDocumentInput {
  const { order, supplier } = params;
  const vat = calculateVatBreakdownZar(order.amountZar);
  const profileLabel =
    order.profile === 'TIER_2_FEASIBILITY'
      ? 'CapeWise Feasibility Dossier (Tier 2)'
      : 'CapeWise Factual Snapshot Dossier (Tier 1)';
  const parcelContext = [
    order.erfNumber ? `Erf ${order.erfNumber}` : '',
    order.suburb || '',
  ]
    .filter(Boolean)
    .join(', ');
  const description = parcelContext
    ? `${profileLabel} — ${parcelContext}`
    : profileLabel;

  const invoiceSeed =
    order.shortCode ||
    order.orderId ||
    order.pspReference ||
    order.reference.slice(-8);
  const invoiceNumber =
    order.invoiceNumber ||
    `CW-INV-${String(invoiceSeed).replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;

  return {
    invoiceNumber,
    issueDateIso: order.paidAt || order.createdAt || new Date().toISOString(),
    status: String(order.status || 'PAID').toUpperCase(),
    paymentReference: order.pspReference || order.orderId || order.reference,
    paymentGateway: String(order.gatewayId || 'PAYFAST').toUpperCase(),
    currency: 'ZAR',
    supplier,
    customer: {
      legalName: order.buyerName?.trim() || undefined,
      email: order.buyerEmail?.trim() || undefined,
    },
    lineItems: [
      {
        description,
        quantity: 1,
        unitPriceExclZar: vat.subtotalZar,
        vatZar: vat.vatZar,
        totalInclZar: vat.grossZar,
      },
    ],
    subtotalZar: vat.subtotalZar,
    vatZar: vat.vatZar,
    totalZar: vat.grossZar,
    notes: order.shortCode
      ? `Cryptographically sealed dossier reference: ${order.shortCode}. Issued in accordance with Section 20 of the South African Value-Added Tax Act (No. 89 of 1991).`
      : 'Issued in accordance with Section 20 of the South African Value-Added Tax Act (No. 89 of 1991). All amounts are stated in South African Rand (ZAR) inclusive of 15% VAT.',
  };
}

/**
 * Pure server-side A4 PDF tax invoice renderer using PdfDocumentEngine.
 */
export async function generateTaxInvoicePdf(
  input: TaxInvoiceDocumentInput
): Promise<GeneratedTaxInvoicePdf> {
  if (!input.supplier?.vatNumber?.trim()) {
    throw new SupplierTaxConfigError();
  }
  if (!isSettledTransactionStatus(input.status)) {
    throw new UnsettledTransactionError();
  }

  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Tax Invoice ${input.invoiceNumber}`);
  pdfDoc.setAuthor(input.supplier.legalName);
  pdfDoc.setSubject('SARS Section 20 Tax Invoice');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Palette with WCAG AA contrast on dark header and light panels
  const headerBg = rgb(0.08, 0.14, 0.25);
  const accentStrip = rgb(0.15, 0.45, 0.78);
  const onDarkPrimary = rgb(0.98, 0.99, 1);
  const onDarkMuted = rgb(0.82, 0.87, 0.93);
  const inkPrimary = rgb(0.09, 0.12, 0.18);
  const inkSecondary = rgb(0.32, 0.37, 0.45);
  const panelBg = rgb(0.96, 0.97, 0.99);
  const tableHeaderBg = rgb(0.13, 0.2, 0.32);
  const tableAltRowBg = rgb(0.98, 0.99, 1);
  const summaryBg = rgb(0.93, 0.96, 0.99);
  const borderColor = rgb(0.82, 0.86, 0.91);
  const white = rgb(1, 1, 1);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
    marginX: 36,
    reservedFooterHeight: 58,
    continuationTopMargin: 44,
  });

  const issueDateLabel = formatInvoiceDate(input.issueDateIso);

  // 1. Header bar with prominent TAX INVOICE heading
  engine.drawHeaderBar({
    backgroundColor: headerBg,
    titleColor: onDarkPrimary,
    subtitleColor: onDarkMuted,
    accentStripColor: accentStrip,
    accentStripHeight: 3,
    title: 'TAX INVOICE',
    subtitle: `${input.supplier.legalName}\nSouth African VAT Act Section 20 Tax Invoice`,
    titleSize: 18,
    subtitleSize: 8.5,
    subtitleMaxLines: 2,
    minHeight: 74,
    bottomGap: 16,
    metaLines: [
      { text: `INVOICE NO: ${input.invoiceNumber}`, bold: true, size: 8.5 },
      { text: `ISSUE DATE: ${issueDateLabel}`, bold: false, size: 8 },
      { text: `STATUS: ${input.status}`, bold: true, size: 8 },
    ],
  });

  // 2. Supplier & Customer two-column panel
  const supplierItems = [
    { label: 'SUPPLIER', value: input.supplier.legalName, valueBold: true },
    ...(input.supplier.companyRegistrationNumber
      ? [{ label: 'COMPANY REG NO', value: input.supplier.companyRegistrationNumber }]
      : []),
    { label: 'VAT REGISTRATION NO', value: input.supplier.vatNumber, valueBold: true },
    { label: 'PHYSICAL ADDRESS', value: input.supplier.physicalAddress },
    ...(input.supplier.billingEmail
      ? [{ label: 'BILLING CONTACT', value: input.supplier.billingEmail }]
      : []),
  ];

  const customerName =
    input.customer.legalName ||
    input.customer.workspaceName ||
    input.customer.email ||
    'Cash / Self-Serve Customer';

  const customerItems = [
    { label: 'BILL TO', value: customerName, valueBold: true },
    ...(input.customer.workspaceName &&
    input.customer.legalName &&
    input.customer.workspaceName !== input.customer.legalName
      ? [{ label: 'WORKSPACE', value: input.customer.workspaceName }]
      : []),
    ...(input.customer.vatNumber
      ? [{ label: 'CUSTOMER VAT NO', value: input.customer.vatNumber, valueBold: true }]
      : []),
    ...(input.customer.billingAddress
      ? [{ label: 'BILLING ADDRESS', value: input.customer.billingAddress }]
      : []),
    ...(input.customer.email
      ? [{ label: 'EMAIL', value: input.customer.email }]
      : []),
    ...(input.customer.tenantId
      ? [{ label: 'ACCOUNT ID', value: input.customer.tenantId }]
      : []),
  ];

  engine.drawKeyValuePanel({
    title: 'SUPPLIER & CUSTOMER DETAILS',
    titleColor: inkPrimary,
    titleSize: 9,
    backgroundColor: panelBg,
    borderColor,
    defaultLabelColor: inkSecondary,
    defaultValueColor: inkPrimary,
    leftItems: supplierItems,
    rightItems: customerItems,
    leftColumnRatio: 0.48,
    paddingX: 12,
    paddingY: 10,
    bottomGap: 16,
  });

  // 3. Line items table (content width = 595.28 - 72 = 523.28)
  engine.drawSectionHeading({
    text: 'TAXABLE SUPPLY & LINE ITEMS',
    color: inkPrimary,
    dividerColor: borderColor,
    size: 10,
    keepWithNextHeight: 90,
    bottomGap: 8,
  });

  engine.drawWrappedTable({
    columns: [
      { header: 'Description', width: 223.28, align: 'left' },
      { header: 'Qty', width: 40, align: 'right' },
      { header: 'Excl. VAT', width: 88, align: 'right' },
      { header: 'VAT (15%)', width: 82, align: 'right' },
      { header: 'Total (ZAR)', width: 90, align: 'right' },
    ],
    rows: [
      ...input.lineItems.map((item) => ({
        cells: [
          { text: item.description, bold: false },
          { text: String(item.quantity), bold: false },
          { text: formatInvoiceZar(item.unitPriceExclZar), bold: false },
          { text: formatInvoiceZar(item.vatZar), bold: false },
          { text: formatInvoiceZar(item.totalInclZar), bold: true },
        ],
      })),
      {
        isSummaryRow: true,
        highlightBg: summaryBg,
        cells: [
          { text: 'TOTAL (ZAR INCLUSIVE OF 15% VAT)', bold: true },
          { text: '', bold: false },
          { text: formatInvoiceZar(input.subtotalZar), bold: true },
          { text: formatInvoiceZar(input.vatZar), bold: true },
          { text: formatInvoiceZar(input.totalZar), bold: true },
        ],
      },
    ],
    headerBg: tableHeaderBg,
    headerTextColor: onDarkPrimary,
    borderColor,
    summaryBorderColor: accentStrip,
    rowBg: white,
    altRowBg: tableAltRowBg,
    summaryBg,
    textColor: inkPrimary,
    mutedColor: inkSecondary,
    fontSize: 8.5,
    headerFontSize: 8,
    cellPaddingX: 7,
    cellPaddingY: 7,
    lineHeight: 11,
    headerHeight: 24,
    uppercaseHeaders: true,
    bottomGap: 16,
  });

  // 4. VAT & Payment Summary panel
  engine.drawKeyValuePanel({
    title: 'VAT SUMMARY & PAYMENT REFERENCE',
    titleColor: inkPrimary,
    titleSize: 9,
    backgroundColor: panelBg,
    borderColor,
    defaultLabelColor: inkSecondary,
    defaultValueColor: inkPrimary,
    leftItems: [
      { label: 'PAYMENT REFERENCE', value: input.paymentReference },
      { label: 'PAYMENT GATEWAY', value: input.paymentGateway },
      { label: 'CURRENCY', value: input.currency || 'ZAR (South African Rand)' },
      { label: 'PAYMENT STATUS', value: input.status, valueBold: true },
    ],
    rightItems: [
      { label: 'SUBTOTAL (EXCL. VAT)', value: formatInvoiceZar(input.subtotalZar) },
      { label: 'VALUE-ADDED TAX (15%)', value: formatInvoiceZar(input.vatZar) },
      {
        label: 'TOTAL AMOUNT PAID (ZAR)',
        value: formatInvoiceZar(input.totalZar),
        valueBold: true,
        size: 10,
      },
    ],
    leftColumnRatio: 0.52,
    paddingX: 12,
    paddingY: 10,
    bottomGap: 14,
  });

  // 5. Compliance note
  if (input.notes) {
    engine.drawParagraphs({
      text: input.notes,
      color: inkSecondary,
      size: 8,
      lineHeight: 11.5,
      bottomGap: 8,
    });
  }

  // 6. Footer with Page X of Y
  engine.finalizeFooters({
    dividerColor: borderColor,
    noticeText: `${input.supplier.legalName} | VAT Reg No: ${input.supplier.vatNumber}`,
    noticeColor: inkSecondary,
    verificationText: `Tax Invoice ${input.invoiceNumber} | Issued ${issueDateLabel}`,
    verificationColor: inkSecondary,
    pageNumberColor: inkPrimary,
    noticeSize: 7.5,
    verificationSize: 7.5,
  });

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    drawRecords: engine.getDrawRecords(),
    filename: sanitizeInvoiceFilename(input.invoiceNumber),
  };
}

export class TaxInvoicePdfService {
  private readonly env: Record<string, string | undefined>;

  constructor(options?: { env?: Record<string, string | undefined> }) {
    this.env = options?.env ?? process.env;
  }

  public resolveSupplierProfile(): SupplierTaxProfile {
    return resolveSupplierTaxProfile(this.env);
  }

  public async generateForSubscription(params: {
    transaction: PaymentTransactionRecord;
    tenant?: {
      id?: string;
      name?: string;
      billingLegalName?: string;
      billingVatNumber?: string;
      billingAddress?: string;
      contactEmail?: string;
    } | null;
  }): Promise<GeneratedTaxInvoicePdf> {
    if (!isSettledTransactionStatus(params.transaction?.status)) {
      throw new UnsettledTransactionError();
    }
    const supplier = this.resolveSupplierProfile();
    const input = buildSubscriptionTaxInvoiceInput({
      transaction: params.transaction,
      supplier,
      tenant: params.tenant,
    });
    return generateTaxInvoicePdf(input);
  }

  public async generateForCommercialOrder(order: {
    reference: string;
    orderId?: string;
    pspReference?: string;
    sealId?: string;
    shortCode?: string;
    amountZar: number;
    status?: string;
    buyerEmail?: string;
    buyerName?: string;
    erfNumber?: string;
    suburb?: string;
    profile?: string;
    paidAt?: string;
    createdAt?: string;
    invoiceNumber?: string;
    gatewayId?: string;
  }): Promise<GeneratedTaxInvoicePdf> {
    const supplier = this.resolveSupplierProfile();
    const input = buildCommercialOrderTaxInvoiceInput({
      order,
      supplier,
    });
    return generateTaxInvoicePdf(input);
  }
}
