import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { searchPanSou, setPanSouSettings } from "./pansou.ts";

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
};

describe("PanSou search", () => {
  let serverUrl = "";
  let authorization = "";
  let lastBody = "";
  const server = createServer(
    (request: IncomingMessage, response: ServerResponse) => {
      void (async () => {
        lastBody = await readBody(request);
        authorization = request.headers.authorization ?? "";
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            total: 2,
            merged_by_type: {
              quark: [
                {
                  url: "https://pan.quark.cn/s/abc",
                  password: "",
                  note: "Game repack",
                  datetime: "2026-01-01T00:00:00Z",
                  source: "plugin:pansou",
                  images: [],
                },
              ],
              magnet: [
                {
                  url: "magnet:?xt=urn:btih:abc",
                  note: "Game",
                },
              ],
            },
          })
        );
      })();
    }
  );

  before(async () => {
    const listening = Promise.withResolvers<void>();
    server.listen(0, "127.0.0.1", listening.resolve);
    await listening.promise;
    const { port } = server.address() as AddressInfo;
    serverUrl = `http://127.0.0.1:${port}/`;
    setPanSouSettings({ url: serverUrl, token: "token" });
  });

  after(async () => {
    setPanSouSettings(null);
    const closed = Promise.withResolvers<void>();
    server.close(() => closed.resolve());
    await closed.promise;
  });

  it("posts the query and groups links by disk type", async () => {
    const result = await searchPanSou("Elden Ring");
    assert.equal(result.configured, true);
    assert.equal(result.total, 2);
    assert.deepEqual(Object.keys(result.groups).sort(), ["magnet", "quark"]);
    assert.equal(result.groups.quark[0].url, "https://pan.quark.cn/s/abc");
    assert.equal(result.groups.magnet[0].url, "magnet:?xt=urn:btih:abc");
    assert.equal(authorization, "Bearer token");
    assert.deepEqual(JSON.parse(lastBody), { kw: "Elden Ring", res: "merge" });
  });

  it("does not call the API without a configured URL", async () => {
    setPanSouSettings(null);
    assert.deepEqual(await searchPanSou("Elden Ring"), {
      configured: false,
      total: 0,
      groups: {},
    });
    setPanSouSettings({ url: serverUrl, token: "token" });
  });
});
