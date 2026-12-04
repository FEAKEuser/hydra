import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { RemoteProbeResult } from "@types";

import { Button, TextField } from "@renderer/components";
import { settingsContext } from "@renderer/context";
import { useAppSelector } from "@renderer/hooks";

import "./settings-general.scss";
import "./settings-remote-services.scss";

const buildWebdavForm = (preferences?: {
  webdavUrl?: string;
  webdavUsername?: string;
  webdavPassword?: string;
}) => ({
  url: preferences?.webdavUrl ?? "",
  username: preferences?.webdavUsername ?? "",
  password: preferences?.webdavPassword ?? "",
});

const buildArchiveForm = (preferences?: {
  gameArchiveApiUrl?: string;
  gameArchiveApiToken?: string;
}) => ({
  url: preferences?.gameArchiveApiUrl ?? "",
  token: preferences?.gameArchiveApiToken ?? "",
});

const buildPanSouForm = (preferences?: {
  pansouApiUrl?: string;
  pansouApiToken?: string;
}) => ({
  url: preferences?.pansouApiUrl ?? "",
  token: preferences?.pansouApiToken ?? "",
});

const resultMessageKey = (result: RemoteProbeResult) => {
  if (result.ok) return "remote_connected";
  switch (result.error) {
    case "invalid_url":
      return "remote_invalid_url";
    case "unauthorized":
      return "remote_unauthorized";
    case "http_error":
      return "remote_http_error";
    default:
      return "remote_network_error";
  }
};

export function SettingsRemoteServices() {
  const { t } = useTranslation("settings");
  const { updateUserPreferences } = useContext(settingsContext);
  const preferences = useAppSelector((state) => state.userPreferences.value);

  const [webdav, setWebdav] = useState(() =>
    buildWebdavForm(preferences ?? undefined)
  );
  const [archive, setArchive] = useState(() =>
    buildArchiveForm(preferences ?? undefined)
  );
  const [pansou, setPansou] = useState(() =>
    buildPanSouForm(preferences ?? undefined)
  );
  const [webdavResult, setWebdavResult] = useState<RemoteProbeResult | null>(
    null
  );
  const [archiveResult, setArchiveResult] = useState<RemoteProbeResult | null>(
    null
  );
  const [testing, setTesting] = useState<"webdav" | "archive" | null>(null);

  useEffect(() => {
    setWebdav(buildWebdavForm(preferences ?? undefined));
    setArchive(buildArchiveForm(preferences ?? undefined));
    setPansou(buildPanSouForm(preferences ?? undefined));
  }, [preferences]);

  const saveWebdav = () => {
    updateUserPreferences({
      webdavUrl: webdav.url.trim(),
      webdavUsername: webdav.username.trim(),
      webdavPassword: webdav.password,
    });
    setWebdavResult(null);
  };

  const saveArchive = () => {
    updateUserPreferences({
      gameArchiveApiUrl: archive.url.trim(),
      gameArchiveApiToken: archive.token,
    });
    setArchiveResult(null);
  };

  const savePanSou = () => {
    updateUserPreferences({
      pansouApiUrl: pansou.url.trim(),
      pansouApiToken: pansou.token,
    });
  };

  const testWebdav = async () => {
    setTesting("webdav");
    setWebdavResult(
      await window.electron.testRemoteServiceConnection({
        kind: "webdav",
        url: webdav.url,
        username: webdav.username,
        password: webdav.password,
      })
    );
    setTesting(null);
  };

  const testArchive = async () => {
    setTesting("archive");
    setArchiveResult(
      await window.electron.testRemoteServiceConnection({
        kind: "gamearchive",
        url: archive.url,
        token: archive.token,
      })
    );
    setTesting(null);
  };

  const renderResult = (result: RemoteProbeResult | null) => {
    if (!result) return null;
    return (
      <span
        className={`settings-remote-services__result ${
          result.ok
            ? "settings-remote-services__result--ok"
            : "settings-remote-services__result--error"
        }`}
      >
        {t(resultMessageKey(result))}
        {!result.ok && result.error === "http_error" && result.status
          ? ` (${result.status})`
          : ""}
      </span>
    );
  };

  return (
    <div className="settings-context-panel settings-remote-services">
      <div className="settings-context-panel__group">
        <h3>{t("webdav_settings_title")}</h3>
        <p>{t("webdav_settings_description")}</p>
        <TextField
          label={t("webdav_url")}
          value={webdav.url}
          placeholder="https://example.com/dav/"
          onChange={(event) =>
            setWebdav((current) => ({ ...current, url: event.target.value }))
          }
        />
        <TextField
          label={t("webdav_username")}
          value={webdav.username}
          autoComplete="username"
          onChange={(event) =>
            setWebdav((current) => ({
              ...current,
              username: event.target.value,
            }))
          }
        />
        <TextField
          label={t("webdav_password")}
          type="password"
          value={webdav.password}
          autoComplete="current-password"
          onChange={(event) =>
            setWebdav((current) => ({
              ...current,
              password: event.target.value,
            }))
          }
        />
        <div className="settings-remote-services__actions">
          <Button theme="outline" onClick={saveWebdav}>
            {t("save")}
          </Button>
          <Button
            theme="outline"
            onClick={() => void testWebdav()}
            disabled={testing !== null}
          >
            {testing === "webdav"
              ? t("testing_connection")
              : t("test_connection")}
          </Button>
          {renderResult(webdavResult)}
        </div>
      </div>

      <div className="settings-context-panel__group">
        <h3>{t("game_archive_settings_title")}</h3>
        <p>{t("game_archive_settings_description")}</p>
        <TextField
          label={t("game_archive_api_url")}
          value={archive.url}
          placeholder="http://127.0.0.1:8780/"
          onChange={(event) =>
            setArchive((current) => ({ ...current, url: event.target.value }))
          }
        />
        <TextField
          label={t("game_archive_api_token")}
          type="password"
          value={archive.token}
          autoComplete="off"
          onChange={(event) =>
            setArchive((current) => ({
              ...current,
              token: event.target.value,
            }))
          }
        />
        <div className="settings-remote-services__actions">
          <Button theme="outline" onClick={saveArchive}>
            {t("save")}
          </Button>
          <Button
            theme="outline"
            onClick={() => void testArchive()}
            disabled={testing !== null}
          >
            {testing === "archive"
              ? t("testing_connection")
              : t("test_connection")}
          </Button>
          {renderResult(archiveResult)}
        </div>
      </div>

      <div className="settings-context-panel__group">
        <h3>{t("pansou_settings_title")}</h3>
        <p>{t("pansou_settings_description")}</p>
        <TextField
          label={t("pansou_api_url")}
          value={pansou.url}
          placeholder="http://127.0.0.1:8888/"
          onChange={(event) =>
            setPansou((current) => ({ ...current, url: event.target.value }))
          }
        />
        <TextField
          label={t("pansou_api_token")}
          type="password"
          value={pansou.token}
          autoComplete="off"
          onChange={(event) =>
            setPansou((current) => ({
              ...current,
              token: event.target.value,
            }))
          }
        />
        <div className="settings-remote-services__actions">
          <Button theme="outline" onClick={savePanSou}>
            {t("save")}
          </Button>
        </div>
      </div>

      <p className="settings-remote-services__hint">
        {t("remote_env_override_hint")}
      </p>
    </div>
  );
}
