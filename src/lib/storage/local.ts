import "server-only";

import fs from "node:fs/promises";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { signLocalStorage } from "@/lib/crypto";
import {
  DOWNLOAD_URL_TTL_SECONDS,
  UPLOAD_URL_TTL_SECONDS,
  isSafeObjectKey,
  type PresignedDownload,
  type PresignedUpload,
  type StorageProvider,
  type StoredObjectInfo,
} from "@/lib/storage/types";

/**
 * Development/test storage driver. Persists objects on the local filesystem and
 * issues HMAC-signed, time-limited URLs served by /api/storage/local/[...key].
 * Not for production candidate data: use R2 (STORAGE_DRIVER=r2).
 */
export class LocalStorageProvider implements StorageProvider {
  readonly name = "local";

  static rootDir(): string {
    if (process.env.STORAGE_LOCAL_DIR) return process.env.STORAGE_LOCAL_DIR;
    if (process.env.VERCEL) return "/tmp/ats-storage";
    return path.join(process.cwd(), ".data", "storage");
  }

  static resolvePath(key: string): string {
    if (!isSafeObjectKey(key)) throw new Error("Invalid storage key");
    const root = path.resolve(LocalStorageProvider.rootDir());
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error("Storage key escapes root");
    return full;
  }

  private appBase(): string {
    return getEnv().APP_URL.replace(/\/$/, "");
  }

  async presignUpload(input: { key: string; contentType: string; size: number }): Promise<PresignedUpload> {
    if (!isSafeObjectKey(input.key)) throw new Error("Invalid upload key");
    const expiresAt = Date.now() + UPLOAD_URL_TTL_SECONDS * 1000;
    const token = signLocalStorage("PUT", input.key, expiresAt);
    const encodedKey = input.key.split("/").map(encodeURIComponent).join("/");
    return {
      url: `${this.appBase()}/api/storage/local/${encodedKey}?token=${encodeURIComponent(token)}`,
      headers: { "Content-Type": input.contentType },
      expiresAt: new Date(expiresAt),
    };
  }

  async presignDownload(input: { key: string; filename: string; contentType: string }): Promise<PresignedDownload> {
    if (!isSafeObjectKey(input.key)) throw new Error("Invalid download key");
    const expiresAt = Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000;
    const token = signLocalStorage("GET", input.key, expiresAt);
    const encodedKey = input.key.split("/").map(encodeURIComponent).join("/");
    return {
      url: `${this.appBase()}/api/storage/local/${encodedKey}?token=${encodeURIComponent(token)}&filename=${encodeURIComponent(input.filename)}`,
      expiresAt: new Date(expiresAt),
    };
  }

  async copy(sourceKey: string, destinationKey: string): Promise<void> {
    const src = LocalStorageProvider.resolvePath(sourceKey);
    const dest = LocalStorageProvider.resolvePath(destinationKey);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(src, dest);
  }

  async remove(key: string): Promise<void> {
    const full = LocalStorageProvider.resolvePath(key);
    await fs.rm(full, { force: true });
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    try {
      const full = LocalStorageProvider.resolvePath(key);
      const stat = await fs.stat(full);
      return { size: stat.size };
    } catch {
      return null;
    }
  }

  async download(key: string): Promise<Uint8Array> {
    const full = LocalStorageProvider.resolvePath(key);
    const buf = await fs.readFile(full);
    return new Uint8Array(buf);
  }

  async upload(key: string, body: Uint8Array, _contentType: string): Promise<void> {
    const full = LocalStorageProvider.resolvePath(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  }
}
