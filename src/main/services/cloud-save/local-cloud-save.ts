import { randomUUID } from "node:crypto";

import type {
  CommitSnapshotResponse,
  PrepareSnapshotFile,
  PrepareSnapshotRequest,
  PrepareSnapshotResponse,
  RemoteSnapshotSummary,
  RestoreDownloadUrlFile,
  RestoreManifestResponse,
  UserDetails,
} from "@types";

import { logger } from "../logger";

import { mapWithConcurrency } from "./map-with-concurrency";

const CLOUD_SAVE_API_PATH = "/profile/cloud-saves";
const CLOUD_SAVE_ROOT = "hydra-cloud-saves/";
const SUBSCRIPTION_EXPIRY = "9999-12-31T23:59:59.999Z";

interface LocalCloudSaveRequest {
  method: "get" | "post" | "delete";
  url: string;
  params?: unknown;
  data?: unknown;
}

interface LocalCloudSaveResult {
  value: unknown;
}

interface PendingSnapshot extends PrepareSnapshotRequest {
  pendingSnapshotId: string;
  createdAt: string;
  committed?: CommitSnapshotResponse;
}

interface WebDavConfig {
  baseUrl: string;
  authorization: string | null;
}

type WebDavRequestInit = Omit<RequestInit, "headers"> & {
  headers?: Record<string, string>;
};

export interface StoredLocalCloudSaveSettings {
  url: string;
  username: string;
  password: string;
}

let storedSettings: StoredLocalCloudSaveSettings | null = null;

export const setLocalCloudSaveSettings = (
  settings: StoredLocalCloudSaveSettings | null
) => {
  storedSettings = settings;
};

const getWebDavConfig = (): WebDavConfig | null => {
  const rawUrl =
    process.env.HYDRA_CLOUD_SAVE_WEBDAV_URL?.trim() ||
    storedSettings?.url.trim();
  if (!rawUrl) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    logger.warn("Ignoring invalid HYDRA_CLOUD_SAVE_WEBDAV_URL");
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    logger.warn("HYDRA_CLOUD_SAVE_WEBDAV_URL must use http or https");
    return null;
  }
  if (url.protocol === "http:") {
    logger.warn(
      "HYDRA_CLOUD_SAVE_WEBDAV_URL uses plain http; credentials and save data are not encrypted in transit"
    );
  }

  const username =
    process.env.HYDRA_CLOUD_SAVE_WEBDAV_USERNAME ??
    storedSettings?.username ??
    "";
  const password =
    process.env.HYDRA_CLOUD_SAVE_WEBDAV_PASSWORD ??
    storedSettings?.password ??
    "";
  return {
    baseUrl: url.href.endsWith("/") ? url.href : `${url.href}/`,
    authorization: username
      ? `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
      : null,
  };
};

export const isLocalCloudSaveEnabled = () => getWebDavConfig() !== null;

export const getLocalCloudSaveAuthorization = (): string | null =>
  getWebDavConfig()?.authorization ?? null;

export const getLocalCloudSaveUser = (): UserDetails | null => {
  if (!isLocalCloudSaveEnabled()) return null;

  return {
    id: "local-webdav",
    username: "local",
    email: null,
    displayName: "Local",
    profileImageUrl: null,
    backgroundImageUrl: null,
    profileVisibility: "PRIVATE",
    allowCloudGifts: false,
    souvenirsVisibility: "PRIVATE",
    bio: "",
    workwondersJwt: "",
    subscription: {
      id: "local-webdav",
      status: "active",
      plan: { id: "local-webdav", name: "Local WebDAV" },
      expiresAt: SUBSCRIPTION_EXPIRY,
      paymentMethod: "pix",
    },
    karma: 0,
    quirks: { backupsPerGameLimit: 0 },
  };
};

const statePath = (shop: string, objectId: string) =>
  `${CLOUD_SAVE_ROOT}state/${encodeURIComponent(shop)}/${encodeURIComponent(objectId)}.json`;

const snapshotPath = (snapshotId: string) =>
  `${CLOUD_SAVE_ROOT}snapshots/${encodeURIComponent(snapshotId)}.json`;

const versionedSnapshotPath = (snapshotId: string, version: number) =>
  `${CLOUD_SAVE_ROOT}snapshots/${encodeURIComponent(snapshotId)}/v${version}.json`;

const indexKey = (shop: string, objectId: string) =>
  `${encodeURIComponent(shop)}/${encodeURIComponent(objectId)}`;

const indexPath = (shop: string, objectId: string) =>
  `${CLOUD_SAVE_ROOT}index/${indexKey(shop, objectId)}.json`;

const pendingPath = (shop: string, objectId: string) =>
  `${CLOUD_SAVE_ROOT}pending/${indexKey(shop, objectId)}.json`;

const blobPath = (shop: string, objectId: string, hash: string) =>
  `${CLOUD_SAVE_ROOT}blobs/${encodeURIComponent(shop)}/${encodeURIComponent(objectId)}/${hash}`;

const getWebDavHeaders = (config: WebDavConfig, contentType?: string) => ({
  ...(config.authorization ? { Authorization: config.authorization } : {}),
  ...(contentType ? { "Content-Type": contentType } : {}),
});

const requestWebDav = async (
  config: WebDavConfig,
  path: string,
  init: WebDavRequestInit = {},
  acceptedStatuses: readonly number[] = []
) => {
  const response = await fetch(new URL(path, config.baseUrl), {
    ...init,
    headers: {
      ...getWebDavHeaders(
        config,
        init.body === undefined ? undefined : "application/octet-stream"
      ),
      ...init.headers,
    },
  });

  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    throw new Error(
      `WebDAV ${init.method ?? "GET"} ${path} failed with ${response.status}`
    );
  }
  return response;
};

const readJson = async <T>(
  config: WebDavConfig,
  path: string
): Promise<T | null> => {
  const response = await requestWebDav(config, path, {}, [404]);
  if (response.status === 404) return null;
  return (await response.json()) as T;
};

const putJson = async (config: WebDavConfig, path: string, value: unknown) => {
  await requestWebDav(config, path, {
    method: "PUT",
    headers: getWebDavHeaders(config, "application/json"),
    body: JSON.stringify(value),
  });
};

const ensureCollection = async (config: WebDavConfig, path: string) => {
  const segments = path.split("/").filter(Boolean);
  for (let index = 1; index <= segments.length; index += 1) {
    const collection = `${segments.slice(0, index).join("/")}/`;
    await requestWebDav(config, collection, { method: "MKCOL" }, [405]);
  }
};

const getGameParams = (params: unknown) => {
  if (!params || typeof params !== "object") return null;
  const { shop, objectId } = params as Record<string, unknown>;
  if (typeof shop !== "string" || typeof objectId !== "string") return null;
  return { shop, objectId };
};

const prepareSnapshot = async (
  config: WebDavConfig,
  data: unknown
): Promise<PrepareSnapshotResponse> => {
  const request = data as PrepareSnapshotRequest;
  if (
    !request ||
    typeof request !== "object" ||
    typeof request.shop !== "string" ||
    typeof request.objectId !== "string" ||
    !Array.isArray(request.files) ||
    typeof request.snapshotHash !== "string"
  ) {
    throw new Error("Invalid local Cloud Save prepare request");
  }

  const activeState = await readJson<RemoteSnapshotSummary>(
    config,
    statePath(request.shop, request.objectId)
  );
  const activeManifest = activeState
    ? await readJson<RestoreManifestResponse>(
        config,
        snapshotPath(activeState.id)
      )
    : null;
  const existing = new Map(
    (activeManifest?.files ?? []).map((file) => [
      JSON.stringify([file.variantId, file.rawPath, file.relativePath]),
      file,
    ])
  );

  await ensureCollection(
    config,
    `${CLOUD_SAVE_ROOT}blobs/${encodeURIComponent(request.shop)}/${encodeURIComponent(request.objectId)}/`
  );
  await ensureCollection(
    config,
    `${CLOUD_SAVE_ROOT}pending/${encodeURIComponent(request.shop)}/`
  );

  const files: PrepareSnapshotFile[] = request.files.map((file) => {
    const key = JSON.stringify([
      file.variantId,
      file.rawPath,
      file.relativePath,
    ]);
    const previous = existing.get(key);
    if (previous?.hash === file.hash && previous.sizeBytes === file.sizeBytes) {
      return {
        variantId: file.variantId,
        rawPath: file.rawPath,
        relativePath: file.relativePath,
        status: "skip",
      };
    }

    return {
      variantId: file.variantId,
      rawPath: file.rawPath,
      relativePath: file.relativePath,
      status: "upload",
      uploadUrl: new URL(
        blobPath(request.shop, request.objectId, file.hash),
        config.baseUrl
      ).href,
      requiredHeaders: {
        "Content-Length": String(file.sizeBytes),
        "x-amz-checksum-sha256": Buffer.from(file.hash, "hex").toString(
          "base64"
        ),
      },
    };
  });

  const pendingSnapshotId = randomUUID();
  const pending: PendingSnapshot = {
    ...request,
    pendingSnapshotId,
    createdAt: new Date().toISOString(),
  };
  await putJson(config, pendingPath(request.shop, request.objectId), pending);

  return {
    pendingSnapshotId,
    snapshotHash: request.snapshotHash,
    files,
  };
};

const verifyPendingBlobs = async (
  config: WebDavConfig,
  pending: PendingSnapshot
) => {
  await mapWithConcurrency(pending.files, 8, async (file) => {
    const response = await requestWebDav(
      config,
      blobPath(pending.shop, pending.objectId, file.hash),
      { method: "HEAD" },
      [404]
    );
    if (response.status === 404) {
      throw new Error(`cloud_save_blob_missing:${file.hash}`);
    }
    const contentLength = response.headers.get("content-length");
    if (contentLength !== null && Number(contentLength) !== file.sizeBytes) {
      throw new Error(`cloud_save_blob_size_mismatch:${file.hash}`);
    }
  });
};

const commitSnapshot = async (
  config: WebDavConfig,
  data: unknown
): Promise<CommitSnapshotResponse> => {
  const payload =
    data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const pendingSnapshotId = payload?.pendingSnapshotId;
  const shop = payload?.shop;
  const objectId = payload?.objectId;
  if (
    typeof pendingSnapshotId !== "string" ||
    typeof shop !== "string" ||
    typeof objectId !== "string"
  ) {
    throw new Error("Invalid local Cloud Save commit request");
  }

  const pendingFile = pendingPath(shop, objectId);
  const pending = await readJson<PendingSnapshot>(config, pendingFile);
  if (
    !pending ||
    pending.pendingSnapshotId !== pendingSnapshotId ||
    !Array.isArray(pending.files)
  ) {
    throw new Error("Local Cloud Save pending snapshot not found");
  }
  if (pending.committed) return pending.committed;

  await verifyPendingBlobs(config, pending);

  const state = await readJson<RemoteSnapshotSummary>(
    config,
    statePath(pending.shop, pending.objectId)
  );
  const snapshotId = state?.id ?? randomUUID();
  const version = (state?.version ?? 0) + 1;
  const totalSizeBytes = pending.files.reduce(
    (total, file) => total + file.sizeBytes,
    0
  );
  const response: CommitSnapshotResponse = {
    snapshotId,
    version,
    fileCount: pending.files.length,
    totalSizeBytes,
    aggregateHash: pending.snapshotHash,
  };
  const manifest: RestoreManifestResponse = {
    snapshot: {
      id: snapshotId,
      version,
      shop: pending.shop,
      objectId: pending.objectId,
    },
    customPathRawPaths: pending.customPathRawPaths ?? [],
    variants: pending.variants,
    files: pending.files,
  };
  const summary: RemoteSnapshotSummary = {
    id: snapshotId,
    version,
    createdAt: state?.createdAt ?? pending.createdAt,
    updatedAt: new Date().toISOString(),
    fileCount: response.fileCount,
    totalSizeBytes,
    aggregateHash: response.aggregateHash,
  };

  await ensureCollection(config, `${CLOUD_SAVE_ROOT}snapshots/`);
  await ensureCollection(
    config,
    `${CLOUD_SAVE_ROOT}snapshots/${encodeURIComponent(snapshotId)}/`
  );
  await ensureCollection(
    config,
    `${CLOUD_SAVE_ROOT}index/${encodeURIComponent(pending.shop)}/`
  );
  await ensureCollection(
    config,
    `${CLOUD_SAVE_ROOT}state/${encodeURIComponent(pending.shop)}/`
  );
  await putJson(config, versionedSnapshotPath(snapshotId, version), manifest);
  await putJson(config, snapshotPath(snapshotId), manifest);
  const index =
    (await readJson<RemoteSnapshotSummary[]>(
      config,
      indexPath(pending.shop, pending.objectId)
    )) ?? [];
  const nextIndex = [
    summary,
    ...index.filter(
      (entry) => !(entry.id === snapshotId && entry.version === version)
    ),
  ];
  await putJson(config, indexPath(pending.shop, pending.objectId), nextIndex);
  await putJson(config, statePath(pending.shop, pending.objectId), summary);
  pending.committed = response;
  await putJson(config, pendingFile, pending);
  return response;
};

const restorePreviousSnapshot = async (
  config: WebDavConfig,
  data: unknown
): Promise<RemoteSnapshotSummary> => {
  const payload =
    data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const shop = payload?.shop;
  const objectId = payload?.objectId;
  if (typeof shop !== "string" || typeof objectId !== "string") {
    throw new Error("Invalid local Cloud Save restore request");
  }

  const state = await readJson<RemoteSnapshotSummary>(
    config,
    statePath(shop, objectId)
  );
  if (!state || state.version <= 1) {
    throw new Error("Local Cloud Save has no previous version");
  }

  const index = (await readJson<RemoteSnapshotSummary[]>(
    config,
    indexPath(shop, objectId)
  )) ?? [state];
  const targetVersion = state.version - 1;
  const target =
    index.find(
      (entry) => entry.id === state.id && entry.version === targetVersion
    ) ?? null;
  const manifest = await readJson<RestoreManifestResponse>(
    config,
    versionedSnapshotPath(state.id, targetVersion)
  );
  if (!target || !manifest || !Array.isArray(manifest.files)) {
    throw new Error("Local Cloud Save previous snapshot not found");
  }

  const newVersion =
    Math.max(state.version, ...index.map((entry) => entry.version)) + 1;
  const totalSizeBytes = manifest.files.reduce(
    (total, file) => total + file.sizeBytes,
    0
  );
  const summary: RemoteSnapshotSummary = {
    id: state.id,
    version: newVersion,
    createdAt: state.createdAt,
    updatedAt: new Date().toISOString(),
    fileCount: manifest.files.length,
    totalSizeBytes,
    aggregateHash: target.aggregateHash,
  };
  const nextManifest: RestoreManifestResponse = {
    ...manifest,
    snapshot: { ...manifest.snapshot, version: newVersion },
  };

  await ensureCollection(
    config,
    `${CLOUD_SAVE_ROOT}snapshots/${encodeURIComponent(state.id)}/`
  );
  await putJson(
    config,
    versionedSnapshotPath(state.id, newVersion),
    nextManifest
  );
  await putJson(config, snapshotPath(state.id), nextManifest);
  await putJson(config, indexPath(shop, objectId), [summary, ...index]);
  await putJson(config, statePath(shop, objectId), summary);
  return summary;
};

const listSnapshots = async (
  config: WebDavConfig,
  params: unknown
): Promise<RemoteSnapshotSummary[]> => {
  const game = getGameParams(params);
  if (!game) return [];
  const state = await readJson<RemoteSnapshotSummary>(
    config,
    statePath(game.shop, game.objectId)
  );
  return state ? [state] : [];
};

const restoreManifest = async (
  config: WebDavConfig,
  params: unknown
): Promise<RestoreManifestResponse> => {
  const snapshotId =
    params && typeof params === "object"
      ? (params as Record<string, unknown>).snapshotId
      : undefined;
  if (typeof snapshotId !== "string") {
    throw new Error("Invalid local Cloud Save manifest request");
  }

  const manifest = await readJson<RestoreManifestResponse>(
    config,
    snapshotPath(snapshotId)
  );
  if (!manifest) throw new Error("Local Cloud Save snapshot not found");
  return manifest;
};

const downloadUrls = async (
  config: WebDavConfig,
  params: unknown
): Promise<RestoreDownloadUrlFile[]> => {
  const manifest = await restoreManifest(config, params);
  return manifest.files.map((file) => ({
    ...file,
    downloadUrl: new URL(
      blobPath(manifest.snapshot.shop, manifest.snapshot.objectId, file.hash),
      config.baseUrl
    ).href,
  }));
};

const deleteWebDavFile = async (config: WebDavConfig, path: string) => {
  await requestWebDav(config, path, { method: "DELETE" }, [404]);
};

const deleteSnapshots = async (config: WebDavConfig, url: string) => {
  const request = new URL(url, "http://localhost");
  const game = getGameParams({
    shop: request.searchParams.get("shop"),
    objectId: request.searchParams.get("objectId"),
  });
  if (!game) return null;

  const state = await readJson<RemoteSnapshotSummary>(
    config,
    statePath(game.shop, game.objectId)
  );
  const index =
    (await readJson<RemoteSnapshotSummary[]>(
      config,
      indexPath(game.shop, game.objectId)
    )) ?? (state ? [state] : []);
  const summaries = new Map<string, RemoteSnapshotSummary>();
  for (const entry of state ? [state, ...index] : index) {
    summaries.set(`${entry.id}:${entry.version}`, entry);
  }

  const blobs = new Set<string>();
  for (const summary of summaries.values()) {
    for (const path of [
      versionedSnapshotPath(summary.id, summary.version),
      snapshotPath(summary.id),
    ]) {
      const manifest = await readJson<RestoreManifestResponse>(config, path);
      for (const file of manifest?.files ?? []) blobs.add(file.hash);
    }
  }

  for (const summary of summaries.values()) {
    await deleteWebDavFile(
      config,
      versionedSnapshotPath(summary.id, summary.version)
    );
  }
  for (const snapshotId of new Set(
    [...summaries.values()].map((summary) => summary.id)
  )) {
    await deleteWebDavFile(config, snapshotPath(snapshotId));
  }
  for (const hash of blobs) {
    await deleteWebDavFile(config, blobPath(game.shop, game.objectId, hash));
  }
  await deleteWebDavFile(config, statePath(game.shop, game.objectId));
  await deleteWebDavFile(config, indexPath(game.shop, game.objectId));
  await deleteWebDavFile(config, pendingPath(game.shop, game.objectId));
  return null;
};

export const handleLocalCloudSaveRequest = async (
  request: LocalCloudSaveRequest
): Promise<LocalCloudSaveResult | null> => {
  const config = getWebDavConfig();
  if (!config) return null;

  const path = new URL(request.url, "http://localhost").pathname;
  if (!path.startsWith(`${CLOUD_SAVE_API_PATH}/`)) return null;

  const endpoint = path.slice(CLOUD_SAVE_API_PATH.length + 1);
  switch (`${request.method}:${endpoint}`) {
    case "get:snapshots":
      return { value: await listSnapshots(config, request.params) };
    case "get:snapshot-restore-manifest":
      return { value: await restoreManifest(config, request.params) };
    case "get:snapshot-download-urls":
      return { value: await downloadUrls(config, request.params) };
    case "post:restore-previous-snapshot":
      return { value: await restorePreviousSnapshot(config, request.data) };
    case "post:prepare-snapshot":
      return { value: await prepareSnapshot(config, request.data) };
    case "post:commit-snapshot":
      return { value: await commitSnapshot(config, request.data) };
    case "delete:snapshots":
      return { value: await deleteSnapshots(config, request.url) };
    default:
      throw new Error(
        `Local Cloud Save endpoint not implemented: ${request.method} ${path}`
      );
  }
};
