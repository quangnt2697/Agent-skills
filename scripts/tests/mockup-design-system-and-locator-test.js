import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { detectMockupNeed } from '../../plugins/ba-po/skills/ba-design-mockup/assets/detect-mockup-need.js';
import {
  generateDesignTokensCss,
  resolveDesignSystem,
  resolveProjectPath
} from '../../plugins/ba-po/skills/ba-design-mockup/assets/resolve-design-system.js';
import { validateMockupFidelity } from '../../plugins/ba-po/skills/ba-design-mockup/assets/validate-mockup-fidelity.js';
import { validateRefinedSpec } from '../validators/validate-ba-refine.js';
import { lintQaIssue } from '../qa/qa-lint.js';
import { createHostBridgeServer, ensureBridgeToken } from '../lib/host-bridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

process.env.SSRF_ALLOWLIST_HOSTS = process.env.SSRF_ALLOWLIST_HOSTS || '127.0.0.1';

function listenEphemeral(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

// ── 1. AUTO-DETECT MOCKUP NEED ────────────────────────────────────────────────
test('detect-mockup-need: nhận diện đúng REQUIRED, NOT_NEEDED (Backend / Tracking-only), OPTIONAL_CONFIRM và user override', () => {
  // 1a. UI task rõ ràng trên Dadmin
  const dadminRes = detectMockupNeed({
    issueKey: 'G3PTP-13640',
    summary: '[WEB] Dadmin thêm màn hình tra cứu giao dịch nộp tiền Zalopay có bộ lọc, bảng danh sách và modal chi tiết',
    description: 'Bổ sung trang tra cứu trên https://dadmin-uat.dnse.com.vn/partners/zalopay/deposit-transactions với 6 filter và popup xem chi tiết.'
  });
  assert.equal(dadminRes.decision, 'REQUIRED');
  assert.equal(dadminRes.requiresMockup, true);
  assert.equal(dadminRes.targetApp, 'dadmin');
  assert.equal(dadminRes.targetPlatform, 'WEB');
  assert.ok(dadminRes.detectedSources.liveUrls.includes('https://dadmin-uat.dnse.com.vn/partners/zalopay/deposit-transactions'));

  // 1b. Task có link Figma -> bắt buộc REQUIRED và ưu tiên figma
  const figmaRes = detectMockupNeed({
    issueKey: 'G3PTP-9001',
    summary: '[APP] Cập nhật giao diện chi tiết gói vay',
    description: 'Link thiết kế: https://www.figma.com/design/AbC123XyZ/Margin-App?node-id=10-20'
  });
  assert.equal(figmaRes.decision, 'REQUIRED');
  assert.equal(figmaRes.recommendedDesignSystemChain[0], 'figma');
  assert.equal(figmaRes.detectedSources.figmaUrls.length, 1);

  // 1c. Task thuần Tracking (dù có prefix [WEB]) -> NOT_NEEDED
  const trackingRes = detectMockupNeed({
    issueKey: 'G3PTP-9002',
    summary: '[WEB] Lấy dữ liệu thao tác đặt lệnh bằng Snowplow Iglu tracking event',
    description: 'Gắn sự kiện io_encapital_order_submit khi người dùng gửi lệnh.'
  });
  assert.equal(trackingRes.decision, 'NOT_NEEDED');
  assert.equal(trackingRes.requiresMockup, false);

  // 1d. Task thuần Backend/Data -> NOT_NEEDED
  const beRes = detectMockupNeed({
    issueKey: 'G3PTP-9003',
    summary: '[BE] Tối ưu Kafka consumer đồng bộ TimescaleDB cho MDDS v3',
    description: 'Thêm database index và migration schema mới.'
  });
  assert.equal(beRes.decision, 'NOT_NEEDED');
  assert.equal(beRes.targetPlatform, 'BACKEND');

  // 1e. Task copywriting nhẹ -> OPTIONAL_CONFIRM
  const copyRes = detectMockupNeed({
    issueKey: 'G3PTP-9004',
    summary: '[WEB] Đổi text thông báo lỗi khi hết phiên',
    description: 'Cập nhật nội dung thông báo theo quy định mới.'
  });
  assert.equal(copyRes.decision, 'OPTIONAL_CONFIRM');
  assert.equal(copyRes.needsGate1Confirmation, true);

  // 1f. Override thủ công
  const overrideRes = detectMockupNeed({
    issueKey: 'G3PTP-9005',
    summary: '[WEB] Đổi text thông báo lỗi',
    userOverride: 'NOT_NEEDED'
  });
  assert.equal(overrideRes.decision, 'NOT_NEEDED');
  assert.equal(overrideRes.userOverride, 'NOT_NEEDED');
});

// ── 2. DESIGN SYSTEM DISCOVERY (4 TIERS + ALIAS MAPPING) ──────────────────────
test('resolve-design-system: hỗ trợ đầy đủ 4 tầng (Figma -> Live DOM -> Local Codebase -> Fail-Fast) và alias projects.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-resolve-'));
  try {
    // 2a. Tier 1: Figma
    const figmaDs = resolveDesignSystem({
      issueKey: 'DS-1',
      figmaUrl: 'https://www.figma.com/design/Key12345/DNSE-DS?node-id=1-2',
      outputDir: path.join(tmp, 't1')
    });
    assert.equal(figmaDs.resolved, true);
    assert.equal(figmaDs.sourceTier, 'tier-1-figma');
    assert.equal(figmaDs.figmaFileKey, 'Key12345');

    // 2b. Tier 2: Live DOM computed design system
    const t2Dir = path.join(tmp, 't2');
    fs.mkdirSync(t2Dir, { recursive: true });
    fs.writeFileSync(path.join(t2Dir, 'asis-computed-design-system.json'), JSON.stringify({
      url: 'https://dadmin-uat.dnse.com.vn/partners/zalopay/deposit-transactions',
      framework: 'react',
      uiLibrary: 'antd',
      themeMode: 'light',
      tokens: {
        colors: { bodyBg: '#f5f5f5', primaryButtonBg: '#1677ff' },
        paletteHexList: ['#f5f5f5', '#1677ff'],
        typography: { fontFamily: 'Roboto, Arial, sans-serif' },
        borderRadius: { sm: '4px', md: '6px' }
      }
    }), 'utf8');
    const liveDs = resolveDesignSystem({ issueKey: 'DS-2', appKey: 'dadmin', outputDir: t2Dir });
    assert.equal(liveDs.resolved, true);
    assert.equal(liveDs.sourceTier, 'tier-2-live-dom');
    assert.equal(liveDs.uiLibrary, 'antd');
    const css = generateDesignTokensCss(liveDs);
    assert.ok(css.includes('--ds-color-primarybuttonbg: #1677ff'));
    assert.ok(css.includes('--ds-font-family: Roboto'));

    // 2c. Tier 3: Local codebase alias (projects.json dùng 'dnse-trading' và 'mobile' chứa 'arrow-app')
    const fakeWeb = path.join(tmp, 'fake-dnse-trading');
    const fakeMobile = path.join(tmp, 'fake-mobile');
    const fakeArrow = path.join(fakeMobile, 'arrow-app');
    fs.mkdirSync(path.join(fakeWeb, 'libs/ui/src/theme'), { recursive: true });
    fs.mkdirSync(path.join(fakeWeb, 'apps/web/src/pages/Home'), { recursive: true });
    fs.writeFileSync(path.join(fakeWeb, 'libs/ui/package.json'), JSON.stringify({
      dependencies: { '@mui/material': '^5.15.0', '@dnse/design-token': '^2.0.0' }
    }), 'utf8');
    fs.writeFileSync(path.join(fakeWeb, 'libs/ui/src/theme/enColor.ts'), `export const COLOR = { primary: '#1068eb', surface: '#141313' };`, 'utf8');
    fs.writeFileSync(path.join(fakeWeb, 'libs/ui/src/theme/typography.ts'), `const defaultFontFamily = 'Roboto,Arial,sans-serif';`, 'utf8');

    fs.mkdirSync(path.join(fakeArrow, 'lib/theme'), { recursive: true });
    fs.writeFileSync(path.join(fakeArrow, 'pubspec.yaml'), 'name: arrow_app\ndependencies:\n  dnse_design_token:\n', 'utf8');
    fs.writeFileSync(path.join(fakeArrow, 'lib/theme/color_scheme.dart'), 'const surface = Color(0xFF262626);', 'utf8');

    const fakeProjects = { 'dnse-trading': fakeWeb, mobile: fakeMobile };
    assert.equal(resolveProjectPath('web-trading', { projects: fakeProjects, env: {} }), path.resolve(fakeWeb));
    assert.equal(resolveProjectPath('mobile-trading', { projects: fakeProjects, env: {} }), path.resolve(fakeArrow));

    const webDs = resolveDesignSystem({ issueKey: 'DS-3', appKey: 'web-trading', projects: fakeProjects, env: {} });
    assert.equal(webDs.resolved, true);
    assert.equal(webDs.sourceTier, 'tier-3-local-codebase');
    assert.equal(webDs.uiLibrary, '@mui/material');
    assert.equal(webDs.designTokenPackage, '^2.0.0');
    assert.ok(webDs.tokens.paletteHexList.includes('#1068eb'));

    // 2d. Tier 4: Fail-fast khi không có nguồn nào
    const missingDs = resolveDesignSystem({ issueKey: 'DS-4', appKey: 'unknown-app', projects: {}, env: {} });
    assert.equal(missingDs.resolved, false);
    assert.equal(missingDs.needsUserInput, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 3. PRETOOLUSE HOOK: MOCKUP GROUNDING GUARD ────────────────────────────────
test('check-mockup-grounding.sh: chặn tự bịa mockup.html và chặn khi decision=NOT_NEEDED, cho phép khi có design-system.json', () => {
  const hookScript = path.join(REPO_ROOT, '.agents/hooks/core/check-mockup-grounding.sh');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-hook-'));
  const issueSpecDir = path.join(tmp, 'workspace/issues/MOCK-1/spec');
  const mockupTarget = path.join(issueSpecDir, 'diagrams/mockup.html');
  fs.mkdirSync(path.dirname(mockupTarget), { recursive: true });

  try {
    // Case 1: Không có bất kỳ file AS-IS / Design System nào -> DENY (exit 2)
    const denyNoDs = spawnSync('bash', [hookScript, mockupTarget], { encoding: 'utf8' });
    assert.equal(denyNoDs.status, 2);
    assert.match(denyNoDs.stderr, /MOCKUP GROUNDING GUARD/);

    // Case 2: Có mockup-decision.json = NOT_NEEDED -> DENY (exit 2)
    fs.writeFileSync(path.join(issueSpecDir, 'mockup-decision.json'), JSON.stringify({ decision: 'NOT_NEEDED' }), 'utf8');
    const denyNotNeeded = spawnSync('bash', [hookScript, mockupTarget], { encoding: 'utf8' });
    assert.equal(denyNotNeeded.status, 2);
    assert.match(denyNotNeeded.stderr, /NOT_NEEDED/);

    // Case 3: decision = REQUIRED + có design-system.json (resolved: true) -> ALLOW (exit 0)
    fs.writeFileSync(path.join(issueSpecDir, 'mockup-decision.json'), JSON.stringify({ decision: 'REQUIRED' }), 'utf8');
    fs.writeFileSync(path.join(issueSpecDir, 'design-system.json'), JSON.stringify({ resolved: true, sourceTier: 'tier-3-local-codebase' }), 'utf8');
    const allowRes = spawnSync('bash', [hookScript, mockupTarget], { encoding: 'utf8' });
    assert.equal(allowRes.status, 0, allowRes.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 4. AUTO-DETECT UI GATE TRONG VALIDATE-BA-REFINE & CHẶN PASS ẢO ────────────
test('validate-ba-refine & validate-mockup-fidelity: tự kích hoạt UI gate từ mockup-decision.json và chặn mockup tự bịa', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'refine-ui-gate-'));
  const specDir = path.join(tmp, 'workspace/issues/UI-10/spec');
  const diagDir = path.join(specDir, 'diagrams');
  fs.mkdirSync(diagDir, { recursive: true });

  const mockupHtmlPath = path.join(diagDir, 'mockup.html');
  fs.writeFileSync(mockupHtmlPath, `<!DOCTYPE html>
<html><head><style>[data-change="added"]{outline:2px dashed #00d084;}</style></head>
<body>
  <div data-change="added">Lệnh mua bán giá khối lượng tài khoản tìm kiếm trạng thái</div>
  <script>function switchState(s){ if(s==='error'){} else if(s==='locked'){} else {} }</script>
</body></html>`, 'utf8');

  const refinedPath = path.join(specDir, 'refined.md');
  fs.writeFileSync(refinedPath, `## 🧩 User Story
**As a** Nhà đầu tư cá nhân giao dịch chứng khoán  
**I want** lọc lệnh theo trạng thái  
**So that** theo dõi khớp lệnh nhanh hơn

## 💼 Business Context
- **Vấn đề:** Khó lọc lệnh.
- **Mục tiêu:** Lọc dưới 1 giây.
- **Tính cấp thiết:** Cao.
- **Phạm vi:** Web giao dịch.

## ✅ Acceptance Criteria
\`\`\`gherkin
Feature: Lọc lệnh
  Scenario: Happy - Lọc thành công
    Given Đã đăng nhập
    When Chọn trạng thái
    Then Hiển thị danh sách
  Scenario: Validation - Không hợp lệ
    Given Chưa chọn ngày
    When Bấm tìm kiếm
    Then Báo lỗi
  Scenario: Edge - Không có dữ liệu
    Given Không có lệnh
    When Lọc
    Then Hiển thị trống
\`\`\`

## 🎨 UI Design / Mockup
![Mockup](workspace/issues/UI-10/spec/diagrams/mockup-case-1.png)

## ☀️ Success Criteria & Tracking
| Metric | Current | Target |
|---|---|---|
| Time | 5s | 1s |
`, 'utf8');

  fs.writeFileSync(path.join(specDir, 'mockup-decision.json'), JSON.stringify({ decision: 'REQUIRED' }), 'utf8');

  try {
    // 4a. Không truyền --ui, nhưng có mockup-decision.json=REQUIRED và thiếu design-system/asis -> BẮT BUỘC FAIL (chặn pass ảo)
    const badRes = validateRefinedSpec(refinedPath);
    assert.equal(badRes.valid, false);
    assert.ok(badRes.errors.some(e => e.includes('[GATE-UI-01]') && e.includes('Design System')));

    // 4b. validateMockupFidelity trực tiếp trên workspace mockup thiếu grounding -> FAIL
    const fidBad = validateMockupFidelity(mockupHtmlPath);
    assert.equal(fidBad.valid, false);
    assert.ok(fidBad.errors.some(e => e.includes('Thiếu bằng chứng Design System')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 5. HOST BRIDGE: ENHANCED WEB LOCATORS (UNIQUENESS + REGION + STEPS) & LIVE DS
test('host-bridge: /discover-web-locators kiểm chứng strict-mode, <label for>, role=combobox, region, steps & /capture-asis-dom xuất Live DS', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-loc-ds-'));
  const token = ensureBridgeToken(tmp);
  const bridgeServer = createHostBridgeServer({ rootDir: tmp, token });
  const bridgePort = await listenEphemeral(bridgeServer);

  const webApp = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html>
        <head>
          <title>DNSE Admin - Giao dịch Zalopay</title>
          <style>
            body { background: #f5f5f5; color: #262626; font-family: Roboto, Arial, sans-serif; }
            .ant-layout-header { height: 56px; background: #ffffff; }
            .ant-btn-primary { background: #1677ff; color: #ffffff; }
          </style>
        </head>
        <body>
          <div class="ant-layout">
            <header class="ant-layout-header">
              <nav>
                <a href="/partners/zalopay"><span role="img" class="anticon">team</span> Partners</a>
              </nav>
            </header>
            <main class="ant-layout-content">
              <h1>Tra cứu giao dịch</h1>
              <form class="ant-form">
                <label for="investorId">InvestorID :</label>
                <input id="investorId" name="investorId" placeholder="Nhập InvestorID" />
                <div role="combobox" id="status" aria-label="Status">CREATED</div>
                <button type="button" class="ant-btn ant-btn-primary" id="btn-search">Tìm kiếm</button>
                <button type="button" id="btn-open-modal" onclick="document.getElementById('detail-modal').style.display='block'">Xem chi tiết</button>
              </form>
              <table class="ant-table">
                <thead><tr><th>Mã giao dịch</th><th>Trạng thái</th></tr></thead>
                <tbody><tr><td>TX-01</td><td>SUCCESS</td></tr></tbody>
              </table>
              <div id="detail-modal" role="dialog" class="ant-modal-content" style="display:none">
                <button type="button" data-testid="modal-close-btn">Đóng modal</button>
              </div>
              <button type="button" aria-label="Dup Action"></button>
              <button type="button" aria-label="Dup Action"></button>
            </main>
          </div>
        </body>
      </html>`);
  });
  const webPort = await listenEphemeral(webApp);
  const pageUrl = `http://127.0.0.1:${webPort}`;

  try {
    // 5a. /discover-web-locators với steps mở modal + kiểm chứng strict-mode + region grouping
    const locRes = await fetch(`http://127.0.0.1:${bridgePort}/discover-web-locators`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({
        issueKey: 'WEB-202',
        targetPage: 'zalopay',
        urlOverride: pageUrl,
        skipLogin: true,
        headless: true,
        steps: [{ action: 'click', role: 'button', name: 'Xem chi tiết' }]
      })
    });
    assert.equal(locRes.status, 200);
    const data = await locRes.json();
    assert.equal(data.success, true, data.stderr);
    assert.equal(data.stepsExecuted.length, 1);
    assert.equal(data.stepsExecuted[0].ok, true);

    const locators = data.page_locators;
    // Kiểm tra đọc được <label for="investorId"> sạch dấu ":"
    const invLoc = locators.find(l => l.id === 'investorId');
    assert.ok(invLoc, 'Phải trích xuất được input#investorId');
    assert.equal(invLoc.associatedLabel, 'InvestorID');
    assert.equal(invLoc.unique, true);
    assert.equal(invLoc.matchCount, 1);
    assert.equal(invLoc.region, 'form');

    // Kiểm tra đọc được role="combobox"
    const comboLoc = locators.find(l => l.role === 'combobox');
    assert.ok(comboLoc, 'Phải trích xuất được role=combobox');

    // Kiểm tra bỏ text icon "team" khỏi accessible text của link "Partners"
    const navLink = locators.find(l => l.tag === 'a' && l.innerText === 'Partners');
    assert.ok(navLink, 'Phải loại bỏ icon text rác "team" khỏi link "Partners"');
    assert.equal(navLink.region, 'nav');

    // Kiểm tra bắt được nút bên trong modal vừa mở bằng steps
    const modalBtn = locators.find(l => l.testId === 'modal-close-btn');
    assert.ok(modalBtn, 'Phải bắt được phần tử trong modal sau khi chạy steps click');
    assert.equal(modalBtn.region, 'modal');
    assert.equal(modalBtn.unique, true);

    // Kiểm tra phát hiện cảnh báo strict-mode cho 2 nút trùng aria-label="Dup Action"
    assert.ok(data.strictModeWarnings.some(w => w.includes('Dup Action')), 'Phải cảnh báo locator trùng lặp strict-mode');

    // 5b. /capture-asis-dom xuất computed Design System + asis-inventory.{json,md}
    const asisOutDir = path.join(tmp, 'workspace/issues/WEB-202/spec');
    const capRes = await fetch(`http://127.0.0.1:${bridgePort}/capture-asis-dom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-token': token },
      body: JSON.stringify({
        url: pageUrl,
        outputDir: asisOutDir,
        login: false,
        issueKey: 'WEB-202'
      })
    });
    assert.equal(capRes.status, 200);
    const capJson = await capRes.json();
    assert.equal(capJson.success, true, capJson.error);
    assert.ok(fs.existsSync(capJson.computedDesignSystem));
    assert.ok(fs.existsSync(capJson.asisInventoryJson));
    assert.ok(fs.existsSync(capJson.asisInventoryMd));

    const computedDs = JSON.parse(fs.readFileSync(capJson.computedDesignSystem, 'utf8'));
    assert.equal(computedDs.uiLibrary, 'antd');
    assert.equal(computedDs.themeMode, 'light');
    assert.equal(computedDs.tokens.colors.primaryButtonBg, '#1677ff');
    assert.equal(computedDs.layoutMetrics.headerHeight, 56);
  } finally {
    await new Promise((r) => webApp.close(r));
    await new Promise((r) => bridgeServer.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── 6. QA-LINT WEB UI LOCATOR GATE ────────────────────────────────────────────
test('qa-lint: chặn Web UI thiếu locators.json, cấm XPath tuyệt đối và selector combobox[...] sai chuẩn', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-lint-web-'));
  const issueBase = path.join(tmp, 'workspace/issues/QA-99/test');
  const pagesDir = path.join(issueBase, 'steps/pages');
  const fixturesDir = path.join(issueBase, 'fixtures');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(fixturesDir, { recursive: true });

  fs.writeFileSync(path.join(issueBase, 'QA-99.feature'), 'Feature: Web\n  Scenario: Happy\n    Given a\n    When b\n    Then c\n', 'utf8');
  fs.writeFileSync(path.join(issueBase, 'steps/test_web.py'), 'def test_happy():\n    assert True\n', 'utf8');
  fs.writeFileSync(path.join(pagesDir, 'sample_page.py'), `
from playwright.sync_api import Page
class SamplePage:
    def __init__(self, page: Page):
        self.bad_xpath = page.locator("/html/body/div[1]/button")
        self.bad_css = page.locator("combobox[aria-label='Status']")
        self.icon_name = page.get_by_role("menuitem", name="team Partners")
`, 'utf8');

  try {
    // 6a. Thiếu locators.json + XPath tuyệt đối + CSS sai
    const badRes = lintQaIssue('QA-99', { rootDir: tmp });
    assert.equal(badRes.valid, false);
    assert.ok(badRes.errors.some(e => e.includes('thiếu') && e.includes('locators.json')));
    assert.ok(badRes.errors.some(e => e.includes('XPath tuyệt đối')));
    assert.ok(badRes.errors.some(e => e.includes('selector CSS sai chuẩn')));
    assert.ok(badRes.warnings.some(w => w.includes('icon AntD')));

    // 6b. Sửa POM sạch + thêm locators.json hợp lệ -> PASS
    fs.writeFileSync(path.join(fixturesDir, 'locators.json'), JSON.stringify({ issueKey: 'QA-99', locators: {} }), 'utf8');
    fs.writeFileSync(path.join(pagesDir, 'sample_page.py'), `
from playwright.sync_api import Page
class SamplePage:
    def __init__(self, page: Page):
        self.status = page.get_by_role("combobox", name="Status")
        self.search_btn = page.get_by_role("button", name="Tìm kiếm")
`, 'utf8');
    const goodRes = lintQaIssue('QA-99', { rootDir: tmp });
    assert.equal(goodRes.valid, true, goodRes.errors.join('; '));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
