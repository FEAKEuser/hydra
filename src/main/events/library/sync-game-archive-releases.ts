import type { GameShop } from "@types";

import {
  syncGameArchiveReleases,
  syncGameArchiveReleasesForGame,
} from "@main/services/game-archive-sync";

import { registerEvent } from "../register-event";

registerEvent("syncGameArchiveReleases", syncGameArchiveReleases);
registerEvent(
  "syncGameArchiveReleasesForGame",
  (_event: Electron.IpcMainInvokeEvent, shop: GameShop, objectId: string) =>
    syncGameArchiveReleasesForGame(shop, objectId)
);
