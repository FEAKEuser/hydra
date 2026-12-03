import type { GameShop } from "@types";

import {
  gameReleaseSelectionsSublevel,
  gameReleasesSublevel,
  levelKeys,
} from "@main/level";

import { registerEvent } from "../register-event";

const selectGameRelease = async (
  _event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string,
  releaseId: string
): Promise<string> => {
  const key = levelKeys.game(shop, objectId);
  const releases = await gameReleasesSublevel.get(key).catch(() => undefined);

  if (!releases?.some((release) => release.id === releaseId)) {
    throw new Error("Unknown game release");
  }

  await gameReleaseSelectionsSublevel.put(key, releaseId);
  return releaseId;
};

registerEvent("selectGameRelease", selectGameRelease);
