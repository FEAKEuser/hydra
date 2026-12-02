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

const getWebDavConfig = (): WebDavConfig | null => {
  const rawUrl = process.env.HYDRA_CLOUD_SAVE_WEBDAV_URL?.trim();
  if (!rawUrl) return null;

  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("HYDRA_CLOUD_SAVE_WEBDAV_URL must use http or https");
  }

  const username = process.env.HYDRA_CLOUD_SAVE_WEBDAV_USERNAME ?? "";
  const password = process.env.HYDRA_CLOUD_SAVE_WEBDAV_PASSWORD ?? "";
  return {
    baseUrl: url.href.endsWith("/") ? url.href : `${url.href}/`,
    authorization: username
      ? `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
      : null,
  };
};

export const isLocalCloudSaveEnabled = () => getWebDavConfig() !== null;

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

const pendingPath = (pendingSnapshotId: string) =>
  `${CLOUD_SAVE_ROOT}pending/${encodeURIComponent(pendingSnapshotId)}.json`;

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
  await ensureCollection(config, `${CLOUD_SAVE_ROOT}pending/`);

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
  await putJson(config, pendingPath(pendingSnapshotId), pending);

  return {
    pendingSnapshotId,
    snapshotHash: request.snapshotHash,
    files,
  };
};

const commitSnapshot = async (
  config: WebDavConfig,
  data: unknown
): Promise<CommitSnapshotResponse> => {
  const pendingSnapshotId =
    data && typeof data === "object"
      ? (data as Record<string, unknown>).pendingSnapshotId
      : undefined;
  if (typeof pendingSnapshotId !== "string") {
    throw new Error("Invalid local Cloud Save commit request");
  }

  const pending = await readJson<PendingSnapshot>(
    config,
    pendingPath(pendingSnapshotId)
  );
  if (!pending) throw new Error("Local Cloud Save pending snapshot not found");
  if (pending.committed) return pending.committed;

  const state = await readJson<RemoteSnapshotSummary>(
    config,
    statePath(pending.shop, pending.objectId)
  );
  const snapshotId = state?.id ?? pendingSnapshotId;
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
    `${CLOUD_SAVE_ROOT}state/${encodeURIComponent(pending.shop)}/`
  );
  await putJson(config, snapshotPath(snapshotId), manifest);
  await putJson(config, statePath(pending.shop, pending.objectId), summary);
  pending.committed = response;
  await putJson(config, pendingPath(pendingSnapshotId), pending);
  return response;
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

const deleteSnapshots = async (config: WebDavConfig, url: string) => {
  const request = new URL(url, "http://localhost");
  const game = getGameParams({
    shop: request.searchParams.get("shop"),
    objectId: request.searchParams.get("objectId"),
  });
  if (!game) return null;

  await requestWebDav(
    config,
    statePath(game.shop, game.objectId),
    { method: "DELETE" },
    [404]
  );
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
