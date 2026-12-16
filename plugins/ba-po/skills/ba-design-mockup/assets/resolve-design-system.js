#!/usr/bin/env node

/**
 * Design System Discovery & Resolver (`resolve-design-system.js`)
 *
 * Tự động tìm kiếm & hợp nhất Design System thật cho task UI theo chuỗi ưu tiên 4 tầng:
 *   Tier 1: Figma Design System / Link Figma trong ticket (`--figma-url` hoặc `figma-design-tokens.json`)
 *   Tier 2: Live DOM Computed Styles (`--url` hoặc `asis-computed-design-system.json` / `asis-snapshot.html`)
 *   Tier 3: Local Codebase & Design Tokens (`origin/main|origin/master` từ `config/projects.json`,
 *           `@dnse/design-token`, `dnse_design_token`, `dnse-trading/libs/ui`, `arrow-app/lib/theme`,
 *           `openapi-dashboard`...)
 *   Tier 4: FAIL-FAST (`exit 1`) — Không tìm thấy nguồn nào thì DỪNG & yêu cầu user cung cấp,
 *           TUYỆT ĐỐI KHÔNG tự bịa Design System.
 *
 * Xuất ra:
 *   - `workspace/issues/{issueKey}/spec/design-system.json`
 *   - `workspace/issues/{issueKey}/spec/design-tokens.css`
 *
 * Usage:
 *   node resolve-design-system.js --issue <issueKey> [--app <dnse-trading|arrow-app|dadmin|...>] [--url <liveUrl>] [--figma-url <url>] [--output <dir>]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../../..');

function parseEnvFile(envPath) {
  const out = {};
  if (!envPath || !fs.existsSync(envPath)) return out;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split('\n')) {
    const m = line.match(/^([^#\s][^=]+)=(.*)$/);
    if (!m) continue;
    const key = m[1].trim();
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function loadMergedEnv(cwd = process.cwd()) {
  return {
    ...parseEnvFile(path.join(REPO_ROOT, '.env')),
    ...parseEnvFile(path.join(cwd, '.env')),
    ...process.env
  };
}

export function loadProjectsConfig(cwd = process.cwd()) {
  const candidates = [
    path.join(cwd, 'config', 'projects.json'),
    path.join(REPO_ROOT, 'config', 'projects.json'),
    process.env.AGENT_SKILLS_HOME ? path.join(process.env.AGENT_SKILLS_HOME, 'config', 'projects.json') : null
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return { configPath: p, projects: JSON.parse(fs.readFileSync(p, 'utf8')) };
      } catch (_) {}
    }
  }
  return { configPath: null, projects: {} };
}

/**
 * Chuẩn hóa ánh xạ alias giữa tên dự án logic (`web-trading`, `mobile-trading`, `dadmin`...)
 * và key thực tế trong `config/projects.json` (`dnse-trading`, `mobile`, ...).
 */
export function resolveProjectPath(projectKey, { cwd = process.cwd(), projects: projectsOverride, env: envOverride } = {}) {
  const env = envOverride || loadMergedEnv(cwd);
  const projects = projectsOverride || loadProjectsConfig(cwd).projects;
  const key = String(projectKey || '').trim().toLowerCase();

  const tryDir = (p) => (p && fs.existsSync(p) ? path.resolve(p) : '');

  if (key === 'web-trading' || key === 'dnse-trading' || key === 'dnse-id' || key === 'entrade-x') {
    return (
      tryDir(projects['web-trading']) ||
      tryDir(projects['dnse-trading']) ||
      tryDir(env.WEB_TRADING_ROOT) ||
      ''
    );
  }

  if (key === 'mobile-trading' || key === 'arrow-app' || key === 'mobile') {
    const direct = tryDir(projects['mobile-trading']) || tryDir(projects['arrow-app']) || tryDir(env.MOBILE_TRADING_ROOT);
    if (direct) {
      return fs.existsSync(path.join(direct, 'pubspec.yaml'))
        ? direct
        : (tryDir(path.join(direct, 'arrow-app')) || direct);
    }
    const mobileParent = tryDir(projects['mobile']);
    if (mobileParent) {
      return tryDir(path.join(mobileParent, 'arrow-app')) || mobileParent;
    }
    return '';
  }

  if (key === 'design-tokens' || key === 'dnse-design-token') {
    const direct = tryDir(projects['design-tokens']) || tryDir(env.DESIGN_TOKENS_ROOT);
    if (direct) return direct;
    // Tự động dò trong node_modules/@dnse/design-token và ~/.pub-cache/git/design-tokens*
    const webRoot = resolveProjectPath('dnse-trading', { cwd, projects, env });
    if (webRoot) {
      const nmToken = tryDir(path.join(webRoot, 'node_modules', '@dnse', 'design-token'));
      if (nmToken) return nmToken;
      const uiNmToken = tryDir(path.join(webRoot, 'libs', 'ui', 'node_modules', '@dnse', 'design-token'));
      if (uiNmToken) return uiNmToken;
    }
    const pubGitDir = path.join(os.homedir(), '.pub-cache', 'git');
    if (fs.existsSync(pubGitDir)) {
      try {
        const hit = fs.readdirSync(pubGitDir).find(d => d.toLowerCase().includes('design-token'));
        if (hit) return path.join(pubGitDir, hit);
      } catch (_) {}
    }
    return '';
  }

  // Khớp trực tiếp key bất kỳ trong projects.json (VD: dadmin, openapi-dashboard...)
  for (const [k, v] of Object.entries(projects)) {
    if (k.toLowerCase() === key && tryDir(v)) return path.resolve(v);
  }

  // Tìm repo con bên trong thư mục cụm (VD: openapi-dashboard trong 3.1)
  for (const v of Object.values(projects)) {
    if (typeof v === 'string' && fs.existsSync(v)) {
      const nested = tryDir(path.join(v, projectKey));
      if (nested) return nested;
    }
  }

  return '';
}

function runGitSafe(repoPath, args) {
  try {
    return execFileSync('git', ['-C', repoPath, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch (_) {
    return '';
  }
}

export function detectProductionGitRef(repoPath) {
  const candidates = ['origin/main', 'origin/master', 'main', 'master', 'HEAD'];
  for (const ref of candidates) {
    if (runGitSafe(repoPath, ['rev-parse', '--verify', ref])) {
      return {
        ref,
        commitHash: runGitSafe(repoPath, ['rev-parse', ref]) || 'UNKNOWN'
      };
    }
  }
  return { ref: '', commitHash: 'UNKNOWN' };
}

function readFileAtRefOrDisk(repoPath, gitRef, relPath) {
  if (gitRef) {
    const out = runGitSafe(repoPath, ['show', `${gitRef}:${relPath}`]);
    if (out) return out;
  }
  const abs = path.join(repoPath, relPath);
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    return fs.readFileSync(abs, 'utf8');
  }
  return '';
}

function listDirAtRefOrDisk(repoPath, gitRef, relDir) {
  if (gitRef) {
    const out = runGitSafe(repoPath, ['ls-tree', '--name-only', gitRef, `${relDir}/`]);
    if (out) {
      return out.split('\n').map(l => path.basename(l.trim())).filter(Boolean);
    }
  }
  const abs = path.join(repoPath, relDir);
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
    return fs.readdirSync(abs).filter(n => !n.startsWith('.'));
  }
  return [];
}

function extractNamedHexColors(content, prefix = '') {
  const colors = {};
  if (!content) return colors;
  // Pattern 1: key: '#rrggbb' or key = '#rrggbb'
  const kvRegex = /([A-Za-z0-9_$-]{2,40})\s*[:=]\s*['"`](#[0-9a-fA-F]{3,8})['"`]/g;
  let m;
  while ((m = kvRegex.exec(content)) !== null) {
    const name = prefix ? `${prefix}.${m[1]}` : m[1];
    colors[name] = m[2].toLowerCase();
  }
  // Pattern 2: Dart Color(0xFFrrggbb)
  const dartRegex = /([A-Za-z0-9_]{2,40})\s*[:=]\s*(?:const\s+)?Color\(\s*0x[0-9a-fA-F]{2}([0-9a-fA-F]{6})\s*\)/g;
  while ((m = dartRegex.exec(content)) !== null) {
    const name = prefix ? `${prefix}.${m[1]}` : m[1];
    colors[name] = `#${m[2].toLowerCase()}`;
  }
  // Pattern 3: Standalone hex fallback
  if (Object.keys(colors).length === 0) {
    const rawHex = [...new Set((content.match(/#[0-9a-fA-F]{6}\b/g) || []).map(h => h.toLowerCase()))];
    rawHex.slice(0, 40).forEach((hex, idx) => {
      colors[`${prefix || 'token'}_${idx + 1}`] = hex;
    });
  }
  return colors;
}

function extractFromWebCodebase(repoPath, appKey) {
  const { ref, commitHash } = detectProductionGitRef(repoPath);
  const allDeps = {};
  for (const pkgRel of ['package.json', 'libs/ui/package.json', 'apps/web/package.json']) {
    const pkgRaw = readFileAtRefOrDisk(repoPath, ref, pkgRel);
    if (!pkgRaw) continue;
    try {
      const p = JSON.parse(pkgRaw);
      Object.assign(allDeps, p.dependencies || {}, p.devDependencies || {}, p.peerDependencies || {});
    } catch (_) {}
  }

  let framework = 'react';
  let uiLibrary = 'custom';
  if (allDeps['@mui/material']) uiLibrary = '@mui/material';
  else if (allDeps['antd']) uiLibrary = 'antd';
  else if (allDeps['element-plus']) { framework = 'vue'; uiLibrary = 'element-plus'; }
  else if (allDeps['tailwindcss']) uiLibrary = 'tailwindcss';

  const designTokenPkg = allDeps['@dnse/design-token'] || null;
  const themeFilesRead = [];
  const colors = {};
  const typography = { fontFamily: '', variants: [] };
  let themeModes = ['dark', 'light'];

  const themeCandidates = [
    'libs/ui/src/theme/enColor.ts',
    'libs/ui/src/theme/color.ts',
    'libs/ui/src/theme/typography.ts',
    'libs/ui/src/theme/config.ts',
    'src/theme/index.ts',
    'src/styles/variables.scss',
    'src/style/theme.scss'
  ];

  for (const rel of themeCandidates) {
    const content = readFileAtRefOrDisk(repoPath, ref, rel);
    if (!content) continue;
    themeFilesRead.push(rel);
    const extracted = extractNamedHexColors(content, path.basename(rel, path.extname(rel)));
    Object.assign(colors, extracted);

    // Font family
    const fontMatch = content.match(/defaultFontFamily\s*=\s*[\s\n]*['"`]([^'"`]+)['"`]/) ||
      content.match(/fontFamily\s*:\s*['"`]([^'"`]+)['"`]/);
    if (fontMatch && !typography.fontFamily) {
      typography.fontFamily = fontMatch[1].trim();
    }

    // Typography variants
    const variantMatches = [...content.matchAll(/\b(headlineLarge|headlineMedium|headlineSmall|titleLarge|titleMedium|titleSmall|labelLarge|labelMedium|labelSmall|bodyLarge|bodyMedium|bodySmall)\b/g)]
      .map(v => v[1]);
    if (variantMatches.length > 0) {
      typography.variants = [...new Set([...typography.variants, ...variantMatches])];
    }
  }

  // Bổ sung palette chuẩn từ @dnse/design-token nếu tồn tại trên disk
  const dtDir = resolveProjectPath('design-tokens');
  if (dtDir) {
    const dtCandidates = ['dist/material.json', 'dist/tokens.json', 'tokens.json', 'src/color.json'];
    for (const c of dtCandidates) {
      const p = path.join(dtDir, c);
      if (fs.existsSync(p)) {
        themeFilesRead.push(`design-tokens:${c}`);
        Object.assign(colors, extractNamedHexColors(fs.readFileSync(p, 'utf8'), 'dt'));
      }
    }
  }

  const uiComponents = listDirAtRefOrDisk(repoPath, ref, 'libs/ui/src')
    .filter(n => !['index.ts', 'theme', 'styles'].includes(n));
  const webPages = listDirAtRefOrDisk(repoPath, ref, 'apps/web/src/pages');

  return {
    resolved: themeFilesRead.length > 0 || uiComponents.length > 0 || webPages.length > 0,
    sourceTier: 'tier-3-local-codebase',
    sourceType: 'local-codebase',
    appKey,
    repoPath,
    gitRef: ref || 'working-tree',
    commitHash,
    framework,
    uiLibrary,
    designTokenPackage: designTokenPkg,
    themeModes,
    defaultThemeMode: uiLibrary === 'antd' ? 'light' : 'dark',
    themeFilesRead,
    tokens: {
      colors,
      paletteHexList: [...new Set(Object.values(colors))],
      typography: {
        fontFamily: typography.fontFamily || (uiLibrary === '@mui/material'
          ? 'Roboto,-apple-system,BlinkMacSystemFont,"Segoe UI","Helvetica Neue",Arial,sans-serif'
          : '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif'),
        variants: typography.variants
      },
      borderRadius: uiLibrary === 'antd' ? { sm: '4px', md: '6px', lg: '8px' } : { sm: '4px', md: '8px', lg: '12px' }
    },
    components: uiComponents,
    availableScreens: webPages
  };
}

function extractFromMobileCodebase(repoPath, appKey) {
  const { ref, commitHash } = detectProductionGitRef(repoPath);
  const pubspec = readFileAtRefOrDisk(repoPath, ref, 'pubspec.yaml');
  const themeFilesRead = [];
  const colors = {};
  const fonts = [];

  if (pubspec) {
    themeFilesRead.push('pubspec.yaml');
    const fontMatches = [...pubspec.matchAll(/assets\/fonts\/([A-Za-z0-9_-]+)-/g)].map(m => m[1]);
    fonts.push(...new Set(fontMatches));
  }

  const dartThemeFiles = [
    'lib/theme/color_scheme.dart',
    'lib/theme/color_utils.dart',
    'lib/theme/background.dart',
    'lib/theme/spacing_unit.dart',
    'lib/theme/text.dart',
    'lib/theme/main.dart'
  ];

  for (const rel of dartThemeFiles) {
    const content = readFileAtRefOrDisk(repoPath, ref, rel);
    if (!content) continue;
    themeFilesRead.push(rel);
    Object.assign(colors, extractNamedHexColors(content, path.basename(rel, '.dart')));
  }

  const pages = listDirAtRefOrDisk(repoPath, ref, 'lib/pages');
  const widgets = listDirAtRefOrDisk(repoPath, ref, 'lib/widgets');

  return {
    resolved: themeFilesRead.length > 0 || pages.length > 0,
    sourceTier: 'tier-3-local-codebase',
    sourceType: 'local-codebase',
    appKey,
    repoPath,
    gitRef: ref || 'working-tree',
    commitHash,
    framework: 'flutter',
    uiLibrary: 'material+dnse_design_token',
    designTokenPackage: pubspec.includes('dnse_design_token') ? 'dnse_design_token (git@gitlab.dnse.com.vn:general/design-tokens.git)' : null,
    themeModes: ['dark', 'light'],
    defaultThemeMode: 'dark',
    themeFilesRead,
    tokens: {
      colors,
      paletteHexList: [...new Set(Object.values(colors))],
      typography: {
        fontFamily: fonts.length > 0 ? `${fonts.join(', ')}, -apple-system, sans-serif` : 'Roboto, BeVietnamPro, -apple-system, sans-serif',
        fonts
      },
      borderRadius: { sm: '6px', md: '10px', lg: '16px' }
    },
    components: widgets.slice(0, 120),
    availableScreens: pages
  };
}

export function generateDesignTokensCss(ds) {
  const lines = [
    '/* Auto-generated Design System CSS Variables from resolve-design-system.js */',
    `/* Source: ${ds.sourceTier} (${ds.appKey || ds.framework || 'unknown'}) @ ${ds.commitHash || ds.liveUrl || ds.figmaUrl || 'N/A'} */`,
    ':root {'
  ];

  const font = ds.tokens?.typography?.fontFamily || 'Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
  lines.push(`  --ds-font-family: ${font};`);

  const radii = ds.tokens?.borderRadius || {};
  for (const [k, v] of Object.entries(radii)) {
    lines.push(`  --ds-radius-${k}: ${v};`);
  }

  const colors = ds.tokens?.colors || {};
  let count = 0;
  for (const [k, v] of Object.entries(colors)) {
    if (count >= 120) break;
    const cssVar = k.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (cssVar && /^#[0-9a-f]{3,8}$/i.test(String(v))) {
      lines.push(`  --ds-color-${cssVar}: ${v};`);
      count++;
    }
  }

  // Highlight chuẩn cho phần thiết kế mới / sửa đổi
  lines.push('  --ds-change-added-border: #00d084;');
  lines.push('  --ds-change-added-bg: rgba(0, 208, 132, 0.08);');
  lines.push('  --ds-change-modified-border: #f59e0b;');
  lines.push('  --ds-change-modified-bg: rgba(245, 158, 11, 0.08);');
  lines.push('}');
  lines.push('');
  lines.push('[data-change="added"] { outline: 2px dashed var(--ds-change-added-border); background-color: var(--ds-change-added-bg); }');
  lines.push('[data-change="modified"] { outline: 2px dashed var(--ds-change-modified-border); background-color: var(--ds-change-modified-bg); }');
  lines.push('');
  return lines.join('\n');
}

export function resolveDesignSystem(options = {}) {
  const cwd = options.cwd || process.cwd();
  const issueKey = String(options.issueKey || '').toUpperCase().trim();
  const outputDir = options.outputDir
    ? path.resolve(options.outputDir)
    : (issueKey ? path.resolve(cwd, 'workspace', 'issues', issueKey, 'spec') : '');

  // Đọc mockup-decision.json nếu có để kế thừa figmaUrls, liveUrls, targetApp, targetPlatform
  let decision = null;
  if (outputDir && fs.existsSync(path.join(outputDir, 'mockup-decision.json'))) {
    try {
      decision = JSON.parse(fs.readFileSync(path.join(outputDir, 'mockup-decision.json'), 'utf8'));
    } catch (_) {}
  }

  const figmaUrl = options.figmaUrl || decision?.detectedSources?.figmaUrls?.[0] || '';
  const liveUrl = options.liveUrl || decision?.detectedSources?.liveUrls?.[0] || '';
  const appKey = options.appKey || decision?.targetApp || (decision?.targetPlatform === 'APP' ? 'arrow-app' : 'dnse-trading');

  const attemptedSources = [];

  // ── TIER 1: FIGMA DESIGN SYSTEM ─────────────────────────────────────────────
  const figmaTokensFile = outputDir ? path.join(outputDir, 'figma-design-tokens.json') : '';
  if (figmaUrl || (figmaTokensFile && fs.existsSync(figmaTokensFile))) {
    attemptedSources.push({ tier: 'tier-1-figma', url: figmaUrl || figmaTokensFile });
    let figmaTokens = null;
    if (figmaTokensFile && fs.existsSync(figmaTokensFile)) {
      try { figmaTokens = JSON.parse(fs.readFileSync(figmaTokensFile, 'utf8')); } catch (_) {}
    }
    const fileKeyMatch = figmaUrl.match(/figma\.com\/(?:file|design|proto)\/([A-Za-z0-9]+)/i);
    const nodeIdMatch = figmaUrl.match(/[?&]node-id=([^&]+)/i);

    const ds = {
      resolved: true,
      sourceTier: 'tier-1-figma',
      sourceType: 'figma',
      issueKey,
      appKey,
      figmaUrl,
      figmaFileKey: fileKeyMatch ? fileKeyMatch[1] : (figmaTokens?.fileKey || ''),
      figmaNodeId: nodeIdMatch ? decodeURIComponent(nodeIdMatch[1]) : (figmaTokens?.nodeId || ''),
      requiresFigmaPluginExtraction: !figmaTokens,
      framework: figmaTokens?.framework || 'figma-design-system',
      uiLibrary: figmaTokens?.uiLibrary || 'figma-components',
      defaultThemeMode: figmaTokens?.defaultThemeMode || 'light',
      tokens: figmaTokens?.tokens || { colors: {}, paletteHexList: [], typography: { fontFamily: 'Roboto, -apple-system, sans-serif' }, borderRadius: {} },
      components: figmaTokens?.components || [],
      attemptedSources,
      resolvedAt: new Date().toISOString()
    };
    return ds;
  }

  // ── TIER 2: LIVE DOM COMPUTED DESIGN SYSTEM ─────────────────────────────────
  const computedDsFile = outputDir ? path.join(outputDir, 'asis-computed-design-system.json') : '';
  const snapshotHtmlFile = outputDir ? path.join(outputDir, 'asis-snapshot.html') : '';
  if (computedDsFile && fs.existsSync(computedDsFile)) {
    attemptedSources.push({ tier: 'tier-2-live-dom', file: computedDsFile });
    try {
      const liveDs = JSON.parse(fs.readFileSync(computedDsFile, 'utf8'));
      return {
        resolved: true,
        sourceTier: 'tier-2-live-dom',
        sourceType: 'live-dom',
        issueKey,
        appKey,
        liveUrl: liveDs.url || liveUrl,
        snapshotHtml: fs.existsSync(snapshotHtmlFile) ? snapshotHtmlFile : '',
        baselinePng: outputDir && fs.existsSync(path.join(outputDir, 'asis-baseline.png')) ? path.join(outputDir, 'asis-baseline.png') : '',
        framework: liveDs.framework || 'web-live-dom',
        uiLibrary: liveDs.uiLibrary || 'live-computed',
        defaultThemeMode: liveDs.themeMode || 'light',
        tokens: liveDs.tokens || { colors: {}, paletteHexList: [], typography: { fontFamily: '' }, borderRadius: {} },
        layoutMetrics: liveDs.layoutMetrics || {},
        components: liveDs.detectedComponents || [],
        attemptedSources,
        resolvedAt: new Date().toISOString()
      };
    } catch (_) {}
  }

  if (snapshotHtmlFile && fs.existsSync(snapshotHtmlFile)) {
    attemptedSources.push({ tier: 'tier-2-live-dom-html', file: snapshotHtmlFile });
    const html = fs.readFileSync(snapshotHtmlFile, 'utf8');
    const isAntd = /\bant-layout\b|\bant-btn\b|\bant-table\b/i.test(html);
    const isMui = /\bMuiBox-root\b|\bMuiButton-root\b/i.test(html);
    const colors = extractNamedHexColors(html, 'live');
    return {
      resolved: true,
      sourceTier: 'tier-2-live-dom',
      sourceType: 'live-dom',
      issueKey,
      appKey,
      liveUrl,
      snapshotHtml: snapshotHtmlFile,
      baselinePng: outputDir && fs.existsSync(path.join(outputDir, 'asis-baseline.png')) ? path.join(outputDir, 'asis-baseline.png') : '',
      framework: isAntd ? 'react-antd' : (isMui ? 'react-mui' : 'web-live-dom'),
      uiLibrary: isAntd ? 'antd' : (isMui ? '@mui/material' : 'live-dom'),
      defaultThemeMode: isAntd ? 'light' : 'dark',
      tokens: {
        colors,
        paletteHexList: [...new Set(Object.values(colors))],
        typography: { fontFamily: isAntd ? '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif' : 'Roboto,-apple-system,sans-serif' },
        borderRadius: { sm: '4px', md: '6px', lg: '8px' }
      },
      components: [],
      attemptedSources,
      resolvedAt: new Date().toISOString()
    };
  }

  // ── TIER 3: LOCAL CODEBASE & DESIGN TOKENS ──────────────────────────────────
  const candidateKeys = [];
  if (appKey && appKey !== 'unknown') candidateKeys.push(appKey);
  if (options.projectKey) candidateKeys.unshift(options.projectKey);
  if (decision?.targetPlatform === 'APP') candidateKeys.push('arrow-app');
  if (decision?.targetPlatform === 'WEB' && appKey !== 'dadmin') candidateKeys.push('dnse-trading');

  const uniqueKeys = [...new Set(candidateKeys)];
  for (const k of uniqueKeys) {
    const repoPath = resolveProjectPath(k, { cwd, projects: options.projects, env: options.env });
    attemptedSources.push({ tier: 'tier-3-local-codebase', appKey: k, repoPath: repoPath || null });
    if (!repoPath) continue;

    const isFlutter = fs.existsSync(path.join(repoPath, 'pubspec.yaml'));
    const extracted = isFlutter
      ? extractFromMobileCodebase(repoPath, k)
      : extractFromWebCodebase(repoPath, k);

    if (extracted.resolved) {
      return {
        ...extracted,
        issueKey,
        liveUrl,
        attemptedSources,
        resolvedAt: new Date().toISOString()
      };
    }
  }

  // ── TIER 4: FAIL-FAST ───────────────────────────────────────────────────────
  return {
    resolved: false,
    needsUserInput: true,
    sourceTier: 'none',
    sourceType: 'none',
    issueKey,
    appKey,
    liveUrl,
    figmaUrl,
    attemptedSources,
    error: liveUrl
      ? `Chưa có Live DOM Snapshot cho URL "${liveUrl}". Hãy chạy capture-asis-dom.js --url "${liveUrl}" --output "${outputDir || 'workspace/issues/{issueKey}/spec'}" trước khi dựng mockup.`
      : `Không tìm thấy nguồn Design System thật cho app="${appKey}" (đã thử Figma -> Live DOM -> Local Codebase). Vui lòng cung cấp URL màn hình thực tế, link Figma, hoặc đường dẫn repo FE trong config/projects.json. TUYỆT ĐỐI KHÔNG tự bịa giao diện.`,
    resolvedAt: new Date().toISOString()
  };
}

// CLI Execution
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  let issueKey = '';
  let appKey = '';
  let projectKey = '';
  let liveUrl = '';
  let figmaUrl = '';
  let outputDir = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--issue' && args[i + 1]) issueKey = args[++i].toUpperCase().trim();
    else if (args[i] === '--app' && args[i + 1]) appKey = args[++i];
    else if (args[i] === '--project' && args[i + 1]) projectKey = args[++i];
    else if (args[i] === '--url' && args[i + 1]) liveUrl = args[++i];
    else if (args[i] === '--figma-url' && args[i + 1]) figmaUrl = args[++i];
    else if (args[i] === '--output' && args[i + 1]) outputDir = path.resolve(args[++i]);
  }

  if (!outputDir && issueKey) {
    outputDir = path.resolve(process.cwd(), 'workspace', 'issues', issueKey, 'spec');
  }

  const ds = resolveDesignSystem({ issueKey, appKey, projectKey, liveUrl, figmaUrl, outputDir });

  if (!ds.resolved) {
    console.error(JSON.stringify(ds, null, 2));
    process.exit(1);
  }

  if (outputDir) {
    fs.mkdirSync(outputDir, { recursive: true });
    const dsJsonPath = path.join(outputDir, 'design-system.json');
    const dsCssPath = path.join(outputDir, 'design-tokens.css');
    fs.writeFileSync(dsJsonPath, JSON.stringify(ds, null, 2), 'utf8');
    fs.writeFileSync(dsCssPath, generateDesignTokensCss(ds), 'utf8');
    ds.outputFiles = { designSystemJson: dsJsonPath, designTokensCss: dsCssPath };
  }

  console.log(JSON.stringify(ds, null, 2));
  process.exit(0);
}
