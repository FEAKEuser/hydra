import type { RemoteProbeResult, RemoteServiceProbePayload } from "@types";

import {
  probeGameArchive,
  probeWebDav,
} from "@main/services/remote-service-probe";

import { registerEvent } from "../register-event";

const testRemoteServiceConnection = async (
  _event: Electron.IpcMainInvokeEvent,
  payload: RemoteServiceProbePayload
): Promise<RemoteProbeResult> => {
  if (payload.kind === "webdav") {
    return probeWebDav({
      url: payload.url,
      username: payload.username ?? "",
      password: payload.password ?? "",
    });
  }
  if (payload.kind === "gamearchive") {
    return probeGameArchive({ url: payload.url, token: payload.token ?? "" });
  }
  return { ok: false, error: "invalid_url" };
};

registerEvent("testRemoteServiceConnection", testRemoteServiceConnection);
