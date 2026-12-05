"""手順書の PDF を作るスクリプトのテスト。

使い方: npm run test:docs
"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import build  # noqa: E402

MD = """<!-- version: 1.2 -->
# 運用手順書（世話人向け）

本文です。
"""


class ReadVersion(unittest.TestCase):
    def test_1行目の印から版を読む(self):
        self.assertEqual(build.read_version(MD), "1.2")

    def test_印がないときは止める(self):
        with self.assertRaises(ValueError):
            build.read_version("# 運用手順書\n")

    def test_番号の形でないときは止める(self):
        with self.assertRaises(ValueError):
            build.read_version("<!-- version: 1 -->\n# 運用手順書\n")


class Convert(unittest.TestCase):
    def test_版の印は本文に出さない(self):
        title, body = build.convert(MD, {})
        self.assertEqual(title, "運用手順書（世話人向け）")
        self.assertNotIn("version", body)
        self.assertIn("<p>本文です。</p>", body)

    def test_引用の行は_続けて_1_つの目立つ囲みにする(self):
        _, body = build.convert("# t\n\n> **当番表係の方へ**\n> 2 行目です。\n\n本文\n", {})
        self.assertIn('<div class="callout"><p><strong>当番表係の方へ</strong> 2 行目です。</p></div>', body)
        self.assertIn("<p>本文</p>", body)

    def test_引用の中の空の行で段落を分ける(self):
        _, body = build.convert("# t\n\n> **当番表係の方へ**\n>\n> 1 行目\n> 2 行目\n", {})
        self.assertIn('<div class="callout"><p><strong>当番表係の方へ</strong></p><p>1 行目 2 行目</p></div>', body)

    def test_交代と交換の手順の前置きは_小見出しにする(self):
        _, body = build.convert("# t\n\n交代するとき:\n\n相手の当番と交換するとき:\n", {})
        self.assertIn('<p class="lead-in">交代するとき</p>', body)
        self.assertIn('<p class="lead-in">相手の当番と交換するとき</p>', body)


class Qr(unittest.TestCase):
    def test_QR_の印を_QR_コードの図にし_下に_URL_を添える(self):
        _, body = build.convert("<!-- version: 1.0 -->\n# 手順書\n\n<!-- qr: https://example.com/ -->\n", {})
        self.assertIn('<figure class="qr"><svg', body)
        self.assertIn("<figcaption>https://example.com/</figcaption></figure>", body)
        self.assertNotIn("<!--", body)


class PageHtml(unittest.TestCase):
    def setUp(self):
        self.page = build.page_html("運用手順書（世話人向け）", "運用手順書", "1.2", "世話人向け", "説明", "<p>本文</p>")

    def test_PDF_のタイトルに版を入れる(self):
        self.assertIn("<title>運用手順書 v1.2</title>", self.page)

    def test_表紙に版を出す(self):
        cover = self.page[self.page.index('<div class="cover">') :]
        self.assertIn('<span class="ver">v1.2</span>', cover)

    def test_各ページの下の欄に名前と版とページ番号を出す(self):
        self.assertIn('@bottom-left { content: "運用手順書 v1.2";', self.page)
        self.assertIn('@bottom-right { content: counter(page) " / " counter(pages);', self.page)


class PdfName(unittest.TestCase):
    def test_ファイル名に版を入れる(self):
        self.assertEqual(build.pdf_name("運用手順書", "1.2"), "運用手順書_v1.2.pdf")


class RemoveOldPdfs(unittest.TestCase):
    def test_同じ手順書の古い版だけを消し_ほかの手順書は残す(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            for f in ["運用手順書.pdf", "運用手順書_v1.0.pdf", "運用手順書_v1.1.pdf", "保護者向け手順書_v1.0.pdf", "運用手順書.md"]:
                (folder / f).write_text("x")
            removed = build.remove_old_pdfs(folder, "運用手順書", keep="運用手順書_v1.1.pdf")
            self.assertEqual(sorted(removed), ["運用手順書.pdf", "運用手順書_v1.0.pdf"])
            self.assertEqual(
                sorted(p.name for p in folder.iterdir()),
                ["保護者向け手順書_v1.0.pdf", "運用手順書.md", "運用手順書_v1.1.pdf"],
            )


class Docs(unittest.TestCase):
    def test_リポジトリの手順書には版の印がある(self):
        for doc in build.DOCS:
            md = (build.ROOT / "docs" / f"{doc['name']}.md").read_text(encoding="utf-8")
            self.assertRegex(build.read_version(md), r"^\d+\.\d+$", doc["name"])

    def test_資料では_このページ_と書かず_システムの名前で書く(self):
        # PDF で読むと「このページ」が PDF のそのページのことに読めてしまうため
        for doc in build.DOCS:
            md = (build.ROOT / "docs" / f"{doc['name']}.md").read_text(encoding="utf-8")
            self.assertNotIn("このページ", md, doc["name"])

    def test_個人情報の取り扱いの資料に_資料の渡し方の一文を書かない(self):
        md = (build.ROOT / "docs" / "個人情報の取り扱い.md").read_text(encoding="utf-8")
        self.assertNotIn("この資料をお渡しください", md)

    def test_個人情報の取り扱いの資料も_PDF_にする(self):
        self.assertIn("個人情報の取り扱い", [doc["name"] for doc in build.DOCS])

    def test_保護者向け手順書に本番の_URL_の_QR_の印がある(self):
        md = (build.ROOT / "docs" / "保護者向け手順書.md").read_text(encoding="utf-8")
        self.assertIn("<!-- qr: https://minibasket.example.workers.dev -->", md)

    def test_README_の_PDF_のリンクが今の版のファイルを指し_そのファイルがある(self):
        readme = (build.ROOT / "README.md").read_text(encoding="utf-8")
        for doc in build.DOCS:
            md = (build.ROOT / "docs" / f"{doc['name']}.md").read_text(encoding="utf-8")
            name = build.pdf_name(doc["name"], build.read_version(md))
            self.assertIn(f"(docs/{name})", readme, name)
            self.assertTrue((build.ROOT / "docs" / name).exists(), name)

    def test_システムで開く手順書は_今の版の_PDF_と同じものを配信用の場所に置く(self):
        published = {doc["name"]: doc.get("public") for doc in build.DOCS}
        self.assertEqual(published, {"運用手順書": "sewanin.pdf", "保護者向け手順書": "parent.pdf", "個人情報の取り扱い": None})
        for doc in build.DOCS:
            if not doc.get("public"):
                continue
            md = (build.ROOT / "docs" / f"{doc['name']}.md").read_text(encoding="utf-8")
            current = build.ROOT / "docs" / build.pdf_name(doc["name"], build.read_version(md))
            served = build.ROOT / "public" / "manuals" / doc["public"]
            self.assertTrue(served.exists(), served)
            self.assertEqual(served.read_bytes(), current.read_bytes(), served)


if __name__ == "__main__":
    unittest.main()
