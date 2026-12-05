#!/usr/bin/env python3
"""HTML を Google Chrome のヘッドレスモードで PDF にする。

標準ライブラリだけで動く。ページの大きさは HTML 側の CSS (@page) で決まる。
終わったらページ数と 1 ページ目の大きさ (mm) を表示し、狙いどおりの形かを確かめられるようにする。

使い方:
    python3 render_pdf.py input.html [output.pdf] [--preview]

--preview を付けると、Ghostscript (gs) があれば各ページを PNG にして
output.pdf と同じ場所の {名前}_preview/ に置く。見た目の確認に使う。
"""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PT_TO_MM = 25.4 / 72


def find_chrome():
    env = os.environ.get("CHROME_PATH")
    if env and Path(env).exists():
        return env
    if Path(MAC_CHROME).exists():
        return MAC_CHROME
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    return None


def pdf_info(pdf_bytes):
    """ページ数と 1 ページ目の MediaBox (幅mm, 高さmm) を返す。"""
    pages = len(re.findall(rb"/Type\s*/Page(?![s\w])", pdf_bytes))
    m = re.search(rb"/MediaBox\s*\[\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s*\]", pdf_bytes)
    size = None
    if m:
        x0, y0, x1, y1 = (float(v) for v in m.groups())
        size = (round((x1 - x0) * PT_TO_MM, 1), round((y1 - y0) * PT_TO_MM, 1))
    return pages, size


def render(html_path, pdf_path):
    chrome = find_chrome()
    if not chrome:
        raise SystemExit("Google Chrome が見つからない。CHROME_PATH にパスを設定すること。")
    html = Path(html_path).resolve()
    if not html.exists():
        raise SystemExit(f"HTML が見つからない: {html}")
    pdf = Path(pdf_path).resolve()
    cmd = [
        chrome,
        "--headless=new",
        "--disable-gpu",
        "--no-pdf-header-footer",
        "--virtual-time-budget=10000",
        f"--print-to-pdf={pdf}",
        html.as_uri(),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if not pdf.exists():
        raise SystemExit(f"PDF を作れなかった:\n{result.stderr}")
    return pdf_info(pdf.read_bytes())


def preview(pdf_path):
    """各ページを PNG にしたフォルダを返す。gs がなければ None。"""
    gs = shutil.which("gs")
    if not gs:
        return None
    pdf = Path(pdf_path).resolve()
    out = pdf.with_name(pdf.stem + "_preview")
    out.mkdir(exist_ok=True)
    for old in out.glob("page_*.png"):
        old.unlink()
    subprocess.run(
        [gs, "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=png16m", "-r70",
         "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4", f"-sOutputFile={out}/page_%02d.png", str(pdf)],
        check=True, capture_output=True, timeout=120,
    )
    return out


def main(argv):
    want_preview = "--preview" in argv
    args = [a for a in argv[1:] if a != "--preview"]
    if not args:
        print(__doc__)
        return 1
    html_path = args[0]
    pdf_path = args[1] if len(args) > 1 else str(Path(html_path).with_suffix(".pdf"))
    pages, size = render(html_path, pdf_path)
    print(f"出力: {Path(pdf_path).resolve()}")
    print(f"ページ数: {pages}")
    if size:
        print(f"1ページ目の大きさ: {size[0]} x {size[1]} mm")
    if want_preview:
        folder = preview(pdf_path)
        if folder:
            print(f"確認用の画像: {folder}")
        else:
            print("確認用の画像: Ghostscript (gs) がないため作らなかった")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
