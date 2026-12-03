import { removeDiacritics } from "@shared";
import type {
  GameRelease,
  GameReleaseEdition,
  GameReleaseStatus,
  GameReleasesPayload,
  GameShop,
  GameArchiveSyncResult,
} from "@types";

import {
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

const fetchJson = async <T>(config: GameArchiveConfig, path: string) => {
  const response = await fetch(new URL(path, config.baseUrl), {
    headers: {
      Accept: "application/json",
      ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`Game Archive API returned ${response.status}`);
  }
  return (await response.json()) as T;
};

const toRelease = (release: GameArchiveRelease): GameRelease => ({
  id: release.id,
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

export const getGameArchiveReleases = async (
  shop: GameShop,
  objectId: string
): Promise<GameReleasesPayload> => {
  const key = levelKeys.game(shop, objectId);
  const [releases, selectedReleaseId] = await Promise.all([
    gameReleasesSublevel.get(key).catch(() => undefined),
    gameReleaseSelectionsSublevel.get(key).catch(() => undefined),
  ]);
  return {
    releases: releases ?? [],
    selectedReleaseId: selectedReleaseId ?? null,
  };
};
