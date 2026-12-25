import "server-only";

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv, getStorageMode } from "@/lib/env";
import { LocalStorageProvider } from "@/lib/storage/local";
import {
  DOWNLOAD_URL_TTL_SECONDS,
  UPLOAD_URL_TTL_SECONDS,
  type PresignedDownload,
  type PresignedUpload,
  type StorageProvider,
  type StoredObjectInfo,
} from "@/lib/storage/types";

export * from "@/lib/storage/types";

/** R2 private bucket driver (S3 API, region auto, presigned URLs). */
export class R2StorageProvider implements StorageProvider {
  readonly name = "r2";
  private readonly bucket: string;
  private readonly client: S3Client;

  constructor(accountId: string, accessKeyId: string, secretAccessKey: string, bucket: string) {
    this.bucket = bucket;
    this.client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  async presignUpload(input: { key: string; contentType: string; size: number }): Promise<PresignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
      ContentLength: input.size,
    });
    const url = await getSignedUrl(this.client, command, { expiresIn: UPLOAD_URL_TTL_SECONDS });
    return {
      url,
      headers: { "Content-Type": input.contentType },
      expiresAt: new Date(Date.now() + UPLOAD_URL_TTL_SECONDS * 1000),
    };
  }

  async presignDownload(input: { key: string; filename: string; contentType: string }): Promise<PresignedDownload> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ResponseContentDisposition: `attachment; filename="${input.filename.replace(/["\r\n]/g, "_")}"`,
      ResponseContentType: input.contentType,
    });
    const url = await getSignedUrl(this.client, command, { expiresIn: DOWNLOAD_URL_TTL_SECONDS });
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000) };
  }

  async copy(sourceKey: string, destinationKey: string): Promise<void> {
    const copySource = `${this.bucket}/${sourceKey.split("/").map(encodeURIComponent).join("/")}`;
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: destinationKey,
        CopySource: copySource,
      }),
    );
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: res.ContentLength ?? 0, contentType: res.ContentType };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      throw err;
    }
  }

  async download(key: string): Promise<Uint8Array> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) throw new Error("Empty object body");
    return res.Body.transformToByteArray();
  }

  async upload(key: string, body: Uint8Array, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }
}

let provider: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (provider) return provider;
  const env = getEnv();
  if (getStorageMode() === "r2") {
    provider = new R2StorageProvider(
      env.R2_ACCOUNT_ID ?? "",
      env.R2_ACCESS_KEY_ID ?? "",
      env.R2_SECRET_ACCESS_KEY ?? "",
      env.R2_BUCKET,
    );
  } else {
    provider = new LocalStorageProvider();
  }
  return provider;
}

export function resetStorageProviderCache(): void {
  provider = null;
}

export function localDownloadApiUrl(key: string, token: string, filename: string): string {
  const base = getEnv().APP_URL.replace(/\/$/, "");
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${base}/api/storage/local/${encodedKey}?token=${encodeURIComponent(token)}&filename=${encodeURIComponent(filename)}`;
}
