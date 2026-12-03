import { db } from "@main/level";
import { levelKeys } from "@main/level/sublevels";
import type { User, UserDetails } from "@types";

import { registerEvent } from "../register-event";
import { getLocalCloudSaveUser } from "@main/services/cloud-save/local-cloud-save";
import { getUserData } from "@main/services/user/get-user-data";

const persistLocalUser = async (user: UserDetails) => {
  await db.put<string, User>(
    levelKeys.user,
    {
      id: user.id,
      displayName: user.displayName,
      profileImageUrl: user.profileImageUrl,
      backgroundImageUrl: user.backgroundImageUrl,
      subscription: user.subscription,
    },
    { valueEncoding: "json" }
  );
};

const getMe = async (
  _event: Electron.IpcMainInvokeEvent
): Promise<UserDetails | null> => {
  const localUser = getLocalCloudSaveUser();
  if (localUser) {
    await persistLocalUser(localUser);
    return localUser;
  }
  return getUserData();
};

registerEvent("getMe", getMe);
