import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { matchArchiveGame } from "./game-archive-match.ts";

const game = (id: string, title: string, aliases: string[] = []) => ({
  id,
  title,
  normalized_title: title,
  aliases,
});

describe("Game Archive title matching", () => {
  it("prefers an exact normalized title over a fuzzy candidate", () => {
    const exact = game("exact", "Elden Ring");
    const fuzzy = game("fuzzy", "Elden Ring Shadow of the Erdtree");
    const match = matchArchiveGame([fuzzy, exact], "Elden Ring™");
    assert.equal(match?.game.id, "exact");
    assert.equal(match?.confidence, 1);
  });

  it("matches aliases and ignores punctuation and diacritics", () => {
    const target = game("alias", "Pokémon", ["Pocket Monsters"]);
    const match = matchArchiveGame([target], "pocket-monsters!");
    assert.equal(match?.game.id, "alias");
    assert.equal(match?.confidence, 1);
  });

  it("falls back to prefix matches for subtitles", () => {
    const target = game("base", "Hades");
    const match = matchArchiveGame([target], "Hades II");
    assert.equal(match?.game.id, "base");
    assert.equal(match?.confidence, 0.8);
  });

  it("does not fuzzy match very short titles", () => {
    assert.equal(matchArchiveGame([game("short", "Up")], "Upward"), null);
  });

  it("returns the highest confidence candidate", () => {
    const contained = game("contained", "Ring of Elden");
    const prefixed = game("prefixed", "Elden Ring");
    const match = matchArchiveGame(
      [contained, prefixed],
      "Elden Ring Nightreign"
    );
    assert.equal(match?.game.id, "prefixed");
    assert.equal(match?.confidence, 0.8);
  });
});
