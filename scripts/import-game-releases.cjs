#!/usr/bin/env node
const fs = require("node:fs/promises");
const path = require("node:path");

const { ClassicLevel } = require("classic-level");

const usage = `Usage:
  node scripts/import-game-releases.cjs --db <hydra-db> --input <releases.json>

Input:
  {
    "games": [
      {
        "shop": "custom",
        "objectId": "<game-object-id>",
        "selectedReleaseId": "optional-release-id",
        "releases": [
          {
            "id": "release-id",
            "title": "Release title",
            "version": "1.10",
            "edition": "base",
            "source": "byrutgame",
            "url": "https://example.invalid/release",
            "sizeBytes": 50000000000,
            "status": "latest"
          }
        ]
      }
    ]
  }

The input accepts both camelCase and the game_archive_api snake_case field names.
It writes only the gameReleases and gameReleaseSelections sublevels.

Quit Hydra completely before running this script: it opens the same LevelDB
directory and cannot open it while Hydra holds the database lock.
`;

const parseArgs = (args) => {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (name === "--help" || name === "-h") {
      options.help = true;
      continue;
    }
    if (name !== "--db" && name !== "--input") {
      throw new Error(`Unknown argument: ${name}`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${name}`);
    }
    options[name.slice(2)] = value;
    index += 1;
  }
  return options;
};

const pick = (value, camelCase, snakeCase) =>
  value[camelCase] ?? (snakeCase ? value[snakeCase] : undefined);

const normalizeRelease = (release) => {
  if (!release || typeof release !== "object") return null;
  const id = pick(release, "id");
  const title = pick(release, "title");
  if (typeof id !== "string" || typeof title !== "string") return null;
  const rawSha256 =
    pick(release, "sha256") ?? pick(release, "sourceHash", "source_hash");

  return {
    id,
    gameId: String(pick(release, "gameId", "game_id") ?? "") || undefined,
    title,
    version: String(pick(release, "version") ?? ""),
    versionKey: String(
      pick(release, "versionKey", "version_key") ??
        pick(release, "version") ??
        ""
    ),
    buildNumber: Number(pick(release, "buildNumber", "build_number") ?? 0) || 0,
    edition: String(pick(release, "edition") ?? "base"),
    isSpecial: Boolean(pick(release, "isSpecial", "is_special") ?? false),
    baseReleaseId: String(pick(release, "baseReleaseId", "base_game_id") ?? ""),
    source: String(pick(release, "source") ?? ""),
    url: String(pick(release, "url") ?? ""),
    sizeBytes:
      pick(release, "sizeBytes", "size_bytes") === null ||
      pick(release, "sizeBytes", "size_bytes") === undefined
        ? null
        : Number(pick(release, "sizeBytes", "size_bytes")),
    sha256:
      typeof rawSha256 === "string" && /^[a-f0-9]{64}$/i.test(rawSha256)
        ? rawSha256.toLowerCase()
        : null,
    mods: Array.isArray(release.mods) ? release.mods : [],
    tags: Array.isArray(release.tags) ? release.tags : [],
    languages: Array.isArray(release.languages) ? release.languages : [],
    status: String(pick(release, "status") ?? "active"),
    firstSeen: String(pick(release, "firstSeen", "first_seen") ?? ""),
    lastSeen: String(pick(release, "lastSeen", "last_seen") ?? ""),
    downloadedAt: String(pick(release, "downloadedAt", "downloaded_at") ?? ""),
  };
};

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    return;
  }
  if (!options.db || !options.input) {
    throw new Error("Both --db and --input are required\n\n" + usage);
  }

  const input = JSON.parse(await fs.readFile(options.input, "utf8"));
  const games = Array.isArray(input) ? input : input.games;
  if (!Array.isArray(games)) {
    throw new Error("Input must be an array or contain a games array");
  }

  const db = new ClassicLevel(path.resolve(options.db), {
    valueEncoding: "json",
  });
  const releasesSublevel = db.sublevel("gameReleases", {
    valueEncoding: "json",
  });
  const selectionsSublevel = db.sublevel("gameReleaseSelections", {
    valueEncoding: "json",
  });

  let gameCount = 0;
  let releaseCount = 0;
  try {
    await db.open();
  } catch (error) {
    throw new Error(
      `Could not open the Hydra database at ${options.db}. Quit Hydra completely and try again.\n${error.message}`
    );
  }
  try {
    for (const game of games) {
      if (!game || typeof game !== "object") continue;
      const shop = String(game.shop ?? "custom");
      const objectId = String(game.objectId ?? game.gameId ?? game.id ?? "");
      if (!objectId) continue;
      const releases = (game.releases ?? [])
        .map(normalizeRelease)
        .filter(Boolean);
      if (releases.length === 0) continue;

      const key = `${shop}:${objectId}`;
      await releasesSublevel.put(key, releases);
      gameCount += 1;
      releaseCount += releases.length;

      const selectedReleaseId = game.selectedReleaseId;
      if (
        typeof selectedReleaseId === "string" &&
        releases.some((release) => release.id === selectedReleaseId)
      ) {
        await selectionsSublevel.put(key, selectedReleaseId);
      }
    }
  } finally {
    await db.close();
  }

  console.log(
    `Imported ${releaseCount} release(s) for ${gameCount} game(s) into ${options.db}`
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
