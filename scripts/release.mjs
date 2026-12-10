#!/usr/bin/env node
/**
 * ABOUTME: Releases the version in package.json on GitHub.
 * ABOUTME: The fallback (and pre-check) for the Release tag workflow: creates
 * ABOUTME: the annotated tag at HEAD and the GitHub Release from CHANGELOG.md,
 * ABOUTME: skipping anything that already exists so re-running is harmless.
 *
 *   npm run release            # tag + release the current version
 *   npm run release -- --dry-run
 *
 * Run it on main after the version has been merged and pushed. It refuses a
 * dirty tree or a local main that is not exactly origin/main, because a tag on
 * an unmerged commit is how a version ends up listed but unreleased.
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dryRun = process.argv.includes("--dry-run");

function run(command, args, options = {}) {
  const output = execFileSync(command, args, {
    encoding: "utf8",
    stdio: options.capture ? "pipe" : "inherit",
    ...options,
  });
  // With inherited stdio nothing is returned; only a captured value is text.
  return typeof output === "string" ? output.trim() : "";
}

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
if (!version) fail("package.json has no version.");
const tag = `v${version}`;

if (run("git", ["status", "--porcelain"], { capture: true })) {
  fail("The working tree is dirty. Commit or stash first.");
}
const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { capture: true });
if (branch !== "main") fail(`Release from main, not ${branch}.`);

run("git", ["fetch", "origin", "main", "--tags", "--quiet"]);
const head = run("git", ["rev-parse", "HEAD"], { capture: true });
const upstream = run("git", ["rev-parse", "origin/main"], { capture: true });
if (head !== upstream) {
  fail("Local main is not origin/main. Push or pull first.");
}

const hasTag = (() => {
  try {
    run("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`], { capture: true });
    return true;
  } catch {
    return false;
  }
})();

const hasRelease = (() => {
  try {
    run("gh", ["release", "view", tag], { capture: true });
    return true;
  } catch {
    return false;
  }
})();

if (hasRelease) {
  console.log(`✓ ${tag} is already released. Nothing to do.`);
  process.exit(0);
}

// This version's CHANGELOG section, between its heading and the next one.
const lines = readFileSync("CHANGELOG.md", "utf8").split(/\r?\n/);
const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
if (start === -1) {
  fail(`CHANGELOG.md has no "## [${version}]" section; add one before releasing.`);
}
let end = lines.length;
for (let i = start + 1; i < lines.length; i += 1) {
  if (lines[i].startsWith("## [")) {
    end = i;
    break;
  }
}
const notes = lines.slice(start + 1, end).join("\n").trim();
if (!notes) fail(`The ${version} CHANGELOG section is empty.`);

const dir = mkdtempSync(join(tmpdir(), "finaflow-release-"));
const notesFile = join(dir, "notes.md");
writeFileSync(notesFile, `${notes}\n`);

console.log(`Releasing ${tag} at ${head.slice(0, 7)}${dryRun ? " (dry run)" : ""}`);
if (dryRun) {
  console.log(notes);
  process.exit(0);
}

if (!hasTag) {
  run("git", ["tag", "-a", tag, "-m", `Release ${tag}`]);
  run("git", ["push", "origin", tag]);
} else {
  console.log(`  tag ${tag} already exists; attaching the release to it.`);
}
run("gh", ["release", "create", tag, "--title", tag, "--notes-file", notesFile]);
console.log(`✓ Released ${tag}`);
