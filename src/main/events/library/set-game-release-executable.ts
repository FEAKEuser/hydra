import type { GameShop } from "@types";

import { setGameReleaseExecutable } from "@main/services/game-archive-sync";

import { registerEvent } from "../register-event";

const setReleaseExecutable = async (
  _event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string,
  releaseId: string,
  executablePath: string
): Promise<Record<string, string>> =>
  setGameReleaseExecutable(shop, objectId, releaseId, executablePath);

registerEvent("setGameReleaseExecutable", setReleaseExecutable);
