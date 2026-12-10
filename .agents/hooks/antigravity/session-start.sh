#!/bin/bash
# agent-skills session start hook — Antigravity edition
# Injects checkpoint banner + compact routing summary only once per session.
#
# Antigravity PreInvocation contract:
#   Input (stdin):  {"invocationNum": N, "workspacePaths": [...], ...}
#   Output (stdout): {"injectSteps": [{"ephemeralMessage": "..."}]}

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
SUMMARY_FILE="$PROJECT_ROOT/.agents/hooks/core/session-routing-summary.txt"
META_SKILL="$PROJECT_ROOT/plugins/core/skills/meta-using-agent-skills/SKILL.md"
[ -f "$META_SKILL" ] || META_SKILL="$PROJECT_ROOT/skills/meta-using-agent-skills/SKILL.md"

if [ -t 0 ]; then INPUT="{}"; else INPUT=$(cat); fi

if ! command -v jq >/dev/null 2>&1; then
  echo '{"injectSteps": [{"ephemeralMessage": "agent-skills: jq is required for session-start hook. Install jq (e.g. `brew install jq`)."}]}'
  exit 0
fi

# Bỏ qua nếu là subagent hoặc không phải turn đầu tiên (Antigravity đánh số invocationNum từ 0)
IS_SUBAGENT=$(printf '%s' "$INPUT" | jq -r '(.isSubagent // .subagent // false) | tostring' 2>/dev/null || echo "false")
if [ "$IS_SUBAGENT" = "true" ]; then
  echo '{}'
  exit 0
fi

INVOCATION_NUM=$(printf '%s' "$INPUT" | jq -r '.invocationNum // 0' 2>/dev/null || echo "0")
if [ "$INVOCATION_NUM" -gt 0 ] 2>/dev/null; then
  echo '{}'
  exit 0
fi

# Chống inject lặp lại khi Antigravity gửi invocationNum=0 ở các lượt wakeup trong cùng conversation
CONV_ID=$(printf '%s' "$INPUT" | jq -r '.conversationId // .sessionId // .chatId // empty' 2>/dev/null || true)
if [ -n "$CONV_ID" ]; then
  SAFE_CONV_ID=$(printf '%s' "$CONV_ID" | tr -cd 'A-Za-z0-9_.-')
  SEEN_DIR="$PROJECT_ROOT/.checkpoints/.seen-sessions"
  mkdir -p "$SEEN_DIR"
  find "$SEEN_DIR" -type f -mtime +1 -delete 2>/dev/null || true
  if [ -n "$SAFE_CONV_ID" ] && [ -f "$SEEN_DIR/$SAFE_CONV_ID" ]; then
    echo '{}'
    exit 0
  fi
  [ -n "$SAFE_CONV_ID" ] && : > "$SEEN_DIR/$SAFE_CONV_ID"
fi

BANNER="$("$SCRIPT_DIR/../core/check-checkpoint-banner.sh" 2>/dev/null || true)"

CONTENT=""
if [ "${AGENT_SKILLS_FULL_INJECT:-0}" = "1" ] && [ -f "$META_SKILL" ]; then
  CONTENT=$(cat "$META_SKILL")
elif [ -f "$SUMMARY_FILE" ]; then
  CONTENT=$(cat "$SUMMARY_FILE")
elif [ -f "$META_SKILL" ]; then
  CONTENT=$(cat "$META_SKILL")
fi

if [ -n "$CONTENT" ]; then
  jq -cn \
    --arg banner "$BANNER" \
    --arg content "$CONTENT" \
    '{injectSteps: [{ephemeralMessage: (if ($banner | length) > 0 then ($banner + "\n" + $content) else $content end)}]}'
else
  echo '{}'
fi
