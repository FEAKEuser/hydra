import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { probeGameArchive, probeWebDav } from "./remote-service-probe.ts";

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
    await run(`http://127.0.0.1:${port}/`);
  } finally {
    const closed = Promise.withResolvers<void>();
    server.close(() => closed.resolve());
    await closed.promise;
  }
};

describe("Remote service probes", () => {
  it("accepts a WebDAV multistatus response with Basic auth", async () => {
    let authorization = "";
    await withServer(
      (request, response) => {
        authorization = request.headers.authorization ?? "";
        response.writeHead(207).end();
      },
      async (baseUrl) => {
        const result = await probeWebDav({
          url: baseUrl,
          username: "user",
          password: "pass",
        });
        assert.deepEqual(result, { ok: true });
      }
    );
    assert.equal(
      authorization,
      `Basic ${Buffer.from("user:pass").toString("base64")}`
    );
  });

  it("reports invalid WebDAV credentials", async () => {
    await withServer(
      (_request, response) => response.writeHead(401).end(),
      async (baseUrl) => {
        const result = await probeWebDav({
          url: baseUrl,
          username: "user",
          password: "wrong",
        });
        assert.equal(result.ok, false);
        assert.equal(result.ok ? null : result.error, "unauthorized");
      }
    );
  });

  it("reports an invalid URL without a request", async () => {
    assert.deepEqual(
      await probeWebDav({ url: "not a url", username: "", password: "" }),
      {
        ok: false,
        error: "invalid_url",
      }
    );
    assert.deepEqual(await probeGameArchive({ url: "ftp://host", token: "" }), {
      ok: false,
      error: "invalid_url",
    });
  });

  it("accepts a Game Archive stats response with a bearer token", async () => {
    let authorization = "";
    await withServer(
      (request, response) => {
        authorization = request.headers.authorization ?? "";
        response.writeHead(200).end("{}");
      },
      async (baseUrl) => {
        const result = await probeGameArchive({
          url: baseUrl,
          token: "secret",
        });
        assert.deepEqual(result, { ok: true });
      }
    );
    assert.equal(authorization, "Bearer secret");
  });

  it("reports a rejected Game Archive token", async () => {
    await withServer(
      (_request, response) => response.writeHead(401).end(),
      async (baseUrl) => {
        const result = await probeGameArchive({ url: baseUrl, token: "bad" });
        assert.equal(result.ok, false);
        assert.equal(result.ok ? null : result.error, "unauthorized");
      }
    );
  });

  it("reports unreachable hosts as network errors", async () => {
    const result = await probeGameArchive({
      url: "http://127.0.0.1:1/",
      token: "",
    });
    assert.equal(result.ok, false);
    assert.equal(result.ok ? null : result.error, "network_error");
  });
});
