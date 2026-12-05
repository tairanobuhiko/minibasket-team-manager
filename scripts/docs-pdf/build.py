"""手順書の Markdown から、版（v1.0 など）入りの PDF を作る。

使い方（リポジトリのフォルダで）: npm run docs:pdf
  - docs/ の手順書（DOCS に書いたもの）を、図入りの HTML（docs/{名前}_pdf/index.html）にしてから PDF にする
  - 版は、手順書の Markdown の 1 行目の <!-- version: 1.0 --> から読む
  - PDF は docs/{名前}_v{版}.pdf に出し、同じ手順書の古い版の PDF は消す（git の記録から取り出せる）
  - public があるものは、システムの中から開けるよう public/manuals/{public} にも同じ PDF を置く（版が上がっても名前は変えない）
  - --preview を付けると、各ページの画像を docs/{名前}_v{版}_preview/ に作る（見た目の確認用。git には入れない）
"""
import html, re, shutil, subprocess, sys
from pathlib import Path
sys.path.insert(0, __import__("os").path.dirname(__file__))
import figs
import render_pdf

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent

# PDF にする手順書。name は docs/ の Markdown の名前（.md を除く）。public はシステムの中から開くときのファイル名
DOCS = [
    {"name": "運用手順書", "who": "世話人向け", "sub": "家庭の登録・招待・当番表の登録・試合の集計・年度替わり", "kind": "sewanin", "public": "sewanin.pdf"},
    {"name": "保護者向け手順書", "who": "保護者向け", "sub": "ログイン・欠席の連絡・当番の交代・試合の出欠", "kind": "parent", "public": "parent.pdf"},
    {"name": "個人情報の取り扱い", "who": "保護者・関係者向け", "sub": "受け取る情報、見られる範囲、消えるタイミング、ログインの安全性", "kind": "privacy"},
]

VERSION_LINE = re.compile(r"^<!-- version: (\S+) -->$")
# <!-- qr: URL --> の行は、その URL の QR コードの図にする（GitHub の表示では見えないので、URL は本文にも書く）
QR_LINE = re.compile(r"^<!-- qr: (\S+) -->$")


def qr_svg(url):
    """URL の QR コードを SVG で返す（npm の qrcode を使う。npm install が済んでいること）"""
    return subprocess.run(["node", str(HERE / "qr.mjs"), url], capture_output=True, text=True, check=True).stdout


def read_version(md):
    """Markdown の 1 行目の <!-- version: 1.0 --> から版を読む。なければ止める"""
    m = VERSION_LINE.match(md.split("\n", 1)[0].strip())
    if not m:
        raise ValueError("手順書の 1 行目に <!-- version: 1.0 --> の形で版を書いてください。")
    if not re.fullmatch(r"\d+\.\d+", m.group(1)):
        raise ValueError(f"版は 1.0 や 1.1 のような番号で書いてください（今は {m.group(1)}）。")
    return m.group(1)


def pdf_name(name, version):
    return f"{name}_v{version}.pdf"


def remove_old_pdfs(folder, name, keep):
    """同じ手順書の古い版の PDF（{name}.pdf と {name}_v*.pdf）を消し、消したファイル名を返す"""
    removed = []
    for p in sorted(Path(folder).glob("*.pdf")):
        if p.name != keep and (p.name == f"{name}.pdf" or re.fullmatch(re.escape(name) + r"_v\d+\.\d+\.pdf", p.name)):
            p.unlink()
            removed.append(p.name)
    return removed

def inline(s):
    s = html.escape(s, quote=False)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    return s

def convert(md, figures):
    lines = md.split("\n")
    out, i = [], 0
    title = ""
    current_h2 = None
    pending_fig = None
    def flush_fig():
        nonlocal pending_fig
        if pending_fig:
            out.append(pending_fig); pending_fig = None
    while i < len(lines):
        ln = lines[i]
        if VERSION_LINE.match(ln.strip()):
            i += 1; continue
        m = QR_LINE.match(ln.strip())
        if m:
            out.append(f'<figure class="qr">{qr_svg(m.group(1))}<figcaption>{html.escape(m.group(1))}</figcaption></figure>')
            i += 1; continue
        if ln.startswith("# "):
            title = ln[2:].strip(); i += 1; continue
        if ln.strip() == "---":
            i += 1; continue
        m = re.match(r"^(#{2,3}) (.*)", ln)
        if m:
            flush_fig()
            lvl = len(m.group(1)); text = m.group(2).strip()
            out.append(f"<h{lvl}>{inline(text)}</h{lvl}>")
            if lvl == 2:
                current_h2 = text
                pending_fig = figures.get(text)
            i += 1; continue
        # > で始まる行は、続けて 1 つの目立つ囲みにする（読み飛ばされては困る案内）。中の空の > の行で段落を分ける
        if ln.startswith(">"):
            paras = [[]]
            while i < len(lines) and lines[i].startswith(">"):
                q = lines[i][1:].strip(); i += 1
                if q: paras[-1].append(q)
                elif paras[-1]: paras.append([])
            out.append('<div class="callout">' + "".join(f"<p>{inline(' '.join(p))}</p>" for p in paras if p) + "</div>"); continue
        if ln.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")]); i += 1
            head, body = rows[0], [r for r in rows[2:]]
            t = "<table><tr>" + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr>"
            for r in body:
                t += "<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>"
            out.append(t + "</table>"); continue
        if re.match(r"^\s*(\d+\.|-) ", ln):
            block = []
            while i < len(lines) and (re.match(r"^\s*(\d+\.|-) ", lines[i]) or (lines[i].startswith("   ") and lines[i].strip())):
                block.append(lines[i]); i += 1
            out.append(render_list(block))
            # 手順の番号つきリストのすぐ後ろに図を置く
            if pending_fig and re.match(r"^\d+\.", block[0]):
                flush_fig()
            continue
        if ln.strip() == "":
            i += 1; continue
        para = [ln]; i += 1
        while i < len(lines) and lines[i].strip() and not re.match(r"^(#|\||>|\s*(\d+\.|-) )", lines[i]):
            para.append(lines[i]); i += 1
        text = " ".join(p.strip() for p in para)
        if text in ("注意:", "自動で行われること:", "交代するとき:", "相手の当番と交換するとき:", "登録のときに、次のように扱います。"):
            out.append(f'<p class="lead-in">{inline(text.rstrip(":"))}</p>')
        else:
            out.append(f"<p>{inline(text)}</p>")
    flush_fig()
    return title, "\n".join(out)

def render_list(block):
    # インデントで入れ子にする（3 スペースか 2 スペースごと）
    items = []
    for ln in block:
        indent = len(ln) - len(ln.lstrip(" "))
        m = re.match(r"^\s*(\d+\.|-) (.*)", ln)
        if m:
            items.append([indent, "ol" if m.group(1)[0].isdigit() else "ul", m.group(2)])
        else:
            items[-1][2] += " " + ln.strip()
    def build(idx, base):
        tag = items[idx][1]; html_ = f"<{tag}>"
        while idx < len(items) and items[idx][0] >= base:
            ind, _, text = items[idx]
            if ind > base:
                sub, idx = build(idx, ind); html_ = html_[:-5] + sub + "</li>"; continue
            html_ += f"<li>{inline(text)}</li>"; idx += 1
        return html_ + f"</{tag}>", idx
    res, _ = build(0, items[0][0])
    return res

PAGE = """<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>{name} v{version}</title>
<link rel="stylesheet" href="base.css">
<style>
:root {{ --accent: #1f7a3a; }}
body {{ line-height: 1.75; }}
strong {{ background: none; box-shadow: inset 0 -0.45em 0 rgba(245, 196, 0, .35); }}
.cover {{ display: flex; align-items: center; gap: 8mm; padding-bottom: 6mm; margin-bottom: 6mm; border-bottom: 3px solid var(--accent); }}
.cover img {{ width: 52mm; height: auto; }}
.cover .who {{ display: inline-block; font-size: 10pt; font-weight: 700; color: #fff; background: var(--accent); border-radius: 999px; padding: 0.5mm 4mm; margin-bottom: 2mm; }}
.cover h1 {{ margin: 0 0 2mm; font-size: 17pt; }}
.cover p {{ margin: 0; color: var(--muted); font-size: 9.5pt; }}
.callout {{ margin: 4mm 0 6mm; padding: 2mm 5mm; border: 2px solid var(--accent); border-radius: 6px; background: #e7f2ea; break-inside: avoid; }}
.callout p {{ margin: 1mm 0; }}
.lead-in {{ font-weight: 700; color: var(--accent); margin: 4mm 0 1.5mm; break-after: avoid; }}
h2 {{ break-before: auto; }}
figure {{ margin: 4mm 0 6mm; }}
figure svg {{ max-height: 62mm; border-radius: 6px; }}
ol > li, ul > li {{ break-inside: avoid; }}
figure.qr {{ margin: 3mm 0 5mm; text-align: center; break-inside: avoid; }}
figure.qr svg {{ width: 34mm; height: 34mm; }}
figure.qr figcaption {{ font-size: 9pt; color: var(--muted); margin-top: 1mm; }}
.cover .ver {{ display: inline-block; font-size: 10pt; font-weight: 700; color: var(--accent); border: 1px solid var(--accent); border-radius: 999px; padding: 0 3mm; margin: 0 0 2mm 2mm; }}
/* 紙に 1 枚だけ印刷しても、どの手順書のどの版か分かるように、各ページの下に出す */
@page {{
  @bottom-left {{ content: "{name} v{version}"; font-family: "Hiragino Sans", sans-serif; font-size: 8pt; color: #888; }}
  @bottom-right {{ content: counter(page) " / " counter(pages); font-family: "Hiragino Sans", sans-serif; font-size: 8pt; color: #888; }}
}}
</style>
</head><body>
<div class="cover">
  <img src="../../public/logo.png" alt="〇〇ミニバス">
  <div><span class="who">{who}</span><span class="ver">v{version}</span><h1>{title}</h1><p>{sub}</p></div>
</div>
{body}
</body></html>"""

def page_html(title, name, version, who, sub, body):
    return PAGE.format(title=html.escape(title), name=html.escape(name), version=version, who=who, sub=sub, body=body)


def figures_of(kind):
    """章の見出しごとに差し込む図"""
    return {
        "sewanin": {"2. 招待リンクを送る": figs.sewanin_invite(), "3. 練習と当番を登録する（1 か月分）": figs.sewanin_paste(), "8. 年度替わりにやること（3〜4 月）": figs.sewanin_year()},
        "parent": {"1. はじめてログインする": figs.parent_login(), "4. 練習を休む・遅れる・早退する": figs.parent_absence(), "7. 試合の出欠を回答する": figs.parent_game()},
        "privacy": {},
    }[kind]


def build_doc(doc, want_preview=False):
    docs = ROOT / "docs"
    md = (docs / f"{doc['name']}.md").read_text(encoding="utf-8")
    version = read_version(md)
    title, body = convert(md, figures_of(doc["kind"]))
    work = docs / f"{doc['name']}_pdf"
    work.mkdir(exist_ok=True)
    shutil.copy(HERE / "base.css", work / "base.css")
    (work / "index.html").write_text(page_html(title, doc["name"], version, doc["who"], doc["sub"], body), encoding="utf-8")
    pdf = docs / pdf_name(doc["name"], version)
    pages, _ = render_pdf.render(work / "index.html", pdf)
    print(f"{pdf.relative_to(ROOT)}（{pages} ページ）")
    for old in remove_old_pdfs(docs, doc["name"], keep=pdf.name):
        print(f"  古い版を消しました: docs/{old}")
    if doc.get("public"):
        served = ROOT / "public" / "manuals" / doc["public"]
        served.parent.mkdir(exist_ok=True)
        shutil.copy(pdf, served)
        print(f"  システムで開く PDF を置きました: {served.relative_to(ROOT)}")
    if want_preview:
        print(f"  確認用の画像: {render_pdf.preview(pdf)}")


if __name__ == "__main__":
    for doc in DOCS:
        build_doc(doc, want_preview="--preview" in sys.argv)
