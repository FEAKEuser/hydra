import type { GameReleasesPayload, GameShop } from "@types";

import {
  gameReleaseSelectionsSublevel,
  gameReleasesSublevel,
  levelKeys,
} from "@main/level";

import { registerEvent } from "../register-event";

const getGameReleases = async (
  _event: Electron.IpcMainInvokeEvent,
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

registerEvent("getGameReleases", getGameReleases);
