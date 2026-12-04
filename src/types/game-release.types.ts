export type GameReleaseEdition =
  | "base"
  | "deluxe"
  | "ultimate"
  | "goty"
  | "complete"
  | "repack"
  | "modded"
  | "collection"
  | "demo";

export type GameReleaseStatus =
  | "latest"
  | "active"
  | "superseded"
  | "unavailable";

export interface GameRelease {
  id: string;
  /** The Game Archive API game id; absent on manually imported releases. */
  gameId?: string;
  title: string;
  version: string;
  versionKey: string;
  buildNumber: number;
  edition: GameReleaseEdition;
  isSpecial: boolean;
  baseReleaseId: string;
  source: string;
  url: string;
  sizeBytes: number | null;
  /** sha256 of the release archive when the archive knows one. */
  sha256?: string | null;
  mods: string[];
  tags: string[];
  languages: string[];
  status: GameReleaseStatus;
  firstSeen: string;
  lastSeen: string;
  downloadedAt: string;
}

export interface GameReleasesPayload {
  releases: GameRelease[];
  selectedReleaseId: string | null;
  executablePaths: Record<string, string>;
}

export interface GameReleaseDownloadResult {
  ok: boolean;
  jobId?: number;
  requestId?: number;
  gameId?: string;
  outputDir?: string;
  error?: string;
}

export interface GameArchiveSyncResult {
  enabled: boolean;
  matched: number;
  updated: number;
  unmatched: number;
  releaseCount: number;
  error: string;
}
