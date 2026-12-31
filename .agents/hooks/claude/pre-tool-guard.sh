#!/usr/bin/env bash
# ==============================================================================
# Claude Code PreToolUse Adapter: Workspace Path Guard + Secrets Guard
# ==============================================================================
set -euo pipefail

PROJECT_ROOT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}"
if ! command -v jq >/dev/null 2>&1; then
  echo "Thiếu jq để parse hook payload — cài đặt jq (brew install jq)." >&2
  exit 2
fi
INPUT="$(cat)"
FILE_PATH="$(echo "$INPUT" | jq -r '.tool_input.file_path // .tool_input.path // empty' 2>/dev/null || echo "")"
CONTENT="$(echo "$INPUT" | jq -r '
  .tool_input.content //
  .tool_input.new_string //
  (if (.tool_input.edits | type) == "array" then (.tool_input.edits | map(.new_string // .content // empty) | join("\n")) else empty end) //
  empty' 2>/dev/null || echo "")"

if [[ -n "$FILE_PATH" ]]; then
  bash "$PROJECT_ROOT/.agents/hooks/core/check-workspace-path.sh" "$FILE_PATH"
  bash "$PROJECT_ROOT/.agents/hooks/core/check-mockup-grounding.sh" "$FILE_PATH"
fi

if [[ -n "$CONTENT" ]]; then
  bash "$PROJECT_ROOT/.agents/hooks/core/check-secrets.sh" "$FILE_PATH" "$CONTENT"
fi

exit 0
