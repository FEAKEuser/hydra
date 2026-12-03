import type { GameReleasesPayload, GameShop } from "@types";

import { getGameArchiveReleases } from "@main/services/game-archive-sync";

import { registerEvent } from "../register-event";

const getGameReleases = async (
  _event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string
): Promise<GameReleasesPayload> => getGameArchiveReleases(shop, objectId);

registerEvent("getGameReleases", getGameReleases);
