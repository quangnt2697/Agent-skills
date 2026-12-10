const fs = require('fs');
const path = require('path');

const input = $input.first();
const json = (input && input.json) || {};

// 1. Nhận diện nguồn gọi (Webhook Fast-Path vs gọi nội bộ/sub-workflow)
let triggerSource = 'internal';
let reqIssueKey = '';
let targetProject = '';
let userName = 'User';

try {
  const prepNode = $('Prepare Jira Request').first();
  if (prepNode && prepNode.json) {
    reqIssueKey = prepNode.json.issueKey || '';
    targetProject = prepNode.json.project || '';
    userName = prepNode.json.userName || 'User';
    triggerSource = prepNode.json._triggerSource || 'internal';
  }
} catch (e) {}

if (!reqIssueKey) {
  try {
    const trigWebhook = $('Webhook Trigger (jira-prep)').first();
    if (trigWebhook && trigWebhook.json) {
      triggerSource = 'webhook';
      const b = trigWebhook.json.body || trigWebhook.json;
      reqIssueKey = b.issueKey || '';
      targetProject = b.project || '';
      userName = b.userName || b.user_name || 'User';
    }
  } catch (e) {}
}

if (!reqIssueKey) {
  try {
    const trigExec = $('Execute Workflow Trigger').first();
    if (trigExec && trigExec.json) {
      triggerSource = 'internal';
      const b = trigExec.json.body?.params || trigExec.json.body || trigExec.json.params || trigExec.json;
      reqIssueKey = b.issueKey || '';
      targetProject = b.project || '';
      userName = trigExec.json.userName || trigExec.json.user_name || 'User';
    }
  } catch (e) {}
}

// 2. Xử lý lỗi từ Jira REST API (404, 401, timeout...)
if (json.error || json.errorMessages || (json.message && !json.fields)) {
  const errMsg = (json.errorMessages && json.errorMessages.join(', ')) ||
                 (json.error && (json.error.message || json.error.description)) ||
                 json.message || 'Không thể kết nối đến Jira REST API';
  
  const formattedError = `🚨 **[Lỗi Tra Cứu Jira]** Không thể lấy thông tin issue [${reqIssueKey || 'chưa nhập'}]:\n> ${errMsg}\n\n*Gợi ý: Hãy kiểm tra mã issueKey (VD: G3PTP-17396) và quyền hạn tài khoản trong .env.*`;
  
  return [{
    json: {
      isError: true,
      error: errMsg,
      issueKey: reqIssueKey,
      reportText: formattedError,
      _triggerSource: triggerSource,
      userName
    }
  }];
}

// 3. Hàm giải mã Atlassian Document Format (ADF) sang Markdown chuẩn
function adfToMarkdown(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToMarkdown).join('');

  const type = node.type || '';
  const content = node.content || [];
  const text = node.text || '';

  if (type === 'text') {
    let res = text;
    if (node.marks && Array.isArray(node.marks)) {
      for (const m of node.marks) {
        if (m.type === 'strong') res = `**${res}**`;
        if (m.type === 'em') res = `*${res}*`;
        if (m.type === 'code') res = `\`${res}\``;
        if (m.type === 'link' && m.attrs?.href) res = `[${res}](${m.attrs.href})`;
        if (m.type === 'strike') res = `~~${res}~~`;
      }
    }
    return res;
  }

  if (type === 'hardBreak') return '\n';
  if (type === 'rule') return '\n---\n';

  if (type === 'heading') {
    const level = node.attrs?.level || 2;
    const prefix = '#'.repeat(level);
    return `\n${prefix} ${content.map(adfToMarkdown).join('')}\n`;
  }

  if (type === 'paragraph') {
    const inner = content.map(adfToMarkdown).join('');
    return inner ? `${inner}\n` : '\n';
  }

  if (type === 'bulletList') {
    return '\n' + content.map(item => '- ' + contentOfItem(item).trim()).join('\n') + '\n';
  }

  if (type === 'orderedList') {
    return '\n' + content.map((item, idx) => `${idx + 1}. ` + contentOfItem(item).trim()).join('\n') + '\n';
  }

  if (type === 'codeBlock') {
    const lang = node.attrs?.language || '';
    return `\n\`\`\`${lang}\n${content.map(adfToMarkdown).join('')}\n\`\`\`\n`;
  }

  if (type === 'blockquote') {
    return '\n> ' + content.map(adfToMarkdown).join('').trim().replace(/\n/g, '\n> ') + '\n';
  }

  if (type === 'table') {
    const rows = content.filter(n => n.type === 'tableRow');
    if (rows.length === 0) return '';
    let tableMd = '\n';
    rows.forEach((r, rIdx) => {
      const cells = (r.content || []).filter(c => c.type === 'tableHeader' || c.type === 'tableCell');
      const cellTexts = cells.map(c => contentOfItem(c).replace(/\n+/g, ' ').trim());
      tableMd += '| ' + cellTexts.join(' | ') + ' |\n';
      if (rIdx === 0) {
        tableMd += '| ' + cells.map(() => '---').join(' | ') + ' |\n';
      }
    });
    return tableMd + '\n';
  }

  if (content.length > 0) {
    return content.map(adfToMarkdown).join('');
  }
  return '';
}

function contentOfItem(item) {
  if (!item || !item.content) return '';
  return item.content.map(adfToMarkdown).join('');
}

// 4. Trích xuất thông tin nghiệp vụ chi tiết
const fields = json.fields || {};
const issueKey = json.key || reqIssueKey;
const summary = fields.summary || 'Không có tiêu đề';
const issueType = fields.issuetype?.name || 'Task';
const status = fields.status?.name || 'Unknown';
const priority = fields.priority?.name || 'Medium';
const assignee = fields.assignee?.displayName || 'Chưa phân bổ';
const reporter = fields.reporter?.displayName || 'Chưa rõ';
const labels = fields.labels || [];
const components = (fields.components || []).map(c => c.name);

// Sprint info — Jira Cloud Entrade dùng customfield_10018, các bản khác dùng customfield_10020, Server/DC dùng fields.sprint
let sprintName = 'Không có Sprint';
const sprintCustomKey = ($env && $env.JIRA_SPRINT_CUSTOM_FIELD) || 'customfield_10018';
const sprintRaw = fields[sprintCustomKey] || fields.customfield_10018 || fields.sprint || fields.customfield_10020;
if (Array.isArray(sprintRaw)) {
  sprintName = sprintRaw.map(s => s.name).filter(Boolean).join(', ') || sprintName;
} else if (sprintRaw && typeof sprintRaw === 'object') {
  sprintName = sprintRaw.name || sprintName;
} else if (typeof sprintRaw === 'string' && sprintRaw.includes('name=')) {
  const m = sprintRaw.match(/name=([^,\]]+)/);
  if (m) sprintName = m[1].trim();
}

// Parent / Epic info
const parent = fields.parent ? {
  key: fields.parent.key,
  summary: fields.parent.fields?.summary || '',
  issueType: fields.parent.fields?.issuetype?.name || '',
  status: fields.parent.fields?.status?.name || ''
} : null;

// Comments (chắt lọc tối đa 10 comment gần nhất)
const comments = (fields.comment?.comments || []).slice(-10).map(c => {
  let cBody = '';
  if (c.body && typeof c.body === 'object') {
    cBody = adfToMarkdown(c.body).trim();
  } else if (typeof c.body === 'string') {
    cBody = c.body.trim();
  }
  return {
    id: c.id,
    author: c.author?.displayName || 'Ẩn danh',
    created: c.created,
    body: cBody
  };
}).filter(c => c.body.length > 0);

// Attachments
const attachments = (fields.attachment || []).map(a => ({
  id: a.id,
  filename: a.filename,
  size: a.size,
  mimeType: a.mimeType,
  content: a.content
}));

// Issue Links chi tiết
const rawIssueLinks = fields.issuelinks || [];
const issueLinks = rawIssueLinks.map(l => {
  if (l.outwardIssue) return `${l.type?.outward || 'liên kết tới'} ${l.outwardIssue.key} (${l.outwardIssue.fields?.summary || ''})`;
  if (l.inwardIssue) return `${l.type?.inward || 'được liên kết bởi'} ${l.inwardIssue.key} (${l.inwardIssue.fields?.summary || ''})`;
  return null;
}).filter(Boolean);

const linkedIssuesList = rawIssueLinks.map(l => {
  const target = l.outwardIssue || l.inwardIssue;
  if (!target) return null;
  return {
    key: target.key,
    relationship: l.outwardIssue ? (l.type?.outward || 'relates to') : (l.type?.inward || 'is related to'),
    summary: target.fields?.summary || '',
    status: target.fields?.status?.name || '',
    issueType: target.fields?.issuetype?.name || ''
  };
}).filter(Boolean);

// Subtasks
const subtasks = (fields.subtasks || []).map(s => `[${s.key}] ${s.fields?.summary || ''} (${s.fields?.status?.name || ''})`);

// Description ADF sang Markdown
let cleanDesc = '';
if (fields.description && typeof fields.description === 'object') {
  cleanDesc = adfToMarkdown(fields.description).trim();
} else if (typeof fields.description === 'string') {
  cleanDesc = fields.description.trim();
}

// Trích xuất Confluence links từ description và comments
const textToScan = cleanDesc + '\n' + comments.map(c => c.body).join('\n');
const confluenceMatches = textToScan.match(/https?:\/\/[^\s)]+\/wiki\/(?:spaces|pages)\/[^\s)]+/gi) || [];
const uniqueConfluenceLinks = Array.from(new Set(confluenceMatches));

// 4.1. Trích xuất từ khóa nghiệp vụ từ summary để phục vụ tìm kiếm liên quan
const VIETNAMESE_STOPWORDS = new Set([
  'la', 'là', 'toi', 'tôi', 'muon', 'muốn', 'de', 'để', 'co', 'có', 'the', 'thể',
  'va', 'và', 'hoac', 'hoặc', 'cho', 'cua', 'của', 'tai', 'tại', 'trong', 'tren', 'trên',
  'khi', 'voi', 'với', 'nhu', 'như', 'ra', 'sao', 'duoc', 'được', 'bi', 'bị', 'boi', 'bởi',
  'cac', 'các', 'nhung', 'những', 'mot', 'một', 'nhieu', 'nhiều', 'it', 'ít',
  'cap', 'cập', 'nhat', 'nhật', 'bo', 'bổ', 'sung', 'them', 'thêm', 'sua', 'sửa', 'xoa', 'xóa',
  'tao', 'tạo', 'xu', 'xử', 'ly', 'lý', 'fix', 'bug', 'task', 'feature', 'story',
  'chuc', 'chức', 'nang', 'năng', 'tinh', 'tính', 'he', 'hệ', 'thong', 'thống',
  'man', 'màn', 'hinh', 'hình', 'giao', 'dien', 'diện', 'trang', 'tab', 'component',
  'chuyen', 'chuyển', 'sang', 've', 'về', 'theo', 'dung', 'đúng', 'lai', 'lại', 'moi', 'mới',
  'danh', 'đánh', 'quy', 'tac', 'tắc', 'cong', 'công', 'cu', 'cụ', 'tu', 'từ', 'den', 'đến',
  'can', 'cần', 'lam', 'làm', 'hien', 'hiển', 'thi', 'thị', 'kiem', 'kiểm', 'tra', 'rà', 'soát'
]);

const DOMAIN_COMPOUND_TERMS = [
  'bảng giá', 'sổ lệnh', 'đặt lệnh', 'hủy lệnh', 'sửa lệnh', 'lệnh điều kiện',
  'lô lẻ', 'lô chẵn', 'ký quỹ', 'sức mua', 'tỷ lệ ký quỹ', 'call margin', 'force sell',
  'giá trần', 'giá sàn', 'giá tham chiếu', 'bước giá', 'biên độ', 'giá tạm tính', 'giá dự kiến',
  'khớp lệnh', 'phiên ato', 'phiên atc', 'phiên plo', 'phiên liên tục', 'random end',
  'phái sinh', 'cổ phiếu', 'trái phiếu', 'chứng quyền', 'tiểu khoản',
  'lightweight chart', 'tradingview', 'stock-gift', 'smart otp', 'smartotp',
  'monitor giá', 'giám sát', 'cảnh báo', 'khối ngoại', 'nến phút'
];

function extractKeywordsFromSummary(sumText) {
  if (!sumText || typeof sumText !== 'string') return { detectedType: 'UNKNOWN', cleanSummary: '', keywords: [] };
  const raw = sumText.trim();
  let detectedType = 'UNKNOWN';
  const prefixMatch = raw.match(/^\s*\[([^\]]+)\]/i);
  if (prefixMatch) {
    const p = prefixMatch[1].toUpperCase();
    if (p.includes('APP') || p.includes('MOBILE')) detectedType = 'APP';
    else if (p.includes('WEB') || p.includes('FE')) detectedType = 'WEB';
    else if (p.includes('API') || p.includes('BE') || p.includes('BACKEND') || p.includes('WS')) detectedType = 'API';
    else detectedType = p;
  }
  const cleanSummary = raw.replace(/\[[^\]]+\]/g, ' ').replace(/\s+/g, ' ').trim();
  const lowerSummary = cleanSummary.toLowerCase();
  const kwList = [];
  const seenKw = new Set();

  const addKw = (kw) => {
    const clean = kw.trim();
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    if (!seenKw.has(key)) {
      seenKw.add(key);
      kwList.push(clean);
    }
  };

  for (const phrase of DOMAIN_COMPOUND_TERMS) {
    if (lowerSummary.includes(phrase)) {
      const idx = lowerSummary.indexOf(phrase);
      addKw(cleanSummary.slice(idx, idx + phrase.length));
    }
  }

  const tokens = cleanSummary.split(/[\s,;:!?"'()\[\]{}<>\/\\|]+/i).map(t => t.trim()).filter(Boolean);
  for (const token of tokens) {
    const cleanToken = token.replace(/^[^\wÀ-ỹ±%]+|[^\wÀ-ỹ±%-]+$/g, '');
    if (!cleanToken || cleanToken.length < 2 || /^\d+$/.test(cleanToken)) continue;
    const cleanLower = cleanToken.toLowerCase();
    if (VIETNAMESE_STOPWORDS.has(cleanLower)) continue;
    if (['cổ', 'phiếu', 'biên', 'độ', 'giá', 'sàn', 'mã', 'lệnh'].includes(cleanLower) &&
        kwList.some(k => k.toLowerCase().includes(cleanLower) && k.includes(' '))) {
      continue;
    }
    addKw(cleanToken);
  }
  return { detectedType, cleanSummary, keywords: kwList.slice(0, 10) };
}

const summaryInfo = extractKeywordsFromSummary(summary);
const extractedKeywords = summaryInfo.keywords;
let relatedSearchIssues = [];
let relatedConfluencePages = [];

// 5. Quét trạng thái Workspace Local
let procCwd = '';
try {
  const proc = require('process');
  if (proc && typeof proc.cwd === 'function') procCwd = proc.cwd();
} catch (_) {}

const candidateRoots = [
  ($env && $env.AGENT_WORKSPACE_DIR),
  procCwd,
  '/workspace'
].filter(Boolean);

const scanDirsRaw = ($env && $env.PROJECT_SCAN_DIRS) || '';
if (scanDirsRaw) {
  scanDirsRaw.split(',').forEach(d => {
    const p = d.trim().replace(/^["']|["']$/g, '');
    if (p && !candidateRoots.includes(p)) candidateRoots.push(p);
  });
}

// Thêm đường dẫn từ projects.json
try {
  const pMapPath = [
    path.join(candidateRoots[0], 'config', 'projects.json'),
    path.join(candidateRoots[0], 'projects.json')
  ].find(p => fs.existsSync(p));
  if (pMapPath) {
    const pMap = JSON.parse(fs.readFileSync(pMapPath, 'utf8'));
    Object.values(pMap).forEach(v => {
      const p = path.resolve(v);
      if (!candidateRoots.includes(p)) candidateRoots.push(p);
    });
  }
} catch (_) {}

let localWorkspaceInfo = {
  found: false,
  projectRoot: '',
  hasRefinedSpec: false,
  hasFinalSpec: false,
  hasFeatureFile: false,
  hasSquashSync: false,
  squashSyncId: null,
  specPath: ''
};

for (const cRoot of candidateRoots) {
  const tieredDir = path.join(cRoot, 'workspace', 'issues', issueKey);
  const legacyDir = path.join(cRoot, 'workspace', issueKey);
  const wsDir = fs.existsSync(tieredDir) ? tieredDir : (fs.existsSync(legacyDir) ? legacyDir : null);
  if (wsDir) {
    localWorkspaceInfo.found = true;
    localWorkspaceInfo.projectRoot = cRoot;
    
    const refinedPath = path.join(wsDir, 'spec', 'refined.md');
    if (fs.existsSync(refinedPath)) {
      localWorkspaceInfo.hasRefinedSpec = true;
      localWorkspaceInfo.specPath = refinedPath;
    }
    
    const finalPath = path.join(wsDir, 'spec', 'final.md');
    if (fs.existsSync(finalPath)) {
      localWorkspaceInfo.hasFinalSpec = true;
      if (!localWorkspaceInfo.specPath) localWorkspaceInfo.specPath = finalPath;
    }

    const testDir = path.join(wsDir, 'test');
    if (fs.existsSync(testDir)) {
      try {
        const testFiles = fs.readdirSync(testDir);
        localWorkspaceInfo.hasFeatureFile = testFiles.some(f => f.endsWith('.feature'));
        const syncJson = path.join(testDir, 'squash_sync.json');
        if (fs.existsSync(syncJson)) {
          const sData = JSON.parse(fs.readFileSync(syncJson, 'utf8'));
          localWorkspaceInfo.hasSquashSync = true;
          localWorkspaceInfo.squashSyncId = sData.testCaseId || null;
        }
      } catch (_) {}
    }
    break;
  }
}

// 5.1. Xác định BaseUrl & AuthHeader dùng chung cho cả bước Hydrate và Báo cáo
let baseUrl = (($env && $env.ATLASSIAN_BASE_URL) || '').replace(/\/+$/, '');
let resolvedAuthHeader = '';
try {
  const prepNode = $('Prepare Jira Request').first();
  if (prepNode && prepNode.json) {
    if (prepNode.json.baseUrl) baseUrl = prepNode.json.baseUrl.replace(/\/+$/, '');
    if (prepNode.json.authHeader) resolvedAuthHeader = prepNode.json.authHeader;
  }
} catch (_) {}
if (!resolvedAuthHeader) {
  resolvedAuthHeader = 'Basic ' + Buffer.from(`${($env && $env.ATLASSIAN_EMAIL) || ''}:${($env && $env.ATLASSIAN_API_TOKEN) || ''}`).toString('base64');
}

// Lưu cache metadata Jira vào workspace/issues/{issueKey}/source/jira-issue.json để phục vụ ba-refine / ba-spec
let hydratedParentDetailText = '';
let hydratedConfluenceDocs = [];
let downloadedAttachments = [];
try {
  const targetRoot = localWorkspaceInfo.projectRoot || candidateRoots[0];
  if (targetRoot && issueKey && fs.existsSync(targetRoot)) {
    const sourceDir = path.join(targetRoot, 'workspace', 'issues', issueKey, 'source');
    const refsDir = path.join(sourceDir, 'refs');
    const specDir = path.join(targetRoot, 'workspace', 'issues', issueKey, 'spec');
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(refsDir, { recursive: true });
    fs.mkdirSync(specDir, { recursive: true });

    const authHeaders = {
      'Authorization': resolvedAuthHeader,
      'Accept': 'application/json'
    };

    // Hàm helper gọi HTTP đồng bộ bằng Node fetch (không phụ thuộc binary curl trong container)
    let nodeEnvMod = null;
    for (const cand of [path.join(targetRoot, 'scripts/lib/n8n-node-env.cjs'), '/workspace/scripts/lib/n8n-node-env.cjs']) {
      if (fs.existsSync(cand)) { try { nodeEnvMod = require(cand); break; } catch (_) {} }
    }
    const procEnv = (() => {
      try { const p = typeof process !== 'undefined' ? process : require('process'); return (p && p.env) || {}; } catch (_) { return {}; }
    })();
    const childEnv = (nodeEnvMod && typeof nodeEnvMod.buildNodeChildEnv === 'function')
      ? nodeEnvMod.buildNodeChildEnv({ env: $env || {}, procEnv, projectRoot: targetRoot })
      : (() => {
          const e = { ...procEnv };
          const ca = [($env && $env.NODE_EXTRA_CA_CERTS), procEnv.NODE_EXTRA_CA_CERTS, '/home/node/.n8n/corporate-ca.pem', path.join(targetRoot, '.n8n-data', 'corporate-ca.pem')].find(p => p && fs.existsSync(p));
          if (ca) e.NODE_EXTRA_CA_CERTS = ca;
          if (String(($env && $env.ALLOW_INSECURE_TLS) || '').toLowerCase() === 'true') e.NODE_TLS_REJECT_UNAUTHORIZED = '0';
          return e;
        })();

    const nodeSyncHttp = ({ method = 'GET', targetUrl, headers = {}, body = null, outFile = null, timeoutMs = 12000 }) => {
      try {
        const { spawnSync } = require('child_process');
        // Truyền headers/body qua stdin để tránh lộ Authorization token trong process.argv (ps aux)
        const inlineCode = `
          const fs = require('fs');
          const [m, u, out, tMs] = process.argv.slice(1);
          const stdinCfg = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), Number(tMs) || 12000);
          (async () => {
            const opts = { method: m, headers: stdinCfg.headers || {}, signal: ctrl.signal };
            if (stdinCfg.body) opts.body = stdinCfg.body;
            const res = await fetch(u, opts);
            if (!res.ok) process.exit(1);
            if (out) {
              const buf = Buffer.from(await res.arrayBuffer());
              fs.writeFileSync(out, buf);
            } else {
              process.stdout.write(await res.text());
            }
          })().catch(() => process.exit(1)).finally(() => clearTimeout(timer));
        `;
        const r = spawnSync('node', [
          '-e', inlineCode,
          method, targetUrl, outFile || '', String(timeoutMs)
        ], {
          input: JSON.stringify({ headers, body: body || '' }),
          env: childEnv,
          encoding: 'utf8',
          timeout: timeoutMs + 3000,
          maxBuffer: 16 * 1024 * 1024
        });
        return r.status === 0 ? (outFile ? true : (r.stdout || '')) : null;
      } catch (_) {
        return null;
      }
    };

    const curlGet = (targetUrl) => {
      if (typeof globalThis !== 'undefined' && typeof globalThis.__mockJiraCleanHttpGet === 'function') {
        return globalThis.__mockJiraCleanHttpGet(targetUrl, authHeaders);
      }
      return nodeSyncHttp({ method: 'GET', targetUrl, headers: authHeaders, timeoutMs: 10000 });
    };

    // A. Quét Remote Links (/remotelink) để bắt trọn link Confluence gắn ở mục Link của Jira
    try {
      const rlRaw = curlGet(`${baseUrl}/rest/api/3/issue/${issueKey}/remotelink`);
      if (rlRaw) {
        const rlList = typeof rlRaw === 'string' ? JSON.parse(rlRaw) : rlRaw;
        if (Array.isArray(rlList)) {
          rlList.forEach(rl => {
            const u = rl.object?.url || '';
            if (u && /\/wiki\//i.test(u) && !uniqueConfluenceLinks.includes(u)) {
              uniqueConfluenceLinks.push(u);
            }
          });
        }
      }
    } catch (_) {}

    // A.1. Tìm kiếm Task liên quan qua từ khóa trích xuất từ summary (Jira Search JQL)
    if (extractedKeywords.length > 0) {
      try {
        const projKey = issueKey.includes('-') ? issueKey.split('-')[0] : '';
        const topKw = extractedKeywords.slice(0, 3).map(k => `summary ~ "${k}"`).join(' OR ');
        const jql = encodeURIComponent(`project = "${projKey}" AND issueKey != "${issueKey}" AND (${topKw}) ORDER BY updated DESC`);
        const searchRaw = curlGet(`${baseUrl}/rest/api/3/search?jql=${jql}&maxResults=5&fields=summary,status,issuetype,assignee`);
        if (searchRaw) {
          const sData = typeof searchRaw === 'string' ? JSON.parse(searchRaw) : searchRaw;
          if (Array.isArray(sData.issues)) {
            relatedSearchIssues = sData.issues.map(iss => ({
              key: iss.key,
              summary: iss.fields?.summary || '',
              status: iss.fields?.status?.name || '',
              issueType: iss.fields?.issuetype?.name || ''
            }));
          }
        }
      } catch (_) {}

      // A.2. Tìm kiếm trang Confluence liên quan qua từ khóa trích xuất (Confluence CQL)
      try {
        const topCqlKw = extractedKeywords.slice(0, 3).map(k => `title ~ "${k}" OR text ~ "${k}"`).join(' OR ');
        const cql = encodeURIComponent(`type = "page" AND (${topCqlKw}) ORDER BY lastmodified DESC`);
        const cfSearchRaw = curlGet(`${baseUrl}/wiki/rest/api/search?cql=${cql}&limit=5`);
        if (cfSearchRaw) {
          const cfSearchData = typeof cfSearchRaw === 'string' ? JSON.parse(cfSearchRaw) : cfSearchRaw;
          if (Array.isArray(cfSearchData.results)) {
            relatedConfluencePages = cfSearchData.results.map(item => ({
              id: item.content?.id || item.id || '',
              title: item.content?.title || item.title || '',
              url: item.url ? `${baseUrl}/wiki${item.url}` : ''
            })).filter(p => p.id || p.title);
          }
        }
      } catch (_) {}
    }

    // B. Hydrate nội dung chi tiết của Parent / Epic (lưu vào source/refs/parent-{key}.md)
    if (parent && parent.key) {
      try {
        const parentRaw = curlGet(`${baseUrl}/rest/api/3/issue/${parent.key}?fields=summary,description,status,issuetype`);
        if (parentRaw) {
          const pData = typeof parentRaw === 'string' ? JSON.parse(parentRaw) : parentRaw;
          const pDesc = pData.fields?.description ? adfToMarkdown(pData.fields.description).trim() : '';
          parent.descriptionMarkdown = pDesc;
          hydratedParentDetailText = `# [${parent.key}] ${pData.fields?.summary || parent.summary}\n` +
            `- **Loại:** ${pData.fields?.issuetype?.name || parent.issueType} | **Trạng thái:** ${pData.fields?.status?.name || parent.status}\n\n` +
            `## Mô Tả Epic / Ticket Cha:\n${pDesc || '(Không có mô tả chi tiết)'}\n`;
          fs.writeFileSync(path.join(refsDir, `parent-${parent.key}.md`), hydratedParentDetailText, 'utf8');
        }
      } catch (_) {}
    }

    // C. Hydrate nội dung của tối đa 5 Linked Issues trực tiếp (lưu vào source/refs/linked-{key}.md)
    if (linkedIssuesList.length > 0) {
      linkedIssuesList.slice(0, 5).forEach(l => {
        try {
          const lRaw = curlGet(`${baseUrl}/rest/api/3/issue/${l.key}?fields=summary,description,status,issuetype`);
          if (lRaw) {
            const lData = typeof lRaw === 'string' ? JSON.parse(lRaw) : lRaw;
            const lDesc = lData.fields?.description ? adfToMarkdown(lData.fields.description).trim() : '';
            const lContent = `# [${l.key}] ${lData.fields?.summary || l.summary}\n` +
              `- **Mối quan hệ:** ${l.relationship}\n` +
              `- **Loại:** ${lData.fields?.issuetype?.name || l.issueType} | **Trạng thái:** ${lData.fields?.status?.name || l.status}\n\n` +
              `## Mô Tả Ticket Liên Quan:\n${lDesc || '(Không có mô tả)'}\n`;
            fs.writeFileSync(path.join(refsDir, `linked-${l.key}.md`), lContent, 'utf8');
            l.descriptionMarkdown = lDesc;
          }
        } catch (_) {}
      });
    }

    // D. Kéo nội dung Confluence Pages về source/refs/confluence-{pageId}.md
    if (uniqueConfluenceLinks.length > 0) {
      uniqueConfluenceLinks.forEach(lnk => {
        let pId = '';
        const idMatch = lnk.match(/\/pages\/(\d+)/i) || lnk.match(/pageId=(\d+)/i);
        if (idMatch) pId = idMatch[1];
        if (pId) {
          try {
            let docMd = '';
            if (typeof globalThis !== 'undefined' && typeof globalThis.__mockJiraCleanHttpGet === 'function') {
              const mockCf = globalThis.__mockJiraCleanHttpGet(`${baseUrl}/wiki/api/v2/pages/${pId}?body-format=storage`, authHeaders);
              if (mockCf) {
                const cfData = typeof mockCf === 'string' ? JSON.parse(mockCf) : mockCf;
                docMd = cfData.markdownContent || cfData.body?.storage?.value || '';
              }
            } else {
              // Thử qua n8n confluence-doc webhook trước
              try {
                const n8nBase = (($env && $env.N8N_BASE_URL) || `${($env && $env.N8N_PROTOCOL) || 'http'}://${($env && $env.N8N_HOST) || 'localhost'}:${($env && $env.N8N_PORT) || '5678'}`).replace(/\/+$/, '');
                const cfPost = nodeSyncHttp({
                  method: 'POST',
                  targetUrl: `${n8nBase}/webhook/confluence-doc`,
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ pageUrlOrId: pId }),
                  timeoutMs: 10000
                });
                const cfJson = cfPost ? JSON.parse(cfPost) : null;
                if (cfJson && cfJson.markdownContent) docMd = cfJson.markdownContent;
              } catch (_) {}
            }

            // Fallback trực tiếp Confluence API nếu n8n webhook chưa sẵn sàng
            if (!docMd) {
              const cfRaw = curlGet(`${baseUrl}/wiki/api/v2/pages/${pId}?body-format=storage`);
              if (cfRaw) {
                const cfData = typeof cfRaw === 'string' ? JSON.parse(cfRaw) : cfRaw;
                const val = cfData.body?.storage?.value || cfData.body?.view?.value || '';
                if (val) {
                  docMd = val
                    .replace(/<ac:structured-macro[^>]*>[\s\S]*?<\/ac:structured-macro>/gi, '')
                    .replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi, '\n### $1\n')
                    .replace(/<p[^>]*>(.*?)<\/p>/gi, '\n$1\n')
                    .replace(/<li[^>]*>(.*?)<\/li>/gi, '- $1\n')
                    .replace(/<[^>]+>/g, '')
                    .replace(/&nbsp;/g, ' ')
                    .trim();
                }
              }
            }

            if (docMd) {
              const cleanDocMd = docMd.replace(/<[^>]+>/g, '').trim();
              fs.writeFileSync(path.join(refsDir, `confluence-${pId}.md`), `# Confluence Doc: ${lnk}\n\n${cleanDocMd}\n`, 'utf8');
              hydratedConfluenceDocs.push({ pageId: pId, url: lnk, snippet: cleanDocMd.substring(0, 1000) });
            }
          } catch (_) {}
        }
      });
    }

    // E. Tải các file đính kèm hợp lệ (Attachments <= 15MB, bỏ qua video/zip) về source/refs/
    if (attachments.length > 0) {
      attachments.forEach(att => {
        if (!att.filename || !att.content) return;
        const safeName = path.basename(att.filename);
        if (/\.(mp4|mov|avi|zip|tar|gz|rar|7z)$/i.test(safeName)) return;
        if (att.size && att.size > 15 * 1024 * 1024) return;
        const destPath = path.join(refsDir, safeName);
        try {
          if (typeof globalThis !== 'undefined' && typeof globalThis.__mockJiraCleanHttpGet === 'function') {
            const mockAtt = globalThis.__mockJiraCleanHttpGet(att.content, authHeaders);
            if (mockAtt !== null && mockAtt !== undefined) {
              fs.writeFileSync(destPath, typeof mockAtt === 'string' ? mockAtt : JSON.stringify(mockAtt), 'utf8');
              downloadedAttachments.push(safeName);
            }
          } else if (!fs.existsSync(destPath)) {
            nodeSyncHttp({
              method: 'GET',
              targetUrl: att.content,
              headers: { 'Authorization': authHeaders.Authorization },
              outFile: destPath,
              timeoutMs: 15000
            });
            if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
              downloadedAttachments.push(safeName);
            }
          } else {
            downloadedAttachments.push(safeName);
          }
        } catch (_) {}
      });
    }

    // Tạo bản tóm tắt đa nguồn để dễ dàng đưa vào prompt LLM hoặc spec generator
    const multiSourceSummary = [
      `# Bối Cảnh Nghiệp Vụ Đa Nguồn: ${issueKey} - ${summary}`,
      `- Loại: ${issueType} | Trạng thái: ${status} | Ưu tiên: ${priority}`,
      `- Phân bổ: ${assignee} | Người tạo: ${reporter} | Sprint: ${sprintName}`,
      parent ? `- Ticket Cha (Epic/Story): [${parent.key}] ${parent.summary} (${parent.status})` : '- Không có ticket cha.',
      '',
      '## Mô Tả Chi Tiết Ticket:',
      cleanDesc || '(Không có mô tả)',
      ''
    ];

    if (hydratedParentDetailText) {
      multiSourceSummary.push('## Chi Tiết Ticket Cha (Parent/Epic):');
      multiSourceSummary.push(hydratedParentDetailText);
    }

    if (comments.length > 0) {
      multiSourceSummary.push('## Trao Đổi & Chốt Nghiệp Vụ (Comments):');
      comments.forEach((c, idx) => {
        multiSourceSummary.push(`### Comment #${idx + 1} (${c.author} - ${c.created}):\n${c.body}\n`);
      });
    }

    if (linkedIssuesList.length > 0) {
      multiSourceSummary.push('## Các Ticket Liên Kết (Linked Issues):');
      linkedIssuesList.forEach(l => {
        multiSourceSummary.push(`- **${l.relationship}** [${l.key}] ${l.summary} (Loại: ${l.issueType}, Trạng thái: ${l.status})`);
        if (l.descriptionMarkdown) {
          multiSourceSummary.push(`  > *Mô tả:* ${l.descriptionMarkdown.substring(0, 300).replace(/\n/g, ' ')}...`);
        }
      });
      multiSourceSummary.push('');
    }

    if (uniqueConfluenceLinks.length > 0) {
      multiSourceSummary.push('## Tài Liệu Confluence Liên Quan:');
      uniqueConfluenceLinks.forEach(lnk => multiSourceSummary.push(`- ${lnk}`));
      if (hydratedConfluenceDocs.length > 0) {
        multiSourceSummary.push('\n### Nội Dung Bóc Tách Từ Confluence:');
        hydratedConfluenceDocs.forEach(d => {
          multiSourceSummary.push(`#### [Confluence #${d.pageId}](${d.url}):\n${d.snippet}...\n`);
        });
      }
      multiSourceSummary.push('');
    }

    if (relatedSearchIssues.length > 0) {
      multiSourceSummary.push('## Các Ticket Liên Quan Tìm Được Qua Từ Khóa Tiêu Đề:');
      relatedSearchIssues.forEach(r => {
        multiSourceSummary.push(`- [${r.key}] ${r.summary} (${r.status} - ${r.issueType})`);
      });
      multiSourceSummary.push('');
    }

    if (relatedConfluencePages.length > 0) {
      multiSourceSummary.push('## Tài Liệu Confluence Tìm Được Qua Từ Khóa Tiêu Đề:');
      relatedConfluencePages.forEach(cp => {
        multiSourceSummary.push(`- [Confluence #${cp.id}] ${cp.title}${cp.url ? ` (${cp.url})` : ''}`);
      });
      multiSourceSummary.push('');
    }

    if (downloadedAttachments.length > 0) {
      multiSourceSummary.push('## Tài Liệu Đính Kèm Đã Tải Về (`source/refs/`):');
      downloadedAttachments.forEach(fn => multiSourceSummary.push(`- \`source/refs/${fn}\``));
      multiSourceSummary.push('');
    }

    const multiSourceText = multiSourceSummary.join('\n');
    fs.writeFileSync(path.join(sourceDir, 'multi-source-context.md'), multiSourceText, 'utf8');

    fs.writeFileSync(
      path.join(sourceDir, 'jira-issue.json'),
      JSON.stringify({
        issueKey,
        summary,
        issueType,
        status,
        priority,
        assignee,
        reporter,
        sprintName,
        labels,
        components,
        parent,
        comments,
        attachments,
        downloadedAttachments,
        issueLinks,
        linkedIssues: linkedIssuesList,
        subtasks,
        extractedKeywords,
        relatedSearchIssues,
        relatedConfluencePages,
        confluenceLinks: uniqueConfluenceLinks,
        confluenceDocs: hydratedConfluenceDocs,
        descriptionMarkdown: cleanDesc,
        multiSourceContext: multiSourceText,
        fetchedAt: new Date().toISOString()
      }, null, 2),
      'utf8'
    );
    localWorkspaceInfo.found = true;
    localWorkspaceInfo.projectRoot = targetRoot;
  }
} catch (_) {}

// 6. Xây dựng thẻ báo cáo Markdown chi tiết (dùng cho trace/báo cáo)
const jiraUrl = `${baseUrl}/browse/${issueKey}`;

let localStatusText = '⚠️ *Chưa tìm thấy workspace local* (👉 Chạy `/ba-spec` hoặc `/ba-refine` để khởi tạo)';
if (localWorkspaceInfo.found) {
  const parts = [];
  if (localWorkspaceInfo.hasRefinedSpec) parts.push('✅ `spec/refined.md`');
  else if (localWorkspaceInfo.hasFinalSpec) parts.push('✅ `spec/final.md`');
  else parts.push('❌ Chưa có file spec');

  if (localWorkspaceInfo.hasFeatureFile) parts.push('✅ `test/*.feature`');
  if (localWorkspaceInfo.hasSquashSync) parts.push(`✅ Squash TM [#${localWorkspaceInfo.squashSyncId || 'Sync'}]`);
  
  localStatusText = parts.join(' | ') + `\n> Thư mục: \`${localWorkspaceInfo.specPath || localWorkspaceInfo.projectRoot}\``;
}

const suggestions = [];
const resolvedProjTag = targetProject ? targetProject + ' ' : '';
if (localWorkspaceInfo.hasRefinedSpec || localWorkspaceInfo.hasFinalSpec) {
  suggestions.push(`\`/agent ${resolvedProjTag}push-jira ${issueKey}\` để cập nhật Description lên Jira`);
}
if (localWorkspaceInfo.hasFeatureFile) {
  suggestions.push(`\`/agent ${resolvedProjTag}push-squash ${issueKey}\` để đồng bộ test case lên Squash TM`);
  suggestions.push(`\`/agent ${resolvedProjTag}run-test ${issueKey}\` để chạy kiểm thử tự động`);
} else {
  suggestions.push(`\`/ba-refine ${issueKey}\` để mài giũa spec và viết User Story/AC`);
}

const descSnippet = cleanDesc.length > 800 ? cleanDesc.substring(0, 800) + '\n\n*(... nội dung còn tiếp ...)*' : (cleanDesc || '*Không có mô tả chi tiết.*');
const parentSnippet = parent ? `- **Ticket Cha:** [${parent.key}] ${parent.summary} (\`${parent.status}\`)\n` : '';
const commentsSnippet = comments.length > 0 ? `- **Ghi nhận:** ${comments.length} trao đổi/comment nghiệp vụ chốt gần nhất\n` : '';

const keywordsSnippet = extractedKeywords.length > 0 ? `- **Từ khóa trích xuất:** \`${extractedKeywords.join('`, `')}\`\n` : '';
const relatedSnippet = relatedSearchIssues.length > 0 ? `- **Task liên quan (theo từ khóa):** ${relatedSearchIssues.map(r => `[${r.key}] ${r.summary}`).join(' | ')}\n` : '';

const reportText = `### 📋 Thông Tin Jira Issue: [${issueKey}](${jiraUrl}) - ${summary}
- **Loại:** \`${issueType}\` | **Trạng thái:** **${status}** | **Ưu tiên:** \`${priority}\`
- **Người xử lý:** **${assignee}** | **Người tạo:** ${reporter}
- **Sprint:** \`${sprintName}\`${components.length > 0 ? (' | **Components:** `' + components.join(', ') + '`') : ''}
${labels.length > 0 ? ('- **Labels:** `' + labels.join(', ') + '`\n') : ''}${parentSnippet}${commentsSnippet}${keywordsSnippet}${relatedSnippet}- **Tài liệu tham chiếu:** ${attachments.length} file đính kèm | ${uniqueConfluenceLinks.length} liên kết Confluence | ${issueLinks.length} liên kết Issue
- **Workspace Local:** ${localStatusText}

#### 📖 Trích Đoạn Mô Tả (ADF Markdown):
${descSnippet}

---
💡 **Gợi ý bước tiếp theo:**
${suggestions.map(s => `- ${s}`).join('\n')}`;

return [{
  json: {
    isError: false,
    issueKey,
    summary,
    issueType,
    status,
    priority,
    assignee,
    reporter,
    sprintName,
    labels,
    components,
    parent,
    comments,
    attachments,
    downloadedAttachments,
    issueLinks,
    linkedIssues: linkedIssuesList,
    subtasks,
    extractedKeywords,
    relatedSearchIssues,
    relatedConfluencePages,
    confluenceLinks: uniqueConfluenceLinks,
    confluenceDocs: hydratedConfluenceDocs,
    descriptionMarkdown: cleanDesc,
    descriptionSnippet: cleanDesc.substring(0, 1500),
    localWorkspace: localWorkspaceInfo,
    reportText,
    _triggerSource: triggerSource,
    userName
  }
}];
