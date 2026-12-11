#!/usr/bin/env bash
# ==============================================================================
# Sandbox Browser & Direct Playwright Guard (core/check-browser-sandbox.sh)
# Chặn Agent tự mở Chrome/Chromium/Playwright/agent-browser trực tiếp trong
# shell sandbox (vốn bị macOS Seatbelt chặn khi khóa Full Access).
# Bắt buộc định tuyến qua n8n-client.js -> Host Runner Bridge (127.0.0.1:5680).
# ==============================================================================
set -euo pipefail

CMD="${1:-}"

if [[ -z "$CMD" ]]; then
  if [ ! -t 0 ]; then
    STDIN_DATA="$(cat)"
    CMD="$(echo "$STDIN_DATA" | jq -r '
      .toolCall.args.CommandLine //
      .toolCall.args.command //
      .tool_input.command //
      empty' 2>/dev/null || echo "")"
    if [[ -z "$CMD" ]]; then
      CMD="$STDIN_DATA"
    fi
  fi
fi

if [[ -z "$CMD" ]]; then
  exit 0
fi

# Bỏ qua nếu lệnh đang gọi đúng qua n8n-client.js hoặc host-bridge.js
if echo "$CMD" | grep -qE "scripts/lib/(n8n-client|host-bridge)\.js"; then
  exit 0
fi

# 1. Chặn mở Chrome/Chromium trực tiếp từ shell
if echo "$CMD" | grep -qE "(^|[;&|[:space:]])open[[:space:]]+-a[[:space:]]+['\"]?(Google Chrome|Chromium|Brave Browser)|/Applications/Google Chrome\.app/Contents/MacOS/Google Chrome|(^|[;&|[:space:]/])(google-chrome|chromium-browser)([[:space:]]|$)"; then
  cat >&2 << 'EOF'
❌ [SANDBOX BROWSER GUARD] Cấm mở Chrome/Chromium trực tiếp trong shell sandbox (bị OS chặn khi khóa Full Access).
👉 Dùng một trong các kênh được phép:
   - Tương tác / soi web tự động (Host Bridge): node scripts/lib/n8n-client.js inspectWebPage "<URL>" '{"issueKey":"ADHOC-WEB"}'
   - Hoặc tương tác nhiều bước: node scripts/lib/n8n-client.js runAgentBrowser '{"action":"open","session":"default","url":"<URL>"}'
   - Hoặc mở trình duyệt trực quan trên Antigravity: gọi built-in `browser` subagent.
EOF
  exit 2
fi

# 2. Chặn gọi trực tiếp agent-browser CLI hoặc npx playwright trong shell sandbox
if echo "$CMD" | grep -qE "(^|[;&|[:space:]/])agent-browser([[:space:]]|$)|(^|[;&|[:space:]])(npx|pnpm|yarn)[[:space:]]+playwright([[:space:]]|$)|(^|[;&|[:space:]/])playwright[[:space:]]+(test|open|codegen|screenshot)"; then
  # Ngoại lệ chỉ xem help/version
  if echo "$CMD" | grep -qE "(--help|([[:space:]]|^)-h([[:space:]]|$)|--version)"; then
    exit 0
  fi
  cat >&2 << 'EOF'
❌ [SANDBOX BROWSER GUARD] Cấm chạy trực tiếp `agent-browser` hoặc `playwright` trong shell sandbox (bị OS chặn khi khóa Full Access).
👉 Định tuyến qua Host Runner Bridge (chạy ngoài sandbox):
   - Tương tác web: node scripts/lib/n8n-client.js runAgentBrowser '{"action":"snapshot","session":"{issueKey}"}'
   - Soi locator:   node scripts/lib/n8n-client.js discoverWebUILocators {issueKey} {targetPage}
   - Đo CWV:        node scripts/lib/n8n-client.js measureWebVitals "<URL>" '{"issueKey":"{issueKey}"}'
EOF
  exit 2
fi

# 3. Chặn chạy pytest trực tiếp trên workspace/issues/... (ngay cả khi có redirect > log) vì vượt rào n8n + Host Bridge
if echo "$CMD" | grep -qE "(^|[;&|[:space:]/])pytest([[:space:]]|$)|python3?[[:space:]]+-m[[:space:]]+pytest"; then
  if echo "$CMD" | grep -qE "workspace/issues/"; then
    if ! echo "$CMD" | grep -qE "(--help|([[:space:]]|^)-h([[:space:]]|$)|--collect-only|--version)"; then
      cat >&2 << 'EOF'
❌ [SANDBOX BROWSER GUARD] Cấm chạy `pytest` trực tiếp trên workspace/issues/ trong shell sandbox (sẽ lỗi mở Chrome/Playwright khi khóa Full Access).
👉 Bắt buộc chạy qua n8n -> Host Runner Bridge:
   node scripts/lib/n8n-client.js triggerAsyncTest '{"issueKey":"{issueKey}","testFiles":"workspace/issues/{issueKey}/test/steps/"}'
   (Chỉ được phép chạy trực tiếp `pytest ... --collect-only` để kiểm tra cú pháp.)
EOF
      exit 2
    fi
  fi
fi

exit 0
