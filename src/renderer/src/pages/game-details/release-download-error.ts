const RELEASE_DOWNLOAD_ERROR_KEYS: Record<string, string> = {
  not_configured: "release_download_not_configured",
  already_queued: "release_download_already_queued",
  queue_unavailable: "release_download_queue_unavailable",
  unknown_release: "release_download_missing_identity",
  missing_archive_game: "release_download_missing_identity",
  download_conflict: "release_download_conflict",
};

export const getReleaseDownloadErrorKey = (error?: string) =>
  RELEASE_DOWNLOAD_ERROR_KEYS[error ?? ""] ?? "release_download_failed";
