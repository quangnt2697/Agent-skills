#!/bin/bash
set -e

echo "🚀 Bắt đầu cài đặt toàn bộ môi trường Agent Skills cho macOS..."

# 1. Kiểm tra & Cài đặt Homebrew
if ! command -v brew &> /dev/null; then
    echo "📦 Homebrew chưa được cài đặt. Đang tiến hành cài đặt..."
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    
    # Cố gắng load brew vào shell hiện tại tuỳ theo chip Intel hay Apple Silicon
    if [ -x "/opt/homebrew/bin/brew" ]; then
        eval "$(/opt/homebrew/bin/brew shellenv)"
    elif [ -x "/usr/local/bin/brew" ]; then
        eval "$(/usr/local/bin/brew shellenv)"
    fi
else
    echo "✅ Homebrew đã sẵn sàng."
fi

# 2. Kiểm tra & Cài đặt Node.js (yêu cầu >= 22.5.0)
if ! command -v node &> /dev/null; then
    echo "📦 Node.js chưa được cài đặt. Đang cài đặt Node.js qua Homebrew..."
    brew install node
fi
NODE_VERSION=$(node -v)
if [[ "$NODE_VERSION" =~ ^v?([0-9]+)\.([0-9]+) ]]; then
    NODE_MAJOR="${BASH_REMATCH[1]}"
    NODE_MINOR="${BASH_REMATCH[2]}"
    if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 5 ]; }; then
        echo "⚠️ Node.js $NODE_VERSION thấp hơn 22.5.0. Đang nâng cấp qua Homebrew..."
        brew upgrade node || brew install node
        hash -r
        NODE_VERSION=$(node -v)
        if [[ "$NODE_VERSION" =~ ^v?([0-9]+)\.([0-9]+) ]]; then
            NODE_MAJOR="${BASH_REMATCH[1]}"
            NODE_MINOR="${BASH_REMATCH[2]}"
        fi
        if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 5 ]; }; then
            echo "❌ Node.js $NODE_VERSION vẫn thấp hơn 22.5.0. Vui lòng nâng cấp Node.js thủ công rồi chạy lại."
            exit 1
        fi
    fi
fi
echo "✅ Node.js đã sẵn sàng ($NODE_VERSION)."

# 2b. Kiểm tra & Cài đặt jq (bắt buộc cho doctor và các script JSON)
if ! command -v jq &> /dev/null; then
    echo "📦 jq chưa được cài đặt. Đang cài đặt jq qua Homebrew..."
    brew install jq
fi
if ! command -v jq &> /dev/null; then
    echo "❌ Không thể cài đặt jq. Vui lòng chạy: brew install jq"
    exit 1
fi
echo "✅ jq đã sẵn sàng ($(jq --version))."

# 3. Kiểm tra & Cài đặt Colima + Docker CLI + Docker Compose (Không cần quyền root/admin)
if ! command -v colima &> /dev/null || ! command -v docker &> /dev/null || ! command -v docker-compose &> /dev/null; then
    echo "🐳 Đang cài đặt Colima + Docker CLI + Docker Compose qua Homebrew..."
    brew install colima docker docker-compose
else
    echo "✅ Colima ($(colima version | head -n 1)), Docker CLI và Docker Compose đã sẵn sàng."
fi

# 4. Tạo .env và .env.n8n nếu chưa có
if [ ! -f .env ]; then
    if [ -f .env.example ]; then
        echo "📄 Tạo file .env từ .env.example..."
        cp .env.example .env
    else
        echo "⚠️ Không tìm thấy file .env.example để tạo .env!"
    fi
else
    echo "✅ File .env đã tồn tại."
fi
# 5. Cài đặt các thư viện npm
echo "📦 Cài đặt các thư viện Node.js (Dependencies)..."
npm install

# 5a. Tách .env.n8n (chạy SAU npm install để dotenv trong node_modules sẵn sàng)
if [ -f .env ]; then
    node scripts/setup/split-n8n-env.js
fi

# 5b. Cài đặt agent-browser (Rust CLI + CDP Daemon cho QA Web UI, Mockup & WebPerf)
if ! command -v agent-browser &> /dev/null; then
    echo "🌐 Đang cài đặt agent-browser CLI (ưu tiên Homebrew, fallback npm global)..."
    if brew install agent-browser 2>/dev/null; then
        echo "✅ Đã cài agent-browser qua Homebrew."
    else
        npm install -g agent-browser
        echo "✅ Đã cài agent-browser qua npm."
    fi
    if [ ! -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]; then
        agent-browser install || true
    fi
else
    echo "✅ agent-browser đã sẵn sàng ($(agent-browser --version 2>/dev/null || echo 'installed'))."
fi

# 5c. Tạo file cấu hình cục bộ từ mẫu (nếu chưa có)
mkdir -p config
[ -f config/projects.json ] || [ -f projects.json ] || { [ -f config/projects.json.example ] && cp config/projects.json.example config/projects.json && echo "📄 Tạo config/projects.json từ mẫu."; }
[ -f config/sm-config.yaml ] || [ -f sm-config.yaml ] || { [ -f config/sm-config.example.yaml ] && cp config/sm-config.example.yaml config/sm-config.yaml && echo "📄 Tạo config/sm-config.yaml từ mẫu."; }

# 6. Khởi động Colima + n8n Container & Nạp + Kích hoạt toàn bộ 17 Workflows
echo "⚙️ Đang khởi tạo Colima VM, container agent-skills-n8n và nạp 17 Workflows..."
npm run n8n:setup

# 7. Cài đặt agent-skills cho Google Antigravity IDE / Gemini CLI (~/.gemini/config/)
echo "🔌 [Antigravity / Gemini CLI] Đang đồng bộ plugins và rules vào ~/.gemini/config/..."
npm run setup:agy

# 8. Cài đặt agent-skills cho Claude Code (~/.claude/)
echo "🔌 [Claude Code] Đang cài symlink agent-skills vào ~/.claude/..."
npm run setup:claude

# 9. Cài đặt agent-skills cho OpenAI Codex CLI / App (~/.codex/)
echo "🔌 [OpenAI Codex] Đang cài symlink 32 skills vào ~/.codex/skills/..."
npm run setup:codex

echo ""
echo "🎉 XONG! TOÀN BỘ MÔI TRƯỜNG ĐÃ ĐƯỢC CÀI ĐẶT THÀNH CÔNG."
echo "============================================================"
echo "Các bước tiếp theo dành cho bạn:"
echo "1. Điền API keys/token vào file .env (tối thiểu: thông tin Jira/Atlassian, SLACK_WEBHOOK_URL)."
echo "   Sau khi sửa .env, chạy lại: npm run n8n:up"
echo "2. Quản lý Colima + n8n Container hàng ngày:"
echo "   • npm run autostart:status # Kiểm tra trạng thái tự khởi động & n8n"
echo "   • npm run autostart:off    # Tắt tự khởi động cùng máy"
echo "   • npm run autostart:on     # Bật lại tự khởi động cùng máy"
echo "   • npm run colima:start     # Bật máy ảo Colima thủ công"
echo "   • npm run n8n:up           # Bật Host Bridge + n8n Container & kích hoạt 17 workflows"
echo "   • npm run bridge:status    # Kiểm tra trạng thái Host Runner Bridge (127.0.0.1:5680)"
echo "   • npm run n8n:logs         # Xem log n8n Container"
echo "   • npm run n8n:down         # Dừng n8n Container"
echo "3. Chế độ Tự Động Khởi Động (macOS LaunchAgent):"
echo "   Đã được kích hoạt tự động! Colima và n8n sẽ tự bật khi đăng nhập macOS"
echo "   kèm cơ chế Watchdog giám sát và tự động chạy bù Daily Standup nếu mở máy trễ."
echo "Chi tiết: docs/guides/installation-guide.md"
echo "============================================================"
