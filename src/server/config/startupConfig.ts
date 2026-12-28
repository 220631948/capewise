/**
 * ============================================================
 * FILE: src/server/config/startupConfig.ts
 * PURPOSE:
 *   Centralized Zod-backed startup environment validation and fail-closed
 *   bootstrap configuration for the CapeWise Express server (`server.ts`).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate startup environment variables once before route
 *     mounting or port binding
 *   - Enforce production presence and format rules for
 *     FIREBASE_SERVICE_ACCOUNT_KEY, AUDIT_IP_SALT, MAPS_MEDIA_SIGNING_SECRET,
 *     and GCP/Firebase project ID resolution
 *   - Reject malformed FIREBASE_SERVICE_ACCOUNT_KEY payloads in all environments
 *   - Aggregate all validation failures into a single structured error naming
 *     each failing variable without ever logging secret values or key prefixes
 *
 * ARCHITECTURE ROLE:
 *   Server-side configuration foundation (`src/server/config/`). Consumed by
 *   `server.ts`, `src/server/firebaseAdmin.ts`, `src/server/mapsMediaSignature.ts`,
 *   and `src/services/audit/AuditLogService.ts`.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_AUDIT_IP_SALT
 *   - StartupConfigError
 *   - parseFirebaseServiceAccountKey
 *   - validateStartupConfig
 *   - initStartupConfig / getValidatedStartupConfig / resetStartupConfigForTests
 *
 * DEPENDENCIES:
 *   - zod
 *   - firebase-admin/app (type-only ServiceAccount import)
 *
 * AI AGENT NOTES:
 *   - Never include raw secret values, FIREBASE_SERVICE_ACCOUNT_KEY prefixes,
 *     or SQL_PASSWORD in any error message or diagnostic output.
 * ============================================================
 */

import { z } from 'zod';
import type { ServiceAccount } from 'firebase-admin/app';

export const DEFAULT_AUDIT_IP_SALT = 'capewise-audit-salt-v1';

export interface StartupConfigIssue {
  variable: string;
  message: string;
}

export interface ParsedServiceAccount extends ServiceAccount {
  project_id?: string | null;
  client_email?: string | null;
  private_key?: string | null;
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface ValidatedStartupConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  projectId: string | null;
  firebaseServiceAccount: ParsedServiceAccount | null;
  auditIpSalt: string | null;
  mapsMediaSigningSecret: string | null;
  sqlHost: string | null;
  cloudSqlConnectionName: string | null;
}

export interface ValidateStartupConfigOptions {
  fallbackProjectId?: string | null;
}

export class StartupConfigError extends Error {
  readonly issues: ReadonlyArray<StartupConfigIssue>;
  readonly failingVariables: readonly string[];

  constructor(issues: ReadonlyArray<StartupConfigIssue>) {
    const failingVariables = Array.from(new Set(issues.map((issue) => issue.variable)));
    const lines = issues.map((issue) => `  - ${issue.variable}: ${issue.message}`);
    super(
      `[STARTUP_CONFIG] Invalid server configuration (${failingVariables.join(', ')}):\n${lines.join('\n')}`,
    );
    this.name = 'StartupConfigError';
    this.issues = issues;
    this.failingVariables = failingVariables;
  }
}

const nonEmptyTrimmedString = z
  .string()
  .transform((val) => val.trim())
  .pipe(z.string().min(1));

const serviceAccountPayloadSchema = z
  .object({
    project_id: z.string().optional(),
    projectId: z.string().optional(),
    client_email: z.string().optional(),
    clientEmail: z.string().optional(),
    private_key: z.string().optional(),
    privateKey: z.string().optional(),
  })
  .passthrough()
  .superRefine((data, ctx) => {
    const projectId = (data.project_id ?? data.projectId ?? '').trim();
    const clientEmail = (data.client_email ?? data.clientEmail ?? '').trim();
    const privateKey = (data.private_key ?? data.privateKey ?? '').trim();

    if (!projectId) {
      ctx.addIssue({
        code: 'custom',
        message: 'service account payload is missing project_id',
      });
    }
    if (!clientEmail || !clientEmail.includes('@')) {
      ctx.addIssue({
        code: 'custom',
        message: 'service account payload is missing a valid client_email',
      });
    }
    if (!privateKey || !privateKey.includes('PRIVATE KEY')) {
      ctx.addIssue({
        code: 'custom',
        message: 'service account payload is missing a valid private_key',
      });
    }
  });

/**
 * Parse and validate a FIREBASE_SERVICE_ACCOUNT_KEY string (direct JSON or
 * Base64/Base64URL-encoded JSON). Throws a secret-safe Error on any malformed
 * input or missing required service account fields.
 */
export function parseFirebaseServiceAccountKey(rawKey: string): ParsedServiceAccount {
  if (typeof rawKey !== 'string' || rawKey.trim().length === 0) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY must be a non-empty JSON or Base64 JSON string');
  }

  let key = rawKey.trim();
  if (
    (key.startsWith('"') && key.endsWith('"') && key.length >= 2) ||
    (key.startsWith("'") && key.endsWith("'") && key.length >= 2)
  ) {
    key = key.slice(1, -1).trim();
  }

  let parsed: unknown = null;

  if (key.startsWith('{')) {
    try {
      parsed = JSON.parse(key);
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY is not valid JSON');
    }
  } else {
    // Attempt Base64 / Base64URL decode into JSON
    const normalizedB64 = key.replace(/-/g, '+').replace(/_/g, '/');
    let decodedText = '';
    try {
      decodedText = Buffer.from(normalizedB64, 'base64').toString('utf8').trim();
    } catch {
      decodedText = '';
    }

    if (decodedText.startsWith('{')) {
      try {
        parsed = JSON.parse(decodedText);
      } catch {
        throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY decoded from Base64 is not valid JSON');
      }
    } else {
      throw new Error(
        'FIREBASE_SERVICE_ACCOUNT_KEY must be valid JSON or Base64-encoded JSON',
      );
    }
  }

  const validation = serviceAccountPayloadSchema.safeParse(parsed);
  if (!validation.success) {
    const reasons = validation.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`FIREBASE_SERVICE_ACCOUNT_KEY is malformed: ${reasons}`);
  }

  const payload = validation.data;
  const resolvedProjectId = (payload.project_id ?? payload.projectId ?? '').trim();
  const resolvedClientEmail = (payload.client_email ?? payload.clientEmail ?? '').trim();
  const resolvedPrivateKey = (payload.private_key ?? payload.privateKey ?? '').trim();

  return {
    ...payload,
    project_id: resolvedProjectId,
    projectId: resolvedProjectId,
    client_email: resolvedClientEmail,
    clientEmail: resolvedClientEmail,
    private_key: resolvedPrivateKey,
    privateKey: resolvedPrivateKey,
  };
}

function normalizeOptionalEnv(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const rawStartupEnvSchema = z.object({
  NODE_ENV: z.string().optional(),
  PORT: z.string().optional(),
  FIREBASE_SERVICE_ACCOUNT_KEY: z.string().optional(),
  AUDIT_IP_SALT: z.string().optional(),
  MAPS_MEDIA_SIGNING_SECRET: z.string().optional(),
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GCLOUD_PROJECT: z.string().optional(),
  SQL_HOST: z.string().optional(),
  CLOUD_SQL_CONNECTION_NAME: z.string().optional(),
});

/**
 * Validate startup environment variables using Zod, aggregating every
 * configuration failure into a single secret-safe StartupConfigError.
 */
export function validateStartupConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: ValidateStartupConfigOptions = {},
): ValidatedStartupConfig {
  const issues: StartupConfigIssue[] = [];
  let parsedServiceAccount: ParsedServiceAccount | null = null;
  let resolvedPort = 3000;
  let resolvedProjectId: string | null = null;

  const validatedSchema = rawStartupEnvSchema.superRefine((raw, ctx) => {
    const nodeEnv = normalizeOptionalEnv(raw.NODE_ENV) ?? 'development';
    const isProduction = nodeEnv === 'production';

    // 1. PORT validation (optional; defaults to 3000)
    const rawPort = normalizeOptionalEnv(raw.PORT);
    if (rawPort !== null) {
      const parsedPort = Number(rawPort);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        issues.push({
          variable: 'PORT',
          message: 'must be a valid integer port between 1 and 65535',
        });
        ctx.addIssue({ code: 'custom', path: ['PORT'], message: 'invalid PORT' });
      } else {
        resolvedPort = parsedPort;
      }
    }

    // 2. FIREBASE_SERVICE_ACCOUNT_KEY validation
    const rawSaKey = normalizeOptionalEnv(raw.FIREBASE_SERVICE_ACCOUNT_KEY);
    if (rawSaKey !== null) {
      try {
        parsedServiceAccount = parseFirebaseServiceAccountKey(rawSaKey);
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : 'must be valid JSON or Base64-encoded JSON service account credentials';
        issues.push({
          variable: 'FIREBASE_SERVICE_ACCOUNT_KEY',
          message,
        });
        ctx.addIssue({
          code: 'custom',
          path: ['FIREBASE_SERVICE_ACCOUNT_KEY'],
          message,
        });
      }
    } else if (isProduction) {
      const message = 'is required in production and must be valid JSON or Base64-encoded JSON';
      issues.push({
        variable: 'FIREBASE_SERVICE_ACCOUNT_KEY',
        message,
      });
      ctx.addIssue({
        code: 'custom',
        path: ['FIREBASE_SERVICE_ACCOUNT_KEY'],
        message,
      });
    }

    // 3. AUDIT_IP_SALT validation
    const rawAuditSalt = normalizeOptionalEnv(raw.AUDIT_IP_SALT);
    if (isProduction) {
      const saltCheck = nonEmptyTrimmedString
        .refine((val) => val !== DEFAULT_AUDIT_IP_SALT, {
          message: `must not use the default value (${DEFAULT_AUDIT_IP_SALT})`,
        })
        .safeParse(rawAuditSalt ?? '');
      if (!saltCheck.success) {
        const message =
          rawAuditSalt === DEFAULT_AUDIT_IP_SALT
            ? `must not use the default value (${DEFAULT_AUDIT_IP_SALT})`
            : 'is required in production and must be a non-empty secret';
        issues.push({
          variable: 'AUDIT_IP_SALT',
          message,
        });
        ctx.addIssue({
          code: 'custom',
          path: ['AUDIT_IP_SALT'],
          message,
        });
      }
    }

    // 4. MAPS_MEDIA_SIGNING_SECRET validation
    const rawMediaSecret = normalizeOptionalEnv(raw.MAPS_MEDIA_SIGNING_SECRET);
    if (isProduction) {
      const secretCheck = nonEmptyTrimmedString.safeParse(rawMediaSecret ?? '');
      if (!secretCheck.success) {
        const message = 'is required in production and must be a non-empty secret';
        issues.push({
          variable: 'MAPS_MEDIA_SIGNING_SECRET',
          message,
        });
        ctx.addIssue({
          code: 'custom',
          path: ['MAPS_MEDIA_SIGNING_SECRET'],
          message,
        });
      }
    }

    // 5. Project ID resolution
    const envGoogleCloudProject = normalizeOptionalEnv(raw.GOOGLE_CLOUD_PROJECT);
    const envGcloudProject = normalizeOptionalEnv(raw.GCLOUD_PROJECT);
    const saProjectId = parsedServiceAccount?.projectId ?? null;
    const fallbackProjectId = normalizeOptionalEnv(options.fallbackProjectId ?? undefined);

    resolvedProjectId =
      envGoogleCloudProject ?? envGcloudProject ?? saProjectId ?? fallbackProjectId ?? null;

    if (isProduction && !resolvedProjectId) {
      const message =
        'unable to resolve GCP/Firebase project ID (set GOOGLE_CLOUD_PROJECT, GCLOUD_PROJECT, firebase-applet-config.json projectId, or project_id in FIREBASE_SERVICE_ACCOUNT_KEY)';
      issues.push({
        variable: 'GOOGLE_CLOUD_PROJECT',
        message,
      });
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLOUD_PROJECT'],
        message,
      });
    }
  });

  const result = validatedSchema.safeParse(env);
  if (!result.success || issues.length > 0) {
    throw new StartupConfigError(
      issues.length > 0
        ? issues
        : result.error.issues.map((issue) => ({
            variable: String(issue.path[0] ?? 'STARTUP_CONFIG'),
            message: issue.message,
          })),
    );
  }

  const nodeEnv = normalizeOptionalEnv(result.data.NODE_ENV) ?? 'development';

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: resolvedPort,
    projectId: resolvedProjectId,
    firebaseServiceAccount: parsedServiceAccount,
    auditIpSalt: normalizeOptionalEnv(result.data.AUDIT_IP_SALT),
    mapsMediaSigningSecret: normalizeOptionalEnv(result.data.MAPS_MEDIA_SIGNING_SECRET),
    sqlHost: normalizeOptionalEnv(result.data.SQL_HOST),
    cloudSqlConnectionName: normalizeOptionalEnv(result.data.CLOUD_SQL_CONNECTION_NAME),
  };
}

let validatedStartupConfig: ValidatedStartupConfig | null = null;

export function initStartupConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: ValidateStartupConfigOptions = {},
): ValidatedStartupConfig {
  const config = validateStartupConfig(env, options);
  validatedStartupConfig = config;
  return config;
}

export function getValidatedStartupConfig(): ValidatedStartupConfig | null {
  return validatedStartupConfig;
}

export function resetStartupConfigForTests(): void {
  validatedStartupConfig = null;
}
