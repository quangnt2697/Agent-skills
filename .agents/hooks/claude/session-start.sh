#!/bin/bash
# agent-skills session start hook — Claude Code edition
# Injects checkpoint banner + compact routing summary into every new session.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
SUMMARY_FILE="$PROJECT_ROOT/.agents/hooks/core/session-routing-summary.txt"
META_SKILL="$PROJECT_ROOT/plugins/core/skills/meta-using-agent-skills/SKILL.md"
[ -f "$META_SKILL" ] || META_SKILL="$PROJECT_ROOT/skills/meta-using-agent-skills/SKILL.md"

if ! command -v jq >/dev/null 2>&1; then
  echo '{"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "agent-skills: jq is required for session-start hook. Install jq (e.g. `brew install jq`)."}}'
  exit 0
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
    '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: (if ($banner | length) > 0 then ($banner + "\n" + $content) else $content end)}}'
else
  echo '{"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "agent-skills loaded."}}'
fi
