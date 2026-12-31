#!/usr/bin/env node
/**
 * build-commands.js
 * 
 * Auto-generates `.claude/commands/*.md` from `commands/*.toml` inside each plugin.
 * Reads `description` and `prompt` from the TOML file and creates a markdown file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGINS_DIR = path.resolve(__dirname, '..', '..', 'plugins');

function parseToml(content, tomlPath) {
  try {
    const data = parse(content);
    return {
      description: typeof data.description === 'string' ? data.description : '',
      prompt: typeof data.prompt === 'string' ? data.prompt.trim() : ''
    };
  } catch (err) {
    console.error(`ERROR: Failed to parse TOML ${tomlPath ? `at ${tomlPath}` : ''}: ${err.message}`);
    process.exit(1);
  }
}

function processPlugin(pluginDir, { check = false } = {}) {
  const commandsDir = path.join(pluginDir, 'commands');
  const outDir = path.join(pluginDir, '.claude', 'commands');

  if (!fs.existsSync(commandsDir)) {
    if (check && fs.existsSync(outDir)) {
      const orphans = fs.readdirSync(outDir).filter(f => f.endsWith('.md'));
      return orphans.map(f => `Orphan generated command without TOML: ${path.join(outDir, f)}`);
    }
    return [];
  }

  if (!check && !fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const files = fs.readdirSync(commandsDir).filter(f => f.endsWith('.toml')).sort();
  const expectedMd = new Set();
  const issues = [];

  for (const file of files) {
    const tomlPath = path.join(commandsDir, file);
    const mdName = file.replace('.toml', '.md');
    const mdPath = path.join(outDir, mdName);
    expectedMd.add(mdName);

    const content = fs.readFileSync(tomlPath, 'utf8');
    const { description, prompt } = parseToml(content, tomlPath);

    if (!prompt) {
      console.error(`ERROR: No prompt found in ${tomlPath} — build aborted. Fix the TOML file and retry.`);
      process.exit(1);
    }

    const mdContent = `---
description: "${description.replace(/"/g, '\\"') || 'Command auto-generated from TOML'}"
---

${prompt}
`;

    if (check) {
      if (!fs.existsSync(mdPath)) {
        issues.push(`Missing generated command: ${mdPath}`);
      } else {
        const actual = fs.readFileSync(mdPath, 'utf8');
        if (actual !== mdContent) {
          issues.push(`Drifted generated command: ${mdPath} (run "npm run build")`);
        }
      }
    } else {
      fs.writeFileSync(mdPath, mdContent);
      console.log(`Generated ${mdPath}`);
    }
  }

  if (check && fs.existsSync(outDir)) {
    for (const f of fs.readdirSync(outDir).filter(x => x.endsWith('.md')).sort()) {
      if (!expectedMd.has(f)) {
        issues.push(`Orphan generated command without TOML: ${path.join(outDir, f)}`);
      }
    }
  }

  return issues;
}

function main() {
  const check = process.argv.includes('--check');
  if (!fs.existsSync(PLUGINS_DIR)) {
    console.error(`ERROR: plugins directory not found at ${PLUGINS_DIR}`);
    process.exit(1);
  }

  const plugins = fs.readdirSync(PLUGINS_DIR).filter(d => {
    return fs.statSync(path.join(PLUGINS_DIR, d)).isDirectory();
  }).sort();

  const allIssues = [];
  for (const plugin of plugins) {
    allIssues.push(...processPlugin(path.join(PLUGINS_DIR, plugin), { check }));
  }

  if (check) {
    if (allIssues.length > 0) {
      console.error('❌ Command build drift detected:');
      for (const issue of allIssues) console.error(`  - ${issue}`);
      process.exit(1);
    }
    console.log('✅ All generated .claude/commands/*.md files match commands/*.toml.');
    return;
  }

  console.log('Command build complete.');
}

main();
