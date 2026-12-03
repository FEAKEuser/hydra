import type { GameReleaseDownloadResult, GameShop } from "@types";

import { startGameArchiveDownload } from "@main/services/game-archive-download";

import { registerEvent } from "../register-event";

const downloadRelease = async (
  _event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string,
  releaseId: string
): Promise<GameReleaseDownloadResult> =>
  startGameArchiveDownload(shop, objectId, releaseId);

registerEvent("downloadGameRelease", downloadRelease);
