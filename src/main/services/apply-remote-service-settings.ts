import type { UserPreferences } from "@types";

import { db, levelKeys } from "@main/level";

import { setLocalCloudSaveSettings } from "./cloud-save/local-cloud-save";
import { setGameArchiveSettings } from "./game-archive-sync";
import { setPanSouSettings } from "./pansou";
import { buildRemoteServiceSettings } from "./remote-service-settings";

export const applyRemoteServiceSettings = (
  preferences: UserPreferences | null
) => {
  const settings = buildRemoteServiceSettings(preferences);
  setLocalCloudSaveSettings(settings.webdav);
  setGameArchiveSettings(settings.gameArchive);
  setPanSouSettings(settings.panSou);
};

export const loadRemoteServiceSettings = async () => {
  const preferences = await db
    .get<string, UserPreferences | null>(levelKeys.userPreferences, {
      valueEncoding: "json",
    })
    .catch(() => null);
  applyRemoteServiceSettings(preferences);
};
