#!/usr/bin/env node

"use strict";

/**
 * validate-versions.js
 *
 * Checks that every plugin manifest in the repo declares the same version.
 *
 * This is a fork of addyosmani/agent-skills. Its git tags come from upstream,
 * so the fork's own version (plugin.json) legitimately differs from the latest
 * tag — comparing against `git describe --tags` would fail forever by design.
 * What still matters is that the manifests do not drift from each other: a tool
 * reading .claude-plugin/plugin.json must not see a different version from one
 * reading plugin.json.
 *
 * Manifests that are absent are skipped (not every distribution channel ships
 * in every fork), as are manifests that carry no version field at all.
 *
 * Exit codes: 0 = all manifests agree, 1 = drift detected
 */
import { existsSync, readFileSync, realpathSync as fsRealpath } from "node:fs";
import { fileURLToPath } from "node:url";


const MANIFEST_PATHS = [
  "package.json",
  "plugin.json",
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
  ".agents/plugins/marketplace.json",
  "plugins/ba-po/plugin.json",
  "plugins/ba-po/.claude-plugin/plugin.json",
  "plugins/ba-po/.codex-plugin/plugin.json",
  "plugins/code-reviewer/plugin.json",
  "plugins/code-reviewer/.claude-plugin/plugin.json",
  "plugins/code-reviewer/.codex-plugin/plugin.json",
  "plugins/core/plugin.json",
  "plugins/core/.claude-plugin/plugin.json",
  "plugins/core/.codex-plugin/plugin.json",
  "plugins/qa/plugin.json",
  "plugins/qa/.claude-plugin/plugin.json",
  "plugins/qa/.codex-plugin/plugin.json",
  "plugins/scrum-master/plugin.json",
  "plugins/scrum-master/.claude-plugin/plugin.json",
  "plugins/scrum-master/.codex-plugin/plugin.json",
  "plugins/fintech-data/plugin.json",
  "plugins/fintech-data/.claude-plugin/plugin.json",
  "plugins/fintech-data/.codex-plugin/plugin.json",
];

function readManifestVersions(manifestPath) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entries = [];
  const hasTopLevel = manifest.version !== undefined;
  if (hasTopLevel) {
    entries.push({ suffix: "", version: manifest.version });
  }
  if (Array.isArray(manifest.plugins)) {
    for (let i = 0; i < manifest.plugins.length; i++) {
      const v = manifest.plugins[i]?.version;
      if (v !== undefined) {
        entries.push({ suffix: !hasTopLevel && i === 0 ? "" : `#plugins[${i}]`, version: v });
      }
    }
  }
  return entries;
}

/**
 * Collect {path, version} for every manifest that exists and declares a version.
 * Pure apart from the reads, so the test can exercise it against fixtures.
 */
function collectVersions(paths = MANIFEST_PATHS, root = "") {
  const found = [];
  for (const manifestPath of paths) {
    const full = root ? `${root}/${manifestPath}` : manifestPath;
    if (!existsSync(full)) continue;
    for (const entry of readManifestVersions(full)) {
      found.push({ path: `${manifestPath}${entry.suffix}`, version: entry.version });
    }
  }
  return found;
}

/**
 * Returns an error string when manifests disagree, or null when they agree
 * (including the vacuous case of fewer than two versioned manifests).
 */
function checkVersionConsistency(found) {
  if (found.length === 0) return "No versioned plugin manifest found.";
  const versions = new Set(found.map(f => f.version));
  if (versions.size === 1) return null;
  const detail = found.map(f => `  ${f.path}: ${f.version}`).join("\n");
  return `Plugin manifests declare different versions:\n${detail}`;
}

function main() {
  const found = collectVersions();
  const error = checkVersionConsistency(found);

  if (error) {
    console.error(error);
    process.exit(1);
  }

  console.log(
    `All ${found.length} plugin manifest(s) use version ${found[0].version}.`,
  );
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return existsSync(process.argv[1]) && readFileSync && (process.argv[1] === fileURLToPath(import.meta.url) || fsRealpath(process.argv[1]) === fsRealpath(fileURLToPath(import.meta.url)));
  } catch {
    return process.argv[1] === fileURLToPath(import.meta.url);
  }
}

if (isMain()) main();

export { collectVersions, checkVersionConsistency, MANIFEST_PATHS };


