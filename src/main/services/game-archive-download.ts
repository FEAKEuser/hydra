import { Downloader } from "@shared";
import type {
  Download,
  GameRelease,
  GameReleaseDownloadResult,
  GameShop,
} from "@types";
import fs from "node:fs";
import path from "node:path";

import { defaultDownloadsPath } from "@main/constants";
import {
  db,
  downloadsSublevel,
  gameReleaseSelectionsSublevel,
  gameReleasesSublevel,
  gamesSublevel,
  levelKeys,
} from "@main/level";
import { prepareGameEntry } from "@main/helpers";
import {
  cancelGameArchiveDownload,
  isGameArchiveConfigured,
} from "@main/services/game-archive-sync";
import { DownloadManager } from "@main/services/download/download-manager";
import { DownloadOrchestrator } from "@main/services/download-orchestrator";
import { logger } from "@main/services/logger";

export const startGameArchiveDownload = async (
  shop: GameShop,
  objectId: string,
  releaseId: string
): Promise<GameReleaseDownloadResult> => {
  if (!isGameArchiveConfigured()) return { ok: false, error: "not_configured" };

  const gameKey = levelKeys.game(shop, objectId);
  const [game, releases, existing, preferences] = await Promise.all([
    gamesSublevel.get(gameKey).catch(() => undefined),
    gameReleasesSublevel.get(gameKey).catch(() => undefined),
    downloadsSublevel.get(gameKey).catch(() => undefined),
    db.get<
      string,
      {
        downloadsPath?: string | null;
        deleteArchiveFilesAfterExtractionByDefault?: boolean;
      } | null
    >(levelKeys.userPreferences, { valueEncoding: "json" }),
  ]);
  const release: GameRelease | undefined = releases?.find(
    (item) => item.id === releaseId
  );
  if (!release) return { ok: false, error: "unknown_release" };
  if (!release.gameId) return { ok: false, error: "missing_archive_game" };

  const downloadPath =
    existing?.downloadPath ??
    preferences?.downloadsPath ??
    defaultDownloadsPath;
  const title = game?.title ?? release.title;
  const folderName =
    `${title} [${objectId.slice(0, 8)}]`
      .replace(/[<>:"/\\|?*]/g, "_")
      .replace(/\.+$/, "")
      .trim()
      .slice(0, 120) || `Game [${objectId.slice(0, 8)}]`;

  // Integrity checks compare the release metadata with the landed files, so
  // only a target that started empty can be attributed entirely to this job.
  const verifyTargetWasEmpty = await fs.promises
    .readdir(path.join(downloadPath, folderName))
    .then((entries) => entries.length === 0)
    .catch(() => true);

  if (
    existing &&
    existing.downloader !== Downloader.GameArchive &&
    (existing.status === "paused" || existing.status === "active")
  ) {
    return { ok: false, error: "download_conflict" };
  }

  await DownloadManager.cancelDownload(gameKey).catch(() => undefined);
  await prepareGameEntry({
    gameKey,
    title,
    objectId,
    shop,
  });

  const download: Download = {
    shop,
    objectId,
    status: "paused",
    progress: 0,
    bytesDownloaded: 0,
    downloadPath,
    downloader: Downloader.GameArchive,
    uri: release.url,
    folderName,
    shouldSeed: false,
    timestamp: Date.now(),
    queued: false,
    pinnedToHero: false,
    extracting: false,
    automaticallyExtract: true,
    automaticallyDeleteArchiveFiles:
      preferences?.deleteArchiveFilesAfterExtractionByDefault ?? true,
    fileSize: release.sizeBytes,
    selectedFilesSize: release.sizeBytes,
    gameArchive: {
      gameId: release.gameId,
      releaseId: release.id,
      state: "queued",
      sha256: release.sha256 ?? null,
      verifyTargetWasEmpty,
    },
  };

  await downloadsSublevel.put(gameKey, download);

  try {
    await DownloadOrchestrator.startPreparedDownload(download);
    await gameReleaseSelectionsSublevel.put(gameKey, releaseId);
    return { ok: true };
  } catch (error) {
    logger.error("Failed to start Game Archive download", error);
    const current = await downloadsSublevel.get(gameKey).catch(() => undefined);
    const requestId = current?.gameArchive?.requestId;
    if (requestId) {
      await cancelGameArchiveDownload(requestId).catch(() => undefined);
    }
    await downloadsSublevel.del(gameKey).catch(() => undefined);
    return { ok: false, error: "failed" };
  }
};
