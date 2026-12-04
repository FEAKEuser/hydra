export type RemoteServiceKind = "webdav" | "gamearchive";

export interface RemoteServiceProbePayload {
  kind: RemoteServiceKind;
  url: string;
  username?: string;
  password?: string;
  token?: string;
}

export type RemoteProbeError =
  | "invalid_url"
  | "unauthorized"
  | "http_error"
  | "network_error";

export type RemoteProbeResult =
  | { ok: true }
  | { ok: false; error: RemoteProbeError; status?: number };
