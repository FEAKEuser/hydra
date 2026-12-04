import { removeDiacritics } from "../../shared/remove-diacritics.js";

export interface GameArchiveListItem {
  id: string;
  title: string;
  normalized_title: string;
  aliases: string[];
}

export interface ArchiveGameMatch {
  game: GameArchiveListItem;
  confidence: number;
}

const normalizeTitle = (value: string) =>
  removeDiacritics(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export const matchArchiveGame = (
  games: GameArchiveListItem[],
  title: string
): ArchiveGameMatch | null => {
  const normalizedTitle = normalizeTitle(title);
  if (!normalizedTitle) return null;

  let best: ArchiveGameMatch | null = null;
  for (const game of games) {
    for (const candidate of [game.normalized_title, ...game.aliases]) {
      const normalizedCandidate = normalizeTitle(candidate);
      if (!normalizedCandidate) continue;
      let confidence = 0;
      if (normalizedCandidate === normalizedTitle) {
        confidence = 1;
      } else if (
        Math.min(normalizedCandidate.length, normalizedTitle.length) >= 4
      ) {
        const shorter =
          normalizedCandidate.length < normalizedTitle.length
            ? normalizedCandidate
            : normalizedTitle;
        const longer =
          normalizedCandidate.length < normalizedTitle.length
            ? normalizedTitle
            : normalizedCandidate;
        if (longer.startsWith(shorter) || longer.includes(shorter)) {
          confidence = longer.startsWith(shorter) ? 0.8 : 0.6;
        }
      }
      if (confidence > (best?.confidence ?? 0)) {
        best = { game, confidence };
      }
    }
  }
  return best;
};
