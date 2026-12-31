/**
 * Node Script: Resolve Workspace Path (`scripts/n8n-nodes/ops/local-workspace-resolver.js`)
 *
 * Phân giải đường dẫn workspace chuẩn (`workspace/issues/{issueKey}/...`)
 * với kiểm tra chống Path Traversal & Symlink Escape bằng fs.realpathSync.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const input = $input.first();
const rawJson = (input && input.json) || {};

// 1. Nhận diện nguồn gọi: Webhook vs Execute Workflow
let triggerSource = 'executeWorkflow';
let rawBody = {};
let reqHeaders = rawJson.headers || {};

try {
  const trigWebhook = $('Webhook Trigger (workspace-resolve)').first();
  if (trigWebhook && trigWebhook.json && (trigWebhook.json.headers || trigWebhook.json.body || trigWebhook.json.query)) {
    triggerSource = 'webhook';
    rawBody = trigWebhook.json.body || trigWebhook.json;
    reqHeaders = trigWebhook.json.headers || reqHeaders;
  }
} catch (e) {}

const webhookSecret = String(($env && $env.N8N_WEBHOOK_SECRET) || '').trim();
const allowUnauth = String(($env && $env.ALLOW_UNAUTHENTICATED_WEBHOOKS) || '').toLowerCase() === 'true';
if (triggerSource === 'webhook') {
  const headerKey = Object.keys(reqHeaders || {}).find(k => String(k).toLowerCase() === 'x-n8n-webhook-secret');
  const provided = String(headerKey ? reqHeaders[headerKey] : '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(webhookSecret, 'utf8');
  const authOk = webhookSecret ? (a.length === b.length && crypto.timingSafeEqual(a, b)) : allowUnauth;
  if (!authOk) {
    return [{
      json: {
        found: false,
        isError: true,
        errorType: 'UNAUTHORIZED',
        httpStatus: 401,
        reportText: '🚨 **[Từ Chối Truy Cập]** Thiếu hoặc sai `x-n8n-webhook-secret`.',
        _triggerSource: triggerSource
      }
    }];
  }
}

if (triggerSource !== 'webhook') {
  try {
    const trigExec = $('Execute Workflow Trigger').first();
    if (trigExec && trigExec.json) {
      triggerSource = 'executeWorkflow';
      rawBody = trigExec.json.body?.params || trigExec.json.body || trigExec.json.params || trigExec.json;
    }
  } catch (e) {}
}

const payload = Object.assign({}, rawJson, rawBody);

const rawKey = payload.issueKey || '';
const rawProject = (payload.project || '').trim();
const targetPath = (payload.targetPath || payload.relativePath || payload.filePath || '').trim();
const readContent = Boolean(payload.readContent);
const fileFilter = (payload.fileFilter || '').toLowerCase().trim();
const userName = payload.userName || 'User';

// 2. Chuẩn hoá issueKey (chấp nhận cả 'sprint' hoặc mã ticket ABCD-1234)
let issueKey = '';
if (String(rawKey).toLowerCase() === 'sprint') {
  issueKey = 'sprint';
} else {
  const match = String(rawKey).match(/([A-Z][A-Z0-9]*-\d+)/i);
  issueKey = match ? match[1].toUpperCase() : '';
}

if (!issueKey) {
  return [{
    json: {
      found: false,
      isError: true,
      errorType: 'INVALID_ISSUE_KEY',
      reportText: '🚨 **[Lỗi Tham Số]** Không tìm thấy mã Jira `issueKey` hợp lệ (VD: G3PTP-17396 hoặc \'sprint\').',
      _triggerSource: triggerSource,
      userName
    }
  }];
}

// Chặn Path Traversal trên targetPath (không chấp nhận absolute path hay '..')
const normalizedTarget = targetPath.replace(/\\/g, '/');
if (
  normalizedTarget &&
  (path.isAbsolute(normalizedTarget) || normalizedTarget.split('/').includes('..'))
) {
  return [{
    json: {
      found: false,
      isError: true,
      errorType: 'PATH_TRAVERSAL_BLOCKED',
      issueKey,
      reportText: '🚨 **[Từ Chối Truy Cập]** `targetPath` không hợp lệ (chứa `..` hoặc đường dẫn tuyệt đối).',
      _triggerSource: triggerSource,
      userName
    }
  }];
}

// 3. Phân giải danh sách Base Folders hợp lệ (chỉ từ projects.json, PROJECT_SCAN_DIRS, hoặc projectRoot)
const candidateFolders = [];
const pushUnique = (dirPath) => {
  if (!dirPath) return;
  const resolved = path.resolve(dirPath);
  if (!candidateFolders.includes(resolved)) candidateFolders.push(resolved);
};

let procCwd = '';
try {
  const proc = require('process');
  if (proc && typeof proc.cwd === 'function') procCwd = proc.cwd();
} catch (_) {}
const projectRoot = ($env && $env.AGENT_WORKSPACE_DIR) || (fs.existsSync('/workspace/package.json') ? '/workspace' : procCwd);

const projectsJsonPath = fs.existsSync(path.join(projectRoot, 'config', 'projects.json'))
  ? path.join(projectRoot, 'config', 'projects.json')
  : path.join(projectRoot, 'projects.json');

if (fs.existsSync(projectsJsonPath)) {
  try {
    const pMap = JSON.parse(fs.readFileSync(projectsJsonPath, 'utf8'));
    if (rawProject && pMap[rawProject.toLowerCase()]) {
      pushUnique(pMap[rawProject.toLowerCase()]);
    }
    for (const pVal of Object.values(pMap)) {
      pushUnique(pVal);
    }
  } catch (e) {}
}

const scanDirsRaw = ($env && $env.PROJECT_SCAN_DIRS) || '';
if (scanDirsRaw) {
  const scanDirs = scanDirsRaw.split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  for (const sDir of scanDirs) {
    pushUnique(sDir);
  }
}

pushUnique(projectRoot);

function isRealPathInside(target, baseDir) {
  try {
    const realTarget = fs.realpathSync(target);
    const realBase = fs.realpathSync(baseDir);
    return realTarget === realBase || realTarget.startsWith(realBase + path.sep);
  } catch (_) {
    return false;
  }
}

// 4. Dò tìm mục tiêu: targetPath trong workspace/issues/[issueKey] hoặc workspace/[issueKey]
let foundPath = null;
let isDirectory = false;
let resolvedProjectRoot = '';
let resolvedWorkspaceDir = '';
const checkedPaths = [];

const tryResolveInRoot = (folder) => {
  const issueBases = [
    path.join(folder, 'workspace', 'issues', issueKey),
    path.join(folder, 'workspace', issueKey)
  ];
  for (const issueBase of issueBases) {
    const candidate = normalizedTarget ? path.join(issueBase, normalizedTarget) : issueBase;
    checkedPaths.push(candidate);
    if (fs.existsSync(candidate) && isRealPathInside(candidate, issueBase)) {
      foundPath = candidate;
      resolvedProjectRoot = folder;
      resolvedWorkspaceDir = issueBase;
      return true;
    }
  }
  return false;
};

for (const folder of candidateFolders) {
  if (tryResolveInRoot(folder)) break;

  // Kiểm tra cluster chứa nhiều repo con (chỉ quét 1 cấp)
  try {
    if (fs.existsSync(folder) && fs.statSync(folder).isDirectory()) {
      const subEntries = fs.readdirSync(folder, { withFileTypes: true });
      for (const sub of subEntries) {
        if (sub.isDirectory() && !sub.name.startsWith('.')) {
          if (tryResolveInRoot(path.join(folder, sub.name))) break;
        }
      }
    }
  } catch (e) {}

  if (foundPath) break;
}

// 5. Nếu KHÔNG tìm thấy
if (!foundPath) {
  const errMsg = `🚨 **[Không Tìm Thấy File/Thư Mục Local]**\n` +
    `> **IssueKey:** \`${issueKey}\`\n` +
    `> **Mục tiêu tìm kiếm:** \`${normalizedTarget || 'workspace/issues/' + issueKey}\`\n` +
    `> **Project/Cluster:** \`${rawProject || 'Tự động dò quét'}\`\n` +
    `> **Các vị trí đã quét:**\n` +
    checkedPaths.slice(0, 5).map((p) => `- \`${p}\``).join('\n') + '\n\n' +
    `*Gợi ý: Hãy kiểm tra file đã được tạo tại đúng quy chuẩn \`[folder]/workspace/issues/${issueKey}/...\` chưa.*`;
  return [{
    json: {
      found: false,
      isError: true,
      errorType: 'PATH_NOT_FOUND',
      issueKey,
      project: rawProject,
      targetPath: normalizedTarget,
      checkedPaths,
      reportText: errMsg,
      _triggerSource: triggerSource,
      userName
    }
  }];
}

// 6. Xử lý khi TÌM THẤY
const stat = fs.statSync(foundPath);
isDirectory = stat.isDirectory();

let fileContent = '';
let matchedFiles = [];
let diagramPaths = [];

if (isDirectory) {
  try {
    const collectFiles = (dir) => {
      const results = [];
      const list = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of list) {
        if (item.name.startsWith('.')) continue;
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          try {
            const subList = fs.readdirSync(full, { withFileTypes: true });
            for (const subItem of subList) {
              if (!subItem.isDirectory() && !subItem.name.startsWith('.')) {
                results.push(path.join(full, subItem.name));
              }
            }
          } catch (e) {}
        } else {
          results.push(full);
        }
      }
      return results;
    };

    const allFiles = collectFiles(foundPath);
    matchedFiles = allFiles.filter((absPath) => {
      const f = path.basename(absPath);
      if (!fileFilter) return true;
      const lower = f.toLowerCase();
      if (fileFilter === 'istestfile' || fileFilter.includes('test')) {
        return lower.endsWith('.py') && (lower.startsWith('test') || lower.endsWith('test.py'));
      }
      if (fileFilter.includes('feature')) {
        return lower.endsWith('.feature');
      }
      return lower.includes(fileFilter);
    }).map((f) => path.relative(resolvedProjectRoot, f));
  } catch (e) {}
} else {
  if (readContent && isRealPathInside(foundPath, resolvedWorkspaceDir)) {
    try {
      fileContent = fs.readFileSync(foundPath, 'utf8');
    } catch (e) {}
  }
  const parentDir = path.dirname(foundPath);
  const diagramDir = path.join(parentDir, 'diagrams');
  if (fs.existsSync(diagramDir)) {
    try {
      diagramPaths = fs.readdirSync(diagramDir)
        .filter((f) => f.endsWith('.png') || f.endsWith('.svg'))
        .map((f) => path.join(diagramDir, f));
    } catch (e) {}
  }
}

return [{
  json: {
    found: true,
    isError: false,
    issueKey,
    project: rawProject || path.basename(resolvedProjectRoot),
    targetPath: normalizedTarget,
    resolvedPath: foundPath,
    filePath: isDirectory ? null : foundPath,
    dirPath: isDirectory ? foundPath : path.dirname(foundPath),
    fileName: isDirectory ? null : path.basename(foundPath),
    fileSize: isDirectory ? null : stat.size,
    fileContent,
    matchedFiles,
    diagramPaths,
    workspaceDir: resolvedWorkspaceDir,
    projectRoot: resolvedProjectRoot,
    _triggerSource: triggerSource,
    userName
  }
}];
