#!/usr/bin/env bash
# ==============================================================================
# Claude Code PreToolUse Adapter: Chặn pytest xả log vào chat
# ==============================================================================
set -euo pipefail
PROJECT_ROOT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}"

if ! command -v jq >/dev/null 2>&1; then
  echo "Thiếu jq để parse hook payload — cài đặt jq (brew install jq)." >&2
  exit 2
fi

INPUT="$(cat)"
CMD="$(echo "$INPUT" | jq -r '.tool_input.command // empty' 2>/dev/null || echo "")"

if [[ -n "$CMD" ]]; then
  bash "${PROJECT_ROOT}/.agents/hooks/core/check-qa-log.sh" "$CMD"
fi

exit 0
