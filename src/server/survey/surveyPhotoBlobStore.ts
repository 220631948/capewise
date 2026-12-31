/**
 * ============================================================
 * FILE: src/server/survey/surveyPhotoBlobStore.ts
 * PURPOSE:
 *   Tenant-scoped Azure Blob Storage adapter and injectable in-memory store
 *   for sanitized QField survey photos.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict tenant prefix confinement (tenants/${tenantId}/survey/) and
 *     block path traversal segments ('..') on all blob paths.
 *   - Dynamically import @azure/storage-blob and memoize ContainerClient per store instance.
 *   - Upload sanitized JPEG buffers with image/jpeg Content-Type and private, no-store Cache-Control.
 *   - Delete blobs via deleteIfExists(), treating BlobNotFound / 404 as idempotent success.
 *   - Mint short-lived read-only Azure SAS URLs scoped to authorized tenant photo blobs.
 *   - Provide an injectable InMemorySurveyPhotoBlobStore for CI and local development.
 *
 * ARCHITECTURE ROLE:
 *   Storage boundary for QField survey photos used by src/server/routes/surveyRoutes.ts.
 *   Mirrors AzureArtifactBlobStore (commercialArtifactService.ts) and assertUserBlobPath (server.ts).
 *
 * KEY ELEMENTS:
 *   - SurveyPhotoBlobStore, AzureSurveyPhotoBlobStore, InMemorySurveyPhotoBlobStore
 *   - buildSurveyPhotoBlobPath, assertSurveyTenantBlobPath, isAzureBlobNotFoundError
 *
 * DEPENDENCIES:
 *   - @azure/storage-blob (loaded dynamically)
 *
 * AI AGENT NOTES:
 *   - Never log or expose AZURE_STORAGE_CONNECTION_STRING or account keys.
 *   - Never widen blob paths outside tenants/${tenantId}/survey/.
 * ============================================================
 */

const TENANT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const PHOTO_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export interface SurveyPhotoUploadMetadata {
  sha256Hash: string;
  inspectionId: string;
}

export interface SurveyPhotoReadSasResult {
  blobUrl: string;
  blobPath: string;
  expiresOn: string;
}

export interface SurveyPhotoBlobStore {
  uploadPhoto(
    tenantId: string,
    photoId: string,
    jpegBuffer: Buffer,
    metadata: SurveyPhotoUploadMetadata
  ): Promise<string>;
  deletePhoto(tenantId: string, blobPath: string): Promise<boolean>;
  generateReadSasUrl?(
    tenantId: string,
    blobPath: string,
    ttlMinutes?: number
  ): Promise<SurveyPhotoReadSasResult>;
}

export interface AzureSurveyStorageBlobModuleLike {
  BlobServiceClient: {
    fromConnectionString: (connectionString: string) => {
      credential?: unknown;
      getContainerClient: (container: string) => {
        getBlockBlobClient: (blobPath: string) => {
          uploadData: (
            data: Buffer,
            options?: {
              blobHTTPHeaders?: {
                blobContentType?: string;
                blobCacheControl?: string;
              };
              metadata?: Record<string, string>;
            }
          ) => Promise<unknown>;
          deleteIfExists: () => Promise<{ succeeded: boolean }>;
        };
      };
    };
  };
  StorageSharedKeyCredential?: new (...args: any[]) => any;
  BlobSASPermissions?: {
    parse: (permissions: string) => any;
  };
  generateBlobSASQueryParameters?: (
    blobSASSignatureValues: {
      containerName: string;
      blobName?: string;
      permissions?: any;
      startsOn?: Date;
      expiresOn?: Date;
    },
    sharedKeyCredential: any
  ) => { toString: () => string };
}

type AzureSurveyBlobServiceClientLike = ReturnType<
  AzureSurveyStorageBlobModuleLike['BlobServiceClient']['fromConnectionString']
>;

type AzureSurveyContainerClientLike = ReturnType<
  AzureSurveyBlobServiceClientLike['getContainerClient']
>;

export interface AzureSurveyPhotoBlobStoreConfig {
  connectionString: string;
  container: string;
  account?: string;
  loadSdk?: () => Promise<AzureSurveyStorageBlobModuleLike>;
}

export function isAzureBlobNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as {
    statusCode?: unknown;
    code?: unknown;
    details?: { errorCode?: unknown } | null;
  };
  return (
    candidate.statusCode === 404 ||
    candidate.code === 'BlobNotFound' ||
    candidate.details?.errorCode === 'BlobNotFound'
  );
}

export function buildSurveyPhotoBlobPath(tenantId: string, photoId: string): string {
  if (!TENANT_ID_PATTERN.test(tenantId)) {
    throw new Error('Invalid tenantId for survey photo blob path.');
  }
  if (!PHOTO_ID_PATTERN.test(photoId)) {
    throw new Error('Invalid photoId for survey photo blob path.');
  }
  return `tenants/${tenantId}/survey/${photoId}.jpg`;
}

/**
 * Enforce strict tenant prefix confinement and block path traversal segments,
 * matching server.ts assertUserBlobPath safeguards.
 */
export function assertSurveyTenantBlobPath(tenantId: string, blobPath: unknown): string {
  if (!TENANT_ID_PATTERN.test(tenantId)) {
    throw new Error('Invalid tenantId.');
  }
  if (typeof blobPath !== 'string' || !blobPath) {
    throw new Error('Invalid blobPath.');
  }
  const clean = blobPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const requiredPrefix = `tenants/${tenantId}/survey/`;
  if (
    clean.includes('..') ||
    clean.includes('\0') ||
    !clean.startsWith(requiredPrefix) ||
    clean.length <= requiredPrefix.length ||
    clean.length > 1024
  ) {
    throw new Error('Forbidden blob path.');
  }
  return clean;
}

export class AzureSurveyPhotoBlobStore implements SurveyPhotoBlobStore {
  private clientPromise: Promise<{
    sdk: AzureSurveyStorageBlobModuleLike;
    service: AzureSurveyBlobServiceClientLike;
    containerClient: AzureSurveyContainerClientLike;
  }> | null = null;

  constructor(private readonly config: AzureSurveyPhotoBlobStoreConfig) {}

  private getClients(): Promise<{
    sdk: AzureSurveyStorageBlobModuleLike;
    service: AzureSurveyBlobServiceClientLike;
    containerClient: AzureSurveyContainerClientLike;
  }> {
    if (!this.clientPromise) {
      const loadSdk: () => Promise<AzureSurveyStorageBlobModuleLike> =
        this.config.loadSdk ??
        (() => import('@azure/storage-blob') as Promise<AzureSurveyStorageBlobModuleLike>);
      this.clientPromise = Promise.resolve()
        .then(() => loadSdk())
        .then((sdk) => {
          const service = sdk.BlobServiceClient.fromConnectionString(this.config.connectionString);
          const containerClient = service.getContainerClient(this.config.container);
          return { sdk, service, containerClient };
        })
        .catch((err: unknown) => {
          this.clientPromise = null;
          throw err;
        });
    }
    return this.clientPromise;
  }

  async uploadPhoto(
    tenantId: string,
    photoId: string,
    jpegBuffer: Buffer,
    metadata: SurveyPhotoUploadMetadata
  ): Promise<string> {
    const blobPath = assertSurveyTenantBlobPath(tenantId, buildSurveyPhotoBlobPath(tenantId, photoId));
    const { containerClient } = await this.getClients();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);

    await blockBlobClient.uploadData(Buffer.from(jpegBuffer), {
      blobHTTPHeaders: {
        blobContentType: 'image/jpeg',
        blobCacheControl: 'private, no-store',
      },
      metadata: {
        tenantid: tenantId,
        photoid: photoId,
        inspectionid: metadata.inspectionId,
        sha256hash: metadata.sha256Hash,
      },
    });

    return blobPath;
  }

  async deletePhoto(tenantId: string, blobPath: string): Promise<boolean> {
    const safePath = assertSurveyTenantBlobPath(tenantId, blobPath);
    const { containerClient } = await this.getClients();
    const blockBlobClient = containerClient.getBlockBlobClient(safePath);

    try {
      const result = await blockBlobClient.deleteIfExists();
      return Boolean(result?.succeeded);
    } catch (err: unknown) {
      if (isAzureBlobNotFoundError(err)) {
        return false;
      }
      throw err;
    }
  }

  async generateReadSasUrl(
    tenantId: string,
    blobPath: string,
    ttlMinutes = 15
  ): Promise<SurveyPhotoReadSasResult> {
    const safePath = assertSurveyTenantBlobPath(tenantId, blobPath);
    const { sdk, service } = await this.getClients();
    const credential = service.credential;
    if (
      !sdk.StorageSharedKeyCredential ||
      !sdk.BlobSASPermissions ||
      !sdk.generateBlobSASQueryParameters ||
      !(credential instanceof sdk.StorageSharedKeyCredential)
    ) {
      throw new Error('Azure credential type unsupported for SAS minting.');
    }

    const fromConn = /AccountName=([^;]+)/.exec(this.config.connectionString)?.[1] || '';
    const account = this.config.account || fromConn;
    if (!account) {
      throw new Error('Azure storage account name could not be resolved.');
    }

    const now = new Date();
    const startsOn = new Date(now.getTime() - 5 * 60 * 1000);
    const expiresOn = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    const permissions = sdk.BlobSASPermissions.parse('r');
    const sas = sdk
      .generateBlobSASQueryParameters(
        {
          containerName: this.config.container,
          blobName: safePath,
          permissions,
          startsOn,
          expiresOn,
        },
        credential
      )
      .toString();

    const baseUrl = `https://${account}.blob.core.windows.net/${this.config.container}/${safePath}`;
    return {
      blobUrl: `${baseUrl}?${sas}`,
      blobPath: safePath,
      expiresOn: expiresOn.toISOString(),
    };
  }
}

export interface StoredInMemorySurveyPhoto {
  blobPath: string;
  buffer: Buffer;
  contentType: 'image/jpeg';
  cacheControl: 'private, no-store';
  metadata: {
    tenantId: string;
    photoId: string;
    inspectionId: string;
    sha256Hash: string;
  };
}

/**
 * Injectable in-memory survey photo blob store for CI and local development
 * when AZURE_STORAGE_CONNECTION_STRING is unset. Writes zero files to disk.
 */
export class InMemorySurveyPhotoBlobStore implements SurveyPhotoBlobStore {
  private readonly blobs = new Map<string, StoredInMemorySurveyPhoto>();

  async uploadPhoto(
    tenantId: string,
    photoId: string,
    jpegBuffer: Buffer,
    metadata: SurveyPhotoUploadMetadata
  ): Promise<string> {
    const blobPath = assertSurveyTenantBlobPath(tenantId, buildSurveyPhotoBlobPath(tenantId, photoId));
    this.blobs.set(blobPath, {
      blobPath,
      buffer: Buffer.from(jpegBuffer),
      contentType: 'image/jpeg',
      cacheControl: 'private, no-store',
      metadata: {
        tenantId,
        photoId,
        inspectionId: metadata.inspectionId,
        sha256Hash: metadata.sha256Hash,
      },
    });
    return blobPath;
  }

  async deletePhoto(tenantId: string, blobPath: string): Promise<boolean> {
    const safePath = assertSurveyTenantBlobPath(tenantId, blobPath);
    return this.blobs.delete(safePath);
  }

  async generateReadSasUrl(
    tenantId: string,
    blobPath: string,
    ttlMinutes = 15
  ): Promise<SurveyPhotoReadSasResult> {
    const safePath = assertSurveyTenantBlobPath(tenantId, blobPath);
    const expiresOn = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();
    return {
      blobUrl: `https://inmemory.blob.core.windows.net/app-uploads/${safePath}?sv=inmemory&sp=r`,
      blobPath: safePath,
      expiresOn,
    };
  }

  get(blobPath: string): StoredInMemorySurveyPhoto | undefined {
    return this.blobs.get(blobPath);
  }

  has(blobPath: string): boolean {
    return this.blobs.has(blobPath);
  }

  listKeys(): string[] {
    return [...this.blobs.keys()];
  }

  get size(): number {
    return this.blobs.size;
  }

  clear(): void {
    this.blobs.clear();
  }
}
