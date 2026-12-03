import type { GameRelease } from "@types";

import { db } from "../level";
import { levelKeys } from "./keys";

export const gameReleasesSublevel = db.sublevel<string, GameRelease[]>(
  levelKeys.gameReleases,
  { valueEncoding: "json" }
);

export const gameReleaseSelectionsSublevel = db.sublevel<string, string>(
  levelKeys.gameReleaseSelections,
  { valueEncoding: "json" }
);

export const gameReleaseExecutablesSublevel = db.sublevel<
  string,
  Record<string, string>
>(levelKeys.gameReleaseExecutables, { valueEncoding: "json" });
