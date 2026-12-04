import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { GameRelease, GameReleasesPayload, LibraryGame } from "@types";

import { Button, VerticalFocusGroup } from "../../../common";
import { SettingsSection } from "../../../../pages/settings/settings-section";
import { getReleaseDownloadErrorKey } from "@renderer/pages/game-details/release-download-error";

import "./releases-tab.scss";

export const GAME_RELEASES_SETTINGS_PRIMARY_CONTROL_ID =
  "game-releases-settings-primary-control";

const STATUS_ORDER: Record<GameRelease["status"], number> = {
  latest: 0,
  active: 1,
  superseded: 2,
  unavailable: 3,
};

interface GameReleasesSettingsTabProps {
  game: LibraryGame;
}

export function GameReleasesSettingsTab({
  game,
}: Readonly<GameReleasesSettingsTabProps>) {
  const { t } = useTranslation("game_details");
  const [payload, setPayload] = useState<GameReleasesPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busyReleaseId, setBusyReleaseId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(false);
    try {
      setPayload(
        await window.electron.getGameReleases(game.shop, game.objectId)
      );
    } catch {
      setError(true);
    } finally {
      setIsLoading(false);
    }
  }, [game.objectId, game.shop]);

  useEffect(() => {
    void load();
  }, [load]);

  const releases = useMemo(
    () =>
      [...(payload?.releases ?? [])].sort(
        (left, right) =>
          STATUS_ORDER[left.status] - STATUS_ORDER[right.status] ||
          right.buildNumber - left.buildNumber ||
          right.versionKey.localeCompare(left.versionKey)
      ),
    [payload]
  );

  const selectedReleaseId = payload?.selectedReleaseId ?? null;
  const selectedRelease =
    releases.find((release) => release.id === selectedReleaseId) ?? null;

  const selectRelease = async (release: GameRelease) => {
    setBusyReleaseId(release.id);
    setMessage(null);
    try {
      await window.electron.selectGameRelease(
        game.shop,
        game.objectId,
        release.id
      );
      await load();
    } catch {
      setMessage(t("release_select_error"));
    } finally {
      setBusyReleaseId(null);
    }
  };

  const downloadRelease = async () => {
    if (!selectedRelease) return;
    setBusyReleaseId(selectedRelease.id);
    setMessage(null);
    try {
      const result = await window.electron.downloadGameRelease(
        game.shop,
        game.objectId,
        selectedRelease.id
      );
      setMessage(
        result.ok
          ? t("release_download_queued")
          : t(getReleaseDownloadErrorKey(result.error))
      );
      await load();
    } catch {
      setMessage(t("release_download_failed"));
    } finally {
      setBusyReleaseId(null);
    }
  };

  return (
    <VerticalFocusGroup className="game-releases-settings-tab">
      <SettingsSection
        className="game-releases-settings-tab__section"
        title={t("releases")}
        description={t("releases_description")}
      >
        {isLoading && (
          <p className="game-releases-settings-tab__message">
            {t("releases_loading")}
          </p>
        )}
        {!isLoading && error && (
          <p className="game-releases-settings-tab__message">
            {t("releases_error")}
          </p>
        )}
        {!isLoading && !error && releases.length === 0 && (
          <p className="game-releases-settings-tab__message">
            {t("releases_empty")}
          </p>
        )}

        {!isLoading && releases.length > 0 && (
          <div className="game-releases-settings-tab__list">
            {releases.map((release, index) => {
              const isSelected = release.id === selectedReleaseId;
              const executablePath = payload?.executablePaths[release.id];
              return (
                <Button
                  key={release.id}
                  focusId={
                    index === 0
                      ? GAME_RELEASES_SETTINGS_PRIMARY_CONTROL_ID
                      : undefined
                  }
                  variant={isSelected ? "primary" : "secondary"}
                  disabled={busyReleaseId === release.id}
                  onClick={() => void selectRelease(release)}
                >
                  <span className="game-releases-settings-tab__release">
                    <span className="game-releases-settings-tab__title">
                      {release.title}
                    </span>
                    <span className="game-releases-settings-tab__meta">
                      {t(`release_status_${release.status}`)}
                      {release.version ? ` · ${release.version}` : ""}
                      {release.edition !== "base"
                        ? ` · ${t(`release_edition_${release.edition}`)}`
                        : ""}
                      {isSelected ? ` · ${t("release_selected")}` : ""}
                      {executablePath ? " · exe" : ""}
                    </span>
                  </span>
                </Button>
              );
            })}
          </div>
        )}

        {selectedRelease && (
          <div className="game-releases-settings-tab__actions">
            <Button
              variant="primary"
              disabled={busyReleaseId !== null}
              onClick={() => void downloadRelease()}
            >
              {busyReleaseId === selectedRelease.id
                ? t("release_downloading")
                : t("release_download")}
            </Button>
            {message && (
              <span className="game-releases-settings-tab__message">
                {message}
              </span>
            )}
          </div>
        )}
      </SettingsSection>
    </VerticalFocusGroup>
  );
}
