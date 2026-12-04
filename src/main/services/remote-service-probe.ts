import type { RemoteProbeResult } from "@types";

const parseBaseUrl = (rawUrl: string) => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
};

const isAuthFailure = (status: number) => status === 401 || status === 403;

export const probeWebDav = async ({
  url,
  username,
  password,
}: {
  url: string;
  username: string;
  password: string;
}): Promise<RemoteProbeResult> => {
  const baseUrl = parseBaseUrl(url);
  if (!baseUrl) return { ok: false, error: "invalid_url" };

  const headers: Record<string, string> = { Depth: "0" };
  if (username) {
    headers.Authorization = `Basic ${Buffer.from(
      `${username}:${password}`
    ).toString("base64")}`;
  }

  try {
    const response = await fetch(baseUrl, {
      method: "PROPFIND",
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok || response.status === 207) return { ok: true };
    if (isAuthFailure(response.status)) {
      return { ok: false, error: "unauthorized", status: response.status };
    }
    return { ok: false, error: "http_error", status: response.status };
  } catch {
    return { ok: false, error: "network_error" };
  }
};

export const probeGameArchive = async ({
  url,
  token,
}: {
  url: string;
  token: string;
}): Promise<RemoteProbeResult> => {
  const baseUrl = parseBaseUrl(url);
  if (!baseUrl) return { ok: false, error: "invalid_url" };

  try {
    const response = await fetch(new URL("api/stats", baseUrl), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return { ok: true };
    if (isAuthFailure(response.status)) {
      return { ok: false, error: "unauthorized", status: response.status };
    }
    return { ok: false, error: "http_error", status: response.status };
  } catch {
    return { ok: false, error: "network_error" };
  }
};
