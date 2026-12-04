import fs from "node:fs";
import path from "node:path";

import { removeDiacritics } from "../../shared/remove-diacritics.js";
import { isRedistributablePath } from "./game-executable-ranking.js";

const IGNORED_EXECUTABLES =
  /^(unins\d*|uninstall(er)?|setup|install(er)?|dxsetup|vcredist(_x86|_x64)?|dotnetfx|oalinst|crashreportclient|crashpad_handler|unitycrashhandler(32|64)|unrealcefsubprocess|start_protected_game|easyanticheat(_eac)?|eac_launcher|beservice|socialclubhelper|benchmark)\.exe$/i;

const INSTALLER_WORD =
  /(^|[\s._-])(setup|install|installer|uninstall|uninstaller)([\s._-]|$)/i;

const TITLE_NOISE: Record<string, true> = {
  the: true,
  a: true,
  an: true,
  of: true,
  and: true,
  game: true,
  edition: true,
  definitive: true,
  deluxe: true,
  ultimate: true,
  goty: true,
  complete: true,
  update: true,
  dlc: true,
  repack: true,
  remastered: true,
  remake: true,
};

const normalize = (value: string) =>
  removeDiacritics(value)
    .toLowerCase()
    .replace(/\[[^\]]*]|\([^)]*\)|\{[^}]*\}/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const significantTokens = (value: string) =>
  normalize(value)
    .split(" ")
    .filter((token) => token && !TITLE_NOISE[token]);

const scoreCandidate = (relativePath: string, title: string) => {
  const baseName = path.basename(relativePath).replace(/\.exe$/i, "");
  const baseTokens = significantTokens(baseName);
  const titleTokens = significantTokens(title);
  if (baseTokens.length === 0 || titleTokens.length === 0) return 0;

  const base = baseTokens.join(" ");
  const normalizedTitle = titleTokens.join(" ");
  if (base === normalizedTitle) return 100;

  const compactBase = base.replaceAll(" ", "");
  const compactTitle = normalizedTitle.replaceAll(" ", "");
  if (compactBase === compactTitle) return 95;
  if (
    compactTitle.length >= 4 &&
    (compactBase.startsWith(compactTitle) ||
      compactTitle.startsWith(compactBase))
  ) {
    return 80;
  }

  const titleSet = new Set(titleTokens);
  const baseSet = new Set(baseTokens);
  const common = [...titleSet].filter((token) => baseSet.has(token)).length;
  const ratio = common / Math.max(titleSet.size, baseSet.size);
  if (common > 0 && ratio >= 0.5) return 40 + 40 * ratio;
  return 0;
};

export const rankExecutableCandidatesByTitle = (
  relativeFilePaths: string[],
  title: string
): string | null => {
  if (!normalize(title)) return null;

  const ranked = relativeFilePaths
    .flatMap((relativePath) => {
      if (!relativePath.toLowerCase().endsWith(".exe")) return [];
      if (IGNORED_EXECUTABLES.test(path.basename(relativePath))) return [];
      if (INSTALLER_WORD.test(path.basename(relativePath))) return [];
      if (isRedistributablePath(relativePath)) return [];
      const score = scoreCandidate(relativePath, title);
      if (score <= 0) return [];
      const depth = Math.max(0, relativePath.split(/[\\/]/).length - 1);
      return [{ relativePath, score: score - depth * 2 }];
    })
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.relativePath.localeCompare(right.relativePath)
    );

  if (ranked.length === 0) return null;
  if (ranked.length > 1 && ranked[0].score === ranked[1].score) return null;
  return ranked[0].score >= 40 ? ranked[0].relativePath : null;
};

export const findGameExecutableByTitle = async (
  folderPath: string,
  title: string
): Promise<string | null> => {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(folderPath, {
      withFileTypes: true,
      recursive: true,
    });
  } catch {
    return null;
  }

  const relativeFilePaths = entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(
        folderPath,
        path.join(
          "parentPath" in entry ? entry.parentPath : folderPath,
          entry.name
        )
      )
    );

  const match = rankExecutableCandidatesByTitle(relativeFilePaths, title);
  return match ? path.join(folderPath, match) : null;
};
