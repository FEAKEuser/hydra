import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatBytes } from "@shared";
import type { GameRelease, GameShop } from "@types";

import { Button, Modal } from "@renderer/components";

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

  useEffect(() => {
    if (!visible) return;

    let cancelled = false;
    setIsLoading(true);
    setError(false);
    window.electron
      .getGameReleases(shop, objectId)
      .then((payload) => {
        if (cancelled) return;
        setReleases(payload.releases);
        setSelectedReleaseId(payload.selectedReleaseId);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [visible, shop, objectId]);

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
    try {
      await window.electron.selectGameRelease(shop, objectId, release.id);
      setSelectedReleaseId(release.id);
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
