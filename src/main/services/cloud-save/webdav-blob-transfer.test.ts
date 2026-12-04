import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import {
  downloadWebDavBlobToTemp,
  uploadWebDavBlob,
} from "./webdav-blob-transfer.ts";

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

const withServer = async (
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>
) => {
  const server = createServer(handler);
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    const closed = Promise.withResolvers<void>();
    server.close(() => closed.resolve());
    await closed.promise;
  }
};

describe("WebDAV blob transfer", () => {
  it("uploads with authorization, length and checksum headers", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hydra-webdav-"));
    const source = path.join(root, "save.dat");
    const payload = Buffer.from("save-data");
    await writeFile(source, payload);

    let received: Buffer | null = null;
    let headers: IncomingMessage["headers"] = {};
    await withServer(
      async (request, response) => {
        headers = request.headers;
        received = await readBody(request);
        response.writeHead(200).end();
      },
      async (baseUrl) => {
        await uploadWebDavBlob(
          source,
          `${baseUrl}/blob`,
          String(payload.length),
          Buffer.from("a".repeat(64), "hex").toString("base64"),
          "Basic dXNlcjpwYXNz"
        );
      }
    );

    assert.deepEqual(received, payload);
    assert.equal(headers.authorization, "Basic dXNlcjpwYXNz");
    assert.equal(headers["content-length"], String(payload.length));
    assert.equal(
      headers["x-amz-checksum-sha256"],
      Buffer.from("a".repeat(64), "hex").toString("base64")
    );
    await rm(root, { recursive: true, force: true });
  });

  it("rejects a changed source size before uploading", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hydra-webdav-"));
    const source = path.join(root, "save.dat");
    await writeFile(source, "short");

    await assert.rejects(
      uploadWebDavBlob(
        source,
        "http://127.0.0.1:1/blob",
        "99",
        "checksum",
        null
      ),
      /cloud_save_upload_source_size_changed/
    );
    await rm(root, { recursive: true, force: true });
  });

  it("maps 401 to an expired upload URL", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hydra-webdav-"));
    const source = path.join(root, "save.dat");
    await writeFile(source, "data");

    await withServer(
      (_request, response) => response.writeHead(401).end(),
      async (baseUrl) => {
        await assert.rejects(
          uploadWebDavBlob(source, `${baseUrl}/blob`, "4", "checksum", null),
          /cloud_save_upload_url_expired/
        );
      }
    );
    await rm(root, { recursive: true, force: true });
  });

  it("downloads into the restore temp layout and verifies the size", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hydra-webdav-"));
    const payload = Buffer.from("restored-save");
    const hash = "b".repeat(64);
    const snapshotId = "snapshot-1";

    await withServer(
      (request, response) => {
        assert.equal(request.headers.authorization, "Basic dXNlcjpwYXNz");
        response.writeHead(200, {
          "Content-Length": String(payload.length),
        });
        response.end(payload);
      },
      async (baseUrl) => {
        const tempPath = await downloadWebDavBlobToTemp(
          snapshotId,
          hash,
          payload.length,
          `${baseUrl}/blob`,
          root,
          "Basic dXNlcjpwYXNz"
        );
        assert.equal(
          tempPath,
          path.join(root, "hydra-cloud-saves", snapshotId, `${hash}.blob`)
        );
        assert.deepEqual(await readFile(tempPath), payload);
      }
    );
    await rm(root, { recursive: true, force: true });
  });

  it("rejects a truncated download and leaves no partial file", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hydra-webdav-"));
    const hash = "c".repeat(64);
    const snapshotId = "snapshot-2";

    await withServer(
      (_request, response) => {
        response.writeHead(200);
        response.end("short");
      },
      async (baseUrl) => {
        await assert.rejects(
          downloadWebDavBlobToTemp(
            snapshotId,
            hash,
            10,
            `${baseUrl}/blob`,
            root,
            null
          ),
          /cloud_save_restore_download_size_mismatch/
        );
        await assert.rejects(
          readFile(
            path.join(root, "hydra-cloud-saves", snapshotId, `${hash}.blob`)
          )
        );
      }
    );
    await rm(root, { recursive: true, force: true });
  });
});
