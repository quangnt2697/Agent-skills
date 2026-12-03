#!/usr/bin/env node
/**
 * Reuse Scan (`scripts/qa/reuse-scan.js`) — tìm code có sẵn khớp từ khóa + trích xuất Structural Outline.
 * Dùng: node scripts/qa/reuse-scan.js {issueKey} "từ khóa 1 từ khóa 2" [--dirs dir1,dir2]
 * Ghi: workspace/issues/{issueKey}/test/reuse-scan.json (chỉ chứa kết quả quét thật).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractCodeOutline } from '../lib/code-outline.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rawArgs = process.argv.slice(2);
let customDirs = [];
const positional = [];
for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--dirs' && rawArgs[i + 1]) {
    customDirs = rawArgs[++i].split(',').map((d) => d.trim()).filter(Boolean);
  } else {
    positional.push(rawArgs[i]);
  }
}

const [issueKey, ...kw] = positional;
const keywords = kw.join(' ').toLowerCase().split(/\s+/).filter((k) => k.length > 2);
if (!issueKey || !keywords.length || !/^[A-Za-z0-9_-]+$/.test(issueKey)) {
  console.error('Usage: node reuse-scan.js {issueKey} "từ_khóa" [--dirs dir1,dir2]');
  process.exit(1);
}

const root = process.cwd();
const skipDirs = new Set(['node_modules', '.git', '__pycache__', '.venv', 'dist', 'build', '.next']);
const CODE_EXT_RE = /\.(py|ts|tsx|js|jsx|mjs|cjs|go)$/i;
const hits = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (CODE_EXT_RE.test(e.name)) {
      const text = fs.readFileSync(p, 'utf8');
      const lower = text.toLowerCase();
      const matched = keywords.filter((k) => lower.includes(k));
      if (!matched.length) continue;
      const outline = extractCodeOutline(p, text).slice(0, 30);
      const defs = outline.map((s) => s.name);
      hits.push({
        file: path.relative(root, p),
        matched,
        definitions: defs,
        outline
      });
    }
  }
}

const scanRoots = customDirs.length
  ? customDirs.map((d) => (path.isAbsolute(d) ? d : path.join(root, d)))
  : [path.join(root, 'workspace')];
for (const r of scanRoots) walk(r);

const sdkRelPath = 'plugins/qa/skills/qa-auto-design/references/sdk-map.json';
const sdkMapCandidates = [
  path.join(root, sdkRelPath),
  process.env.AGENT_SKILLS_HOME ? path.join(process.env.AGENT_SKILLS_HOME, sdkRelPath) : null,
  path.resolve(__dirname, '../..', sdkRelPath),
].filter(Boolean);
const sdkMap = sdkMapCandidates.find((p) => fs.existsSync(p)) || sdkMapCandidates[0];
const out = {
  issueKey,
  keywords,
  scannedAt: new Date().toISOString(),
  sdkMap: fs.existsSync(sdkMap) ? path.relative(root, sdkMap) : null,
  reusable: hits.sort((a, b) => b.matched.length - a.matched.length).slice(0, 20),
};
const dest = path.join(root, 'workspace/issues', issueKey, 'test/reuse-scan.json');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify(out, null, 2));
console.log(`✓ ${out.reusable.length} file khớp → ${path.relative(root, dest)}`);
