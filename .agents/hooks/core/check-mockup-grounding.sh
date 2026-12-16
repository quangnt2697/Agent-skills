#!/usr/bin/env bash
# ==============================================================================
# Mockup Grounding & Design System Guard (core/check-mockup-grounding.sh)
#
# Chặn Agent tự nghĩ ra giao diện HTML/CSS khi viết `mockup*.html` trong
# `workspace/issues/{issueKey}/(spec/diagrams|tech)/`:
# 1. Nếu `spec/mockup-decision.json` có decision == "NOT_NEEDED" -> chặn (không vẽ mockup thừa).
# 2. Bắt buộc tồn tại ít nhất 1 nguồn Design System / AS-IS thật trong `spec/`:
#    - `spec/design-system.json` (resolved == true), HOẶC
#    - `spec/asis-snapshot.html` (Live DOM), HOẶC
#    - `spec/asis-inventory.json` (filesRead.length > 0 hoặc sourceType == "live-dom").
# ==============================================================================
set -euo pipefail

TARGET_PATH="${1:-}"
if [[ -z "$TARGET_PATH" ]]; then
  exit 0
fi

# Chuẩn hóa backslash -> slash phòng Windows
NORM_PATH="${TARGET_PATH//\\//}"

# Chỉ kiểm tra khi ghi/sửa file mockup HTML trong workspace/issues/<KEY>/(spec/diagrams|tech)/
if ! echo "$NORM_PATH" | grep -qE "workspace/issues/[A-Za-z0-9_-]+/(spec/diagrams|tech)/mockup[^/]*\.html$"; then
  exit 0
fi

# Tách thư mục gốc của issue: .../workspace/issues/<ISSUE_KEY>
ISSUE_DIR="$(echo "$NORM_PATH" | sed -E 's#(workspace/issues/[A-Za-z0-9_-]+)/(spec/diagrams|tech)/mockup[^/]*\.html$#\1#')"
SPEC_DIR="${ISSUE_DIR}/spec"
ISSUE_KEY="$(basename "$ISSUE_DIR")"

# 1. Nếu có mockup-decision.json báo NOT_NEEDED -> chặn tạo mockup thừa
DECISION_FILE="${SPEC_DIR}/mockup-decision.json"
if [[ -f "$DECISION_FILE" ]]; then
  DECISION="$(jq -r '.decision // ""' "$DECISION_FILE" 2>/dev/null || echo "")"
  if [[ "$DECISION" == "NOT_NEEDED" ]]; then
    cat >&2 << EOF
❌ [MOCKUP GUARD] Issue ${ISSUE_KEY} đã được phân loại KHÔNG CẦN MOCKUP (decision="NOT_NEEDED" trong spec/mockup-decision.json).
👉 Ghi "N/A" trong mục ## 🎨 UI Design / Mockup. Nếu user yêu cầu vẫn dựng mockup, chạy trước:
   node plugins/ba-po/skills/ba-design-mockup/assets/detect-mockup-need.js --issue ${ISSUE_KEY} --override REQUIRED
EOF
    exit 2
  fi
fi

# 2. Kiểm tra bằng chứng Design System / AS-IS thật
HAS_GROUNDING=0

DS_FILE="${SPEC_DIR}/design-system.json"
if [[ -f "$DS_FILE" ]]; then
  DS_RESOLVED="$(jq -r '.resolved // false' "$DS_FILE" 2>/dev/null || echo "false")"
  if [[ "$DS_RESOLVED" == "true" ]]; then
    HAS_GROUNDING=1
  fi
fi

SNAPSHOT_FILE="${SPEC_DIR}/asis-snapshot.html"
if [[ -f "$SNAPSHOT_FILE" && -s "$SNAPSHOT_FILE" ]]; then
  HAS_GROUNDING=1
fi

INV_FILE="${SPEC_DIR}/asis-inventory.json"
if [[ -f "$INV_FILE" ]]; then
  FILES_COUNT="$(jq -r '(.filesRead | length) // 0' "$INV_FILE" 2>/dev/null || echo "0")"
  SRC_TYPE="$(jq -r '.sourceType // ""' "$INV_FILE" 2>/dev/null || echo "")"
  if [[ "$FILES_COUNT" -gt 0 || "$SRC_TYPE" == "live-dom" ]]; then
    HAS_GROUNDING=1
  fi
fi

if [[ "$HAS_GROUNDING" -eq 0 ]]; then
  cat >&2 << EOF
❌ [MOCKUP GROUNDING GUARD] CẤM tự bịa giao diện khi chưa trích xuất Design System hoặc AS-IS thật cho ${ISSUE_KEY}!
   Không tìm thấy bằng chứng hợp lệ trong ${SPEC_DIR}/ (design-system.json resolved=true | asis-snapshot.html | asis-inventory.json có filesRead>0).
👉 Bắt buộc chạy trước theo chuỗi ưu tiên (Figma -> Live DOM -> Local Codebase):
   1. Phân loại nhu cầu mockup:
      node plugins/ba-po/skills/ba-design-mockup/assets/detect-mockup-need.js --issue ${ISSUE_KEY}
   2. Trích xuất Design System / AS-IS thật:
      - Có URL Live (Dadmin / Entrade X): node plugins/ba-po/skills/ba-design-mockup/assets/capture-asis-dom.js --url "<URL>" --output "workspace/issues/${ISSUE_KEY}/spec" --login --issue ${ISSUE_KEY}
      - Từ Codebase Prod (dnse-trading / arrow-app): node plugins/ba-po/skills/ba-design-mockup/assets/extract-asis-ui.js --project web-trading --screen <ScreenKey> --output "workspace/issues/${ISSUE_KEY}/spec"
      - Hoặc tìm Design System tự động: node plugins/ba-po/skills/ba-design-mockup/assets/resolve-design-system.js --issue ${ISSUE_KEY}
EOF
  exit 2
fi

exit 0
