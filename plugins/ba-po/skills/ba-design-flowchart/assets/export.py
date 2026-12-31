#!/usr/bin/env python3
"""
export.py — Xuất sơ đồ Editorial HTML sang PNG và SVG chuẩn mực.

Tính năng:
- PNG: Khởi chạy Playwright với Viewport tối thiểu Full HD (1920x1080) và Device Scale Factor 2x
  đảm bảo hình ảnh sắc nét, không bị co dúm hay mất thông tin ở độ phân giải cao. Đợi fonts ready.
- SVG: Trích xuất SVG thuần, chuẩn hóa XML 1.1, nhúng Google Fonts với entity &amp;,
  chuẩn hóa mã màu rgba(...) sang hex + opacity để tương thích với mọi công cụ (Figma, PowerPoint, Jira).
- Hỗ trợ xuất cả 2 định dạng cùng lúc khi chọn đuôi .all hoặc truyền --both.

Sử dụng:
  python3 export.py <src.html> <out.png|out.svg> [scale] [--transparent]
  python3 export.py <src.html> --both [<out|dir>] [scale]
  python3 export.py <src.html> <out> --both [scale]
"""

import sys
import re
import os
import json
import math
import shutil
import subprocess
import pathlib
import urllib.request
import urllib.error

STYLE_IMPORT_XML = """    <style>@import url('https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;family=Geist:wght@400;500;600&amp;family=Geist+Mono:wght@400;500;600&amp;family=Noto+Serif:ital@0;1&amp;family=Noto+Sans+KR:wght@400;500;600&amp;family=Noto+Serif+KR:wght@400&amp;family=Noto+Sans+TC:wght@400;500;600&amp;family=Noto+Serif+TC:wght@400&amp;display=swap');</style>"""

def export_svg(src_path: pathlib.Path, out_path: pathlib.Path) -> bool:
    """Trích xuất và chuẩn hóa SVG độc lập từ file HTML."""
    try:
        content = src_path.read_text(encoding='utf-8')
    except Exception as e:
        print(f"❌ Không thể đọc file HTML: {e}")
        return False

    # Tìm khối <svg>...</svg>
    match = re.search(r'(<svg\b[^>]*>[\s\S]*?</svg>)', content, re.IGNORECASE)
    if not match:
        print("❌ Không tìm thấy thẻ <svg> nào trong file HTML nguồn.")
        return False

    svg_str = match.group(1)

    # 1. Đảm bảo có namespace xmlns
    if 'xmlns="http://www.w3.org/2000/svg"' not in svg_str:
        svg_str = re.sub(r'<svg\b', '<svg xmlns="http://www.w3.org/2000/svg"', svg_str, count=1)
    if 'xmlns:xlink=' not in svg_str:
        svg_str = re.sub(r'<svg\b', '<svg xmlns:xlink="http://www.w3.org/1999/xlink"', svg_str, count=1)

    # 2. Nhúng fonts vào <defs> với &amp; XML-escape (KHÔNG nhân đôi thẻ <defs>)
    if '<defs' in svg_str:
        # Nếu đã có <defs>, chèn <style> ngay bên trong <defs>
        svg_str = re.sub(r'(<defs\b[^>]*>)', r'\1\n' + STYLE_IMPORT_XML, svg_str, count=1)
    else:
        # Nếu chưa có <defs>, tạo mới block <defs> ngay sau <svg>
        svg_str = re.sub(r'(<svg\b[^>]*>)', r'\1\n  <defs>\n' + STYLE_IMPORT_XML + '\n  </defs>', svg_str, count=1)

    # 3. Chuẩn hóa màu rgba(...) sang hex + opacity cho chuẩn SVG 1.1 (tương thích PowerPoint/Figma)
    svg_str = re.sub(
        r'(fill|stroke)="rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d*\.?\d+)\s*\)"',
        lambda m: '{0}="#{1:02x}{2:02x}{3:02x}" {0}-opacity="{4}"'.format(
            m.group(1), int(m.group(2)), int(m.group(3)), int(m.group(4)), m.group(5)
        ),
        svg_str,
    )
    svg_str = re.sub(r'(fill|stroke)="transparent"', r'\1="none"', svg_str)

    # 4. Kiểm tra cảnh báo foreignObject (anti-pattern gây lỗi trắng chữ trong viewer ngoài)
    if '<foreignObject' in svg_str:
        print("⚠️ CẢNH BÁO: SVG chứa thẻ <foreignObject>. Một số công cụ (PowerPoint/Figma/QuickLook) sẽ không hiển thị được text. Khuyến nghị dùng thẻ <text> SVG thuần.")

    # 5. Thêm header XML declaration
    final_svg = '<?xml version="1.0" encoding="UTF-8"?>\n' + svg_str.strip() + '\n'

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(final_svg, encoding='utf-8')
    print(f"✅ Đã xuất SVG độc lập: {out_path} ({out_path.stat().st_size} bytes)")
    return True

def _export_png_node_fallback(src_path: pathlib.Path, out_path: pathlib.Path, vp_w: int, vp_h: int, scale: float, transparent: bool) -> bool:
    """Fallback dùng Node.js Playwright đã cài sẵn trong repo khi Python chưa có playwright."""
    node_bin = shutil.which("node")
    if not node_bin:
        print("❌ Playwright chưa được cài trong Python và không tìm thấy Node.js fallback.")
        return False

    repo_root = pathlib.Path(__file__).resolve().parents[5]
    pw_entry = repo_root / "node_modules" / "playwright" / "index.mjs"
    if not pw_entry.exists():
        print("❌ Thiếu cả Python playwright lẫn node_modules/playwright. Chạy: pip install playwright hoặc npm install playwright")
        return False

    node_script = """
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [pwPath, srcUrl, outFile, vpW, vpH, sc, omitBg] = process.argv.slice(1);
const { chromium } = await import(pathToFileURL(pwPath).href);
const chromePath = process.env.CHROME_BIN || (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage({ viewport: { width: Number(vpW), height: Number(vpH) }, deviceScaleFactor: Number(sc) });
  await page.goto(srcUrl, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.fonts.ready, { timeout: 5000 }).catch(() => {});
  const svg = page.locator('svg').first();
  if (await svg.count() > 0) {
    await svg.screenshot({ path: outFile, omitBackground: omitBg === '1' });
  } else {
    await page.screenshot({ path: outFile, fullPage: true, omitBackground: omitBg === '1' });
  }
} finally {
  await browser.close();
}
"""
    res = subprocess.run(
        [
            node_bin,
            "--input-type=module",
            "-e",
            node_script,
            str(pw_entry),
            f"file://{src_path.resolve()}",
            str(out_path),
            str(vp_w),
            str(vp_h),
            str(scale),
            "1" if transparent else "0",
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        print(f"❌ Lỗi Node Playwright fallback: {res.stderr.strip() or res.stdout.strip()}")
        return False
    print(f"✅ Đã xuất PNG sắc nét qua Node Playwright ({vp_w}x{vp_h} @{scale}x): {out_path} ({out_path.stat().st_size} bytes)")
    return True

def _export_png_via_host_bridge(src_path: pathlib.Path, out_path: pathlib.Path, vp_w: int, vp_h: int, scale: float, transparent: bool):
    """Ưu tiên ủy quyền render PNG sang Host Runner Bridge (chạy Playwright ngoài OS Sandbox)."""
    if os.environ.get("FORCE_LOCAL_PLAYWRIGHT") == "1":
        return None
    repo_root = pathlib.Path(__file__).resolve().parents[5]
    bridge_port = os.environ.get("HOST_BRIDGE_PORT", "5680")
    bridge_url = os.environ.get("HOST_BRIDGE_URL", f"http://127.0.0.1:{bridge_port}").rstrip("/")
    token = os.environ.get("HOST_BRIDGE_TOKEN", "").strip()
    if not token:
        token_file = repo_root / ".n8n-data" / "host-bridge-token"
        if token_file.exists():
            try:
                token = token_file.read_text(encoding="utf-8").strip()
            except Exception:
                token = ""

    payload = json.dumps({
        "srcPath": str(src_path.resolve()),
        "outPath": str(out_path.resolve()),
        "kind": "diagram",
        "viewportWidth": vp_w,
        "viewportHeight": vp_h,
        "scale": scale,
        "transparent": transparent,
    }).encode("utf-8")

    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["x-bridge-token"] = token

    req = urllib.request.Request(f"{bridge_url}/render-html", data=payload, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("success"):
                size = out_path.stat().st_size if out_path.exists() else data.get("bytes", 0)
                print(f"✅ Đã xuất PNG sắc nét qua Host Runner Bridge ({vp_w}x{vp_h} @{scale}x): {out_path} ({size} bytes)")
                return True
            print(f"❌ Host Bridge render-html lỗi: {data.get('error', 'Unknown error')}")
            return False
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="ignore")
        print(f"❌ Host Bridge HTTP {err.code}: {raw[:200]}")
        return False
    except Exception:
        return None


def export_png(src_path: pathlib.Path, out_path: pathlib.Path, scale: float = 2.0, transparent: bool = True) -> bool:
    """Render và chụp ảnh PNG qua Host Runner Bridge (fallback Playwright cục bộ) với Viewport tối thiểu Full HD (1920x1080)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    # Đọc viewBox của SVG trong HTML để tính kích thước viewport tối ưu
    content = src_path.read_text(encoding='utf-8')
    vb_match = re.search(r'<svg\b[^>]*viewBox=["\']\s*[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)\s*["\']', content, re.IGNORECASE)

    vb_w = float(vb_match.group(1)) if vb_match else 1920.0
    vb_h = float(vb_match.group(2)) if vb_match else 1080.0

    # Viewport tối thiểu 1920x1080 (Full HD), mở rộng nếu diagram lớn hơn
    vp_w = max(1920, int(vb_w + 120))
    vp_h = max(1080, int(vb_h + 120))

    bridge_result = _export_png_via_host_bridge(src_path, out_path, vp_w, vp_h, scale, transparent)
    if bridge_result is not None:
        return bridge_result

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return _export_png_node_fallback(src_path, out_path, vp_w, vp_h, scale, transparent)

    try:
        with sync_playwright() as p:
            chrome_bin = os.environ.get("CHROME_BIN") or (
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
                if os.path.exists("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
                else None
            )
            try:
                browser = p.chromium.launch()
            except Exception:
                if chrome_bin:
                    browser = p.chromium.launch(executable_path=chrome_bin)
                else:
                    raise
            page = browser.new_page(
                viewport={"width": vp_w, "height": vp_h},
                device_scale_factor=scale
            )
            file_url = f"file://{src_path.resolve()}"
            page.goto(file_url)
            page.wait_for_load_state("networkidle")
            
            # Đợi load font đầy đủ để không bị FOUC/nhảy chữ
            try:
                page.wait_for_function("document.fonts.ready", timeout=5000)
            except Exception:
                pass

            svg_locator = page.locator("svg").first
            if svg_locator.count() > 0:
                svg_locator.screenshot(path=str(out_path), omit_background=transparent)
            else:
                page.screenshot(path=str(out_path), full_page=True, omit_background=transparent)

            browser.close()
            print(f"✅ Đã xuất PNG sắc nét ({vp_w}x{vp_h} @{scale}x): {out_path} ({out_path.stat().st_size} bytes)")
            return True
    except Exception as e:
        print(f"⚠️ Python Playwright chưa khả dụng ({e}), thử Node Playwright fallback...")
        return _export_png_node_fallback(src_path, out_path, vp_w, vp_h, scale, transparent)

_NUMERIC_TOKEN_RE = re.compile(r"^[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?$")
_NONFINITE_TOKEN_RE = re.compile(r"^[+-]?(?:nan|inf|infinity)$", re.IGNORECASE)


def _looks_like_scale(value: str) -> bool:
    return bool(_NUMERIC_TOKEN_RE.match(value) or _NONFINITE_TOKEN_RE.match(value))


def _parse_scale(value: str):
    if not _looks_like_scale(value):
        return None
    try:
        num = float(value)
    except ValueError:
        return None
    return num if math.isfinite(num) and num > 0 else None


def _resolve_from_cwd(value: str) -> pathlib.Path:
    p = pathlib.Path(value).expanduser()
    if not p.is_absolute():
        p = pathlib.Path.cwd() / p
    return p.resolve()


def _both_outputs_for(target_value, base_stem, parent_dir):
    if target_value is None:
        return parent_dir / f"{base_stem}.svg", parent_dir / f"{base_stem}.png"
    target_path = _resolve_from_cwd(target_value)
    if target_value.endswith((os.sep, "/")) or target_path.is_dir():
        return target_path / f"{base_stem}.svg", target_path / f"{base_stem}.png"
    if target_path.suffix.lower() in (".png", ".svg"):
        return target_path.with_suffix(".svg"), target_path.with_suffix(".png")
    return (
        pathlib.Path(str(target_path) + ".svg"),
        pathlib.Path(str(target_path) + ".png"),
    )


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 export.py <src.html> [<out.png|out.svg|--both>] [scale] [--transparent]")
        sys.exit(1)

    src_file = pathlib.Path(sys.argv[1]).resolve()
    if not src_file.exists():
        print(f"❌ Không tìm thấy file nguồn: {src_file}")
        sys.exit(1)

    scale = 2.0
    transparent = True
    target = None
    both = False

    # Parse tham số ở MỌI vị trí sau src: --both, target path, scale, transparent flags
    for arg in sys.argv[2:]:
        if arg in ("--both", "both", "all"):
            both = True
        elif arg in ("--opaque", "--white"):
            transparent = False
        elif arg == "--transparent":
            transparent = True
        elif arg.startswith("--"):
            print(f"⚠️ Bỏ qua cờ không hỗ trợ: {arg}")
        elif _looks_like_scale(arg):
            parsed_scale = _parse_scale(arg)
            if parsed_scale is None:
                print(f"❌ Scale phải là số dương hữu hạn: {arg}")
                sys.exit(1)
            scale = parsed_scale
        elif target is None:
            target = arg

    base_stem = src_file.stem
    parent_dir = src_file.parent
    want_both = both or target is None

    ok = True
    if want_both:
        out_svg, out_png = _both_outputs_for(target, base_stem, parent_dir)
        svg_ok = export_svg(src_file, out_svg)
        png_ok = export_png(src_file, out_png, scale=scale, transparent=transparent)
        ok = bool(svg_ok) and bool(png_ok)
    else:
        # Target tương đối được resolve theo CWD (không ghép double vào parent_dir của src)
        target_path = _resolve_from_cwd(target)
        if target_path.suffix.lower() == ".svg":
            ok = bool(export_svg(src_file, target_path))
        elif target_path.suffix.lower() == ".png":
            ok = bool(export_png(src_file, target_path, scale=scale, transparent=transparent))
        else:
            out_svg = pathlib.Path(str(target_path) + ".svg")
            out_png = pathlib.Path(str(target_path) + ".png")
            svg_ok = export_svg(src_file, out_svg)
            png_ok = export_png(src_file, out_png, scale=scale, transparent=transparent)
            ok = bool(svg_ok) and bool(png_ok)

    if not ok:
        print("❌ Export thất bại (một hoặc nhiều định dạng không ghi được).")
        sys.exit(1)
    sys.exit(0)

if __name__ == "__main__":
    main()

