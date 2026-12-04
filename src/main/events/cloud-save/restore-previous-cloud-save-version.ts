import type { GameShop, RemoteSnapshotSummary } from "@types";

import { handleLocalCloudSaveRequest } from "@main/services/cloud-save/local-cloud-save";

import { registerEvent } from "../register-event";

const restorePreviousCloudSaveVersion = async (
  _event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string
): Promise<RemoteSnapshotSummary> => {
  const result = await handleLocalCloudSaveRequest({
    method: "post",
    url: "/profile/cloud-saves/restore-previous-snapshot",
    data: { shop, objectId },
  });
  if (!result) throw new Error("Local Cloud Save is not enabled");
  return result.value as RemoteSnapshotSummary;
};

registerEvent(
  "restorePreviousCloudSaveVersion",
  restorePreviousCloudSaveVersion
);
