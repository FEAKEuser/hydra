import type { GameReleaseDownloadResult, GameShop } from "@types";

import { downloadGameRelease } from "@main/services/game-archive-sync";

import { registerEvent } from "../register-event";

const downloadRelease = async (
  _event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string,
  releaseId: string
): Promise<GameReleaseDownloadResult> =>
  downloadGameRelease(shop, objectId, releaseId);

registerEvent("downloadGameRelease", downloadRelease);
