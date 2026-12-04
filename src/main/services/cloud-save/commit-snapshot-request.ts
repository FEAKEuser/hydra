import type { CommitSnapshotRequest, GameShop } from "@types";

import { toCloudSaveApiGame } from "../../../shared/recompilations.js";

export const buildCommitSnapshotRequest = (
  pendingSnapshotId: string,
  shop: GameShop,
  objectId: string,
  localWebDav: boolean
): CommitSnapshotRequest => {
  if (!localWebDav) return { pendingSnapshotId };
  // Prepare stores the pending receipt under the API game identity, so commit
  // must use the same transformed ids (recompilation ids carry a ":slug").
  const apiGame = toCloudSaveApiGame(shop, objectId);
  return {
    pendingSnapshotId,
    shop: apiGame.shop,
    objectId: apiGame.objectId,
  };
};
