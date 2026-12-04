import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { buildRemoteServiceSettings } from "./remote-service-settings.ts";

describe("Stored remote service settings", () => {
  it("maps WebDAV and Game Archive preferences", () => {
    assert.deepEqual(
      buildRemoteServiceSettings({
        webdavUrl: "https://dav.example/",
        webdavUsername: "user",
        webdavPassword: "pass",
        gameArchiveApiUrl: "http://127.0.0.1:8780/",
        gameArchiveApiToken: "token",
      }),
      {
        webdav: {
          url: "https://dav.example/",
          username: "user",
          password: "pass",
        },
        gameArchive: {
          url: "http://127.0.0.1:8780/",
          token: "token",
        },
        panSou: null,
      }
    );
  });

  it("maps the PanSou configuration", () => {
    assert.deepEqual(
      buildRemoteServiceSettings({
        pansouApiUrl: "http://127.0.0.1:8888/",
        pansouApiToken: "token",
      }).panSou,
      { url: "http://127.0.0.1:8888/", token: "token" }
    );
  });

  it("disables each service without a URL and defaults secrets", () => {
    assert.deepEqual(
      buildRemoteServiceSettings({ webdavUrl: "https://dav/" }),
      {
        webdav: { url: "https://dav/", username: "", password: "" },
        gameArchive: null,
        panSou: null,
      }
    );
    assert.deepEqual(buildRemoteServiceSettings(null), {
      webdav: null,
      gameArchive: null,
      panSou: null,
    });
  });
});
