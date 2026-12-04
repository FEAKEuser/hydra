import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { rankExecutableCandidatesByTitle } from "./game-executable-title-match.ts";

describe("Game executable title matching", () => {
  it("picks the executable closest to the game title", () => {
    assert.equal(
      rankExecutableCandidatesByTitle(
        [
          "Hades.exe",
          "unins000.exe",
          "redist/vcredist_x64.exe",
          "Tools/UnityCrashHandler64.exe",
        ],
        "Hades™"
      ),
      "Hades.exe"
    );
  });

  it("ignores edition noise in the title", () => {
    assert.equal(
      rankExecutableCandidatesByTitle(
        ["EldenRing.exe", "start_protected_game.exe"],
        "Elden Ring Deluxe Edition"
      ),
      "EldenRing.exe"
    );
  });

  it("prefers a shallower candidate on ties", () => {
    assert.equal(
      rankExecutableCandidatesByTitle(["Game/Hades.exe", "Hades.exe"], "Hades"),
      "Hades.exe"
    );
  });

  it("returns null when two candidates are equally likely", () => {
    assert.equal(
      rankExecutableCandidatesByTitle(["A/Hades.exe", "B/Hades.exe"], "Hades"),
      null
    );
  });

  it("rejects title-prefixed installers", () => {
    assert.equal(
      rankExecutableCandidatesByTitle(
        ["Hades Setup.exe", "Hades Uninstall.exe"],
        "Hades"
      ),
      null
    );
    assert.equal(
      rankExecutableCandidatesByTitle(
        ["Hades Setup.exe", "Hades.exe"],
        "Hades"
      ),
      "Hades.exe"
    );
  });

  it("rejects installers, redistributables and unrelated binaries", () => {
    assert.equal(
      rankExecutableCandidatesByTitle(
        ["setup.exe", "unins000.exe", "dotnetfx/dotnetfx40.exe"],
        "Hades"
      ),
      null
    );
  });
});
