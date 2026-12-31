# Cấu Trúc Thư Mục Scripts (`scripts/`)

Thư mục `scripts/` chứa toàn bộ các công cụ dòng lệnh (CLI), kịch bản tự động hóa, kiểm định chất lượng (validators), kiểm thử (tests) và các engine tích hợp n8n phục vụ hệ sinh thái `agent-skills`.

---

## 📂 Sơ Đồ Cây Thư Mục

```text
scripts/
├── README.md                 # Tài liệu tổng quan cấu trúc & hướng dẫn sử dụng scripts
│
├── tests/                    # Toàn bộ Unit Test Suite (56 file test suites, 458 test cases)
│   ├── antigravity-hooks-test.js    # Kiểm thử hooks tích hợp Antigravity/Gemini
│   ├── archive-issues-test.js       # Kiểm thử lưu trữ archive workspace issue
│   ├── ba-design-mockup-test.js     # Kiểm thử engine dựng mockup giao diện
│   ├── ba-design-tracking-test.js   # Kiểm thử validator Snowplow/Iglu (io_encapital_*) và đồng bộ manifest tracking
│   ├── ba-refine-push-spec-test.js  # Kiểm thử multi-block ADF, Media UUID và đẩy spec lên Jira
│   ├── ba-refine-validation-gate-test.js # Kiểm thử cổng kiểm định refine spec
│   ├── check-silencing-guard-test.js# Kiểm thử Anti-Check-Silencing guard (skip test, tắt linter, xóa assert)
│   ├── clean-issue-workspace-test.js# Kiểm thử dọn dẹp không gian workspace sau khi hoàn tất
│   ├── cleanup-hygiene-test.js      # Kiểm thử dọn dẹp định kỳ cache/trace/memory checkpoints (bảo toàn issues/lessons)
│   ├── code-outline-test.js         # Kiểm thử trích xuất AST code outline (Python/TS/JS/Go)
│   ├── codex-hooks-test.js          # Kiểm thử PreToolUse guard & apply_patch đa file trên Codex
│   ├── catchup-staff-test.js        # Kiểm thử cơ chế catch-up thông báo cho staff
│   ├── codex-setup-test.js          # Kiểm thử setup-codex, agent roles & config/hooks templates
│   ├── db-recon-test.js             # Kiểm thử CLI parser, thay thế tham số & catalog đối chiếu
│   ├── doc-drift-test.js            # Chống trôi lệch số liệu inventory & tham chiếu file đã xóa trong tài liệu
│   ├── discord-support-test.js      # Kiểm thử Discord Support Bot, ticket store & knowledge engine
│   ├── kb-hygiene-test.js           # Kiểm thử vệ sinh Knowledge Base chunks
│   ├── llm-fallback-test.js         # Kiểm thử cơ chế fallback LLM (DeepSeek/Gemini)
│   ├── error-log-writer-test.js     # Kiểm thử bộ ghi lỗi n8n ops
│   ├── export-chatgpt-test.js       # Kiểm thử đóng gói 7 knowledge bundles cho ChatGPT & quét secret
│   ├── host-bridge-test.js          # Kiểm thử Host Runner Bridge (auth, DNS guard, pytest, Playwright, repo-sync, agent-browser)
│   ├── jira-clean-payload-multisource-test.js # Kiểm thử dọn dẹp payload Jira đa nguồn
│   ├── jira-my-tasks-notifier-test.js # Kiểm thử polling task Jira người dùng
│   ├── memory-store-test.js         # Kiểm thử SQLite FTS5 Memory Store & mask secrets/PII
│   ├── mockup-design-system-and-locator-test.js # Kiểm thử Design System & locator cho mockup
│   ├── n8n-autostart-test.js        # Kiểm thử kịch bản quản lý LaunchAgent n8n
│   ├── n8n-client-test.js           # Kiểm thử n8n fast-path client, CA certs & retry logic
│   ├── no-mattermost-test.js        # Kiểm thử ngăn chặn rò rỉ cấu hình Mattermost cũ
│   ├── qa-init-test.js              # Kiểm thử khởi tạo thư mục test, fixtures & scaffolding
│   ├── qa-lint-test.js              # Kiểm thử lint mã test & parity @security/@validation/@pytest.mark.parametrize
│   ├── qa-report-formatter-test.js  # Kiểm thử format báo cáo QA (report-formatter)
│   ├── qa-validate-test.js          # Kiểm thử quy tắc checklist, Input Field Inventory, security 4 nền tảng & BDD syntax
│   ├── repo-sync-test.js            # Kiểm thử remote-mirror sync toàn bộ nhánh local & 2-tier scanning
│   ├── review-diff-validator-test.js# Kiểm thử đối chiếu dòng code review với git diff
│   ├── run-evals-test.js            # Kiểm thử runner đánh giá trigger rank-1
│   ├── scope-containment-test.js    # Kiểm thử giới hạn sửa đổi theo scope
│   ├── security-audit-validator-test.js # Kiểm thử schema 6 pha security audit & chặn secret thô
│   ├── security-hardening-test.js   # Kiểm thử bảo mật hooks, TLS guard & chống injection
│   ├── security-nodes-hardening-test.js # Kiểm thử hardening n8n security nodes
│   ├── setup-claude-test.js         # Kiểm thử tạo symlink & biến môi trường Claude Code
│   ├── skill-lint-test.js           # Kiểm thử lint cấu trúc SKILL.md đa ngôn ngữ
│   ├── slack-client-test.js         # Kiểm thử gửi thông báo kết quả qua Slack
│   ├── squash-push-scope-test.js    # Kiểm thử đồng bộ & xóa phạm vi test case Squash TM
│   ├── sync-n8n-nodes-test.js       # Kiểm thử đồng bộ code node JavaScript vào workflow JSON
│   ├── trace-check-test.js          # Kiểm thử ma trận truy vết BR/AC giữa spec và test
│   ├── validate-artifact-paths-test.js # Kiểm thử ranh giới 5 thư mục canonical workspace
│   ├── validate-code-refs-test.js   # Kiểm thử tính hợp lệ của tham chiếu code symbols
│   ├── validate-commands-test.js    # Kiểm thử tính đồng bộ TOML và Markdown commands
│   ├── validate-reference-links-test.js# Kiểm thử liên kết tương đối nội bộ SKILL.md
│   ├── validate-versions-test.js    # Kiểm thử tính nhất quán phiên bản manifests
│   ├── wave2-reliability-test.js    # Kiểm thử hồi quy Wave 2 (hooks, validators, squash-push, export-plugin, runtime)
│   ├── wave2-remaining-test.js      # Kiểm thử hồi quy các hạng mục Wave 2 còn lại (Discord, n8n secrets, QA assets, package)
│   ├── wave3-architecture-and-runtime-test.js # Kiểm thử hồi quy Wave 3 (SQLite pool, n8n nodes/timeouts, Host Bridge modular, validators, QA Python)
│   ├── wave4-hygiene-and-dx-test.js # Kiểm thử hồi quy Wave 4 (doctor, validate-env, dead code/hooks, db-recon --prod, Docs SSoT)
│   ├── wave5a2-runtime-crash-test.js # Kiểm thử hồi quy Wave 5A-2 (autostart, setup-mac, QA assets, export.py, Jira n8n nodes, n8n-client)
│   └── wave5a2b-business-logic-test.js # Kiểm thử hồi quy Wave 5A-2B (mục 12–17: SQL giờ nghỉ, Story Points, break-even, .env, docs/evals)
│
├── validators/               # Bộ công cụ kiểm định chất lượng & tính toàn vẹn (11 Validation Gates + Domain Validators)
│   ├── validate-skills.js           # Gate 1: Kiểm tra cấu trúc SKILL.md, frontmatter, keywords
│   ├── validate-commands.js         # Gate 2: Kiểm định đồng bộ giữa TOML và Markdown commands
│   ├── validate-scope.js            # Gate 3: Kiểm tra ranh giới sửa đổi source code theo tier
│   ├── validate-versions.js         # Gate 4: Kiểm tra nhất quán phiên bản giữa các manifests
│   ├── validate-reference-links.js  # Gate 5: Kiểm tra liên kết tương đối tham chiếu tài liệu
│   ├── validate-code-refs.js        # Gate 6: Kiểm tra tính tồn tại của code references
│   ├── validate-artifact-paths.js   # Gate 7: Kiểm tra quy chuẩn đường dẫn workspace/issues/{issueKey}/
│   ├── validate-skill-tokens.js     # Gate 10: Kiểm định độ dài & ngân sách token cho 32 SKILL.md
│   ├── validate-env.js              # Gate 11: Kiểm định biến môi trường active trong .env.example (chống biến chết/trùng)
│   ├── validate-ba-refine.js        # Domain Gate: Kiểm định đặc tả ba-refine chuẩn 5 phần
│   ├── validate-review-diff-lines.js# Domain Gate: Xác minh mọi line citation trong code review tồn tại trong git diff
│   ├── validate-security-audit.js   # Domain Gate: Kiểm định JSON Schema 6 pha security audit & chặn rò rỉ secret thô
│   └── check-silencing-guard.js     # Domain Gate: Bắt hành vi skip test, tắt linter, catch rỗng hoặc xóa assertion trong diff
│
├── checkpoint/               # Quản lý trạng thái và snapshot tiến độ công việc
│   └── diff-checkpoint.js           # Đối chiếu thay đổi filesystem workspace với checkpoint snapshot
│
├── db/                       # Bộ công cụ kết nối & đối chiếu dữ liệu TimescaleDB / Metabase
│   └── db-recon.js                  # Engine đối chiếu UAT-only TimescaleDB KRX MDDS (chạy qua Host Bridge/n8n)
│
├── setup/                    # Bộ cài đặt môi trường & liên kết theo từng AI Agent
│   ├── setup-mac.sh                 # Script bootstrap môi trường macOS (Homebrew, Node.js, Colima, Docker, Agents)
│   ├── doctor.js                    # Kiểm tra sức khỏe toàn diện môi trường cá nhân (Node, jq, venv, .env, Bridge, n8n, hooks)
│   ├── setup-agy.js                 # Cài đặt / gỡ bỏ plugins & rules cho Google Antigravity IDE / Gemini CLI (~/.gemini/config/)
│   ├── setup-claude.js              # Cài đặt / gỡ bỏ symlink agent-skills cho Claude Code (~/.claude/)
│   ├── setup-codex.js               # Cài đặt / gỡ bỏ symlink 32 skills cho OpenAI Codex CLI / App (~/.codex/)
│   ├── export-chatgpt.js            # Đóng gói 7 file tri thức vào dist/chatgpt/ cho ChatGPT Projects & Custom GPTs
│   ├── export-plugin.js             # Xuất đóng gói plugin độc lập cho các microservice
│   ├── setup-n8n.js                 # Khởi tạo Colima + CA doanh nghiệp + container n8n & nạp workflows
│   ├── n8n-autostart.js             # Quản lý macOS LaunchAgent (Tự bật Colima/n8n khi login, Watchdog & Catch-up)
│   ├── build-commands.js            # Tạo tự động .claude/commands/*.md từ commands/*.toml của plugins
│   └── build-codex-metadata.js      # Chuẩn hóa frontmatter SKILL.md & sinh agents/openai.yaml cho OpenAI Codex
│
├── sync/                     # Bộ công cụ đồng bộ mã nguồn các microservices trong hệ thống
│   └── repo-sync.js                 # Smart Git pull đa repo, tự động stash/reset & chuyển nhánh
│
├── workspace/                # Quản lý và bảo trì không gian làm việc workspace
│   ├── archive-issues.js            # Dọn dẹp & lưu trữ (archive) các thư mục issue cũ quá 30 ngày
│   └── clean-issue-workspace.js     # Tự động dọn dẹp file nháp/rác sau khi push Jira, giữ bộ thành quả cuối cùng
│
├── n8n/                      # Các script bảo trì hạ tầng & workflow n8n
│   ├── sync-n8n-nodes.js            # Đồng bộ trực tiếp mã nguồn từ scripts/n8n-nodes/ vào JSON
│   ├── import-and-activate.js       # Import, dọn dẹp (--clean) và kích hoạt (active = 1) 17 workflows
│   └── export-workflows.js          # Xuất và phân loại tự động workflows vào 4 thư mục con
│
├── discord-support/          # Discord Support Bot (gateway, KB SQLite FTS5, LLM fallback, scheduler, ticket store)
│
├── evals/                    # Runner đánh giá chất lượng kỹ năng (Routing & Behavioral Evals)
│   └── run-evals.js                 # Runner thực thi Tier 2 (lexical trigger) & Tier 3 (behavioral)
│
├── qa/                       # Tiện ích hỗ trợ QA Automation, kiểm định Gherkin/Test & quét tái sử dụng
│   ├── check-sdk.js                 # Kiểm tra môi trường SDK openapi-tyk/Python trước khi sinh mã test
│   ├── qa-lint.js                   # Lint mã test Pytest/Playwright, Web UI locator gate & parity @security/@validation
│   ├── qa-validate.js               # Kiểm định Gherkin, traceability, 3-tier AC, Input Field Inventory, security 4 nền tảng & --backstage
│   └── reuse-scan.js                # Quét và gợi ý tái sử dụng class/fixture/helper có sẵn (tích hợp AST outline)
│
├── lib/                      # Các thư viện dùng chung cốt lõi (14 Core Libraries)
│   ├── host-bridge.js               # Host Runner Bridge cục bộ (127.0.0.1:5680) cho pytest, Playwright, agent-browser, repo-sync
│   ├── host-bridge/                 # Các handler module hoá (browser-launch, locator-discovery, agent-browser, web-vitals, html-renderer, asis-dom-capture, pytest-runner, runner-handlers)
│   ├── n8n-client.js                # Client giao tiếp n8n Fast-Path & Host Bridge (HTTP Webhooks)
│   ├── n8n-node-env.cjs             # Helper truyền NODE_EXTRA_CA_CERTS & TLS flags cho n8n task-runner
│   ├── jira-adf.cjs                 # Bộ chuyển đổi Markdown -> Multi-block Jira ADF kèm Media UUID sizing
│   ├── memory-store.js              # SQLite FTS5 Memory Store (.checkpoints/memory.db) lưu bài học & kinh nghiệm
│   ├── code-outline.js              # Trích xuất AST/symbol outline (Python, TS/JS, Go) tiết kiệm token
│   ├── redact-secrets.js            # Bộ mask tự động JWT, API Key, Cookie, OTP, CCCD trước khi lưu log/DB
│   ├── db-client.js                 # Client kết nối Metabase API & TimescaleDB
│   ├── recon-engine.js              # Core engine đối chiếu dữ liệu chứng khoán KRX MDDS
│   ├── slack-client.js              # Client gửi báo cáo Block Kit & cảnh báo sang Slack
│   ├── figma-client.js              # Client trích xuất UI specs & design tokens từ Figma
│   └── skill-lint.js                # Bộ parser và ruleset kiểm tra cấu trúc SKILL.md (đa ngôn ngữ)
│
└── n8n-nodes/                # Clean JavaScript source code của các Code Node trong n8n workflows
    ├── README.md                    # Catalog chi tiết 33 code nodes ánh xạ vào 17 workflows
    ├── atlassian/                   # Node scripts tích hợp Jira My Tasks và Action Skills
    ├── ba/                          # Node scripts domain BA / PO (Jira prep, push, Confluence clean)
    ├── qa/                          # Node scripts domain QA (Pytest, Web UI Locator, Squash batch, Fixtures)
    ├── db/                          # Node scripts domain Database (Metabase prepare/normalize)
    ├── sm/                          # Node scripts domain Scrum Master (Daily standup aggregator)
    ├── cr/                          # Node scripts domain Code Review (Diff cleaner & layer classifier)
    ├── security/                    # Node scripts domain Security (Scanner, Audit digest & secrets scanner)
    ├── sync/                        # Node scripts đồng bộ repository tự động qua Host Bridge
    └── ops/                         # Node scripts vận hành (Global Error Handler, Local Workspace Resolver)
```

---

## 🚀 Toàn Bộ 66 Lệnh NPM Được Hỗ Trợ

### 1. Kiểm định Chất lượng & Kiểm thử (Validation & Testing)

| Lệnh | Mô Tả | Script / Công Cụ Thực Thi |
|---|---|---|
| `npm test` | Chạy toàn bộ pipeline: 11 validators + 56 unit test suites (458 tests) + evals | `npm run validate && npm run test:unit && npm run evals` |
| `npm run doctor` | Kiểm tra sức khỏe môi trường 1 lệnh (Node, jq, venv, `.env`/`.env.n8n`, Bridge, n8n, hooks) | `node scripts/setup/doctor.js` |
| `npm run lint` | Alias của `npm run validate` | `npm run validate` |
| `npm run build` | Build thủ công commands & Codex metadata (không còn tự ghi đè trong `pretest`) | `node scripts/setup/build-commands.js && node scripts/setup/build-codex-metadata.js` |
| `npm run validate` | Chạy toàn bộ 11 cổng kiểm định hệ thống | Cả 11 script kiểm định dưới đây |
| `npm run validate:skills` | Gate 1: Kiểm định cấu trúc SKILL.md, frontmatter, trigger keywords | `node scripts/validators/validate-skills.js` |
| `npm run validate:commands` | Gate 2: Kiểm định đồng bộ giữa TOML, Markdown commands và Codex `openai.yaml` (`--check`) | `node scripts/validators/validate-commands.js && node scripts/setup/build-commands.js --check && node scripts/setup/build-codex-metadata.js --check` |
| `npm run validate:scope` | Gate 3: Kiểm tra ranh giới sửa đổi source code theo tier | `node scripts/validators/validate-scope.js` |
| `npm run validate:versions` | Gate 4: Kiểm tra nhất quán phiên bản giữa các manifests | `node scripts/validators/validate-versions.js` |
| `npm run validate:links` | Gate 5: Kiểm tra tính toàn vẹn liên kết tương đối references/ | `node scripts/validators/validate-reference-links.js` |
| `npm run validate:refs` | Gate 6: Kiểm tra tính tồn tại của code references | `node scripts/validators/validate-code-refs.js` |
| `npm run validate:paths` | Gate 7: Kiểm định ranh giới 5 thư mục canonical workspace | `node scripts/validators/validate-artifact-paths.js` |
| `npm run validate:icons` | Gate 8: Kiểm tra thư viện icon gallery của flowchart | `node plugins/ba-po/skills/ba-design-flowchart/assets/build_icons_gallery.mjs --check` |
| `npm run validate:nodes` | Gate 9: Kiểm định đồng bộ 33 code nodes JavaScript với n8n JSON | `node scripts/n8n/sync-n8n-nodes.js --check` |
| `npm run validate:tokens` | Gate 10: Kiểm định ngân sách token cho 32 file SKILL.md | `node scripts/validators/validate-skill-tokens.js` |
| `npm run validate:env` | Gate 11: Kiểm định biến môi trường active trong `.env.example` (tôn trọng biến reserved) | `node scripts/validators/validate-env.js` |
| `npm run test:unit` | Thực thi toàn bộ 56 file unit test suites (458 test cases) | `node --test scripts/tests/*-test.js` |
| `npm run evals` | Đo lường độ nhạy kích hoạt kỹ năng (Rank-1 trigger rate ≥ 90%) | `node scripts/evals/run-evals.js --min-rank1 90` |

### 2. Quản lý Không gian Làm việc & Snapshot (Workspace & Checkpoints)

| Lệnh | Mô Tả | Script / Công Cụ Thực Thi |
|---|---|---|
| `npm run workspace:archive` | Nén và đóng gói thư mục `workspace/` phục vụ lưu trữ | `node scripts/workspace/archive-issues.js` |
| `npm run workspace:clean` | Tự động dọn dẹp file nháp/rác sau khi push Jira, giữ lại bộ thành quả cuối cùng | `node scripts/workspace/clean-issue-workspace.js` |
| `npm run cleanup:hygiene` | Dọn dẹp định kỳ trace/HAR/cache nặng và checkpoint cũ (bảo toàn 100% `workspace/issues/`, `*.state.json`, lessons) | `node scripts/workspace/cleanup-hygiene.js` |
| `npm run checkpoint:diff` | So sánh biến động file `workspace/` so với snapshot gần nhất | `node scripts/checkpoint/diff-checkpoint.js` |

### 3. Cài đặt Môi trường, AI Agents & Hooks (Setup & Export)

| Lệnh | Mô Tả | Script / Công Cụ Thực Thi |
|---|---|---|
| `npm run setup:mac` | Cài đặt trọn bộ môi trường macOS (Homebrew, Colima, n8n, Antigravity, Claude, Codex) | `bash scripts/setup/setup-mac.sh` |
| `npm run setup:agy` | Cài đặt/đồng bộ 6 plugins & rules cho **Google Antigravity IDE / Gemini CLI** (`~/.gemini/config/`) | `node scripts/setup/setup-agy.js` |
| `npm run unlink:agy` | Gỡ bỏ plugins & rules khỏi cấu hình **Google Antigravity IDE / Gemini CLI** | `node scripts/setup/setup-agy.js --unlink` |
| `npm run setup:claude` | Cài đặt symlink agent-skills cho **Claude Code** toàn máy (`~/.claude/`); thêm `--with-rules` để symlink rules | `node scripts/setup/setup-claude.js` |
| `npm run unlink:claude` | Gỡ bỏ cài đặt agent-skills khỏi **Claude Code** | `node scripts/setup/setup-claude.js --unlink` |
| `npm run setup:codex` | Cài đặt 32 skill symlinks, `AGENTS.md`, `AGENT_SKILLS_HOME`, 6 Agent Roles & `hooks.json` cho **OpenAI Codex** (`~/.codex/`) | `node scripts/setup/setup-codex.js` |
| `npm run unlink:codex` | Gỡ bỏ symlinks, agent roles và hooks của repo khỏi **OpenAI Codex** | `node scripts/setup/setup-codex.js --unlink` |
| `npm run chatgpt:export` | Đóng gói 7 file tri thức vào `dist/chatgpt/` cho **ChatGPT Projects / Custom GPTs** | `node scripts/setup/export-chatgpt.js` |
| `npm run plugin:export` | Đóng gói 1 plugin độc lập ra thư mục hoặc tarball cho microservice | `node scripts/setup/export-plugin.js` |
| `npm run setup:hooks` | Kích hoạt Git pre-commit hook bảo vệ nhánh `main` | `cp .agents/hooks/core/check-branch.sh .git/hooks/pre-commit` |
| `npm run build` | Đồng bộ `.claude/commands/*.md` từ `.toml` và `agents/openai.yaml` cho Codex | `node scripts/setup/build-commands.js && node scripts/setup/build-codex-metadata.js` |
| `npm run scan:ui-components` | Quét UI components từ web/mobile trading sang dictionary | `node plugins/ba-po/skills/ba-refine/assets/generate-ui-component-map.js` |

### 4. Dữ liệu Fintech & Đồng bộ Mã Nguồn (Fintech Data & Git Sync)

| Lệnh | Mô Tả | Script / Công Cụ Thực Thi |
|---|---|---|
| `npm run db:recon` | Đối chiếu dữ liệu TimescaleDB UAT mặc định | `node scripts/db/db-recon.js` |
| `npm run sync` | Smart Git sync đa repo microservices trong group | `node scripts/sync/repo-sync.js` |

### 5. Hạ tầng Tự Động Hóa n8n Container & Host Runner Bridge (Colima + Docker Compose)

| Lệnh | Mô Tả | Script / Công Cụ Thực Thi |
|---|---|---|
| `npm run autostart:on` | Cài đặt & kích hoạt LaunchAgent tự động chạy Colima + n8n + Host Bridge khi mở máy | `node scripts/setup/n8n-autostart.js on` |
| `npm run autostart:status` | Kiểm tra trạng thái LaunchAgent, Colima, n8n, Host Bridge và Standup hôm nay | `node scripts/setup/n8n-autostart.js status` |
| `npm run autostart:off` | Gỡ bỏ LaunchAgent và tắt chế độ tự khởi động ngầm | `node scripts/setup/n8n-autostart.js off` |
| `npm run colima:start` | Khởi động máy ảo Colima (`--cpu 2 --memory 2 --disk 20`) | `colima start --cpu 2 --memory 2 --disk 20` |
| `npm run colima:status` | Kiểm tra trạng thái máy ảo Colima | `colima status` |
| `npm run colima:stop` | Dừng máy ảo Colima | `colima stop` |
| `npm run bridge:start` | Khởi động nền **Host Runner Bridge** (`127.0.0.1:5680`) | `node scripts/lib/host-bridge.js --ensure-bg` |
| `npm run bridge:status` | Kiểm tra trạng thái sống & PID của Host Runner Bridge | `node scripts/lib/host-bridge.js --status` |
| `npm run bridge:stop` | Dừng tiến trình nền Host Runner Bridge | `node scripts/lib/host-bridge.js --stop` |
| `npm run n8n` / `npm run n8n:up` | Bật Host Bridge + container `agent-skills-n8n` & nạp + active 17 workflows | `node scripts/lib/host-bridge.js --ensure-bg && docker-compose up -d && node scripts/n8n/import-and-activate.js` |
| `npm run n8n:setup` | Thiết lập tự động Colima + CA doanh nghiệp + Container n8n + LaunchAgent | `node scripts/setup/setup-n8n.js` |
| `npm run n8n:down` | Dừng và gỡ container `agent-skills-n8n` | `docker-compose down` |
| `npm run n8n:logs` | Xem luồng logs thời gian thực của container `agent-skills-n8n` | `docker-compose logs -f n8n` |
| `npm run n8n:activate` | Nạp và kích hoạt (`active = 1`) toàn bộ 17 workflows | `node scripts/n8n/import-and-activate.js` |
| `npm run n8n:clean` | Xoá sạch workflow cũ trong SQLite và nạp lại 17 workflows chuẩn | `node scripts/n8n/import-and-activate.js --clean` |
| `npm run n8n:export` | Xuất và phân loại tự động workflows n8n vào đúng 4 thư mục con | `node scripts/n8n/export-workflows.js` |
| `npm run n8n:sync-nodes` | Đồng bộ 33 file code node JS vào n8n workflow JSON | `node scripts/n8n/sync-n8n-nodes.js` |


### 6. Discord Support Bot & Tiện Ích Khác

| Lệnh | Mô Tả | Script / Công Cụ Thực Thi |
|---|---|---|
| `npm run discord:check` | Kiểm tra cấu hình Discord Support Bot | `node scripts/discord-support/index.js --check` |
| `npm run discord:bot` | Chạy Discord Support Bot | `node scripts/discord-support/index.js` |
| `npm run discord:up` / `down` / `logs` | Bật, tắt hoặc xem log container Discord Support Bot | `docker-compose --profile discord ...` |
| `npm run discord:kb:ingest` / `:confluence` / `:dnse-docs` | Nạp KB từ docs, Confluence hoặc DNSE docs | `node scripts/discord-support/kb-*.js` |
| `npm run discord:kb:scan` / `:inc` / `:synthesize` / `:ask` | Quét, tổng hợp và truy vấn Knowledge Base | `node scripts/discord-support/kb-*.js` / `knowledge-engine.js` |
| `npm run env:split-n8n` | Tách cấu hình `.env.n8n` từ `.env` | `node scripts/setup/split-n8n-env.js` |
