import type {
  GameRelease,
  GameReleaseEdition,
  GameReleaseStatus,
  GameReleasesPayload,
  GameReleaseDownloadResult,
  GameShop,
  GameArchiveSyncResult,
} from "@types";

import { logger } from "@main/services/logger";

import {
  gameReleaseExecutablesSublevel,
  gameReleaseSelectionsSublevel,
  gameReleasesSublevel,
  gamesSublevel,
  levelKeys,
} from "@main/level";

import {
  matchArchiveGame,
  type GameArchiveListItem,
} from "./game-archive-match";
import { updateGameRecord } from "./game-record-updater";

const EDITIONS = [
  "base",
  "deluxe",
  "ultimate",
  "goty",
  "complete",
  "repack",
  "modded",
  "collection",
  "demo",
] as const satisfies readonly GameReleaseEdition[];

const STATUSES = [
  "latest",
  "active",
  "superseded",
  "unavailable",
] as const satisfies readonly GameReleaseStatus[];

const isEdition = (value: string): value is GameReleaseEdition =>
  (EDITIONS as readonly string[]).includes(value);

const isStatus = (value: string): value is GameReleaseStatus =>
  (STATUSES as readonly string[]).includes(value);

interface GameArchiveConfig {
  baseUrl: string;
  token: string;
}

interface GameArchiveRelease {
  id: string;
  game_id: string;
  title: string;
  source: string;
  url: string;
  version: string;
  version_key: string;
  build_number: number;
  edition: string;
  is_special: boolean;
  base_game_id: string;
  mods: string[];
  tags: string[];
  languages: string[];
  size_bytes: number | null;
  status: string;
  first_seen: string;
  last_seen: string;
  downloaded_at: string;
  sha256?: string | null;
  source_hash?: string;
}

interface GameArchiveDetail {
  releases: GameArchiveRelease[];
  selection: { release: { id: string } | null } | null;
}

export class GameArchiveApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "GameArchiveApiError";
    this.status = status;
    this.code = code;
  }
}

// Kept for servers that only return the legacy prose detail.
const GAME_ARCHIVE_ERROR_MESSAGES = {
  alreadyQueued: "already has an active download request",
  notAvailable: "not available",
} as const;

export interface StoredGameArchiveSettings {
  url: string;
  token: string;
}

let storedSettings: StoredGameArchiveSettings | null = null;

export const setGameArchiveSettings = (
  settings: StoredGameArchiveSettings | null
) => {
  storedSettings = settings;
};

const getConfig = (): GameArchiveConfig | null => {
  const rawUrl =
    process.env.HYDRA_GAME_ARCHIVE_API_URL?.trim() ||
    process.env.GAME_ARCHIVE_API_URL?.trim() ||
    storedSettings?.url.trim();
  if (!rawUrl) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    logger.warn("Ignoring invalid HYDRA_GAME_ARCHIVE_API_URL");
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    logger.warn("HYDRA_GAME_ARCHIVE_API_URL must use http or https");
    return null;
  }

  return {
    baseUrl: url.href.endsWith("/") ? url.href : `${url.href}/`,
    token:
      process.env.HYDRA_GAME_ARCHIVE_API_TOKEN?.trim() ??
      process.env.GAME_ARCHIVE_API_TOKEN?.trim() ??
      storedSettings?.token ??
      "",
  };
};

export const isGameArchiveConfigured = () => getConfig() !== null;

const fetchJson = async <T>(
  config: GameArchiveConfig,
  path: string,
  init?: RequestInit
) => {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");
  if (config.token) headers.set("Authorization", `Bearer ${config.token}`);
  if (init?.body) headers.set("Content-Type", "application/json");

  const response = await fetch(new URL(path, config.baseUrl), {
    ...init,
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      detail?: unknown;
    } | null;
    const detail = body?.detail;
    let code: string | null = null;
    let message = "";
    if (typeof detail === "string") {
      message = detail;
    } else if (detail && typeof detail === "object") {
      const record = detail as Record<string, unknown>;
      if (typeof record.code === "string") code = record.code;
      if (typeof record.error === "string") message = record.error;
      else if (typeof record.message === "string") message = record.message;
      else message = JSON.stringify(detail);
    }
    throw new GameArchiveApiError(
      message || `Game Archive API returned ${response.status}`,
      response.status,
      code
    );
  }
  return (await response.json()) as T;
};

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

const releaseSha256 = (release: GameArchiveRelease) => {
  for (const candidate of [release.sha256, release.source_hash]) {
    if (typeof candidate === "string" && SHA256_PATTERN.test(candidate)) {
      return candidate.toLowerCase();
    }
  }
  return null;
};

const toRelease = (release: GameArchiveRelease): GameRelease => ({
  id: release.id,
  gameId: release.game_id,
  title: release.title,
  version: release.version,
  versionKey: release.version_key,
  buildNumber: release.build_number,
  edition: isEdition(release.edition) ? release.edition : "base",
  isSpecial: release.is_special,
  baseReleaseId: release.base_game_id,
  source: release.source,
  url: release.url,
  sizeBytes: typeof release.size_bytes === "number" ? release.size_bytes : null,
  sha256: releaseSha256(release),
  mods: release.mods,
  tags: release.tags,
  languages: release.languages,
  status: isStatus(release.status) ? release.status : "active",
  firstSeen: release.first_seen,
  lastSeen: release.last_seen,
  downloadedAt: release.downloaded_at,
});

const syncGame = async (
  config: GameArchiveConfig,
  game: { title: string; updateAvailable?: boolean },
  key: string
) => {
  const query = encodeURIComponent(game.title);
  const result = await fetchJson<{ games: GameArchiveListItem[] }>(
    config,
    `api/games?q=${query}&limit=60`
  );
  const match = matchArchiveGame(result.games ?? [], game.title);
  if (!match) return null;
  if (match.confidence < 1) {
    logger.info("Game Archive title matched approximately", {
      title: game.title,
      archiveTitle: match.game.title,
      confidence: match.confidence,
    });
  }
  const archiveGame = match.game;
  const detail = await fetchJson<GameArchiveDetail>(
    config,
    `api/games/${encodeURIComponent(archiveGame.id)}`
  );
  const releases = (detail.releases ?? []).map(toRelease);
  const current = await gameReleasesSublevel.get(key).catch(() => undefined);
  const changed = JSON.stringify(current ?? []) !== JSON.stringify(releases);
  if (changed) {
    if (releases.length > 0) {
      await gameReleasesSublevel.put(key, releases);
    } else {
      await gameReleasesSublevel.del(key);
    }
  }

  const currentSelection = await gameReleaseSelectionsSublevel
    .get(key)
    .catch(() => undefined);
  const archiveSelection = detail.selection?.release?.id ?? null;
  const nextSelection = releases.some(
    (release) => release.id === currentSelection
  )
    ? currentSelection
    : releases.some((release) => release.id === archiveSelection)
      ? archiveSelection
      : null;

  if (nextSelection) {
    if (nextSelection !== currentSelection) {
      await gameReleaseSelectionsSublevel.put(key, nextSelection);
    }
  } else if (currentSelection) {
    await gameReleaseSelectionsSublevel.del(key);
  }

  const selectedRelease =
    releases.find((release) => release.id === nextSelection) ?? null;
  const latestRelease =
    releases.find((release) => release.status === "latest") ?? null;
  const updateAvailable = Boolean(
    selectedRelease?.status === "superseded" &&
      latestRelease &&
      latestRelease.id !== selectedRelease.id
  );
  if ((game.updateAvailable ?? false) !== updateAvailable) {
    await updateGameRecord(key, () => ({ updateAvailable }));
  }

  return { archiveGame, releases, updated: changed };
};

export const syncGameArchiveReleases =
  async (): Promise<GameArchiveSyncResult> => {
    const config = getConfig();
    if (!config) {
      return {
        enabled: false,
        matched: 0,
        updated: 0,
        unmatched: 0,
        releaseCount: 0,
        error: "",
      };
    }

    // Store libraries can hold thousands of games; only custom games and
    // store games that already opted into releases sync in the background.
    const releaseKeys = new Set(
      (await gameReleasesSublevel.iterator().all()).map(([key]) => key)
    );
    const syncableGames = (await gamesSublevel.iterator().all())
      .map(([key, game]) => ({ key, game }))
      .filter(
        ({ key, game }) =>
          !game.isDeleted && (game.shop === "custom" || releaseKeys.has(key))
      );

    let matched = 0;
    let updated = 0;
    let releaseCount = 0;
    let unmatched = 0;
    let failed = 0;
    let firstError = "";

    for (const { key, game } of syncableGames) {
      try {
        const result = await syncGame(config, game, key);
        if (!result) {
          unmatched += 1;
          continue;
        }
        matched += 1;
        if (result.updated) updated += 1;
        releaseCount += result.releases.length;
      } catch (error) {
        failed += 1;
        if (!firstError) {
          firstError = error instanceof Error ? error.message : "sync failed";
        }
        logger.warn("Game Archive release sync failed", {
          title: game.title,
          error,
        });
      }
    }

    logger.info("Game Archive release sync finished", {
      matched,
      updated,
      unmatched,
      releaseCount,
      failed,
    });
    return {
      enabled: true,
      matched,
      updated,
      unmatched,
      releaseCount,
      error: failed > 0 ? `${failed} game(s) failed: ${firstError}` : "",
    };
  };

export const syncGameArchiveReleasesForGame = async (
  shop: GameShop,
  objectId: string
): Promise<GameArchiveSyncResult> => {
  const config = getConfig();
  if (!config) {
    return {
      enabled: false,
      matched: 0,
      updated: 0,
      unmatched: 0,
      releaseCount: 0,
      error: "",
    };
  }

  const key = levelKeys.game(shop, objectId);
  const game = await gamesSublevel.get(key).catch(() => undefined);
  if (!game || game.isDeleted) {
    return {
      enabled: true,
      matched: 0,
      updated: 0,
      unmatched: 1,
      releaseCount: 0,
      error: "",
    };
  }

  try {
    const result = await syncGame(config, game, key);
    if (!result) {
      return {
        enabled: true,
        matched: 0,
        updated: 0,
        unmatched: 1,
        releaseCount: 0,
        error: "",
      };
    }
    return {
      enabled: true,
      matched: 1,
      updated: result.updated ? 1 : 0,
      unmatched: 0,
      releaseCount: result.releases.length,
      error: "",
    };
  } catch (error) {
    return {
      enabled: true,
      matched: 0,
      updated: 0,
      unmatched: 0,
      releaseCount: 0,
      error: error instanceof Error ? error.message : "sync failed",
    };
  }
};

export const enqueueGameRelease = async (
  shop: GameShop,
  objectId: string,
  releaseId: string,
  outputDir = ""
): Promise<GameReleaseDownloadResult> => {
  const config = getConfig();
  if (!config) return { ok: false, error: "not_configured" };

  const key = levelKeys.game(shop, objectId);
  const [releases, game] = await Promise.all([
    gameReleasesSublevel.get(key).catch(() => undefined),
    gamesSublevel.get(key).catch(() => undefined),
  ]);
  const release = releases?.find((item) => item.id === releaseId);
  if (!release) return { ok: false, error: "unknown_release" };

  let archiveGameId = release.gameId?.trim() ?? "";
  if (!archiveGameId) {
    const query = encodeURIComponent(game?.title ?? release.title);
    const result = await fetchJson<{ games: GameArchiveListItem[] }>(
      config,
      `api/games?q=${query}&limit=60`
    );
    archiveGameId =
      matchArchiveGame(result.games ?? [], game?.title ?? release.title)?.game
        .id ?? "";
  }
  if (!archiveGameId) return { ok: false, error: "missing_archive_game" };

  try {
    const result = await fetchJson<{
      job_id: number;
      request_id: number;
      output_dir: string;
    }>(config, `api/games/${encodeURIComponent(archiveGameId)}/enqueue`, {
      method: "POST",
      body: JSON.stringify({
        release_id: release.id,
        output_dir: outputDir,
      }),
    });
    logger.info("Queued Game Archive release for download", {
      releaseId: release.id,
      jobId: result.job_id,
    });
    return {
      ok: true,
      jobId: result.job_id,
      requestId: result.request_id,
      gameId: archiveGameId,
      outputDir: result.output_dir,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "download failed";
    const code = error instanceof GameArchiveApiError ? error.code : null;
    if (
      code === "already_queued" ||
      message.includes(GAME_ARCHIVE_ERROR_MESSAGES.alreadyQueued)
    ) {
      return { ok: false, error: "already_queued" };
    }
    if (
      code === "queue_unavailable" ||
      (error instanceof GameArchiveApiError && error.status === 503) ||
      message.includes(GAME_ARCHIVE_ERROR_MESSAGES.notAvailable) ||
      message.includes("503")
    ) {
      return { ok: false, error: "queue_unavailable" };
    }
    logger.warn("Game Archive release download failed", {
      releaseId: release.id,
      error,
    });
    return { ok: false, error: "failed" };
  }
};

export interface GameArchiveDownloadState {
  job_id: number;
  state: string;
  error: string;
}

export const getGameArchiveDownloadState = async (
  requestId?: number,
  jobId?: number
): Promise<GameArchiveDownloadState | null> => {
  const config = getConfig();
  if (!config) return null;

  if (requestId) {
    try {
      return await fetchJson<GameArchiveDownloadState>(
        config,
        `api/downloads/${requestId}`
      );
    } catch (error) {
      if (!(error instanceof GameArchiveApiError && error.status === 404)) {
        throw error;
      }
    }
  }

  if (!jobId) return null;
  // Legacy fallback for servers without a by-id read endpoint.
  await fetchJson(config, "api/downloads/sync?limit=500", { method: "POST" });
  const rows = await fetchJson<GameArchiveDownloadState[]>(
    config,
    "api/downloads?limit=500"
  );
  return rows.find((row) => row.job_id === jobId) ?? null;
};

export const getGameArchiveDownloadRecord = async (
  requestId: number
): Promise<GameArchiveDownloadState | null> => {
  const config = getConfig();
  if (!config) return null;

  return fetchJson<GameArchiveDownloadState>(
    config,
    `api/downloads/${requestId}?persisted=true`
  );
};

export const syncGameArchiveDownloads = async (): Promise<boolean> => {
  const config = getConfig();
  if (!config) return false;

  try {
    await fetchJson(config, "api/downloads/sync?limit=500", { method: "POST" });
    return true;
  } catch (error) {
    logger.warn("Failed to sync Game Archive downloads", error);
    return false;
  }
};

export const cancelGameArchiveDownload = async (requestId: number) => {
  const config = getConfig();
  if (!config) return false;

  try {
    await fetchJson(config, `api/downloads/${requestId}/cancel`, {
      method: "POST",
    });
    return true;
  } catch (error) {
    logger.warn("Failed to cancel Game Archive download", {
      requestId,
      error,
    });
    return false;
  }
};

export const setGameReleaseExecutable = async (
  shop: GameShop,
  objectId: string,
  releaseId: string,
  executablePath: string
): Promise<Record<string, string>> => {
  const key = levelKeys.game(shop, objectId);
  const releases = await gameReleasesSublevel.get(key).catch(() => undefined);
  if (!releases?.some((release) => release.id === releaseId)) {
    throw new Error("Unknown game release");
  }

  const current = await gameReleaseExecutablesSublevel
    .get(key)
    .catch(() => undefined);
  const next = { ...(current ?? {}), [releaseId]: executablePath };
  await gameReleaseExecutablesSublevel.put(key, next);
  return next;
};

export const getGameArchiveReleases = async (
  shop: GameShop,
  objectId: string
): Promise<GameReleasesPayload> => {
  const key = levelKeys.game(shop, objectId);
  const [releases, selectedReleaseId, executablePaths] = await Promise.all([
    gameReleasesSublevel.get(key).catch(() => undefined),
    gameReleaseSelectionsSublevel.get(key).catch(() => undefined),
    gameReleaseExecutablesSublevel.get(key).catch(() => undefined),
  ]);
  return {
    releases: releases ?? [],
    selectedReleaseId: selectedReleaseId ?? null,
    executablePaths: executablePaths ?? {},
  };
};
