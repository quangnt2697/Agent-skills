#!/usr/bin/env bash
# ==============================================================================
# SessionEnd / Stop Hook: Tự động lưu checkpoint phiên làm việc khi kết thúc
# Dùng chung cho cả Claude Code và Antigravity
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
CHECKPOINT_DIR="$PROJECT_ROOT/.checkpoints"
mkdir -p "$CHECKPOINT_DIR"

CURRENT_BRANCH="$(git -C "$PROJECT_ROOT" symbolic-ref --short HEAD 2>/dev/null || echo "HEAD")"
TIMESTAMP="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

# Lấy danh sách file thay đổi trong workspace/
# Vì workspace/ nằm trong .gitignore, kết hợp quét file thực tế và git status
CHANGED_FILES="$(git -C "$PROJECT_ROOT" status --porcelain workspace/ 2>/dev/null || true)"

# Quét snapshot file thực tế trong workspace/
WORKSPACE_SNAPSHOT="$(PROJECT_ROOT="$PROJECT_ROOT" node -e '
const fs = require("fs");
const path = require("path");
const root = process.env.PROJECT_ROOT;
const ws = path.join(root, "workspace");
const SKIP_DIRS = new Set(["node_modules", "venv", "__pycache__", "archive", "dist", "build", "refs", "images"]);
const files = [];
if (fs.existsSync(ws)) {
  function walk(d, depth = 0) {
    if (depth > 4) return;
    try {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, depth + 1);
        else if (e.isFile()) {
          const stat = fs.statSync(p);
          files.push({ path: path.relative(root, p), mtime: stat.mtimeMs, size: stat.size });
        }
      }
    } catch (_) {}
  }
  walk(ws, 0);
}
console.log(JSON.stringify(files));
' 2>/dev/null || echo "[]")"

if ! command -v jq >/dev/null 2>&1; then
  echo "[agent-skills hooks] ⚠️ Thiếu jq — bỏ qua auto-save để tránh ghi file rỗng (cài: brew install jq)." >&2
  exit 0
fi

FILE_COUNT="$(echo "$WORKSPACE_SNAPSHOT" | jq 'length' 2>/dev/null || echo "0")"

if [[ -n "$CHANGED_FILES" || "$FILE_COUNT" -gt 0 ]]; then
  # Chống spam auto-save.json và memory.db khi trạng thái workspace không đổi giữa các lượt Stop
  if command -v shasum >/dev/null 2>&1; then
    SNAPSHOT_HASH="$(printf '%s\n%s\n%s' "$CURRENT_BRANCH" "$CHANGED_FILES" "$WORKSPACE_SNAPSHOT" | shasum -a 256 2>/dev/null | awk '{print $1}')"
  elif command -v sha256sum >/dev/null 2>&1; then
    SNAPSHOT_HASH="$(printf '%s\n%s\n%s' "$CURRENT_BRANCH" "$CHANGED_FILES" "$WORKSPACE_SNAPSHOT" | sha256sum 2>/dev/null | awk '{print $1}')"
  else
    SNAPSHOT_HASH=""
  fi
  HASH_FILE="$CHECKPOINT_DIR/.last-snapshot-hash"
  PREV_HASH=""
  if [[ -f "$HASH_FILE" ]]; then
    PREV_HASH="$(cat "$HASH_FILE" 2>/dev/null || true)"
  fi

  if [[ -n "$SNAPSHOT_HASH" && "$SNAPSHOT_HASH" == "$PREV_HASH" && -f "$CHECKPOINT_DIR/auto-save.json" ]]; then
    exit 0
  fi

  # Tạo file auto-save.json an toàn qua jq (chống injection ký tự đặc biệt trong tên branch/file)
  jq -n \
    --arg timestamp "$TIMESTAMP" \
    --arg branch "$CURRENT_BRANCH" \
    --arg changed "$CHANGED_FILES" \
    --argjson snapshot "$WORKSPACE_SNAPSHOT" \
    '{
      timestamp: $timestamp,
      branch: $branch,
      auto_saved: true,
      summary: "Phiên làm việc tự động lưu khi kết thúc session",
      git_status: ($changed | split("\n") | map(select(length > 0))),
      changed_workspace_files: ($snapshot | map(.path)),
      workspace_files_snapshot: $snapshot
    }' > "$CHECKPOINT_DIR/auto-save.json"
  if [[ -n "$SNAPSHOT_HASH" ]]; then
    printf '%s' "$SNAPSHOT_HASH" > "$HASH_FILE"
  fi
  echo "[agent-skills hooks] Đã tự động lưu snapshot phiên vào $CHECKPOINT_DIR/auto-save.json ($FILE_COUNT files)" >&2

  # Ghi observation gọn vào SQLite FTS5 memory store (non-blocking, không bao giờ làm lỗi hook)
  if [[ -f "$PROJECT_ROOT/scripts/lib/memory-store.js" ]] && command -v node >/dev/null 2>&1; then
    node "$PROJECT_ROOT/scripts/lib/memory-store.js" add \
      --type checkpoint \
      --branch "$CURRENT_BRANCH" \
      --title "Auto-checkpoint nhánh $CURRENT_BRANCH ($FILE_COUNT workspace files)" \
      --summary "Tự động lưu lúc $TIMESTAMP với $FILE_COUNT file workspace" \
      >/dev/null 2>&1 || true
  fi
fi

exit 0
