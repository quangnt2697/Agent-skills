#!/usr/bin/env node

/**
 * AS-IS UI Extractor (`extract-asis-ui.js`)
 *
 * Tự động bóc tách đệ quy thông tin màn hình gốc trực tiếp từ `origin/main` hoặc `origin/master`
 * của `dnse-trading` (React/MUI .tsx), `arrow-app` (Flutter .dart) hoặc bất kỳ repo FE nào trong `config/projects.json`.
 *
 * Nâng cấp:
 * - Tự nạp `.env` và giải quyết alias `config/projects.json` (`web-trading` <-> `dnse-trading`, `mobile-trading` <-> `mobile/arrow-app`)
 * - Tự động dò màn hình động trên toàn bộ `apps/web/src/pages/*`, `apps/web/src/components/*`, `lib/pages/*`, `lib/screens/*`
 * - Trích xuất labels, buttons, JSX/Widget components, i18n keys, conditional locks và Design System tokens (`design-system.json` + `design-tokens.css`)
 * - FAIL-FAST (`exit 1`) nếu không tìm thấy codebase hoặc không đọc được file nguồn nào (cấm sinh inventory ảo)
 *
 * Usage:
 *   node extract-asis-ui.js --project <web-trading|dnse-trading|mobile-trading|arrow-app|...> --screen <ScreenKey> [--source-path <relDir>] --output <dir>
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  detectProductionGitRef,
  generateDesignTokensCss,
  resolveDesignSystem,
  resolveProjectPath
} from './resolve-design-system.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const uiMapPath = path.resolve(__dirname, '../references/ui-component-map.json');
let uiMap = {};
if (fs.existsSync(uiMapPath)) {
  try {
    uiMap = JSON.parse(fs.readFileSync(uiMapPath, 'utf8'));
  } catch (_) {}
}

const args = process.argv.slice(2);
let projectKey = 'web-trading';
let screenKey = 'OrderForm';
let customSourcePath = '';
let outputDir = process.cwd();
const allowDictionaryFallback = args.includes('--allow-dictionary-fallback');

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--project' && args[i + 1]) projectKey = args[++i];
  if (args[i] === '--screen' && args[i + 1]) screenKey = args[++i];
  if (args[i] === '--source-path' && args[i + 1]) customSourcePath = args[++i];
  if (args[i] === '--output' && args[i + 1]) outputDir = path.resolve(args[++i]);
}

const projectRoot = resolveProjectPath(projectKey);

console.log(`🔍 Bắt đầu bóc tách AS-IS UI từ codebase: ${projectKey} -> Màn hình: ${screenKey}`);
console.log(`📁 Project Root: ${projectRoot || '(KHÔNG TÌM THẤY)'}`);

if (!projectRoot && !allowDictionaryFallback) {
  console.error(`❌ [FAIL-FAST] Không tìm thấy đường dẫn codebase cho project "${projectKey}" trong config/projects.json hoặc .env (WEB_TRADING_ROOT / MOBILE_TRADING_ROOT).`);
  console.error(`👉 Hãy cấu hình repo trong config/projects.json hoặc dùng capture-asis-dom.js nếu có URL Live.`);
  process.exit(1);
}

const isMobileProject = /mobile|arrow/i.test(projectKey) || (projectRoot && fs.existsSync(path.join(projectRoot, 'pubspec.yaml')));

// Lấy thông tin màn hình từ ui-component-map.json (nếu có)
const screenInfo = isMobileProject
  ? (uiMap.mobile_trading?.screens?.[screenKey] || {})
  : (uiMap.web_trading?.screens?.[screenKey] || {});

const primaryActions = screenInfo.primary_actions || [];
const keyFields = screenInfo.key_fields || [];

function runGit(gitArgs) {
  return execFileSync('git', ['-C', projectRoot, ...gitArgs], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
}

const { ref: masterRef, commitHash } = projectRoot
  ? detectProductionGitRef(projectRoot)
  : { ref: 'NONE', commitHash: 'UNKNOWN' };

console.log(`📌 Source Reference: ${masterRef || 'working-tree'} | Commit: ${commitHash.substring(0, 8)}`);

// Xác định danh sách source paths: ưu tiên --source-path -> ui-component-map -> auto-discover theo tên screen
let sourceDirsOrFiles = customSourcePath
  ? customSourcePath.split(',').map(s => s.trim()).filter(Boolean)
  : [...(screenInfo.source_files || [])];

if (sourceDirsOrFiles.length === 0 && projectRoot) {
  const dynamicRoots = isMobileProject
    ? ['lib/pages', 'lib/screens', 'lib/widgets']
    : ['apps/web/src/pages', 'apps/web/src/components', 'src/pages', 'src/views', 'src/components'];

  const lowerScreen = screenKey.toLowerCase();
  for (const baseDir of dynamicRoots) {
    try {
      const listOut = masterRef
        ? runGit(['ls-tree', '--name-only', masterRef, `${baseDir}/`])
        : fs.readdirSync(path.join(projectRoot, baseDir)).map(n => path.join(baseDir, n)).join('\n');
      const entries = listOut.split('\n').map(s => s.trim()).filter(Boolean);
      for (const entry of entries) {
        const baseName = path.basename(entry).replace(/\.(tsx?|jsx?|dart|vue)$/i, '').toLowerCase();
        if (baseName === lowerScreen || baseName.includes(lowerScreen) || lowerScreen.includes(baseName)) {
          sourceDirsOrFiles.push(entry);
        }
      }
    } catch (_) {}
  }
}

const extractedLabels = new Set();
const extractedButtons = new Set();
const detectedComponents = new Set();
const conditionalLocks = [];
const filesRead = [];

const VI_CHAR_REGEX = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
const TRADING_TERMS_REGEX = /lệnh|giá|khối lượng|mua|bán|hủy|sửa|tiểu khoản|tài khoản|ký quỹ|margin|sức mua|hạn mức|phí|thuế|lãi suất|phiên|khớp|xác nhận|từ chối|tìm kiếm|trạng thái|giao dịch/i;
const UI_COMPONENT_REGEX = /<([A-Z][A-Za-z0-9_]{1,35})\b/g;
const DART_WIDGET_REGEX = /\b([A-Z][A-Za-z0-9_]*(?:Button|Field|Input|Modal|Dialog|Sheet|Tab|Table|Card|Banner|Alert|Badge|Chip|Switch|Checkbox|Dropdown|Picker|AppBar|Scaffold|Drawer))\s*\(/g;

function readSourceContent(relPath) {
  if (masterRef) {
    try {
      return runGit(['show', `${masterRef}:${relPath}`]);
    } catch (_) {}
  }
  const abs = path.join(projectRoot, relPath);
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    return fs.readFileSync(abs, 'utf8');
  }
  return '';
}

// 1. Quét đệ quy file nguồn trong sourceDirsOrFiles (nâng trần lên 30 file/screen)
if (projectRoot) {
  for (const targetPath of sourceDirsOrFiles) {
    let matchedFiles = [];
    try {
      if (masterRef) {
        const treeOut = runGit(['ls-tree', '-r', '--name-only', masterRef, targetPath]);
        if (treeOut) {
          matchedFiles = treeOut.split('\n').map(s => s.trim()).filter(f => /\.(tsx?|jsx?|dart|vue)$/i.test(f) && !/\.test\.|\.spec\.|\.stories\./i.test(f));
        }
      }
    } catch (_) {}

    if (matchedFiles.length === 0) {
      const candidates = [
        targetPath, `${targetPath}.tsx`, `${targetPath}/index.tsx`,
        `${targetPath}.dart`, `${targetPath}/index.dart`, `${targetPath}.vue`
      ];
      for (const c of candidates) {
        if (readSourceContent(c)) {
          matchedFiles.push(c);
          break;
        }
      }
    }

    for (const filePath of matchedFiles.slice(0, 30)) {
      const fileContent = readSourceContent(filePath);
      if (!fileContent) continue;
      filesRead.push({ file: filePath, lines: fileContent.split('\n').length });

      // 1.1 Trích xuất nhãn tiếng Việt & thuật ngữ nghiệp vụ
      const stringMatches = fileContent.match(/["'`]([^"'`\n]{2,60})["'`]/g) || [];
      stringMatches.forEach(m => {
        const clean = m.slice(1, -1).trim();
        if (
          clean &&
          !clean.includes('http') &&
          !clean.includes('/') &&
          !clean.includes('{') &&
          !clean.includes(';') &&
          !clean.includes('px') &&
          !clean.includes('rem') &&
          !/^[A-Z0-9_-]+$/.test(clean) &&
          !/^[0-9\s%.,+-]+$/.test(clean) &&
          (VI_CHAR_REGEX.test(clean) || TRADING_TERMS_REGEX.test(clean))
        ) {
          extractedLabels.add(clean);
        }
      });

      // 1.2 Trích xuất button / nút bấm
      const btnMatches = fileContent.match(/<Button[^>]*>([^<]+)<\/Button>/gi) ||
                         fileContent.match(/Text\(['"]([A-ZÀ-Ỹ][^'"]+)['"]\)/g) || [];
      btnMatches.forEach(bm => {
        const cleanBtn = bm.replace(/<[^>]+>/g, '').replace(/Text\(['"]/, '').replace(/['"]\)/, '').trim();
        if (cleanBtn && cleanBtn.length >= 2 && cleanBtn.length <= 35 && (VI_CHAR_REGEX.test(cleanBtn) || TRADING_TERMS_REGEX.test(cleanBtn))) {
          extractedButtons.add(cleanBtn);
        }
      });

      // 1.3 Trích xuất Component/Widget thật trong cây JSX/Dart
      let cm;
      while ((cm = UI_COMPONENT_REGEX.exec(fileContent)) !== null) {
        detectedComponents.add(cm[1]);
      }
      while ((cm = DART_WIDGET_REGEX.exec(fileContent)) !== null) {
        detectedComponents.add(cm[1]);
      }

      // 1.4 Trích xuất điều kiện khóa nút/input
      const disabledMatches = fileContent.match(/disabled=\{([^}]+)\}/g) || fileContent.match(/disabled:\s*([^,\n]+)/g) || [];
      disabledMatches.slice(0, 5).forEach(dm => {
        const cond = dm.replace(/disabled=\{?/, '').replace(/\}?$/, '').trim();
        if (cond && !conditionalLocks.some(item => item.condition === cond)) {
          conditionalLocks.push({ file: filePath, condition: cond });
        }
      });
    }
  }

  // 1.5 Bổ sung nhãn tiếng Việt từ i18n (nếu repo có apps/web/src/i18n)
  try {
    const i18nTree = masterRef ? runGit(['ls-tree', '-r', '--name-only', masterRef, 'apps/web/src/i18n']) : '';
    const viFiles = i18nTree.split('\n').map(s => s.trim()).filter(f => /vi\.(json|ts)$/i.test(f));
    const lowerScreen = screenKey.toLowerCase();
    for (const vf of viFiles.slice(0, 5)) {
      const raw = readSourceContent(vf);
      if (!raw) continue;
      if (vf.toLowerCase().includes(lowerScreen) || extractedLabels.size < 10) {
        const matches = raw.match(/:\s*["']([^"'\n]{3,50})["']/g) || [];
        matches.slice(0, 30).forEach(m => {
          const clean = m.replace(/^:\s*["']/, '').replace(/["']$/, '').trim();
          if (VI_CHAR_REGEX.test(clean)) extractedLabels.add(clean);
        });
      }
    }
  } catch (_) {}
}

if (filesRead.length === 0 && !allowDictionaryFallback) {
  console.error(`❌ [FAIL-FAST] Không đọc được bất kỳ source file nào cho screen "${screenKey}" trong "${projectRoot}" (branch: ${masterRef}).`);
  console.error(`👉 Hãy kiểm tra tên màn hình trong repo hoặc truyền --source-path "<đường_dẫn_thư_mục_trong_repo>".`);
  process.exit(1);
}

// 2. Giải quyết Design System thật và xuất song song design-system.json + design-tokens.css
const designSystem = projectRoot
  ? resolveDesignSystem({ projectKey, appKey: projectKey, outputDir })
  : { resolved: false, tokens: { colors: {}, typography: { fontFamily: 'Roboto, -apple-system, sans-serif' } } };

const tokens = {
  colors: designSystem?.tokens?.colors || {},
  fontFamily: designSystem?.tokens?.typography?.fontFamily || 'Roboto, -apple-system, sans-serif',
  uiLibrary: designSystem?.uiLibrary || 'unknown',
  designTokenPackage: designSystem?.designTokenPackage || null
};

keyFields.forEach(f => extractedLabels.add(f));
primaryActions.forEach(a => extractedButtons.add(a));

const finalLabels = Array.from(extractedLabels).slice(0, 50);
const finalButtons = Array.from(extractedButtons).slice(0, 20);
const finalComponents = Array.from(detectedComponents).slice(0, 40);

const inventoryData = {
  projectKey,
  projectRoot,
  screenKey,
  vietnameseName: screenInfo.vietnamese_name || screenKey,
  layout: screenInfo.layout || (isMobileProject ? 'MobileScaffold' : 'TwoColumnTrading'),
  sourceBranch: masterRef || 'working-tree',
  commitHash,
  extractedAt: new Date().toISOString(),
  filesRead,
  detectedComponents: finalComponents,
  labels: finalLabels,
  buttons: finalButtons,
  primaryActions,
  keyFields,
  conditionalLocks,
  tokens
};

fs.mkdirSync(outputDir, { recursive: true });

const jsonPath = path.join(outputDir, 'asis-inventory.json');
fs.writeFileSync(jsonPath, JSON.stringify(inventoryData, null, 2), 'utf8');

if (designSystem && designSystem.resolved) {
  fs.writeFileSync(path.join(outputDir, 'design-system.json'), JSON.stringify(designSystem, null, 2), 'utf8');
  fs.writeFileSync(path.join(outputDir, 'design-tokens.css'), generateDesignTokensCss(designSystem), 'utf8');
}

const mdContent = `# AS-IS UI Inventory — ${screenKey} (${screenInfo.vietnamese_name || screenKey})

> 🛡️ Bóc tách tự động đệ quy từ \`${inventoryData.sourceBranch}\` @ \`${commitHash.substring(0, 8)}\` (${projectRoot || 'dictionary'}).
> Design System: \`${tokens.uiLibrary}\` · Font: \`${tokens.fontFamily}\` · Tokens: ${Object.keys(tokens.colors).length} màu.

## Metadata Màn hình Gốc
- **Dự án:** \`${projectKey}\`
- **Màn hình:** \`${screenKey}\` (${screenInfo.vietnamese_name || ''})
- **Bố cục khung (Layout Pattern):** ${inventoryData.layout}
- **Commit hash nguồn:** \`${commitHash}\`

## Danh Sách Source Files Đã Quét (${filesRead.length} files)
| File trên ${inventoryData.sourceBranch} | Số dòng code |
|---|---|
${filesRead.map(f => `| \`${f.file}\` | ${f.lines} |`).join('\n') || '| (Sử dụng từ điển Component Map chuẩn) | - |'}

## Components / Widgets Thực Tế Trên Codebase (${finalComponents.length})
${finalComponents.length > 0 ? finalComponents.map(c => `\`${c}\``).join(' · ') : '(Không phát hiện component JSX/Widget)'}

## AS-IS DOM Elements (Nhãn & Trường Dữ Liệu Thực Tế)
| Loại | Tên nhãn tiếng Việt thực tế trên Prod |
|---|---|
${finalLabels.map(lbl => `| Trường thông tin | **${lbl}** |`).join('\n')}
${finalButtons.map(btn => `| Thao tác / Nút | **${btn}** |`).join('\n')}

## Trạng Thái Khóa / Vô Hiệu Hóa Thực Tế (Conditional Locks — Cơ sở cho Case 3: Locked)
| File nguồn | Điều kiện khóa (\`disabled\`) |
|---|---|
${conditionalLocks.map(c => `| \`${c.file}\` | \`${c.condition}\` |`).join('\n') || '| (Không phát hiện biểu thức disabled tĩnh) | - |'}

## Ranh Giới Chống Bịa Đặt Giao Diện (Zero Hallucination Rules)
1. BẮT BUỘC kế thừa biến CSS từ \`spec/design-tokens.css\` / \`spec/design-system.json\` và chỉ sử dụng các nhãn/component thật từ màn hình gốc.
2. Mọi điểm thay đổi hoặc thêm mới BẮT BUỘC gắn thuộc tính \`data-change="added"\` hoặc \`data-change="modified"\` (TUYỆT ĐỐI KHÔNG gắn huy hiệu \`① ② ③\` hay bảng \`UI Delta Mapping\`).
3. Script \`validate-mockup-fidelity.js\` sẽ kiểm định đối chiếu trực tiếp file này và \`design-system.json\` với \`mockup.html\`.
`;

const mdPath = path.join(outputDir, 'asis-inventory.md');
fs.writeFileSync(mdPath, mdContent, 'utf8');

console.log(`✅ Đã xuất bản AS-IS Inventory & Design System:`);
console.log(`   - Inventory JSON: ${jsonPath}`);
console.log(`   - Inventory MD:   ${mdPath}`);
if (designSystem?.resolved) {
  console.log(`   - Design System:  ${path.join(outputDir, 'design-system.json')}`);
  console.log(`   - CSS Tokens:     ${path.join(outputDir, 'design-tokens.css')}`);
}
console.log(`   - Đã quét ${filesRead.length} files, ${finalComponents.length} components, ${finalLabels.length} nhãn & ${finalButtons.length} nút bấm.`);
