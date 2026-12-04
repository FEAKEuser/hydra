import type { GameShop } from "@types";

import {
  gameReleaseSelectionsSublevel,
  gameReleasesSublevel,
  levelKeys,
} from "@main/level";
import { createRemoteSnapshotFromLocalState } from "@main/services/cloud-save/create-remote-snapshot-from-local-state";
import { listRemoteGameSnapshots } from "@main/services/cloud-save/list-remote-game-snapshots";
import { isLocalCloudSaveEnabled } from "@main/services/cloud-save/local-cloud-save";
import { logger } from "@main/services/logger";

import { registerEvent } from "../register-event";

const backupBeforeReleaseSwitch = async (
  shop: GameShop,
  objectId: string
) => {
  if (!isLocalCloudSaveEnabled()) return;

  try {
    const [active] = await listRemoteGameSnapshots(objectId, shop);
    await createRemoteSnapshotFromLocalState(
      objectId,
      shop,
      undefined,
      undefined,
      {
        baseVersion: active?.version ?? 0,
        expectedSnapshotId: active?.id ?? null,
      }
    );
    logger.info("Backed up cloud saves before switching release", {
      shop,
      objectId,
    });
  } catch (error) {
    logger.warn("Cloud save backup before release switch failed", error);
  }
};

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

  await backupBeforeReleaseSwitch(shop, objectId);
  await gameReleaseSelectionsSublevel.put(key, releaseId);
  return releaseId;
};

registerEvent("selectGameRelease", selectGameRelease);
