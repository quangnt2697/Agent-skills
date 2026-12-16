/**
 * n8n Client Adapter (`scripts/lib/n8n-client.js`)
 *
 * Adapter kết nối n8n Fast-Path cho các AI Agent Skills:
 * - Gửi Webhook với timeout và error handling rõ ràng
 * - Các hàm chuyên biệt: prepJiraContext, pushSpecToJira, batchSquashPush, triggerAsyncTest...
 *
 * **Lưu ý:** n8n là BẮT BUỘC phải đang chạy. Không có fallback MCP hay shell.
 * Khởi động n8n bằng: `npm run n8n:up` (hoặc `npm run n8n`)
 */

import crypto from 'node:crypto';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.join(__dirname, '..', '..');

// Nạp .env theo thứ tự ưu tiên: dự án hiện tại (process.cwd()) trước, fallback về agent-skills/.env
const cwdEnvPath = path.join(process.cwd(), '.env');
if (path.resolve(process.cwd()) !== path.resolve(projectRoot) && fs.existsSync(cwdEnvPath)) {
  dotenv.config({ path: cwdEnvPath });
}
dotenv.config({ path: path.join(projectRoot, '.env') });

const N8N_BASE_URL = (process.env.N8N_BASE_URL || `${process.env.N8N_PROTOCOL || 'http'}://${process.env.N8N_HOST || 'localhost'}:${process.env.N8N_PORT || '5678'}`).replace(/\/$/, '');
const DEFAULT_TIMEOUT_MS = parseInt(process.env.N8N_WEBHOOK_TIMEOUT_MS || '8000', 10);

/**
 * Gửi webhook đến n8n với timeout và error handling.
 * @param {string} webhookPath Webhook path (VD: 'jira-prep' hoặc 'webhook/jira-prep')
 * @param {object} payload Dữ liệu gửi đi
 * @param {number} timeoutMs Thời gian chờ tối đa
 * @returns {Promise<object|null>}
 */
export async function callN8nWebhook(webhookPath, payload = {}, timeoutMs = DEFAULT_TIMEOUT_MS, { retries = 0 } = {}) {
  const cleanPath = webhookPath.replace(/^\//, '');
  const url = cleanPath.startsWith('webhook') 
    ? `${N8N_BASE_URL}/${cleanPath}` 
    : `${N8N_BASE_URL}/webhook/${cleanPath}`;

  // Mỗi request có AbortController + timer riêng để lần gọi sau không bị trừ thời gian của lần trước
  const webhookSecret = (process.env.N8N_WEBHOOK_SECRET || '').trim();
  const baseHeaders = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...(webhookSecret ? { 'x-n8n-webhook-secret': webhookSecret } : {})
  };
  const post = async (targetUrl) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(targetUrl, {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const attempt = async () => {
    const res = await post(url);

    // Nếu webhook production chưa Publish (404), thử gọi webhook-test (khi user đang test trên UI)
    if (res.status === 404 && !cleanPath.includes('webhook-test')) {
      const testUrl = `${N8N_BASE_URL}/webhook-test/${cleanPath.replace(/^webhook\//, '')}`;
      const testRes = await post(testUrl).catch(() => null);
      if (testRes && testRes.ok) {
        return await testRes.json();
      }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`n8n HTTP ${res.status}: ${errText}`);
      err.status = res.status;
      throw err;
    }

    return await res.json();
  };

  // Retry chỉ dành cho webhook idempotent (retries > 0); lỗi mạng tạm thời hoặc 502/503/504
  const isTransient = (err) =>
    [502, 503, 504].includes(err.status) ||
    ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT'].includes(err.cause?.code || err.code);
  const backoff = [300, 900];

  for (let i = 0; ; i++) {
    try {
      return await attempt();
    } catch (err) {
      if (i >= retries || !isTransient(err)) throw err;
      await new Promise(r => setTimeout(r, backoff[Math.min(i, backoff.length - 1)]));
    }
  }
}

/**
 * Fast-Path: Lấy context Jira đã làm sạch từ n8n
 * @param {string} issueKey Mã Jira (VD: G3PTP-17396)
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object|null>}
 */
export async function prepJiraContext(issueKey, options = {}) {
  const timeoutMs = options.timeoutMs || 15000;
  return await callN8nWebhook('jira-prep', { issueKey }, timeoutMs, { retries: 2 });
}

/**
 * Fast-Path: Batch Push test cases lên Squash TM qua n8n (Thử nghiệm)
 * ⚠️ CẢNH BÁO: batchSquashPush qua n8n chỉ là dumb batch creation thử nghiệm.
 * Quy trình chuẩn hóa production BẮT BUỘC dùng `/qa-squash-push` (`squash-push.sh`)
 * để xử lý đầy đủ XSRF token, cấu trúc folder và liên kết Campaign Test Plan.
 * @param {object} params { baseUrl, apiToken, projectId, folderId, testCases }
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function batchSquashPush(params = {}, options = {}) {
  const payload = {
    baseUrl: (params.baseUrl || process.env.SQUASH_BASE_URL || '').replace(/\/$/, ''),
    apiToken: params.apiToken || process.env.SQUASH_API_TOKEN || '',
    projectId: params.projectId || process.env.SQUASH_PROJECT_ID || '',
    folderId: params.folderId || process.env.SQUASH_TC_G31_FOLDER_ID || '',
    testCases: params.testCases || []
  };
  const timeoutMs = options.timeoutMs || 30000;
  return await callN8nWebhook('squash-batch', payload, timeoutMs);
}

/**
 * Fast-Path: Lấy dữ liệu báo cáo Standup từ n8n để lưu vào workspace/sprints/{sprintId}/trace/
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function getStandupReport(options = {}) {
  const timeoutMs = options.timeoutMs || 15000;
  return await callN8nWebhook('sm-standup', {}, timeoutMs);
}

/**
 * Fast-Path: Kích hoạt test suite phi đồng bộ (Non-blocking)
 * @param {object} params { issueKey, testCommand, testFiles }
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function triggerAsyncTest(params, options = {}) {
  const timeoutMs = options.timeoutMs || 650000;
  return await callN8nWebhook('qa-run-test', params, timeoutMs);
}

/**
 * Fast-Path: Đẩy file refined.md / final.md lên Jira Description qua n8n (hỗ trợ mọi repo trên máy)
 * @param {string} rawIssueKey Mã Jira hoặc URL ticket
 * @param {string} filePathOrProject Đường dẫn file .md hoặc tên project/cluster
 * @param {object} options { dryRun: boolean, force: boolean, project: string, cwd: string, timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function pushSpecToJira(rawIssueKey, filePathOrProject = '', options = {}) {
  const { normalizeIssueKey, collectLocalMockupFiles, exportTestabilityManifest } = await import(
    '../../plugins/ba-po/skills/ba-refine/assets/jira-push-spec.js'
  );
  const issueKey = normalizeIssueKey(rawIssueKey) || String(rawIssueKey || '').trim();
  const callerCwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const isMd = typeof filePathOrProject === 'string' && filePathOrProject.endsWith('.md');

  let resolvedFilePath = '';
  if (isMd || (filePathOrProject && fs.existsSync(path.resolve(callerCwd, filePathOrProject)))) {
    resolvedFilePath = path.resolve(callerCwd, filePathOrProject);
  } else if (!filePathOrProject) {
    const defaultRefined = path.join(callerCwd, 'workspace', 'issues', issueKey, 'spec', 'refined.md');
    const defaultFinal = path.join(callerCwd, 'workspace', 'issues', issueKey, 'spec', 'final.md');
    if (fs.existsSync(defaultRefined)) resolvedFilePath = defaultRefined;
    else if (fs.existsSync(defaultFinal)) resolvedFilePath = defaultFinal;
  }

  let payload;
  let localMarkdown = '';

  if (resolvedFilePath && fs.existsSync(resolvedFilePath) && fs.statSync(resolvedFilePath).isFile()) {
    localMarkdown = fs.readFileSync(resolvedFilePath, 'utf8');
    const isFinalSpec = path.basename(resolvedFilePath).toLowerCase().includes('final');

    if (!options.force && !options.dryRun && !isFinalSpec) {
      const { validateRefinedSpec } = await import('../validators/validate-ba-refine.js');
      const valResult = validateRefinedSpec(resolvedFilePath, { stage: 'push' });
      if (!valResult.valid) {
        throw new Error(`Spec chưa đạt chuẩn pre-flight:\n- ${valResult.errors.join('\n- ')}`);
      }
    }

    const { default: jiraAdf } = await import('./jira-adf.cjs');
    const getImageDims = jiraAdf && jiraAdf.getImageDimensionsFromBuffer;
    const imagePaths = collectLocalMockupFiles(resolvedFilePath, localMarkdown, callerCwd);
    const attachments = imagePaths.map((imgPath) => {
      const ext = path.extname(imgPath).toLowerCase();
      const mimeType = ext === '.svg' ? 'image/svg+xml' : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png');
      const buf = fs.readFileSync(imgPath);
      const dims = typeof getImageDims === 'function' ? getImageDims(buf) : null;
      return {
        filename: path.basename(imgPath),
        mimeType,
        ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
        dataBase64: buf.toString('base64')
      };
    });

    payload = {
      issueKey,
      filePath: resolvedFilePath,
      callerWorkspaceDir: callerCwd,
      markdownContent: localMarkdown,
      attachments,
      project: options.project || path.basename(callerCwd),
      dryRun: Boolean(options.dryRun),
      force: Boolean(options.force)
    };
  } else {
    payload = {
      issueKey,
      filePath: isMd ? filePathOrProject : undefined,
      project: options.project || (!isMd ? filePathOrProject : undefined),
      dryRun: Boolean(options.dryRun),
      force: Boolean(options.force)
    };
  }

  const timeoutMs = options.timeoutMs || 60000;
  const result = await callN8nWebhook('jira-push-spec', payload, timeoutMs);

  // Khi push từ dự án bất kỳ trên host thành công: sao lưu description cũ, xuất manifest và dọn nháp tại callerCwd
  if (localMarkdown && result && !result.isError && !options.dryRun) {
    if (result.oldDescription) {
      try {
        const sourceDir = path.join(callerCwd, 'workspace', 'issues', issueKey, 'source');
        fs.mkdirSync(sourceDir, { recursive: true });
        fs.writeFileSync(
          path.join(sourceDir, `jira-description-backup-${Date.now()}.json`),
          JSON.stringify(result.oldDescription, null, 2),
          'utf8'
        );
      } catch (_) {}
    }

    try {
      exportTestabilityManifest(issueKey, localMarkdown, resolvedFilePath);
    } catch (_) {}

    try {
      const { cleanIssueWorkspace } = await import('../workspace/clean-issue-workspace.js');
      cleanIssueWorkspace(issueKey, { rootDir: callerCwd });
    } catch (_) {}
  }

  return result;
}

/**
 * Fast-Path: Thực thi truy vấn dữ liệu Metabase (TimescaleDB / OpenAPI) qua n8n
 * @param {string} query Câu lệnh SQL hoặc template
 * @param {object} options { database, environment, maxRows, params, userQuestion, timeoutMs }
 * @returns {Promise<object>}
 */
export async function queryMetabase(query, options = {}) {
  const payload = {
    query,
    database: options.database || 'openapi',
    environment: options.environment || 'uat',
    maxRows: options.maxRows || 50,
    params: options.params || {},
    userQuestion: options.userQuestion || ''
  };
  const timeoutMs = options.timeoutMs || 45000;
  return await callN8nWebhook('metabase-query', payload, timeoutMs);
}

/**
 * Fast-Path: Lấy Test Fixture chứng khoán từ security_definition_v3
 * Trả về 4 phân khúc: Phái sinh (41I1GA0000/rollover), HOSE (SHB), UPCOM (OIL), HNX (SHS) kèm API Key/Secret.
 * @param {object} params { exchange, symbol, accountType }
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function getSecuritiesFixture(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 25000;
  return await callN8nWebhook('securities-fixture', params, timeoutMs, { retries: 2 });
}

/**
 * Fast-Path: Khám phá locator Web UI thật qua n8n -> Host Runner Bridge (chạy Playwright headless
 * trực tiếp trên máy Host ngoài OS Sandbox của Agent, không cần yêu cầu quyền Full Access).
 * Kết quả lưu vào workspace/issues/{issueKey}/test/fixtures/locators.json.
 * @param {string} issueKey  Jira issue key (VD: STK-201)
 * @param {string} targetPage Tên màn hình cần lấy locator (VD: 'login', 'order', 'portfolio')
 * @param {object} options   { urlOverride, skipLogin, headless, project, timeoutMs }
 * @returns {Promise<object>}
 */
export async function discoverWebUILocators(issueKey, targetPage = 'home', options = {}) {
  const { timeoutMs: customTimeout, ...restOptions } = options;
  const payload = {
    issueKey: issueKey || (restOptions.urlOverride ? 'ADHOC-WEB' : ''),
    targetPage,
    headless: restOptions.headless ?? true,
    ...restOptions
  };
  const timeoutMs = customTimeout || 120000;
  return await callN8nWebhook('web-ui-locator-discovery', payload, timeoutMs);
}

/**
 * Fast-Path: Kiểm tra nhanh bất kỳ trang Web nào bằng Playwright headless trên Host Bridge
 * (chụp screenshot, lấy title, headings, visibleTextSample, consoleErrors và semantic locators).
 * Mặc định skipLogin=true nếu không truyền khác; không bao giờ cần xin quyền Full Access.
 * @param {string} urlOverride URL trang web cần mở (http:// hoặc https://)
 * @param {object} [options]   { issueKey, targetPage, skipLogin, headless, project, timeoutMs }
 * @returns {Promise<object>}
 */
export async function inspectWebPage(urlOverride, options = {}) {
  const { issueKey = 'ADHOC-WEB', targetPage = 'inspect', skipLogin = true, headless = true, ...rest } = options;
  return await discoverWebUILocators(issueKey, targetPage, {
    urlOverride,
    skipLogin,
    headless,
    ...rest
  });
}

/**
 * Fast-Path: Bóc tách tài liệu Confluence Storage XHTML sang Markdown tinh gọn (WF-03)
 * @param {string} pageUrlOrId Confluence URL hoặc Page ID
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function fetchConfluenceDoc(pageUrlOrId, options = {}) {
  const timeoutMs = options.timeoutMs || 25000;
  return await callN8nWebhook('confluence-doc', { pageUrlOrId }, timeoutMs);
}

/**
 * Fast-Path: Tiền xử lý lọc sạch git diff rác cho Code Reviewer
 * @param {string} rawDiffText Nội dung raw diff
 * @param {object} options { maxLinesPerFile: number, timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function cleanDiffForReview(rawDiffText, options = {}) {
  const { timeoutMs: customTimeout, ...restOptions } = options;
  const timeoutMs = customTimeout || 20000;
  return await callN8nWebhook('cr-diff-clean', { rawDiff: rawDiffText, ...restOptions }, timeoutMs);
}

/**
 * Fast-Path: Quét phụ thuộc và lỗ hổng bảo mật ngầm
 * @param {string} projectPath Đường dẫn project
 * @param {object} options { scanContent: string, timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function runSecurityDigest(projectPath = '', options = {}) {
  const { timeoutMs: customTimeout, ...restOptions } = options;
  const timeoutMs = customTimeout || 35000;
  return await callN8nWebhook('security-scan', { projectPath, ...restOptions }, timeoutMs);
}

/**
 * Fast-Path: Nhận/xử lý sự kiện chuyển trạng thái Jira Ready To Test (WF-11)
 * @param {object} payload Dữ liệu Jira Webhook hoặc test payload
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function notifyJiraReadyToTest(payload = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 20000;
  return await callN8nWebhook('jira-ready-to-test', payload, timeoutMs);
}

/**
 * Fast-Path: Quét thủ công các task Jira được phân công cho người dùng (WF-12)
 * @param {object} payload Tùy chọn filter hoặc manual trigger
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function pollMyJiraTasks(payload = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 25000;
  return await callN8nWebhook('jira-my-tasks-poll', payload, timeoutMs);
}

/**
 * Fast-Path: Kích hoạt Agent Skill qua action webhook GET (khớp workflow jira-my-tasks-notifier.json)
 * @param {string} skill Tên skill (VD: 'ba-spec', 'qa-auto-design')
 * @param {string} issueKey Mã Jira issue (VD: 'G3PTP-17396')
 * @param {object} [extraParams] Tham số bổ sung
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function triggerAgentSkill(skill, issueKey, extraParams = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 30000;
  const qs = new URLSearchParams({ skill, issueKey });
  for (const [k, v] of Object.entries(extraParams || {})) {
    if (v !== undefined && v !== null) qs.set(k, String(v));
  }
  const secret = (process.env.N8N_WEBHOOK_SECRET || '').trim();
  if (secret) {
    qs.set('sig', crypto.createHmac('sha256', secret).update(`${skill}:${issueKey}`).digest('hex').slice(0, 24));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${N8N_BASE_URL}/webhook/agent-trigger-skill?${qs.toString()}`, {
      method: 'GET',
      headers: secret ? { 'x-n8n-webhook-secret': secret } : {},
      signal: controller.signal
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { ok: res.ok, status: res.status, html: text };
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fast-Path: Phân giải đường dẫn workspace cục bộ qua n8n (`workspace-resolve`).
 */
export async function resolveWorkspacePath(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 15000;
  return await callN8nWebhook('workspace-resolve', params, timeoutMs);
}

/**
 * Fast-Path: Lấy ma trận loại lệnh hợp lệ và bảng Examples tham số hóa đa sàn (WF-18)
 * Tra cứu theo sàn, phiên, và cờ trạng thái SI (CR/RES filter).
 * @param {object} params { marketId, boardId, eventId, symbol, adminStatus, sanctionStatus, methodStatus }
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>} { allowedOrders, disallowedOrders, sessionName, isMtlFiltered, multiSymbolExamples }
 */
export async function getSecuritiesRuleMatrix(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 20000;
  return await callN8nWebhook('securities-rule-matrix', { action: 'getRuleMatrix', ...params }, timeoutMs);
}

/**
 * Fast-Path: Kiểm tra tính tuân thủ quy tắc nghiệp vụ chứng khoán (Domain Linter) của file Gherkin (WF-19)
 * Phát hiện vi phạm: MTL trên mã CR/RES, lệnh cấm trên UPCoM, sửa/hủy ATO/ATC, PLO sau giờ...
 * @param {string|object} gherkinOrParams Nội dung .feature hoặc object { gherkinContent, issueKey }
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>} { valid, errorCount, warningCount, errors, warnings, checkedRules }
 */
export async function lintDomainGherkin(gherkinOrParams, options = {}) {
  const payload = typeof gherkinOrParams === 'string'
    ? { action: 'lintGherkin', gherkinContent: gherkinOrParams }
    : { action: 'lintGherkin', ...gherkinOrParams };
  const timeoutMs = options.timeoutMs || 25000;
  return await callN8nWebhook('qa-domain-lint', payload, timeoutMs);
}

/**
 * Kéo ảnh render frame từ Figma làm giao diện chuẩn đối chiếu (gọi trực tiếp Figma Client).
 * @param {string} fileKeyOrUrl Link Figma hoặc File Key
 * @param {string} nodeId ID của Node/Frame
 * @param {string} outputPath Đường dẫn lưu ảnh
 * @param {object} options { scale, format }
 * @returns {Promise<object>}
 */
export async function downloadFigmaFrame(fileKeyOrUrl, nodeId, outputPath, options = {}) {
  const { exportFigmaImage } = await import('./figma-client.js');
  return await exportFigmaImage(fileKeyOrUrl, nodeId, outputPath, options);
}

/**
 * Fast-Path: Đồng bộ (fetch & pull toàn bộ nhánh) các repo qua n8n -> Host Runner Bridge
 * @param {object} [params] { project, branch, all, stash, dryRun, primaryOnly }
 * @param {object} [options] { timeoutMs: number }
 * @returns {Promise<object>}
 */
export async function syncRepos(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 310000;
  return await callN8nWebhook('repo-sync', params, timeoutMs);
}

/**
 * Gọi trực tiếp Host Runner Bridge cục bộ (tự đọc token tại `.n8n-data/host-bridge-token`).
 */
export async function callHostBridge(endpoint, payload = {}, timeoutMs = 60000) {
  const bridgePort = process.env.HOST_BRIDGE_PORT || '5680';
  const bridgeUrl = (process.env.HOST_BRIDGE_URL || `http://127.0.0.1:${bridgePort}`).replace(/\/$/, '');
  const tokenPath = path.join(projectRoot, '.n8n-data', 'host-bridge-token');
  const token = process.env.HOST_BRIDGE_TOKEN || (fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, 'utf8').trim() : '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${bridgeUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...(token ? { 'x-bridge-token': token } : {})
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!res.ok) {
      throw new Error(`Host Bridge HTTP ${res.status}: ${data.error || text.slice(0, 200)}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fast-Path: Chạy 1 bước tương tác trình duyệt qua Host Bridge (`agent-browser` CDP daemon).
 * @param {object} params { action, session, url, target, value, outputPath, baseline, stateFile, ... }
 * @param {object} [options] { timeoutMs: number }
 */
export async function runAgentBrowser(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 60000;
  return await callHostBridge('/agent-browser', params, timeoutMs);
}

/**
 * Fast-Path: Đo Core Web Vitals qua Host Bridge (ưu tiên `agent-browser vitals`, fallback Playwright).
 * @param {string} url URL trang web cần đo
 * @param {object} [options] { issueKey, engine, timeoutMs }
 */
export async function measureWebVitals(url, options = {}) {
  const timeoutMs = options.timeoutMs || 90000;
  return await callHostBridge('/web-vitals', { url, ...options }, timeoutMs);
}

/**
 * Fast-Path: Render HTML (mockup hoặc flowchart diagram) sang PNG qua Host Bridge (ngoài OS Sandbox).
 * @param {object} params { srcPath, outPath, kind: 'mockup'|'diagram', mode, scale, state, viewportWidth, viewportHeight, transparent, issueKey, project }
 * @param {object} [options] { timeoutMs }
 */
export async function renderHtmlViaBridge(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 90000;
  return await callHostBridge('/render-html', params, timeoutMs);
}

/**
 * Fast-Path: Chụp Live DOM AS-IS (asis-baseline.png + asis-snapshot.html) qua Host Bridge (ngoài OS Sandbox).
 * @param {object} params { url, outputDir, login, issueKey, project }
 * @param {object} [options] { timeoutMs }
 */
export async function captureAsisDomViaBridge(params = {}, options = {}) {
  const timeoutMs = options.timeoutMs || 90000;
  return await callHostBridge('/capture-asis-dom', params, timeoutMs);
}

// ── CLI ENTRYPOINT (Chống sai lệch kiến trúc) ──────────────────────────────
// Cho phép gọi trực tiếp script này từ Bash thay vì chỉ làm JS Module
// Dùng pathToFileURL để đảm bảo portable trên Windows (path separator khác nhau)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const action = args[0];
  if (!action) {
    console.error("Usage: node n8n-client.js <action> [args...]");
    process.exit(1);
  }

  (async () => {
    try {
      let result;
      switch(action) {
        case 'downloadFigmaFrame':
          result = await downloadFigmaFrame(args[1], args[2], args[3], JSON.parse(args[4] || '{}'));
          break;
        case 'prepJiraContext':
          result = await prepJiraContext(args[1]);
          break;
        case 'pushSpecToJira': {
          const rest = args.slice(1);
          const flags = new Set(rest.filter(a => a.startsWith('--')));
          const pos = rest.filter(a => !a.startsWith('--'));
          const jsonOpts = pos[2] && pos[2].startsWith('{') ? JSON.parse(pos[2]) : {};
          if (flags.has('--dry-run')) jsonOpts.dryRun = true;
          if (flags.has('--force') || flags.has('--skip-validation')) jsonOpts.force = true;
          result = await pushSpecToJira(pos[0], pos[1] || '', jsonOpts);
          break;
        }
        case 'queryMetabase':
          result = await queryMetabase(args[1], JSON.parse(args[2] || '{}'));
          break;
        case 'batchSquashPush':
          result = await batchSquashPush(JSON.parse(args[1] || '{}'));
          break;
        case 'getStandupReport':
          result = await getStandupReport();
          break;
        case 'triggerAsyncTest':
          result = await triggerAsyncTest(JSON.parse(args[1] || '{}'));
          break;
        case 'getSecuritiesFixture':
          result = await getSecuritiesFixture(JSON.parse(args[1] || '{}'));
          break;
        case 'discoverWebUILocators':
          // Usage: node n8n-client.js discoverWebUILocators STK-201 order '{"urlOverride":"..."}'
          result = await discoverWebUILocators(args[1], args[2] || 'home', JSON.parse(args[3] || '{}'));
          break;
        case 'inspectWebPage':
          // Usage: node n8n-client.js inspectWebPage https://example.com '{"issueKey":"STK-201"}'
          result = await inspectWebPage(args[1], JSON.parse(args[2] || '{}'));
          break;
        case 'fetchConfluenceDoc':
          result = await fetchConfluenceDoc(args[1]);
          break;
        case 'cleanDiffForReview':
          result = await cleanDiffForReview(args[1], JSON.parse(args[2] || '{}'));
          break;
        case 'runSecurityDigest':
          result = await runSecurityDigest(args[1], JSON.parse(args[2] || '{}'));
          break;
        case 'notifyJiraReadyToTest':
          result = await notifyJiraReadyToTest(JSON.parse(args[1] || '{}'));
          break;
        case 'getSecuritiesRuleMatrix':
          result = await getSecuritiesRuleMatrix(JSON.parse(args[1] || '{}'));
          break;
        case 'lintDomainGherkin': {
          let payload;
          if (args[1] === '--file' && args[2]) {
            const targetFile = path.resolve(args[2]);
            payload = fs.readFileSync(targetFile, 'utf8');
          } else {
            payload = args[1] && args[1].startsWith('{') ? JSON.parse(args[1]) : args[1];
          }
          result = await lintDomainGherkin(payload);
          break;
        }
        case 'pollMyJiraTasks':
          result = await pollMyJiraTasks(JSON.parse(args[1] || '{}'));
          break;
        case 'triggerAgentSkill':
          result = await triggerAgentSkill(args[1], args[2], JSON.parse(args[3] || '{}'));
          break;
        case 'syncRepos':
          result = await syncRepos(JSON.parse(args[1] || '{}'));
          break;
        case 'runAgentBrowser':
          // Usage: node n8n-client.js runAgentBrowser '{"action":"snapshot","session":"STK-201"}'
          result = await runAgentBrowser(JSON.parse(args[1] || '{}'));
          break;
        case 'measureWebVitals':
          // Usage: node n8n-client.js measureWebVitals https://example.com '{"issueKey":"STK-201"}'
          result = await measureWebVitals(args[1], JSON.parse(args[2] || '{}'));
          break;
        case 'renderHtmlViaBridge':
          // Usage: node n8n-client.js renderHtmlViaBridge '{"srcPath":"...","outPath":"...","kind":"mockup"}'
          result = await renderHtmlViaBridge(JSON.parse(args[1] || '{}'));
          break;
        case 'captureAsisDomViaBridge':
          // Usage: node n8n-client.js captureAsisDomViaBridge '{"url":"https://...","outputDir":"..."}'
          result = await captureAsisDomViaBridge(JSON.parse(args[1] || '{}'));
          break;
        default:
          console.error(`Unknown action: ${action}`);
          process.exit(1);
      }
      console.log(JSON.stringify(result, null, 2));
    } catch (e) {
      console.error(JSON.stringify({ error: e.message }));
      process.exit(1);
    }
  })();
}

