import { removeDiacritics } from "@shared";
import type {
  GameRelease,
  GameReleaseEdition,
  GameReleaseStatus,
  GameReleasesPayload,
  GameReleaseDownloadResult,
  GameShop,
  GameArchiveSyncResult,
} from "@types";

import {
  gameReleaseExecutablesSublevel,
  gameReleaseSelectionsSublevel,
  gameReleasesSublevel,
  gamesSublevel,
  levelKeys,
} from "@main/level";
import { logger } from "@main/services/logger";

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

interface GameArchiveListItem {
  id: string;
  title: string;
  normalized_title: string;
  aliases: string[];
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
}

interface GameArchiveDetail {
  releases: GameArchiveRelease[];
  selection: { release: { id: string } | null } | null;
}

const normalizeTitle = (value: string) =>
  removeDiacritics(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const getConfig = (): GameArchiveConfig | null => {
  const rawUrl =
    process.env.HYDRA_GAME_ARCHIVE_API_URL?.trim() ||
    process.env.GAME_ARCHIVE_API_URL?.trim();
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
    let detail = "";
    try {
      const body = (await response.json()) as { detail?: unknown };
      detail =
        typeof body.detail === "string"
          ? body.detail
          : body.detail
            ? JSON.stringify(body.detail)
            : "";
    } catch {
      // The status code is still useful when the API does not return JSON.
    }
    throw new Error(detail || `Game Archive API returned ${response.status}`);
  }
  return (await response.json()) as T;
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
  mods: release.mods,
  tags: release.tags,
  languages: release.languages,
  status: isStatus(release.status) ? release.status : "active",
  firstSeen: release.first_seen,
  lastSeen: release.last_seen,
  downloadedAt: release.downloaded_at,
});

const findArchiveGame = (games: GameArchiveListItem[], title: string) => {
  const normalizedTitle = normalizeTitle(title);
  return games.find(
    (game) =>
      normalizeTitle(game.normalized_title) === normalizedTitle ||
      game.aliases.some((alias) => normalizeTitle(alias) === normalizedTitle)
  );
};

const syncGame = async (
  config: GameArchiveConfig,
  game: { title: string },
  key: string
) => {
  const query = encodeURIComponent(game.title);
  const result = await fetchJson<{ games: GameArchiveListItem[] }>(
    config,
    `api/games?q=${query}&limit=60`
  );
  const archiveGame = findArchiveGame(result.games ?? [], game.title);
  if (!archiveGame) return null;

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

    const customGames = (await gamesSublevel.iterator().all())
      .map(([key, game]) => ({ key, game }))
      .filter(({ game }) => game.shop === "custom" && !game.isDeleted);

    let matched = 0;
    let updated = 0;
    let releaseCount = 0;
    let unmatched = 0;

    for (const { key, game } of customGames) {
      try {
        const result = await syncGame(config, { title: game.title }, key);
        if (!result) {
          unmatched += 1;
          continue;
        }
        matched += 1;
        if (result.updated) updated += 1;
        releaseCount += result.releases.length;
      } catch (error) {
        logger.warn("Game Archive release sync failed", {
          title: game.title,
          error,
        });
        return {
          enabled: true,
          matched,
          updated,
          unmatched,
          releaseCount,
          error: error instanceof Error ? error.message : "sync failed",
        };
      }
    }

    logger.info("Game Archive release sync finished", {
      matched,
      updated,
      unmatched,
      releaseCount,
    });
    return {
      enabled: true,
      matched,
      updated,
      unmatched,
      releaseCount,
      error: "",
    };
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
      findArchiveGame(result.games ?? [], game?.title ?? release.title)?.id ??
      "";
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
    if (message.includes("already has an active download request")) {
      return { ok: false, error: "already_queued" };
    }
    if (message.includes("not available") || message.includes("503")) {
      return { ok: false, error: "queue_unavailable" };
    }
    logger.warn("Game Archive release download failed", {
      releaseId: release.id,
      error,
    });
    return { ok: false, error: "failed" };
  }
};

export const getGameArchiveDownloadState = async (jobId: number) => {
  const config = getConfig();
  if (!config) return null;

  await fetchJson(config, "api/downloads/sync", { method: "POST" });
  const rows = await fetchJson<
    Array<{ job_id: number; state: string; error: string }>
  >(config, "api/downloads?limit=500");
  return rows.find((row) => row.job_id === jobId) ?? null;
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
