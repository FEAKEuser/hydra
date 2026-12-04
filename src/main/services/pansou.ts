import type { PanSouLink, PanSouSearchResult } from "@types";

export interface StoredPanSouSettings {
  url: string;
  token: string;
}

let storedSettings: StoredPanSouSettings | null = null;

export const setPanSouSettings = (settings: StoredPanSouSettings | null) => {
  storedSettings = settings;
};

const getConfig = () => {
  const rawUrl =
    process.env.HYDRA_PANSOU_API_URL?.trim() || storedSettings?.url.trim();
  if (!rawUrl) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  return {
    baseUrl: url.href.endsWith("/") ? url.href : `${url.href}/`,
    token:
      process.env.HYDRA_PANSOU_API_TOKEN?.trim() ?? storedSettings?.token ?? "",
  };
};

export const isPanSouConfigured = () => getConfig() !== null;

const toLink = (value: unknown): PanSouLink | null => {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.url !== "string" || !record.url) return null;
  return {
    url: record.url,
    password: typeof record.password === "string" ? record.password : "",
    note: typeof record.note === "string" ? record.note : "",
    datetime: typeof record.datetime === "string" ? record.datetime : "",
    source: typeof record.source === "string" ? record.source : "",
    images: Array.isArray(record.images)
      ? record.images.filter(
          (image): image is string => typeof image === "string"
        )
      : [],
  };
};

export const searchPanSou = async (
  query: string
): Promise<PanSouSearchResult> => {
  const config = getConfig();
  if (!config) return { configured: false, total: 0, groups: {} };
  if (!query.trim()) return { configured: true, total: 0, groups: {} };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.token) headers.Authorization = `Bearer ${config.token}`;

  const response = await fetch(new URL("api/search", config.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({ kw: query.trim(), res: "merge" }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`PanSou search failed with ${response.status}`);
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const merged = payload.merged_by_type;
  const groups: Record<string, PanSouLink[]> = {};
  if (merged && typeof merged === "object") {
    for (const [diskType, links] of Object.entries(
      merged as Record<string, unknown>
    )) {
      if (!Array.isArray(links)) continue;
      const normalized = links.flatMap((link) => {
        const mapped = toLink(link);
        return mapped ? [mapped] : [];
      });
      if (normalized.length > 0) groups[diskType] = normalized;
    }
  }

  const total =
    typeof payload.total === "number"
      ? payload.total
      : Object.values(groups).reduce((sum, links) => sum + links.length, 0);

  return { configured: true, total, groups };
};
