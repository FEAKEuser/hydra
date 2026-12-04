import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { verifyArchiveDownload } from "./archive-verification.ts";

const tempDir = () => mkdtemp(path.join(os.tmpdir(), "hydra-verify-"));

describe("Game Archive download verification", () => {
  it("accepts a matching file size and sha256", async () => {
    const root = await tempDir();
    const file = path.join(root, "game.tar");
    const payload = Buffer.from("archive-payload");
    await writeFile(file, payload);
    const result = await verifyArchiveDownload({
      targetPath: file,
      expectedSizeBytes: payload.length,
      expectedSha256: createHash("sha256").update(payload).digest("hex"),
    });
    assert.deepEqual(result, { ok: true });
    await rm(root, { recursive: true, force: true });
  });

  it("sums sizes for directory downloads", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "part1"));
    await writeFile(path.join(root, "part1", "a.bin"), "12345");
    await writeFile(path.join(root, "b.bin"), "678");
    const result = await verifyArchiveDownload({
      targetPath: root,
      expectedSizeBytes: 8,
      expectedSha256: null,
    });
    assert.deepEqual(result, { ok: true });
    await rm(root, { recursive: true, force: true });
  });

  it("rejects a size mismatch", async () => {
    const root = await tempDir();
    const file = path.join(root, "game.tar");
    await writeFile(file, "short");
    const result = await verifyArchiveDownload({
      targetPath: file,
      expectedSizeBytes: 999,
      expectedSha256: null,
    });
    assert.ok(!result.ok);
    assert.equal(result.reason, "size_mismatch");
    await rm(root, { recursive: true, force: true });
  });

  it("rejects a sha256 mismatch", async () => {
    const root = await tempDir();
    const file = path.join(root, "game.tar");
    await writeFile(file, "payload");
    const result = await verifyArchiveDownload({
      targetPath: file,
      expectedSizeBytes: null,
      expectedSha256: "a".repeat(64),
    });
    assert.ok(!result.ok);
    assert.equal(result.reason, "hash_mismatch");
    await rm(root, { recursive: true, force: true });
  });

  it("reports a missing target", async () => {
    const root = await tempDir();
    const result = await verifyArchiveDownload({
      targetPath: path.join(root, "none"),
      expectedSizeBytes: 1,
      expectedSha256: null,
    });
    assert.ok(!result.ok);
    assert.equal(result.reason, "missing");
    await rm(root, { recursive: true, force: true });
  });
});
