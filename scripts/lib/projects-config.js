/**
 * Shared Project Config & Path Containment Helpers (`scripts/lib/projects-config.js`)
 *
 * Dùng chung cho Host Bridge và các script xử lý đường dẫn đa dự án.
 */

import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import dotenv from 'dotenv';

export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_-]{1,63}$/;

export function parseDotenvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  try {
    return dotenv.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

export function loadProjectsMap(rootDir) {
  const candidates = [
    path.join(rootDir, 'config', 'projects.json'),
    path.join(rootDir, 'projects.json')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch (_) {}
    }
  }
  return {};
}

export function translateContainerPath(rawPath, rootDir) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  if (rawPath === '/workspace') return rootDir;
  if (rawPath.startsWith('/workspace/')) {
    return path.join(rootDir, rawPath.slice('/workspace/'.length));
  }
  return rawPath;
}

function normalizeHostForSsrf(rawHost) {
  let h = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (h.startsWith('::ffff:')) h = h.slice('::ffff:'.length);
  if (/^\d+$/.test(h)) {
    const n = Number(h);
    if (Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff) {
      h = [24, 16, 8, 0].map((s) => Math.floor(n / (2 ** s)) % 256).join('.');
    }
  }
  return h;
}

export function isBlockedSsrfUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return true;
    let h = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!h) return true;
    const allowlist = String(process.env.SSRF_ALLOWLIST_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowlist.some((a) => (a.startsWith('*.') ? h.endsWith(a.slice(1)) : h === a))) return false;
    h = normalizeHostForSsrf(h);
    if (h === '0.0.0.0' || h === 'metadata.google.internal' || h === 'metadata') return true;
    if (/^169\.254\./.test(h) || /^fe80:/i.test(h)) return true;
    return false;
  } catch (_) {
    return true;
  }
}

export async function isBlockedSsrfUrlAsync(rawUrl) {
  if (isBlockedSsrfUrl(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl);
    let h = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!h) return true;
    const allowlist = String(process.env.SSRF_ALLOWLIST_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowlist.some((a) => (a.startsWith('*.') ? h.endsWith(a.slice(1)) : h === a))) return false;
    const isIpLiteral = /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':') || /^\d+$/.test(h);
    if (isIpLiteral) return false;
    const records = await dns.lookup(h, { all: true });
    for (const rec of records) {
      const ip = normalizeHostForSsrf(rec.address);
      if (ip === '0.0.0.0' || /^169\.254\./.test(ip) || /^fe80:/i.test(ip) || ip === 'metadata.google.internal') {
        return true;
      }
    }
    return false;
  } catch (_) {
    return false;
  }
}

export function isPathInsideRoots(targetPath, allowedRoots) {
  const resolveRealNearest = (p) => {
    const abs = path.resolve(p);
    let cur = abs;
    const tail = [];
    while (!fs.existsSync(cur)) {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      tail.unshift(path.basename(cur));
      cur = parent;
    }
    try {
      const realBase = fs.realpathSync(cur);
      return tail.length ? path.join(realBase, ...tail) : realBase;
    } catch (_) {
      return abs;
    }
  };

  const resolved = resolveRealNearest(targetPath);
  return allowedRoots.some((root) => {
    const r = resolveRealNearest(root);
    return resolved === r || resolved.startsWith(r + path.sep);
  });
}

export function resolveHostProjectDir({ issueKey, project = '', rootDir }) {
  const projects = loadProjectsMap(rootDir);
  const scanDirsRaw = process.env.PROJECT_SCAN_DIRS || '';
  const scanDirs = scanDirsRaw.split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  const allowedRoots = [
    rootDir,
    ...Object.values(projects).filter((v) => typeof v === 'string'),
    ...scanDirs
  ].map((p) => path.resolve(p));

  let cwd = rootDir;
  if (project) {
    if (projects[project]) {
      cwd = path.resolve(projects[project]);
    } else {
      const foundInScan = scanDirs.map((d) => path.resolve(d, project)).find((c) => fs.existsSync(c));
      if (foundInScan) cwd = foundInScan;
      else if (fs.existsSync(path.resolve(rootDir, project))) cwd = path.resolve(rootDir, project);
    }
  } else {
    const projectKeys = Object.keys(projects);
    const hasLocalTest = [
      path.join(rootDir, 'workspace', 'issues', issueKey, 'test'),
      path.join(rootDir, 'workspace', issueKey, 'test')
    ].some((d) => fs.existsSync(d));

    if (!hasLocalTest && projectKeys.length > 0) {
      for (const [pName, pPath] of Object.entries(projects)) {
        const found = [
          path.join(pPath, 'workspace', 'issues', issueKey, 'test'),
          path.join(pPath, 'workspace', issueKey, 'test')
        ].some((d) => fs.existsSync(d));
        if (found) {
          cwd = path.resolve(pPath);
          project = pName;
          break;
        }
      }
    }
  }

  return { cwd, project, allowedRoots };
}
