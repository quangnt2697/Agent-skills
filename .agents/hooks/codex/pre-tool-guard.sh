#!/usr/bin/env bash
# ==============================================================================
# Codex PreToolUse Hook Adapter
# Chặn sớm các thao tác vi phạm trước khi shell/apply_patch chạy:
#   - Lệnh nguy hiểm / nhánh main (core/check-branch.sh)
#   - Chạy pytest không ghi test-output.log (core/check-qa-log.sh)
#   - Ghi ngoài workspace/ hoặc thư mục rác (core/check-workspace-path.sh) — hỗ trợ đa file
#   - Rò rỉ secret / API token (core/check-secrets.sh)
# Khi từ chối: ghi lý do ra stderr và thoát mã 2 (chuẩn Codex PreToolUse block).
# ==============================================================================
set -euo pipefail

ROOT_DIR="${AGENT_SKILLS_HOME:-$(pwd)}"
INPUT="$(cat)"

if [[ -z "$INPUT" ]]; then
  exit 0
fi

# Parse + chạy kiểm tra trong 1 tiến trình Node duy nhất (tránh spawn 4x node -e mỗi tool call)
exec env ROOT_DIR="$ROOT_DIR" INPUT_JSON="$INPUT" node -e '
  const { spawnSync } = require("node:child_process");
  const path = require("node:path");

  const rootDir = process.env.ROOT_DIR || process.cwd();
  let d = {};
  try { d = JSON.parse(process.env.INPUT_JSON || "{}"); } catch { process.exit(0); }

  let ti = d.tool_input ?? d.input ?? d.arguments ?? {};
  if (typeof ti === "string") {
    try { ti = JSON.parse(ti); } catch { ti = { patch: ti }; }
  }

  const cmd = String(ti.command || ti.cmd || d.command || "");
  const filePaths = [];
  if (ti.file_path) filePaths.push(String(ti.file_path).trim());
  else if (ti.path) filePaths.push(String(ti.path).trim());

  const content = String(
    ti.content || ti.new_string || ti.patch || (typeof d.tool_input === "string" ? d.tool_input : "") || ""
  );
  if (content) {
    for (const m of content.matchAll(/^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/gm)) {
      const fp = m[1].trim();
      if (fp && !filePaths.includes(fp)) filePaths.push(fp);
    }
  }

  const runCore = (script, args) => {
    const res = spawnSync("bash", [path.join(rootDir, ".agents/hooks/core", script), ...args], {
      encoding: "utf8",
      cwd: rootDir,
    });
    if (res.status !== 0) {
      const msg = (res.stderr || res.stdout || "").trim();
      if (msg) process.stderr.write(msg + "\n");
      process.exit(2);
    }
  };

  if (cmd) {
    if (/git\s+commit/.test(cmd)) runCore("check-branch.sh", []);
    if (/git\s+reset\s+--hard|git\s+clean\s+-[a-zA-Z]*f|git\s+push\s+.*(--force|-f)|(pip|pip3)\s+install|npm\s+(?:i|install)\b|rm\s+-rf\s+(?:\/|~|\.\.)/.test(cmd)) {
      process.stderr.write(`⚠️ [AUTONOMY GUARD] Lệnh nhạy cảm/nguy hiểm bị chặn trên hook Codex: '\''${cmd}'\''.\n`);
      process.exit(2);
    }
    runCore("check-browser-sandbox.sh", [cmd]);
    runCore("check-qa-log.sh", [cmd]);
  }

  for (const fp of filePaths) {
    if (fp) {
      runCore("check-workspace-path.sh", [fp]);
      runCore("check-mockup-grounding.sh", [fp]);
    }
  }

  if (content) {
    const secretPaths = filePaths.length ? filePaths : [""];
    for (const sp of secretPaths) {
      runCore("check-secrets.sh", [sp, content]);
    }
  }
'
