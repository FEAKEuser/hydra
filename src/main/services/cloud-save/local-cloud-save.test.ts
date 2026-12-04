import assert from "node:assert/strict";
import { build } from "esbuild";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const requireModule = createRequire(import.meta.url);
const entry = path.resolve(
  process.cwd(),
  "src/main/services/cloud-save/local-cloud-save.ts"
);

type Handler = (request: {
  method: "get" | "post" | "delete";
  url: string;
  params?: unknown;
  data?: unknown;
}) => Promise<{ value: unknown } | null>;

let handler: Handler;
let bundlePath: string;
let root: string;
let server: Server;
const files = new Map<string, Buffer>();

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

const webdav = (request: IncomingMessage, response: ServerResponse) => {
  void (async () => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      const key = url.pathname;

      if (request.method === "MKCOL") {
        response.writeHead(files.has(`${key}/`) ? 405 : 201).end();
        return;
      }
      if (request.method === "PUT") {
        files.set(key, await readBody(request));
        response.writeHead(201).end();
        return;
      }
      if (request.method === "HEAD") {
        const file = files.get(key);
        if (!file) {
          response.writeHead(404).end();
          return;
        }
        response
          .writeHead(200, { "Content-Length": String(file.length) })
          .end();
        return;
      }
      if (request.method === "GET") {
        const file = files.get(key);
        if (!file) {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, { "Content-Length": String(file.length) });
        response.end(file);
        return;
      }
      if (request.method === "DELETE") {
        const existed = files.delete(key);
        response.writeHead(existed ? 204 : 404).end();
        return;
      }
      response.writeHead(405).end();
    } catch {
      response.writeHead(500).end();
    }
  })();
};

const call = async (payload: Parameters<Handler>[0]) => {
  const result = await handler(payload);
  if (!result) throw new Error("Local handler did not intercept the request");
  return result.value;
};

const prepare = async (objectId: string, hash: string, sizeBytes: number) => {
  const response = (await call({
    method: "post",
    url: "/profile/cloud-saves/prepare-snapshot",
    data: {
      shop: "steam",
      objectId,
      snapshotHash: "b".repeat(64),
      platform: "linux",
      baseVersion: 0,
      customPathRawPaths: [],
      variants: [{ variantId: "1".repeat(64), kind: "default" }],
      files: [
        {
          variantId: "1".repeat(64),
          rawPath: "<winAppData>/Game",
          relativePath: "save.dat",
          hash,
          sizeBytes,
          lastModifiedAt: new Date().toISOString(),
        },
      ],
    },
  })) as { pendingSnapshotId: string; files: Array<{ uploadUrl: string }> };
  await fetch(response.files[0].uploadUrl, {
    method: "PUT",
    body: "save-data",
    headers: { "Content-Length": String(sizeBytes) },
  });
  return response.pendingSnapshotId;
};

const commit = (objectId: string, pendingSnapshotId: string) =>
  call({
    method: "post",
    url: "/profile/cloud-saves/commit-snapshot",
    data: { pendingSnapshotId, shop: "steam", objectId },
  }) as Promise<{ snapshotId: string; version: number }>;

describe("Local WebDAV cloud save handler", () => {
  let serverUrl = "";

  before(async () => {
    server = createServer(webdav);
    const listening = Promise.withResolvers<void>();
    server.listen(0, "127.0.0.1", listening.resolve);
    await listening.promise;
    const { port } = server.address() as AddressInfo;
    serverUrl = `http://127.0.0.1:${port}/dav/`;

    root = await mkdtemp(path.join(os.tmpdir(), "hydra-local-cloud-save-"));
    const output = await build({
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      format: "cjs",
      write: false,
      plugins: [
        {
          name: "stub-logger",
          setup(buildApi) {
            buildApi.onResolve({ filter: /\/logger$/ }, () => ({
              path: "logger",
              namespace: "stub",
            }));
            buildApi.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
              contents:
                "export const logger = { warn() {}, info() {}, error() {}, log() {} };",
              loader: "js",
            }));
          },
        },
      ],
    });
    bundlePath = path.join(root, "local-cloud-save.cjs");
    await writeFile(bundlePath, output.outputFiles[0].text);
    const loaded = requireModule(bundlePath) as {
      handleLocalCloudSaveRequest: Handler;
    };
    handler = loaded.handleLocalCloudSaveRequest;

    process.env.HYDRA_CLOUD_SAVE_WEBDAV_URL = serverUrl;
    process.env.HYDRA_CLOUD_SAVE_WEBDAV_USERNAME = "user";
    process.env.HYDRA_CLOUD_SAVE_WEBDAV_PASSWORD = "pass";
  });

  after(async () => {
    delete process.env.HYDRA_CLOUD_SAVE_WEBDAV_URL;
    delete process.env.HYDRA_CLOUD_SAVE_WEBDAV_USERNAME;
    delete process.env.HYDRA_CLOUD_SAVE_WEBDAV_PASSWORD;
    const closed = Promise.withResolvers<void>();
    server.close(() => closed.resolve());
    await closed.promise;
    await rm(root, { recursive: true, force: true });
  });

  it("prepares, uploads, commits and keeps a bounded receipt", async () => {
    files.clear();
    const pending = await prepare("game-1", "a".repeat(64), 9);
    assert.ok(
      files.has(`/dav/hydra-cloud-saves/blobs/steam/game-1/${"a".repeat(64)}`)
    );

    const first = await commit("game-1", pending);
    assert.equal(first.version, 1);
    const again = await commit("game-1", pending);
    assert.deepEqual(again, first);

    assert.ok(
      files.has(`/dav/hydra-cloud-saves/snapshots/${first.snapshotId}/v1.json`)
    );
    assert.ok(files.has(`/dav/hydra-cloud-saves/pending/steam/game-1.json`));

    const listed = (await call({
      method: "get",
      url: "/profile/cloud-saves/snapshots",
      params: { shop: "steam", objectId: "game-1" },
    })) as Array<{ version: number }>;
    assert.deepEqual(
      listed.map((snapshot) => snapshot.version),
      [1]
    );
  });

  it("keeps historical manifests across versions and deletes everything", async () => {
    files.clear();
    const pendingV1 = await prepare("game-2", "c".repeat(64), 9);
    await commit("game-2", pendingV1);

    const pendingV2 = await prepare("game-2", "d".repeat(64), 9);
    const v2 = await commit("game-2", pendingV2);
    assert.equal(v2.version, 2);
    const snapshotId = v2.snapshotId;

    assert.ok(
      files.has(`/dav/hydra-cloud-saves/snapshots/${snapshotId}/v1.json`)
    );
    assert.ok(
      files.has(`/dav/hydra-cloud-saves/snapshots/${snapshotId}/v2.json`)
    );

    const restored = (await call({
      method: "post",
      url: "/profile/cloud-saves/restore-previous-snapshot",
      data: { shop: "steam", objectId: "game-2" },
    })) as { version: number };
    assert.equal(restored.version, 3);
    const manifest = (await call({
      method: "get",
      url: "/profile/cloud-saves/snapshot-restore-manifest",
      params: { snapshotId },
    })) as {
      snapshot: { version: number };
      files: Array<{ hash: string }>;
    };
    assert.equal(manifest.snapshot.version, 3);
    assert.equal(manifest.files[0].hash, "c".repeat(64));

    await call({
      method: "delete",
      url: "/profile/cloud-saves/snapshots?shop=steam&objectId=game-2",
    });

    assert.equal(
      [...files.keys()].some((key) => key.includes("/game-2")),
      false
    );
    assert.equal(
      [...files.keys()].some((key) => key.includes("pending/steam/game-2")),
      false
    );
  });

  it("rejects a commit when an uploaded blob is missing", async () => {
    files.clear();
    const pending = await prepare("game-3", "e".repeat(64), 9);
    for (const key of [...files.keys()]) {
      if (key.includes("/blobs/")) files.delete(key);
    }
    await assert.rejects(
      () => commit("game-3", pending),
      /cloud_save_blob_missing/
    );
  });
});
