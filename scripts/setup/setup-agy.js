#!/usr/bin/env node

/**
 * Script cài đặt / gỡ bỏ agent-skills dành riêng cho Google Antigravity IDE
 * và Gemini CLI (~/.gemini/config/).
 *
 * Cách dùng:
 *   npm run setup:agy                  # Sao chép/đồng bộ vào ~/.gemini/config/ (mặc định cho Antigravity IDE)
 *   npm run setup:agy -- --symlink     # Tạo symlink (dành cho phát triển trên Gemini CLI)
 *   npm run unlink:agy                 # Gỡ bỏ toàn bộ plugins/rules khỏi ~/.gemini/config/
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isUnlink = process.argv.includes('--unlink');
const isSymlink = process.argv.includes('--symlink');
const homeDir = os.homedir();
const targetConfigDir = path.join(homeDir, '.gemini', 'config');
const targetPluginsDir = path.join(targetConfigDir, 'plugins');
const targetReferencesDir = path.join(targetConfigDir, 'references');
const targetScriptsDir = path.join(targetConfigDir, 'scripts');
const targetRulesDir = path.join(targetConfigDir, 'rules');
const targetAgentsMd = path.join(targetConfigDir, 'AGENTS.md');
const projectRoot = path.resolve(__dirname, '..', '..');

export function shouldSyncAgyPath(srcPath) {
  const base = path.basename(srcPath);
  if (base === '__pycache__' || base === '.DS_Store' || base.endsWith('.pyc') || base.endsWith('.pyo')) {
    return false;
  }
  return true;
}
const sourcePluginsDir = path.join(projectRoot, 'plugins');
const sourceReferencesDir = path.join(projectRoot, 'references');
const sourceScriptsDir = path.join(projectRoot, 'scripts');
const sourceRulesDir = path.join(projectRoot, '.agents', 'rules');
const sourceAgentsMd = path.join(projectRoot, 'AGENTS.md');

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return process.argv[1] === __filename;
  }
}

function main() {
console.log('='.repeat(65));
if (isUnlink) {
  console.log('  [ANTIGRAVITY / GEMINI CLI] GỠ BỎ AGENT-SKILLS KHỎI ~/.gemini/config');
} else if (isSymlink) {
  console.log('  [ANTIGRAVITY / GEMINI CLI] THIẾT LẬP SYMLINKS AGENT-SKILLS (DEV)');
} else {
  console.log('  [ANTIGRAVITY / GEMINI CLI] CÀI ĐẶT & ĐỒNG BỘ AGENT-SKILLS');
}
console.log('='.repeat(65));
console.log(`Thư mục config: ${targetConfigDir}`);
console.log(`Thư mục plugins đích: ${targetPluginsDir}`);
console.log(`Nguồn plugin: ${sourcePluginsDir}`);
console.log(`Chế độ: ${isUnlink ? 'Gỡ bỏ' : (isSymlink ? 'Symlink (Dev)' : 'Copy/Sync (An toàn đa project)')}`);
console.log('');

if (!fs.existsSync(targetPluginsDir)) {
  if (isUnlink) {
    console.log('Thư mục plugins chưa tồn tại. Không có gì để gỡ bỏ.');
    process.exit(0);
  }
  console.log(`Tạo thư mục đích: ${targetPluginsDir}`);
  fs.mkdirSync(targetPluginsDir, { recursive: true });
}

// Xóa symlink cũ legacy "agent-skills" (nếu trỏ vào projectRoot)
const legacyLink = path.join(targetPluginsDir, 'agent-skills');
if (fs.existsSync(legacyLink)) {
  try {
    const stat = fs.lstatSync(legacyLink);
    if (stat.isSymbolicLink()) {
      const realTarget = fs.realpathSync(legacyLink);
      if (realTarget === projectRoot) {
        console.log(`🧹 Đang dọn dẹp symlink cũ không còn phù hợp: ${legacyLink}`);
        fs.unlinkSync(legacyLink);
      }
    }
  } catch (e) {
    // ignore
  }
}

if (!fs.existsSync(sourcePluginsDir)) {
  console.error(`❌ Lỗi: Không tìm thấy thư mục plugins tại ${sourcePluginsDir}`);
  process.exit(1);
}

const subPlugins = fs.readdirSync(sourcePluginsDir).filter((file) => {
  const fullPath = path.join(sourcePluginsDir, file);
  return fs.statSync(fullPath).isDirectory() && fs.existsSync(path.join(fullPath, 'plugin.json'));
});

if (subPlugins.length === 0) {
  console.error('❌ Không tìm thấy sub-plugin nào có plugin.json trong plugins/');
  process.exit(1);
}

let successCount = 0;

for (const pluginDirName of subPlugins) {
  const pluginSrc = path.join(sourcePluginsDir, pluginDirName);
  let pluginName = `agent-skills-${pluginDirName}`;

  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginSrc, 'plugin.json'), 'utf8'));
    if (manifest.name) {
      pluginName = manifest.name;
    }
  } catch (err) {
    // dùng fallback pluginName
  }

  const linkDest = path.join(targetPluginsDir, pluginName);

  if (isUnlink) {
    try {
      fs.rmSync(linkDest, { recursive: true, force: true });
      console.log(`  - Đã gỡ bỏ: ${pluginName}`);
      successCount++;
    } catch (err) {
      console.warn(`  ⚠️ Không thể gỡ bỏ ${pluginName}: ${err.message}`);
    }
  } else if (isSymlink) {
    // Chế độ Symlink (Dev)
    try {
      const stat = fs.lstatSync(linkDest, { throwIfNoEntry: false });
      if (stat && stat.isSymbolicLink()) {
        try {
          const currentTarget = fs.readlinkSync(linkDest);
          if (path.resolve(targetPluginsDir, currentTarget) === pluginSrc) {
            console.log(`  ✓ Đã tồn tại chuẩn xác: ${pluginName} -> ${pluginDirName}`);
            successCount++;
            continue;
          }
        } catch (e) {}
      }
      fs.rmSync(linkDest, { recursive: true, force: true });
    } catch (e) {}

    try {
      fs.symlinkSync(pluginSrc, linkDest, 'dir');
      console.log(`  ✅ Đã liên kết symlink: ${pluginName} -> plugins/${pluginDirName}`);
      successCount++;
    } catch (err) {
      console.error(`  ❌ Lỗi khi tạo symlink cho ${pluginName}: ${err.message}`);
    }
  } else {
    // Chế độ Copy/Sync (Default - Bắt buộc cho Antigravity IDE để tránh lỗi vi phạm ranh giới workspace)
    try {
      fs.rmSync(linkDest, { recursive: true, force: true });
    } catch (e) {}

    try {
      fs.cpSync(pluginSrc, linkDest, { recursive: true, dereference: true, force: true, filter: shouldSyncAgyPath });
      console.log(`  ✅ Đã đồng bộ thư mục: ${pluginName}`);
      successCount++;
    } catch (err) {
      console.error(`  ❌ Lỗi khi sao chép ${pluginName}: ${err.message}`);
    }
  }
}

// Đồng bộ các thư mục tài nguyên, script và quy tắc dùng chung
if (!isUnlink) {
  if (fs.existsSync(sourceReferencesDir)) {
    try {
      fs.rmSync(targetReferencesDir, { recursive: true, force: true });
      if (isSymlink) {
        fs.symlinkSync(sourceReferencesDir, targetReferencesDir, 'dir');
        console.log(`  ✅ Đã liên kết symlink tài liệu dùng chung: references/ -> ~/.gemini/config/references`);
      } else {
        fs.cpSync(sourceReferencesDir, targetReferencesDir, { recursive: true, dereference: true, force: true, filter: shouldSyncAgyPath });
        console.log(`  ✅ Đã đồng bộ tài liệu dùng chung: references/ -> ~/.gemini/config/references/`);
      }
    } catch (err) {
      console.warn(`  ⚠️ Cảnh báo khi liên kết/sao chép references/: ${err.message}`);
    }
  }

  // Chỉ đồng bộ các thư mục script cần thiết cho skills (lib/, sync/, qa/)
  // Không copy toàn bộ scripts/ để tránh nhúng test files, n8n-nodes, db scripts vào global config
  const SCRIPTS_SUBDIRS_TO_SYNC = ['lib', 'sync', 'qa'];
  if (fs.existsSync(sourceScriptsDir)) {
    for (const subDir of SCRIPTS_SUBDIRS_TO_SYNC) {
      const srcSub = path.join(sourceScriptsDir, subDir);
      const dstSub = path.join(targetScriptsDir, subDir);
      if (!fs.existsSync(srcSub)) continue;
      try {
        fs.rmSync(dstSub, { recursive: true, force: true });
        if (!fs.existsSync(targetScriptsDir)) fs.mkdirSync(targetScriptsDir, { recursive: true });
        if (isSymlink) {
          fs.symlinkSync(srcSub, dstSub, 'dir');
          console.log(`  ✅ Đã liên kết symlink scripts/${subDir}/ -> ~/.gemini/config/scripts/${subDir}`);
        } else {
          fs.cpSync(srcSub, dstSub, { recursive: true, dereference: true, force: true, filter: shouldSyncAgyPath });
          console.log(`  ✅ Đã đồng bộ scripts/${subDir}/ -> ~/.gemini/config/scripts/${subDir}/`);
        }
      } catch (err) {
        console.warn(`  ⚠️ Cảnh báo khi liên kết/sao chép scripts/${subDir}/: ${err.message}`);
      }
    }
  }

// Nội dung tóm tắt toàn cục gọn (~2.5 KB) để tránh nạp trùng 20 KB AGENTS.md khi mở chính repo agent-skills
function buildLeanGlobalAgentsMd() {
  return `# Luật Toàn Cục — Agent Skills (Global Antigravity / Gemini CLI)

> Bản rút gọn toàn cục (tránh trùng lặp với \`AGENTS.md\` gốc khi làm việc trong repo \`agent-skills\`).
> Chi tiết đầy đủ nằm tại \`~/.gemini/config/rules/\` và \`~/.gemini/config/references/\`.

## 1. Vai Trò & Phạm Vi
- Đảm nhận 6 persona: **BA/PO**, **QA/SDET**, **Scrum Master**, **Code Reviewer**, **Security Auditor**, **Web Performance Auditor**.
- Tuân thủ Permission Tiers (\`rules/autonomy-contract.md\`), Grounding (\`rules/grounding-contract.md\`), và Action-First (\`rules/action-first-adhd.md\`).
- Không copy-paste code diff ra chat cho tác vụ MUTATION; dùng Tool Call trực tiếp.
- Mặc định **Single-Task Hard Stop** sau khi hoàn thành artifact mục tiêu (trừ khi chạy Orchestrator hoặc \`--auto\`).

## 2. Đường Dẫn, Dữ Liệu & Công Cụ Bắt Buộc
- **Workspace Output:** Mọi artifact phải nằm dưới \`workspace/issues/{issueKey}/\`, \`workspace/sprints/{sprintId}/\` hoặc \`workspace/adhoc/{slug}/\` (\`rules/workspace-paths.md\`). Cấm tạo \`reports/\`, \`docs/\`, \`output/\` ở gốc dự án.
- **Dữ liệu chứng khoán:** Đọc từ Metabase UAT / TimescaleDB (\`\${METABASE_UAT_DB_TIMESCALE_ID}\`, ưu tiên v3); cấm bịa mã/giá vi phạm biên độ. Tra cứu nghiệp vụ tại \`~/.gemini/config/references/securities-domain-rules.md\`.
- **QA API/WS & Bảo mật:** Bắt buộc lập \`Input Field Inventory\` (14 loại field — \`input-validation-matrix.md\`), phủ \`@security\` 4 nền tảng API/WS/Web/Mobile (\`security-testing-scenarios.md\`), đọc \`sdk-map.json\` trước khi viết code test mới và kiểm định bằng \`qa-validate.js\` / \`qa-lint.js\`.
- **Web UI / Playwright:** ỦY QUYỀN qua \`scripts/lib/n8n-client.js\` (Host Runner Bridge); cấm tự chạy Chromium trong shell sandbox. (Ngoại lệ: dùng plugin Chrome DevTools cho CWV/a11y/cookie/memory; dùng \`ba-design-flowchart/assets/export.py\` để render diagram HTML tĩnh).
- **n8n-First:** Ưu tiên \`scripts/lib/n8n-client.js\` cho Jira/Confluence/Standup; nếu n8n offline → báo \`npm run n8n\` và DỪNG.
- **Git & Confidence:** Không commit trực tiếp vào \`main\`/\`master\` (\`rules/git-workflow.md\`); luôn kèm \`## 📊 Confidence Assessment\` (\`rules/confidence-level.md\`).
- **Data Tracking & Analytics:** Task metric/KR, phân tích dữ liệu, dashboard, A/B test tuân thủ \`rules/data-tracking-guidelines.md\`; mở on-demand \`references/data-analytics-guidelines.md\` (tách rõ Client Event Tracking Snowplow/Iglu với Data Analytics).
`;
}

// Đồng bộ AGENTS.md sang ~/.gemini/config/AGENTS.md (bản rút gọn toàn cục để tránh duplicate token bloat)
  if (fs.existsSync(sourceAgentsMd)) {
    try {
      fs.rmSync(targetAgentsMd, { recursive: true, force: true });
      fs.writeFileSync(targetAgentsMd, buildLeanGlobalAgentsMd(), 'utf8');
      console.log('  ✅ Đã ghi luật toàn cục rút gọn: ~/.gemini/config/AGENTS.md (tránh nạp trùng 20 KB)');
    } catch (err) {
      console.warn(`  ⚠️ Cảnh báo khi ghi ~/.gemini/config/AGENTS.md: ${err.message}`);
    }
  }

  // Đồng bộ thư mục rules/ sang ~/.gemini/config/rules/ (Chứa action-first-adhd.md)
  if (fs.existsSync(sourceRulesDir)) {
    try {
      fs.rmSync(targetRulesDir, { recursive: true, force: true });
      if (isSymlink) {
        fs.symlinkSync(sourceRulesDir, targetRulesDir, 'dir');
        console.log(`  ✅ Đã liên kết symlink thư mục rules: rules/ -> ~/.gemini/config/rules`);
      } else {
        fs.cpSync(sourceRulesDir, targetRulesDir, { recursive: true, dereference: true, force: true, filter: shouldSyncAgyPath });
        console.log(`  ✅ Đã đồng bộ thư mục rules toàn cục: rules/ -> ~/.gemini/config/rules/`);
      }
    } catch (err) {
      console.warn(`  ⚠️ Cảnh báo khi liên kết/sao chép rules/: ${err.message}`);
    }
  }
} else {
  try { fs.rmSync(targetReferencesDir, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(targetScriptsDir, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(targetAgentsMd, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(targetRulesDir, { recursive: true, force: true }); } catch (e) {}
}

console.log('');
if (isUnlink) {
  console.log(`Hoàn tất gỡ bỏ ${successCount}/${subPlugins.length} plugins.`);
} else {
  console.log(`🎉 [Antigravity / Gemini CLI] Hoàn tất thiết lập ${successCount}/${subPlugins.length} plugins!`);
  console.log('');
  console.log('📌 Giờ đây khi mở bất kỳ project nào trong Google Antigravity IDE hoặc Gemini CLI,');
  console.log('   tất cả 32 skills và 6 agents sẽ được nhận diện và thực thi an toàn (không bị chặn ranh giới file).');
}
console.log('='.repeat(65));
}

if (isMain()) {
  main();
}
