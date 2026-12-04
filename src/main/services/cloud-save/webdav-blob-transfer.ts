import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

const HASH_PATTERN = /^[a-f0-9]{64}$/;

export const uploadWebDavBlob = async (
  absolutePath: string,
  uploadUrl: string,
  contentLength: string,
  checksumSha256: string,
  authorization: string | null
): Promise<void> => {
  const expectedSize = Number(contentLength);
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 0) {
    throw new Error("Invalid upload Content-Length");
  }
  if (!checksumSha256) {
    throw new Error("Invalid upload SHA-256 checksum");
  }

  const info = await stat(absolutePath).catch(() => null);
  if (!info?.isFile()) {
    throw new Error("Local save path is not a file");
  }
  if (info.size !== expectedSize) {
    throw new Error("cloud_save_upload_source_size_changed");
  }

  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Length": contentLength,
      "x-amz-checksum-sha256": checksumSha256,
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: Readable.toWeb(
      createReadStream(absolutePath)
    ) as unknown as ReadableStream,
    duplex: "half",
  } as RequestInit & { duplex: "half" });

  if (response.status === 401 || response.status === 403) {
    throw new Error("cloud_save_upload_url_expired");
  }
  if (!response.ok) {
    throw new Error(`WebDAV blob upload failed with ${response.status}`);
  }
};

export const downloadWebDavBlobToTemp = async (
  snapshotId: string,
  hash: string,
  expectedSizeBytes: number,
  downloadUrl: string,
  tempRoot: string,
  authorization: string | null
): Promise<string> => {
  if (
    !snapshotId ||
    snapshotId.length > 255 ||
    snapshotId === "." ||
    snapshotId === ".." ||
    snapshotId.includes("/") ||
    snapshotId.includes("\\") ||
    snapshotId.includes("\0") ||
    !HASH_PATTERN.test(hash) ||
    !Number.isSafeInteger(expectedSizeBytes) ||
    expectedSizeBytes < 0 ||
    !tempRoot
  ) {
    throw new Error("cloud_save_invalid_restore_temp_path");
  }

  const response = await fetch(downloadUrl, {
    headers: authorization ? { Authorization: authorization } : {},
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("cloud_save_restore_download_unauthorized");
  }
  if (!response.ok || !response.body) {
    throw new Error(`WebDAV blob download failed with ${response.status}`);
  }

  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) !== expectedSizeBytes) {
    throw new Error("cloud_save_restore_download_size_mismatch");
  }

  const directory = path.join(tempRoot, "hydra-cloud-saves", snapshotId);
  const finalPath = path.join(directory, `${hash}.blob`);
  const partialPath = `${finalPath}.part`;

  await mkdir(directory, { recursive: true });
  await rm(partialPath, { force: true });

  let downloadedSize = 0;
  try {
    await pipeline(
      Readable.fromWeb(response.body as unknown as NodeReadableStream),
      async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          downloadedSize += chunk.byteLength;
          if (downloadedSize > expectedSizeBytes) {
            throw new Error("cloud_save_restore_download_size_mismatch");
          }
          yield chunk;
        }
      },
      createWriteStream(partialPath)
    );
  } catch (error) {
    await rm(partialPath, { force: true });
    if (
      downloadedSize !== expectedSizeBytes ||
      (error instanceof Error &&
        error.message === "cloud_save_restore_download_size_mismatch")
    ) {
      throw new Error("cloud_save_restore_download_size_mismatch");
    }
    throw new Error("cloud_save_restore_download_failed");
  }

  if (downloadedSize !== expectedSizeBytes) {
    await rm(partialPath, { force: true });
    throw new Error("cloud_save_restore_download_size_mismatch");
  }

  await rm(finalPath, { force: true });
  await rename(partialPath, finalPath);
  return finalPath;
};
