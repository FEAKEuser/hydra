import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "check-i18n-zh-sync.mjs"
);

const runCli = (args) =>
  spawnSync(process.execPath, [scriptPath, ...args], { encoding: "utf8" });

const writeJson = (file, value) =>
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

const createFixture = (t, { en, zh, upstream = [] }) => {
  const dir = mkdtempSync(path.join(tmpdir(), "check-i18n-zh-sync-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const enPath = path.join(dir, "en.json");
  const zhPath = path.join(dir, "zh.json");
  const baselinePath = path.join(dir, "baseline.json");
  writeJson(enPath, en);
  writeJson(zhPath, zh);
  writeJson(baselinePath, upstream);
  return { dir, enPath, zhPath, baselinePath };
};

const check = (fixture) =>
  runCli([
    "--en",
    fixture.enPath,
    "--zh",
    fixture.zhPath,
    "--upstream-keys",
    fixture.baselinePath,
  ]);

test("fails when a fork-owned key is missing from zh", (t) => {
  const fixture = createFixture(t, {
    en: { game_details: { added: "Added", missing: "Missing" } },
    zh: { game_details: { added: "已添加" } },
    upstream: ["game_details.added"],
  });
  const result = check(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MISSING game_details\.missing = "Missing"/);
});

test("does not treat inherited properties as present", (t) => {
  const fixture = createFixture(t, {
    en: { toString: "Added" },
    zh: {},
  });
  const result = check(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MISSING toString = "Added"/);
});

test("passes when all fork-owned keys exist in zh", (t) => {
  const fixture = createFixture(t, {
    en: { game_details: { added: "Added" }, upstream: { key: "Base" } },
    zh: { game_details: { added: "已添加" } },
    upstream: ["upstream.key"],
  });
  const result = check(fixture);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /OK: all fork-owned keys are present in zh\./);
});

test("fails when a zh value is empty or whitespace", (t) => {
  const fixture = createFixture(t, {
    en: { game_details: { blank: "Blank", spaces: "Spaces" } },
    zh: { game_details: { blank: "", spaces: "   " } },
  });
  const result = check(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MISSING game_details\.blank = "Blank"/);
  assert.match(result.stdout, /MISSING game_details\.spaces = "Spaces"/);
});

test("--regen-baseline writes 2-space JSON with trailing newline", (t) => {
  const fixture = createFixture(t, { en: {}, zh: {} });
  const upstreamEnPath = path.join(fixture.dir, "upstream-en.json");
  writeJson(upstreamEnPath, { b: { z: "1", a: "2" }, a: "3" });
  const baselineOutPath = path.join(fixture.dir, "regenerated.json");
  const result = runCli([
    "--regen-baseline",
    upstreamEnPath,
    "--upstream-keys",
    baselineOutPath,
  ]);
  assert.equal(result.status, 0);
  assert.equal(
    readFileSync(baselineOutPath, "utf8"),
    '[\n  "a",\n  "b.a",\n  "b.z"\n]\n'
  );
});
