/**
 * ============================================================
 * FILE: src/server/services/dueDiligence/documentExtractionService.ts
 * PURPOSE:
 *   Validates uploaded legal documents (PDF and image files for title
 *   deeds, Surveyor-General diagrams, and CoCT zoning certificates) and
 *   runs structured Gemini multimodal extraction with strict JSON schema
 *   enforcement, POPIA redaction, and graceful GEMINI_API_KEY fallback.
 *
 * RESPONSIBILITIES:
 *   - Enforce file size limit (10 MB per document) and portfolio file count cap (10).
 *   - Validate declared MIME types and binary magic bytes (PDF, PNG, JPEG, WebP).
 *   - Invoke @google/genai with a strict responseSchema for structured legal facts.
 *   - Mark unreadable/missing fields as null with explicit unverifiedReasons instead of guessing.
 *   - Apply redactExtractedDocumentFields before returning extracted output.
 *   - Return a structured fallback response when GEMINI_API_KEY is absent.
 *
 * ARCHITECTURE ROLE:
 *   Server-only extraction engine consumed by dueDiligenceRoutes.ts.
 *   Never logs raw document bytes or extracted PII values.
 * ============================================================
 */

import type {
  DueDiligenceDocumentType,
  ExtractedDocumentFields,
  ExtractedFieldConfidence,
  FieldConfidence,
} from '../../../types/dueDiligence.ts';
import { redactExtractedDocumentFields } from './piiRedactor.ts';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB per document
export const MAX_PORTFOLIO_DOCUMENTS = 10;

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export class DocumentValidationError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(message: string, code = 'INVALID_DOCUMENT', statusCode = 400) {
    super(message);
    this.name = 'DocumentValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function hasPdfMagicBytes(buf: Buffer): boolean {
  // %PDF-
  return (
    buf.length >= 5 &&
    buf[0] === 0x25 &&
    buf[1] === 0x50 &&
    buf[2] === 0x44 &&
    buf[3] === 0x46 &&
    buf[4] === 0x2d
  );
}

function hasPngMagicBytes(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function hasJpegMagicBytes(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function hasWebpMagicBytes(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/**
 * Validates file size, allowed MIME type, and matching binary magic bytes.
 * Throws DocumentValidationError (HTTP 400 / 413) on violation.
 */
export function validateUploadedDocument(
  buffer: Buffer,
  mimeType: string,
  fileName: string,
  maxBytes = MAX_DOCUMENT_BYTES
): void {
  const normalizedMime = (mimeType || '').trim().toLowerCase();
  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(normalizedMime)) {
    throw new DocumentValidationError(
      `Unsupported document format for "${fileName || 'upload'}". Accepted formats: PDF, PNG, JPEG, and WebP.`,
      'UNSUPPORTED_MIME_TYPE',
      400
    );
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new DocumentValidationError(
      `Uploaded document "${fileName || 'upload'}" is empty.`,
      'EMPTY_DOCUMENT',
      400
    );
  }

  if (buffer.length > maxBytes) {
    throw new DocumentValidationError(
      `Uploaded document "${fileName || 'upload'}" exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB per-file limit.`,
      'FILE_TOO_LARGE',
      413
    );
  }

  const magicValid =
    (normalizedMime === 'application/pdf' && hasPdfMagicBytes(buffer)) ||
    (normalizedMime === 'image/png' && hasPngMagicBytes(buffer)) ||
    (normalizedMime === 'image/jpeg' && hasJpegMagicBytes(buffer)) ||
    (normalizedMime === 'image/webp' && hasWebpMagicBytes(buffer));

  if (!magicValid) {
    throw new DocumentValidationError(
      `File signature mismatch for "${fileName || 'upload'}": binary header does not match declared type ${normalizedMime}.`,
      'INVALID_MAGIC_BYTES',
      400
    );
  }
}

const VALID_DOC_TYPES = new Set<DueDiligenceDocumentType>([
  'title_deed',
  'sg_diagram',
  'zoning_certificate',
  'unknown',
]);

const VALID_CONFIDENCE = new Set<FieldConfidence>([
  'high',
  'medium',
  'low',
  'unreadable',
]);

function normalizeConfidence(val: unknown): FieldConfidence {
  if (typeof val === 'string' && VALID_CONFIDENCE.has(val as FieldConfidence)) {
    return val as FieldConfidence;
  }
  return 'unreadable';
}

function normalizeDocType(val: unknown): DueDiligenceDocumentType {
  if (typeof val === 'string' && VALID_DOC_TYPES.has(val as DueDiligenceDocumentType)) {
    return val as DueDiligenceDocumentType;
  }
  return 'unknown';
}

function normalizeOptionalString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : null;
}

function normalizeOptionalNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Number(val.toFixed(2));
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^0-9.]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Number(parsed.toFixed(2));
    }
  }
  return null;
}

function normalizeStringArray(val: unknown, maxItems = 25): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed.length > 0) {
        out.push(trimmed.slice(0, 500));
      }
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

export function buildUnverifiedFallbackFields(reason: string): ExtractedDocumentFields {
  const confidence: ExtractedFieldConfidence = {
    documentType: 'unreadable',
    erfNumber: 'unreadable',
    suburb: 'unreadable',
    registeredExtentSqm: 'unreadable',
    zoningCode: 'unreadable',
    servitudeClauses: 'unreadable',
    restrictiveConditions: 'unreadable',
  };

  return {
    documentType: 'unknown',
    erfNumber: null,
    suburb: null,
    registeredExtentSqm: null,
    zoningCode: null,
    servitudeClauses: [],
    restrictiveConditions: [],
    confidence,
    unverifiedReasons: {
      erfNumber: reason,
      registeredExtentSqm: reason,
      zoningCode: reason,
      servitudes: reason,
    },
    piiRedacted: true,
    redactionSummary: {
      ownerNamesRedacted: 0,
      saIdNumbersRedacted: 0,
      bondAmountsRedacted: 0,
    },
  };
}

export function normalizeExtractedPayload(raw: Record<string, unknown>): ExtractedDocumentFields {
  const confObj =
    raw.confidence && typeof raw.confidence === 'object' && !Array.isArray(raw.confidence)
      ? (raw.confidence as Record<string, unknown>)
      : {};

  const reasonsObj =
    raw.unverifiedReasons &&
    typeof raw.unverifiedReasons === 'object' &&
    !Array.isArray(raw.unverifiedReasons)
      ? (raw.unverifiedReasons as Record<string, unknown>)
      : {};

  const unverifiedReasons: Record<string, string> = {};
  for (const [k, v] of Object.entries(reasonsObj)) {
    if (typeof v === 'string' && v.trim().length > 0) {
      unverifiedReasons[k] = v.trim().slice(0, 300);
    }
  }

  const erfNumber = normalizeOptionalString(raw.erfNumber);
  const suburb = normalizeOptionalString(raw.suburb);
  const registeredExtentSqm = normalizeOptionalNumber(raw.registeredExtentSqm);
  const zoningCode = normalizeOptionalString(raw.zoningCode);
  const servitudeClauses = normalizeStringArray(raw.servitudeClauses);
  const restrictiveConditions = normalizeStringArray(raw.restrictiveConditions);

  const confidence: ExtractedFieldConfidence = {
    documentType: normalizeConfidence(confObj.documentType),
    erfNumber: erfNumber ? normalizeConfidence(confObj.erfNumber) : 'unreadable',
    suburb: suburb ? normalizeConfidence(confObj.suburb) : 'unreadable',
    registeredExtentSqm:
      registeredExtentSqm !== null ? normalizeConfidence(confObj.registeredExtentSqm) : 'unreadable',
    zoningCode: zoningCode ? normalizeConfidence(confObj.zoningCode) : 'unreadable',
    servitudeClauses: normalizeConfidence(confObj.servitudeClauses),
    restrictiveConditions: normalizeConfidence(confObj.restrictiveConditions),
  };

  if (!erfNumber && !unverifiedReasons.erfNumber) {
    unverifiedReasons.erfNumber = 'Erf number was unreadable or absent in the uploaded document.';
  }
  if (registeredExtentSqm === null && !unverifiedReasons.registeredExtentSqm) {
    unverifiedReasons.registeredExtentSqm =
      'Registered extent in square meters was unreadable or absent in the uploaded document.';
  }
  if (!zoningCode && !unverifiedReasons.zoningCode) {
    unverifiedReasons.zoningCode = 'Zoning code was unreadable or absent in the uploaded document.';
  }

  return redactExtractedDocumentFields({
    documentType: normalizeDocType(raw.documentType),
    erfNumber,
    suburb,
    registeredExtentSqm,
    zoningCode,
    servitudeClauses,
    restrictiveConditions,
    confidence,
    unverifiedReasons,
    piiRedacted: true,
    redactionSummary: {
      ownerNamesRedacted: 0,
      saIdNumbersRedacted: 0,
      bondAmountsRedacted: 0,
    },
  });
}

const EXTRACTION_SYSTEM_PROMPT = `You are a South African cadastral and property legal document extraction engine for Cape Town.
Extract ONLY structured cadastral and statutory facts from the uploaded title deed, Surveyor-General diagram, or City of Cape Town zoning certificate.

CRITICAL POPIA PRIVACY RULES:
- NEVER include natural-person owner names, buyer/seller names, South African ID numbers, passport numbers, contact details, or mortgage bond amounts in any output field.
- If a servitude or restrictive condition mentions a natural person, replace the name with "[REDACTED_OWNER]".

ACCURACY RULES:
- NEVER guess or fabricate values. If a field is blurry, illegible, handwritten, or absent, return null (or [] for arrays), set its confidence to "unreadable", and provide an explicit reason in unverifiedReasons.
- Convert hectares or square metres to numeric square meters (registeredExtentSqm) only when explicitly stated; 1 ha = 10000 m².
- Return strict JSON matching the provided schema.`;

const EXTRACTION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    documentType: {
      type: 'string',
      enum: ['title_deed', 'sg_diagram', 'zoning_certificate', 'unknown'],
    },
    erfNumber: { type: 'string', nullable: true },
    suburb: { type: 'string', nullable: true },
    registeredExtentSqm: { type: 'number', nullable: true },
    zoningCode: { type: 'string', nullable: true },
    servitudeClauses: {
      type: 'array',
      items: { type: 'string' },
    },
    restrictiveConditions: {
      type: 'array',
      items: { type: 'string' },
    },
    confidence: {
      type: 'object',
      properties: {
        documentType: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
        erfNumber: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
        suburb: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
        registeredExtentSqm: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
        zoningCode: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
        servitudeClauses: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
        restrictiveConditions: { type: 'string', enum: ['high', 'medium', 'low', 'unreadable'] },
      },
      required: [
        'documentType',
        'erfNumber',
        'suburb',
        'registeredExtentSqm',
        'zoningCode',
        'servitudeClauses',
        'restrictiveConditions',
      ],
    },
    unverifiedReasons: {
      type: 'object',
      additionalProperties: { type: 'string' },
    },
  },
  required: [
    'documentType',
    'erfNumber',
    'suburb',
    'registeredExtentSqm',
    'zoningCode',
    'servitudeClauses',
    'restrictiveConditions',
    'confidence',
    'unverifiedReasons',
  ],
};

export interface ExtractionServiceInput {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  documentHint?: DueDiligenceDocumentType;
}

export interface ExtractionServiceResult {
  fallback: boolean;
  warning?: string;
  extracted: ExtractedDocumentFields;
}

export interface ExtractionServiceDeps {
  apiKey?: string | null;
  model?: string;
  extractWithModel?: (input: ExtractionServiceInput) => Promise<Record<string, unknown>>;
}

/**
 * Validates and extracts structured legal fields from a single uploaded PDF or image.
 * Returns a structured fallback response when GEMINI_API_KEY is absent.
 */
export async function extractLegalDocument(
  input: ExtractionServiceInput,
  deps: ExtractionServiceDeps = {}
): Promise<ExtractionServiceResult> {
  validateUploadedDocument(input.buffer, input.mimeType, input.fileName);

  if (deps.extractWithModel) {
    const raw = await deps.extractWithModel(input);
    return {
      fallback: false,
      extracted: normalizeExtractedPayload(raw),
    };
  }

  const apiKey = deps.apiKey !== undefined ? deps.apiKey : process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const warning =
      'Automated document extraction service is not configured on this server. File metadata was preserved; manual verification is required.';
    return {
      fallback: true,
      warning,
      extracted: buildUnverifiedFallbackFields(warning),
    };
  }

  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const base64Data = input.buffer.toString('base64');
  const hintLine = input.documentHint
    ? `Expected document category hint: ${input.documentHint}.`
    : 'Determine whether this is a title_deed, sg_diagram, zoning_certificate, or unknown.';

  const response = await ai.models.generateContent({
    model: deps.model || 'gemini-2.5-flash',
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: input.mimeType,
              data: base64Data,
            },
          },
          {
            text: `${hintLine} Extract structured legal fields as strict JSON. Redact any natural-person owner names, SA ID numbers, or bond amounts.`,
          },
        ],
      },
    ],
    config: {
      systemInstruction: EXTRACTION_SYSTEM_PROMPT,
      responseMimeType: 'application/json',
      responseSchema: EXTRACTION_RESPONSE_SCHEMA as any,
    },
  });

  const rawText = typeof response.text === 'string' ? response.text.trim() : '';
  if (!rawText) {
    const reason = 'Document scan returned no readable structured fields.';
    return {
      fallback: false,
      warning: reason,
      extracted: buildUnverifiedFallbackFields(reason),
    };
  }

  let parsed: Record<string, unknown>;
  try {
    const json = JSON.parse(rawText);
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new Error('Non-object extraction payload');
    }
    parsed = json as Record<string, unknown>;
  } catch {
    const reason = 'Document scan produced malformed structured output; fields marked unverified.';
    return {
      fallback: false,
      warning: reason,
      extracted: buildUnverifiedFallbackFields(reason),
    };
  }

  return {
    fallback: false,
    extracted: normalizeExtractedPayload(parsed),
  };
}
