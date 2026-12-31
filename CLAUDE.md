# agent-skills — Project Instructions (Claude Code Pointer)

> 📖 **Single Source of Truth:** Toàn bộ Luật (Rules), 6 Personas, Permission Tiers, Git Workflow, Workspace Paths (`workspace/issues/{issueKey}/` → `source/`, `spec/`, `tech/`, `test/`, `trace/`), Grounding Contract, Action-First Protocol và KRX Domain Rules nằm tập trung tại **[AGENTS.md](AGENTS.md)**. Không lặp lại tại đây để tối ưu ngân sách token.

## ⚡ Lệnh Thường Dùng
```bash
npm run setup:hooks   # Kích hoạt Git pre-commit guard chặn commit trực tiếp vào main
npm run doctor        # Kiểm tra nhanh môi trường (Node, jq, venv, .env/.env.n8n, Bridge, n8n, hooks)
npm run validate      # Chạy toàn bộ cổng kiểm định hệ thống
npm test              # Chạy full pipeline (validators + unit tests + skill evals)
npm run sync          # Đồng bộ mã nguồn các microservices theo remote
npm run n8n:up        # Khởi động Host Runner Bridge (127.0.0.1:5680) + container n8n (17 workflows)
```

## 📌 Chỉ Mục Tra Cứu Nhanh (On-Demand)
- **Master Catalog (32 skills · 30 commands · 6 plugins):** [CATALOG.md](CATALOG.md) · [LEARNING-ROADMAP.md](LEARNING-ROADMAP.md)
- **Rules chi tiết:** [`.agents/rules/autonomy-contract.md`](.agents/rules/autonomy-contract.md) · [`.agents/rules/workspace-paths.md`](.agents/rules/workspace-paths.md) · [`.agents/rules/grounding-contract.md`](.agents/rules/grounding-contract.md) · [`.agents/rules/git-workflow.md`](.agents/rules/git-workflow.md)
- **Chứng khoán KRX & TimescaleDB:** [`references/securities-domain-rules.md`](references/securities-domain-rules.md) · [`references/timescale-schema.md`](references/timescale-schema.md) · [`references/timescale/`](references/timescale/)
- **BA / QA / Security Maps:** [`plugins/ba-po/skills/ba-design-mockup/references/ui-component-map.json`](plugins/ba-po/skills/ba-design-mockup/references/ui-component-map.json) · [`plugins/qa/skills/qa-auto-design/references/sdk-map.json`](plugins/qa/skills/qa-auto-design/references/sdk-map.json) · [`docs/architecture/security-assurance-case.md`](docs/architecture/security-assurance-case.md)
