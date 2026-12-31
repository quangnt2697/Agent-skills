#!/usr/bin/env bash
# ==============================================================================
# Claude Code SessionEnd Adapter: Auto Save Checkpoint
# ==============================================================================
set -euo pipefail
PROJECT_ROOT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}"

bash "${PROJECT_ROOT}/.agents/hooks/core/session-end.sh"
exit 0
