import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { formatBytes } from "@shared";
import type { GameRelease, GameShop } from "@types";

import { Button, Modal } from "@renderer/components";
import { gameDetailsContext } from "@renderer/context";

import "./custom-game-releases-modal.scss";

const EDITION_ORDER = [
  "base",
  "deluxe",
  "ultimate",
  "goty",
  "complete",
  "repack",
  "modded",
  "collection",
  "demo",
] as const;

const STATUS_ORDER = {
  latest: 0,
  active: 1,
  superseded: 2,
  unavailable: 3,
} as const;

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

const getEditionRank = (release: GameRelease) => {
  const index = EDITION_ORDER.indexOf(
    release.edition as (typeof EDITION_ORDER)[number]
  );
  return index === -1 ? EDITION_ORDER.length : index;
};

interface CustomGameReleasesModalProps {
  visible: boolean;
  shop: GameShop;
  objectId: string;
  onClose: () => void;
}

export function CustomGameReleasesModal({
  visible,
  shop,
  objectId,
  onClose,
}: Readonly<CustomGameReleasesModalProps>) {
  const { t } = useTranslation("game_details");
  const { selectGameExecutable, updateGame } = useContext(gameDetailsContext);
  const [releases, setReleases] = useState<GameRelease[]>([]);
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(false);
  const [selectingReleaseId, setSelectingReleaseId] = useState<string | null>(
    null
  );
  const [error, setError] = useState(false);
  const [selectionError, setSelectionError] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<"disabled" | "failed" | null>(
    null
  );
  const [isDownloading, setIsDownloading] = useState(false);
  const [isSettingExecutable, setIsSettingExecutable] = useState(false);
  const [executableError, setExecutableError] = useState(false);
  const [downloadResult, setDownloadResult] = useState<{
    ok: boolean;
    error?: string;
    jobId?: number;
  } | null>(null);
  const requestIdRef = useRef(0);

  const loadReleases = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(false);
    try {
      const payload = await window.electron.getGameReleases(shop, objectId);
      if (requestIdRef.current !== requestId) return;
      setReleases(payload.releases);
      setSelectedReleaseId(payload.selectedReleaseId);
      window.dispatchEvent(
        new CustomEvent("hydra:game-release-selected", {
          detail: { shop, objectId, releaseId: payload.selectedReleaseId },
        })
      );
    } catch {
      if (requestIdRef.current === requestId) setError(true);
    } finally {
      if (requestIdRef.current === requestId) setIsLoading(false);
    }
  }, [shop, objectId]);

  useEffect(() => {
    if (!visible) return;

    void loadReleases();
    return () => {
      requestIdRef.current += 1;
    };
  }, [visible, loadReleases]);

  const setSelectedReleaseExecutable = async () => {
    if (!selectedReleaseId) return;
    setIsSettingExecutable(true);
    setExecutableError(false);
    try {
      const executablePath = await selectGameExecutable();
      if (!executablePath) return;
      await window.electron.setGameReleaseExecutable(
        shop,
        objectId,
        selectedReleaseId,
        executablePath
      );
      await window.electron.updateExecutablePath(
        shop,
        objectId,
        executablePath
      );
      await updateGame();
      window.dispatchEvent(
        new CustomEvent("hydra:game-release-selected", {
          detail: { shop, objectId, releaseId: selectedReleaseId },
        })
      );
    } catch {
      setExecutableError(true);
    } finally {
      setIsSettingExecutable(false);
    }
  };

  const downloadSelectedRelease = async () => {
    if (!selectedReleaseId) return;
    setIsDownloading(true);
    setDownloadResult(null);
    try {
      const result = await window.electron.downloadGameRelease(
        shop,
        objectId,
        selectedReleaseId
      );
      setDownloadResult(result);
    } catch {
      setDownloadResult({ ok: false, error: "failed" });
    } finally {
      setIsDownloading(false);
    }
  };

  const syncReleases = async () => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      const result = await window.electron.syncGameArchiveReleases();
      if (!result.enabled) {
        setSyncError("disabled");
        return;
      }
      if (result.error) setSyncError("failed");
      await loadReleases();
    } catch {
      setSyncError("failed");
    } finally {
      setIsSyncing(false);
    }
  };

  const groupedReleases = useMemo(() => {
    const sorted = [...releases].sort(
      (left, right) =>
        STATUS_ORDER[left.status] - STATUS_ORDER[right.status] ||
        getEditionRank(left) - getEditionRank(right) ||
        right.buildNumber - left.buildNumber ||
        right.versionKey.localeCompare(left.versionKey)
    );
    const groups = new Map<string, GameRelease[]>();
    for (const release of sorted) {
      const group = groups.get(release.edition) ?? [];
      group.push(release);
      groups.set(release.edition, group);
    }
    return [...groups.entries()];
  }, [releases]);

  const selectRelease = async (release: GameRelease) => {
    setSelectingReleaseId(release.id);
    setSelectionError(false);
    setDownloadResult(null);
    setExecutableError(false);
    try {
      await window.electron.selectGameRelease(shop, objectId, release.id);
      setSelectedReleaseId(release.id);
      window.dispatchEvent(
        new CustomEvent("hydra:game-release-selected", {
          detail: { shop, objectId, releaseId: release.id },
        })
      );
    } catch {
      setSelectionError(true);
    } finally {
      setSelectingReleaseId(null);
    }
  };

  return (
    <Modal
      visible={visible}
      title={t("releases")}
      description={t("releases_description")}
      onClose={onClose}
      large
      className="custom-game-releases-modal"
    >
      <div className="custom-game-releases__toolbar">
        <Button
          type="button"
          theme="outline"
          disabled={
            !selectedReleaseId || isDownloading || isSyncing || isLoading
          }
          onClick={() => void downloadSelectedRelease()}
        >
          {isDownloading ? t("release_downloading") : t("release_download")}
        </Button>
        <Button
          type="button"
          theme="outline"
          disabled={
            !selectedReleaseId || isSettingExecutable || isSyncing || isLoading
          }
          onClick={() => void setSelectedReleaseExecutable()}
        >
          {isSettingExecutable
            ? t("release_setting_executable")
            : t("release_set_executable")}
        </Button>
        <Button
          type="button"
          theme="outline"
          disabled={isSyncing || isLoading}
          onClick={() => void syncReleases()}
        >
          {isSyncing ? t("releases_syncing") : t("releases_sync")}
        </Button>
      </div>
      {syncError && (
        <p className="custom-game-releases__message">
          {t(`releases_sync_${syncError}`)}
        </p>
      )}
      {executableError && (
        <p className="custom-game-releases__message">
          {t("release_set_executable_failed")}
        </p>
      )}
      {downloadResult && (
        <p className="custom-game-releases__message">
          {downloadResult.ok
            ? t("release_download_queued")
            : t(
                `release_download_${
                  downloadResult.error === "not_configured"
                    ? "not_configured"
                    : downloadResult.error === "already_queued"
                      ? "already_queued"
                      : downloadResult.error === "queue_unavailable"
                        ? "queue_unavailable"
                        : downloadResult.error === "unknown_release" ||
                            downloadResult.error === "missing_archive_game"
                          ? "missing_identity"
                          : "failed"
                }`
              )}
        </p>
      )}
      {isLoading && (
        <p className="custom-game-releases__message">{t("releases_loading")}</p>
      )}
      {!isLoading && error && (
        <p className="custom-game-releases__message">{t("releases_error")}</p>
      )}
      {!isLoading && !error && releases.length === 0 && (
        <p className="custom-game-releases__message">{t("releases_empty")}</p>
      )}
      {!isLoading && !error && selectionError && (
        <p className="custom-game-releases__message">
          {t("release_select_error")}
        </p>
      )}
      {!isLoading && !error && releases.length > 0 && (
        <div className="custom-game-releases">
          {groupedReleases.map(([edition, editionReleases]) => (
            <section
              key={edition}
              className="custom-game-releases__group"
              aria-label={t(`release_edition_${edition}`)}
            >
              <header className="custom-game-releases__group-header">
                <h4>{t(`release_edition_${edition}`)}</h4>
                <span>{editionReleases.length}</span>
              </header>
              <div className="custom-game-releases__list">
                {editionReleases.map((release) => {
                  const isSelected = release.id === selectedReleaseId;
                  return (
                    <article
                      key={release.id}
                      className={`custom-game-releases__release ${
                        isSelected
                          ? "custom-game-releases__release--selected"
                          : ""
                      }`}
                    >
                      <div className="custom-game-releases__release-main">
                        <div className="custom-game-releases__release-title">
                          <h5>{release.title}</h5>
                          {release.isSpecial && (
                            <span className="custom-game-releases__badge">
                              {t("release_special")}
                            </span>
                          )}
                          <span
                            className={`custom-game-releases__status custom-game-releases__status--${release.status}`}
                          >
                            {t(`release_status_${release.status}`)}
                          </span>
                        </div>
                        <div className="custom-game-releases__meta">
                          {release.version && <span>v{release.version}</span>}
                          {release.source && <span>{release.source}</span>}
                          {release.sizeBytes !== null && (
                            <span>{formatBytes(release.sizeBytes)}</span>
                          )}
                          {release.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="custom-game-releases__tag"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="custom-game-releases__actions">
                        {isHttpUrl(release.url) && (
                          <Button
                            type="button"
                            theme="outline"
                            size="small"
                            onClick={() =>
                              window.electron.openExternal(release.url)
                            }
                          >
                            {t("release_open_source")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          theme={isSelected ? "outline" : "primary"}
                          size="small"
                          disabled={isSelected || selectingReleaseId !== null}
                          onClick={() => void selectRelease(release)}
                        >
                          {isSelected
                            ? t("release_selected")
                            : t("release_use")}
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
