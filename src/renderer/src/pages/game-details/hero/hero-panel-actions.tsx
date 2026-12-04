import {
  DownloadIcon,
  FileIcon,
  GearIcon,
  HeartFillIcon,
  HeartIcon,
  PinIcon,
  PinSlashIcon,
  PlayIcon,
  PlusCircleIcon,
  SearchIcon,
  VersionsIcon,
} from "@primer/octicons-react";
import { Button, ConfirmationModal, Modal } from "@renderer/components";
import type { GameRelease, LibraryGame } from "@types";
import {
  canRetryEpicLaunchWithLocalSaves,
  getEpicLaunchError,
  getEpicManagedError,
} from "@renderer/helpers/epic-managed-error";
import { FileArchive, XCircle } from "lucide-react";
import {
  useAppSelector,
  useDownload,
  useGameExecutablePicker,
  useFinishedDownloadStep,
  useLibrary,
  useToast,
  useUserDetails,
} from "@renderer/hooks";
import { useEpicManagedConnection } from "@renderer/hooks/use-epic-managed";
import { useEpicGameUpdate } from "@renderer/hooks/use-epic-game-update";
import { useCallback, useContext, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { gameDetailsContext } from "@renderer/context";
import { logger } from "@renderer/logger";
import {
  canDownloadOnSteam,
  handleClassicsLaunchError,
} from "@renderer/helpers";
import { DiscSelectionModal } from "../modals/disc-selection-modal";
import { EpicCloudSaveConflictModal } from "../modals/epic-cloud-save-conflict-modal";
import { CustomGameReleasesModal } from "../modals/custom-game-releases-modal";
import { PanSouSearchModal } from "../modals/pansou-search-modal";
import { getReleaseDownloadErrorKey } from "../release-download-error";

import "./hero-panel-actions.scss";
import { useEffect } from "react";
import {
  applyLibraryGroupAction,
  isEpicMemberInCurrentScope,
  isEpicUpdateInterrupted,
  isLibraryGameDownloading,
  getEpicLaunchOptions,
  getEpicMemberDownload,
  getOfficialStoreMembers,
} from "@shared";

export function HeroPanelActions() {
  const [toggleLibraryGameDisabled, setToggleLibraryGameDisabled] =
    useState(false);

  const { isGameDeleting, lastPacket, resumeDownload } = useDownload();
  const { userDetails } = useUserDetails();

  const {
    game,
    downloadGame,
    presentation,
    repacks,
    isGameRunning,
    shop,
    objectId,
    gameTitle,
    shopDetails,
    setShowGameOptionsModal,
    setGameOptionsInitialCategory,
    setShowRepacksModal,
    updateGame,
    selectGameExecutable,
    isTransferring,
    transferProgress,
  } = useContext(gameDetailsContext);

  const isGameDownloading = isLibraryGameDownloading(downloadGame);
  const { installationAvailable: epicInstallationAvailable, connection } =
    useEpicManagedConnection();
  const epicDownload =
    game?.shop === "epic" ? getEpicMemberDownload(game, downloadGame) : null;
  const epicUpdate = useEpicGameUpdate(
    game,
    epicInstallationAvailable && isEpicMemberInCurrentScope(game, connection),
    epicDownload?.status
  );
  const epicUpdateInterrupted =
    !!epicDownload && isEpicUpdateInterrupted(epicDownload);

  const pickGameExecutable = useGameExecutablePicker();
  const finishedDownloadStep = useFinishedDownloadStep(downloadGame);

  const { updateLibrary } = useLibrary();

  const { showSuccessToast, showErrorToast } = useToast();

  const navigate = useNavigate();
  const location = useLocation();

  const [showDiscSelectionModal, setShowDiscSelectionModal] = useState(false);
  const [showReleasesModal, setShowReleasesModal] = useState(false);
  const [showPanSouModal, setShowPanSouModal] = useState(false);
  const [selectedRelease, setSelectedRelease] = useState<GameRelease | null>(
    null
  );
  const [releaseExecutablePaths, setReleaseExecutablePaths] = useState<
    Record<string, string>
  >({});
  const [isReleaseDownloading, setIsReleaseDownloading] = useState(false);

  useEffect(() => {
    const state = (location.state as Record<string, unknown> | null) ?? {};
    if (!state.openDiscSelection) return;
    if (game?.shop !== "launchbox" || (game?.discs?.length ?? 0) <= 1) return;

    setShowDiscSelectionModal(true);
    navigate(location.pathname + location.search, { replace: true, state: {} });
  }, [location, game?.shop, game?.discs?.length, navigate]);
  const [localSaveRetry, setLocalSaveRetry] = useState<{
    member: LibraryGame;
    skipUpdateCheck: boolean;
  } | null>(null);
  const [epicSaveConflict, setEpicSaveConflict] = useState<LibraryGame | null>(
    null
  );
  const [canRetryOffline, setCanRetryOffline] = useState(false);
  const [canRetryLocalSaves, setCanRetryLocalSaves] = useState(false);
  const officialMembers = getOfficialStoreMembers(
    presentation?.members ?? (game ? [game] : [])
  );
  const [pendingClassicsLaunch, setPendingClassicsLaunch] = useState<{
    discPath: string | undefined;
  } | null>(null);

  const { t } = useTranslation("game_details");
  const { t: tLibrary } = useTranslation("library");
  // The game files are being written while a PS4 PKG is extracted or applied.
  const isPs4PkgJobRunning = useAppSelector((state) => {
    const job = state.ps4PkgJob.job;
    return job !== null && job.shop === shop && job.objectId === objectId;
  });
  const launchGeneration = useRef(0);
  const invalidateLaunch = useCallback(() => {
    launchGeneration.current++;
  }, []);
  useEffect(() => {
    const invalidate = () => {
      invalidateLaunch();
      setLocalSaveRetry(null);
      setEpicSaveConflict(null);
    };
    invalidate();
    const stop = window.electron?.onEpicConnectionChanged?.(invalidate);
    return () => {
      invalidateLaunch();
      stop?.();
    };
  }, [shop, objectId, invalidateLaunch]);

  const supportsReleases =
    game?.shop === "custom" || game?.shop === "steam" || game?.shop === "epic";

  useEffect(() => {
    if (!supportsReleases || !game.objectId) {
      setSelectedRelease(null);
      setReleaseExecutablePaths({});
      return;
    }

    let cancelled = false;
    const loadReleases = async () => {
      const payload = await window.electron.getGameReleases(
        game.shop,
        game.objectId
      );
      if (cancelled) return;
      setSelectedRelease(
        payload.releases.find(
          (release) => release.id === payload.selectedReleaseId
        ) ?? null
      );
      setReleaseExecutablePaths(payload.executablePaths);
    };
    const onReleaseSelected = (event: Event) => {
      const detail = (
        event as CustomEvent<{ shop?: string; objectId?: string }>
      ).detail;
      if (detail?.shop !== game.shop || detail.objectId !== game.objectId) {
        return;
      }
      void loadReleases();
    };

    void loadReleases().catch(() => undefined);
    window.addEventListener("hydra:game-release-selected", onReleaseSelected);
    const stopExecutableUpdated =
      window.electron.onGameReleaseExecutableUpdated?.((shop, objectId) => {
        if (shop === game.shop && objectId === game.objectId) {
          void loadReleases();
        }
      });
    return () => {
      cancelled = true;
      window.removeEventListener(
        "hydra:game-release-selected",
        onReleaseSelected
      );
      stopExecutableUpdated?.();
    };
  }, [supportsReleases, game?.shop, game?.objectId]);

  useEffect(() => {
    const onOpenDiscSelection = (event: Event) => {
      const detail = (event as CustomEvent<{ objectId?: string }>).detail;
      if (!detail?.objectId || detail.objectId === game?.objectId) {
        if (game?.shop === "launchbox" && (game?.discs?.length ?? 0) > 1) {
          setShowDiscSelectionModal(true);
        }
      }
    };
    window.addEventListener(
      "hydra:openDiscSelection",
      onOpenDiscSelection as EventListener
    );
    return () => {
      window.removeEventListener(
        "hydra:openDiscSelection",
        onOpenDiscSelection as EventListener
      );
    };
  }, [game?.objectId, game?.shop, game?.discs?.length]);

  useEffect(() => {
    const onFavoriteToggled = () => {
      updateLibrary();
      updateGame();
    };

    const onGameRemoved = () => {
      updateLibrary();
      updateGame();
    };

    const onFilesRemoved = () => {
      updateLibrary();
      updateGame();
    };

    window.addEventListener(
      "hydra:game-favorite-toggled",
      onFavoriteToggled as EventListener
    );
    window.addEventListener(
      "hydra:game-removed-from-library",
      onGameRemoved as EventListener
    );
    window.addEventListener(
      "hydra:game-files-removed",
      onFilesRemoved as EventListener
    );

    return () => {
      window.removeEventListener(
        "hydra:game-favorite-toggled",
        onFavoriteToggled as EventListener
      );
      window.removeEventListener(
        "hydra:game-removed-from-library",
        onGameRemoved as EventListener
      );
      window.removeEventListener(
        "hydra:game-files-removed",
        onFilesRemoved as EventListener
      );
    };
  }, [updateLibrary, updateGame]);

  const addGameToLibrary = async () => {
    setToggleLibraryGameDisabled(true);

    try {
      await window.electron.addGameToLibrary(
        shop,
        objectId!,
        gameTitle,
        shopDetails?.platform ?? null
      );

      updateLibrary();
      updateGame();
    } finally {
      setToggleLibraryGameDisabled(false);
    }
  };

  const toggleGameFavorite = async () => {
    setToggleLibraryGameDisabled(true);

    try {
      if (!game) return;
      const favorite = presentation?.favorite ?? game.favorite;
      await applyLibraryGroupAction(
        presentation?.members ?? [game],
        (member) =>
          favorite
            ? window.electron.removeGameFromFavorites(
                member.shop,
                member.objectId
              )
            : window.electron.addGameToFavorites(member.shop, member.objectId)
      );
      showSuccessToast(
        t(favorite ? "game_removed_from_favorites" : "game_added_to_favorites")
      );
    } catch {
      showErrorToast(t("failed_update_favorites"));
    } finally {
      await Promise.all([updateLibrary(), updateGame()]);
      setToggleLibraryGameDisabled(false);
    }
  };

  const toggleGamePinned = async () => {
    setToggleLibraryGameDisabled(true);

    try {
      if (!game) return;
      const pinned = presentation?.isPinned ?? game.isPinned;
      await applyLibraryGroupAction(presentation?.members ?? [game], (member) =>
        window.electron.toggleGamePin(member.shop, member.objectId, !pinned)
      );
      showSuccessToast(
        t(pinned ? "game_removed_from_pinned" : "game_added_to_pinned")
      );
    } catch {
      showErrorToast(t("failed_update_pinned"));
    } finally {
      await Promise.all([updateLibrary(), updateGame()]);
      setToggleLibraryGameDisabled(false);
    }
  };

  const launchClassicsWithErrorHandling = async (
    discPath?: string,
    force?: boolean
  ): Promise<void> => {
    if (!game) return;
    try {
      await window.electron.openClassicsGame(
        game.shop,
        game.objectId,
        discPath,
        force
      );
    } catch (error) {
      handleClassicsLaunchError(error, {
        t,
        showErrorToast,
        showSuccessToast,
        navigate,
        onEmulatorAlreadyRunning: () => setPendingClassicsLaunch({ discPath }),
      });
    }
  };

  const openClassicsGame = async () => {
    if (!game) return;

    const discs = game.discs ?? [];

    if (
      discs.length === 0 ||
      (discs.length === 1 && game.selectedDiscPath !== null)
    ) {
      await launchClassicsWithErrorHandling();
      return;
    }

    if (game.dontAskDiscSelection && game.selectedDiscPath) {
      await launchClassicsWithErrorHandling(game.selectedDiscPath);
      return;
    }

    setShowDiscSelectionModal(true);
  };

  const handleDiscSelectionConfirm = async (
    discPath: string,
    dontAskAgain: boolean
  ) => {
    if (!game) return;
    setShowDiscSelectionModal(false);
    try {
      await window.electron.updateClassicsDisc(game.shop, game.objectId, {
        selectedDiscPath: discPath,
        dontAskDiscSelection: dontAskAgain,
      });
      updateGame();
    } catch (error) {
      // non-fatal; still try to launch
    }
    await launchClassicsWithErrorHandling(discPath);
  };

  const openGame = async () => {
    if (!game) return;

    if (game.shop === "launchbox") {
      await openClassicsGame();
      return;
    }

    if (selectedRelease && supportsReleases) {
      const releaseExecutablePath = releaseExecutablePaths[selectedRelease.id];
      if (releaseExecutablePath) {
        await launchMember({ ...game, executablePath: releaseExecutablePath });
        return;
      }

      if (
        game.executablePath &&
        Object.keys(releaseExecutablePaths).length === 0
      ) {
        const paths = await window.electron.setGameReleaseExecutable(
          game.shop,
          game.objectId,
          selectedRelease.id,
          game.executablePath
        );
        setReleaseExecutablePaths(paths);
        await updateGame();
        await launchMember(game);
        return;
      }

      const pickedExecutable = await selectGameExecutable();
      if (pickedExecutable) {
        const paths = await window.electron.setGameReleaseExecutable(
          game.shop,
          game.objectId,
          selectedRelease.id,
          pickedExecutable
        );
        setReleaseExecutablePaths(paths);
        await window.electron.updateExecutablePath(
          game.shop,
          game.objectId,
          pickedExecutable
        );
        await updateGame();
        await launchMember({ ...game, executablePath: pickedExecutable });
      }
      return;
    }

    if (game.executablePath) {
      await launchMember(game);
      return;
    }

    const gameExecutablePath = await selectGameExecutable();
    if (gameExecutablePath)
      window.electron.openGame(
        game.shop,
        game.objectId,
        gameExecutablePath,
        game.launchOptions
      );
  };
  const downloadSelectedRelease = async () => {
    if (!game) {
      setShowRepacksModal(true);
      return;
    }
    if (!supportsReleases) {
      setShowRepacksModal(true);
      return;
    }
    if (!selectedRelease) {
      setShowReleasesModal(true);
      return;
    }

    setIsReleaseDownloading(true);
    try {
      const result = await window.electron.downloadGameRelease(
        game.shop,
        game.objectId,
        selectedRelease.id
      );
      if (result.ok) {
        showSuccessToast(t("release_download_queued"));
      } else {
        showErrorToast(
          t("release_download_failed"),
          t(getReleaseDownloadErrorKey(result.error))
        );
      }
    } catch {
      showErrorToast(t("release_download_failed"));
    } finally {
      setIsReleaseDownloading(false);
    }
  };

  const launchMember = async (
    member: LibraryGame,
    localOnce = false,
    offline = false,
    skipUpdateCheck = false
  ) => {
    if (!member.executablePath) return;
    setLocalSaveRetry(null);
    setEpicSaveConflict(null);
    setCanRetryOffline(false);
    setCanRetryLocalSaves(false);
    const generation = launchGeneration.current;
    try {
      await window.electron.openGame(
        member.shop,
        member.objectId,
        member.executablePath,
        member.launchOptions,
        getEpicLaunchOptions(localOnce, offline, skipUpdateCheck)
      );
    } catch (error) {
      if (generation !== launchGeneration.current) return;
      const code =
        member.shop === "epic" ? getEpicLaunchError(error) : undefined;
      if (code === "save-conflict") {
        setEpicSaveConflict(member);
        return;
      }
      if (code === "update-required") void epicUpdate.refresh(true);
      const translation = code ? getEpicManagedError(code) : null;
      showErrorToast(
        translation
          ? t(translation.key, { ns: translation.ns })
          : t("epic_launch_failed")
      );
      if (
        member.shop === "epic" &&
        typeof window.electron.getEpicCloudSaveState === "function"
      ) {
        const state = await window.electron
          .getEpicCloudSaveState(member.objectId)
          .catch(() => null);
        if (generation !== launchGeneration.current) return;
        if (state?.status === "conflict") {
          setEpicSaveConflict(member);
          return;
        }
        if (
          canRetryEpicLaunchWithLocalSaves(state) ||
          state?.canRunOffline === true
        ) {
          setLocalSaveRetry({ member, skipUpdateCheck });
          setCanRetryOffline(state?.canRunOffline === true);
          setCanRetryLocalSaves(canRetryEpicLaunchWithLocalSaves(state));
        }
      }
    }
  };

  const startEpicUpdate = async (resume = false) => {
    const result = await epicUpdate.start(lastPacket !== null, resume);
    if (result.ok) {
      await Promise.all([updateLibrary(), updateGame()]);
      return;
    }
    const translation = getEpicManagedError(result.error);
    showErrorToast(
      t("epic_update_failed"),
      t(translation.key, { ns: translation.ns })
    );
  };

  const resumeEpicUpdate = async () => {
    if (!game) return;
    if (epicDownload?.status !== "paused" && epicDownload?.status !== "error") {
      await startEpicUpdate(true);
      return;
    }
    try {
      const resumed = await resumeDownload(
        game.shop,
        game.objectId,
        "queueIfActive"
      );
      if (resumed === false) showErrorToast(t("epic_update_failed"));
    } catch {
      showErrorToast(t("epic_update_failed"));
      await updateLibrary();
    }
    await updateGame();
  };

  const closeGame = () => {
    if (game) window.electron.closeGame(game.shop, game.objectId);
  };

  const deleting = game ? isGameDeleting(game?.id) : false;

  const addGameToLibraryButton = (
    <Button
      theme="outline"
      disabled={toggleLibraryGameDisabled}
      onClick={addGameToLibrary}
      className="hero-panel-actions__action"
    >
      <PlusCircleIcon />
      {t("add_to_library")}
    </Button>
  );

  const showDownloadOptionsButton = (
    <Button
      onClick={() => setShowRepacksModal(true)}
      theme="outline"
      disabled={deleting}
      className="hero-panel-actions__action"
    >
      {t("open_download_options")}
    </Button>
  );

  const finishedDownloadButton = () => {
    if (
      !downloadGame ||
      !finishedDownloadStep ||
      finishedDownloadStep === "play"
    ) {
      return null;
    }

    if (finishedDownloadStep === "checking") {
      return (
        <Button theme="outline" disabled className="hero-panel-actions__action">
          {t("checking_files", { ns: "downloads" })}
        </Button>
      );
    }

    if (finishedDownloadStep === "extracting") {
      return (
        <Button theme="outline" disabled className="hero-panel-actions__action">
          {t("extracting")}
        </Button>
      );
    }

    if (finishedDownloadStep === "extract") {
      return (
        <Button
          onClick={async () => {
            await window.electron
              .extractGameDownload(downloadGame.shop, downloadGame.objectId)
              .catch((error) =>
                logger.error("Failed to start extraction", error)
              );
            updateLibrary();
          }}
          theme="outline"
          disabled={deleting}
          className="hero-panel-actions__action"
        >
          <FileArchive size={16} />
          {t("extract", { ns: "downloads" })}
        </Button>
      );
    }

    if (finishedDownloadStep === "installing") {
      return (
        <Button theme="outline" disabled className="hero-panel-actions__action">
          {t("installing", { ns: "downloads" })}
        </Button>
      );
    }

    if (finishedDownloadStep === "install") {
      return (
        <Button
          onClick={async () => {
            const opened = await window.electron
              .openGameInstaller(downloadGame.shop, downloadGame.objectId)
              .catch((error) => {
                logger.error("Failed to open game installer", error);
                return false;
              });

            if (!opened) {
              showErrorToast(t("installer_launch_failed", { ns: "downloads" }));
            }

            updateLibrary();
          }}
          theme="outline"
          disabled={deleting}
          className="hero-panel-actions__action"
        >
          <DownloadIcon />
          {t("install")}
        </Button>
      );
    }

    return (
      <Button
        onClick={async () => {
          const picked = await pickGameExecutable(
            downloadGame.shop,
            downloadGame.objectId
          );

          if (picked) updateGame();
        }}
        theme="outline"
        disabled={deleting}
        className="hero-panel-actions__action"
      >
        <FileIcon size={16} />
        {t("select_executable", { ns: "downloads" })}
      </Button>
    );
  };

  const gameActionButton = () => {
    if (isTransferring) {
      const percent = Math.round(transferProgress * 100);
      return (
        <Button
          theme="outline"
          className="hero-panel-actions__action"
          onClick={() => {
            setGameOptionsInitialCategory("locations");
            setShowGameOptionsModal(true);
          }}
        >
          Transferring {percent}%
        </Button>
      );
    }

    if (isGameRunning) {
      return (
        <Button
          onClick={closeGame}
          theme="outline"
          disabled={deleting}
          className="hero-panel-actions__action"
        >
          <XCircle size={18} />
          {t("close")}
        </Button>
      );
    }

    const isPlayableClassics =
      game?.shop === "launchbox" && (game?.discs?.length ?? 0) > 0;

    if (game?.executablePath && epicDownload?.epic?.update) {
      if (
        isLibraryGameDownloading({ download: epicDownload }) ||
        epicDownload.queued
      )
        return (
          <Button
            theme="outline"
            disabled
            className="hero-panel-actions__action"
          >
            <DownloadIcon />
            {t("epic_updating")}
          </Button>
        );
      if (epicUpdateInterrupted)
        return (
          <Button
            onClick={resumeEpicUpdate}
            theme="outline"
            disabled={deleting || epicUpdate.starting}
            className="hero-panel-actions__action"
          >
            <DownloadIcon />
            {t("epic_update_resume")}
          </Button>
        );
    }

    if (
      game?.executablePath &&
      epicUpdate.update &&
      !isLibraryGameDownloading({ download: epicDownload })
    ) {
      return (
        <>
          <Button
            onClick={() => void startEpicUpdate()}
            theme="outline"
            disabled={deleting || epicUpdate.starting}
            className="hero-panel-actions__action"
            title={t("epic_update_available", {
              version: epicUpdate.update.publishedVersion,
            })}
          >
            <DownloadIcon />
            {t("epic_update")}
          </Button>
          <Button
            onClick={() => {
              if (game) void launchMember(game, false, false, true);
            }}
            theme="outline"
            disabled={deleting || epicUpdate.starting}
            className="hero-panel-actions__action"
          >
            <PlayIcon />
            {t("epic_play_without_update")}
          </Button>
        </>
      );
    }

    const hasReleaseExecutable =
      supportsReleases && selectedRelease
        ? !!releaseExecutablePaths[selectedRelease.id]
        : false;

    if (game?.executablePath || hasReleaseExecutable || isPlayableClassics) {
      return (
        <Button
          onClick={openGame}
          theme="outline"
          disabled={deleting || isGameRunning || isPs4PkgJobRunning}
          className="hero-panel-actions__action"
        >
          <PlayIcon />
          {t("play")}
        </Button>
      );
    }

    const finishedDownloadAction = finishedDownloadButton();
    if (finishedDownloadAction) return finishedDownloadAction;

    const hasReleaseDownload = supportsReleases && selectedRelease !== null;

    return (
      <Button
        onClick={() => void downloadSelectedRelease()}
        theme="outline"
        disabled={isGameDownloading || isReleaseDownloading}
        className={`hero-panel-actions__action ${repacks.length === 0 && !hasReleaseDownload && !canDownloadOnSteam(officialMembers.steam) && !officialMembers.epic ? "hero-panel-actions__action--disabled" : ""}`}
      >
        <DownloadIcon />
        {isReleaseDownloading ? t("release_downloading") : t("download")}
      </Button>
    );
  };

  if (repacks.length && !game) {
    return (
      <>
        {addGameToLibraryButton}
        {showDownloadOptionsButton}
      </>
    );
  }

  if (game) {
    return (
      <div className="hero-panel-actions__container">
        <EpicCloudSaveConflictModal
          game={epicSaveConflict}
          isGameRunning={isGameRunning}
          onClose={() => setEpicSaveConflict(null)}
        />
        <Modal
          visible={!!localSaveRetry}
          title={
            canRetryLocalSaves
              ? t("epic_play_local_saves")
              : t("epic_play_offline_title")
          }
          description={
            canRetryLocalSaves
              ? t("epic_play_local_saves_description")
              : t("epic_play_offline_description")
          }
          onClose={() => setLocalSaveRetry(null)}
        >
          <div className="hero-panel-actions__epic-actions">
            {canRetryLocalSaves && (
              <Button
                onClick={() => {
                  if (localSaveRetry)
                    void launchMember(
                      localSaveRetry.member,
                      true,
                      false,
                      localSaveRetry.skipUpdateCheck
                    );
                }}
              >
                {t("epic_play_local_saves")}
              </Button>
            )}
            {canRetryOffline && (
              <Button
                theme="outline"
                onClick={() => {
                  if (localSaveRetry)
                    void launchMember(localSaveRetry.member, false, true);
                }}
              >
                {t("epic_play_offline")}
              </Button>
            )}
          </div>
        </Modal>
        {gameActionButton()}
        <div className="hero-panel-actions__separator" />
        <Button
          onClick={toggleGameFavorite}
          theme="outline"
          disabled={deleting}
          className="hero-panel-actions__action"
        >
          {(presentation?.favorite ?? game.favorite) ? (
            <HeartFillIcon />
          ) : (
            <HeartIcon />
          )}
        </Button>

        {userDetails && game.shop !== "custom" && (
          <Button
            onClick={toggleGamePinned}
            theme="outline"
            disabled={deleting}
            className="hero-panel-actions__action"
          >
            {(presentation?.isPinned ?? game.isPinned) ? (
              <PinSlashIcon />
            ) : (
              <PinIcon />
            )}
          </Button>
        )}

        {supportsReleases && (
          <>
            <Button
              onClick={() => setShowReleasesModal(true)}
              theme="outline"
              disabled={deleting}
              className="hero-panel-actions__action"
              title={t("releases")}
            >
              <VersionsIcon />
              {t("releases")}
              {game.updateAvailable && (
                <span className="hero-panel-actions__update-badge">
                  {tLibrary("update_available_badge")}
                </span>
              )}
            </Button>
            <Button
              onClick={() => setShowPanSouModal(true)}
              theme="outline"
              disabled={deleting}
              className="hero-panel-actions__action"
            >
              <SearchIcon />
              {t("pansou_button")}
            </Button>
          </>
        )}

        <Button
          onClick={() => {
            setGameOptionsInitialCategory("general");
            setShowGameOptionsModal(true);
          }}
          theme="outline"
          disabled={deleting}
          className="hero-panel-actions__action"
        >
          <GearIcon />
          {t("options")}
        </Button>

        {supportsReleases && (
          <>
            <CustomGameReleasesModal
              visible={showReleasesModal}
              shop={game.shop}
              objectId={game.objectId}
              onClose={() => setShowReleasesModal(false)}
            />
            <PanSouSearchModal
              visible={showPanSouModal}
              gameTitle={game.title}
              onClose={() => setShowPanSouModal(false)}
            />
          </>
        )}

        {game.shop === "launchbox" && (
          <DiscSelectionModal
            visible={showDiscSelectionModal}
            discs={game.discs ?? []}
            defaultDiscPath={game.selectedDiscPath ?? null}
            defaultDontAsk={Boolean(game.dontAskDiscSelection)}
            onClose={() => setShowDiscSelectionModal(false)}
            onConfirm={handleDiscSelectionConfirm}
          />
        )}

        <ConfirmationModal
          visible={pendingClassicsLaunch !== null}
          title={t("rpcs3_already_running_title")}
          descriptionText={t("rpcs3_already_running_description")}
          confirmButtonLabel={t("rpcs3_already_running_confirm")}
          cancelButtonLabel={t("cancel")}
          onClose={() => setPendingClassicsLaunch(null)}
          onConfirm={() => {
            const pending = pendingClassicsLaunch;
            setPendingClassicsLaunch(null);
            if (pending) {
              void launchClassicsWithErrorHandling(pending.discPath, true);
            }
          }}
        />
      </div>
    );
  }

  return addGameToLibraryButton;
}
