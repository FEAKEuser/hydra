import type { UserPreferences } from "@types";
import type { StoredLocalCloudSaveSettings } from "./cloud-save/local-cloud-save";
import type { StoredGameArchiveSettings } from "./game-archive-sync";

export interface StoredRemoteServiceSettings {
  webdav: StoredLocalCloudSaveSettings | null;
  gameArchive: StoredGameArchiveSettings | null;
}

export const buildRemoteServiceSettings = (
  preferences: UserPreferences | null
): StoredRemoteServiceSettings => ({
  webdav: preferences?.webdavUrl
    ? {
        url: preferences.webdavUrl,
        username: preferences.webdavUsername ?? "",
        password: preferences.webdavPassword ?? "",
      }
    : null,
  gameArchive: preferences?.gameArchiveApiUrl
    ? {
        url: preferences.gameArchiveApiUrl,
        token: preferences.gameArchiveApiToken ?? "",
      }
    : null,
});
