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
}

export interface GameArchiveSyncResult {
  enabled: boolean;
  matched: number;
  updated: number;
  unmatched: number;
  releaseCount: number;
  error: string;
}
