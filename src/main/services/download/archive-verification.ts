import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HASH_PATTERN = /^[a-f0-9]{64}$/i;

export type ArchiveVerificationFailure =
  | "missing"
  | "unreadable"
  | "size_mismatch"
  | "hash_mismatch";

export type ArchiveVerificationResult =
  | { ok: true }
  | { ok: false; reason: ArchiveVerificationFailure; detail?: string };

const listFiles = async (targetPath: string): Promise<string[]> => {
  const stats = await fs.promises.stat(targetPath);
  if (stats.isFile()) return [targetPath];
  if (!stats.isDirectory()) return [];

  const entries = await fs.promises.readdir(targetPath, {
    withFileTypes: true,
    recursive: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.join(
        "parentPath" in entry ? entry.parentPath : targetPath,
        entry.name
      )
    );
};

const hashFile = (filePath: string) => {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const hash = createHash("sha256");
  fs.createReadStream(filePath)
    .on("data", (chunk) => hash.update(chunk))
    .on("error", reject)
    .on("end", () => resolve(hash.digest("hex")));
  return promise;
};

export const verifyArchiveDownload = async ({
  targetPath,
  expectedSizeBytes,
  expectedSha256,
}: {
  targetPath: string;
  expectedSizeBytes: number | null;
  expectedSha256: string | null;
}): Promise<ArchiveVerificationResult> => {
  let files: string[];
  try {
    files = await listFiles(targetPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT"
      ? { ok: false, reason: "missing" }
      : { ok: false, reason: "unreadable", detail: String(code ?? error) };
  }
  if (files.length === 0) return { ok: false, reason: "missing" };

  if (expectedSizeBytes !== null) {
    let totalSize = 0;
    try {
      for (const file of files) {
        totalSize += (await fs.promises.stat(file)).size;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { ok: false, reason: "unreadable", detail: String(code ?? error) };
    }
    if (totalSize !== expectedSizeBytes) {
      return {
        ok: false,
        reason: "size_mismatch",
        detail: `${totalSize} != ${expectedSizeBytes}`,
      };
    }
  }

  if (expectedSha256 && HASH_PATTERN.test(expectedSha256)) {
    if (files.length !== 1) {
      return {
        ok: false,
        reason: "hash_mismatch",
        detail: `sha256 requires a single file, found ${files.length}`,
      };
    }
    let actual: string;
    try {
      actual = await hashFile(files[0]);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { ok: false, reason: "unreadable", detail: String(code ?? error) };
    }
    if (actual !== expectedSha256.toLowerCase()) {
      return {
        ok: false,
        reason: "hash_mismatch",
        detail: `${actual} != ${expectedSha256.toLowerCase()}`,
      };
    }
  }

  return { ok: true };
};
