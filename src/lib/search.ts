/**
 * 検索で比べるための文字にする。全角・半角の違い（NFKC）、カタカナとひらがな、大文字と小文字、空白の違いをなくす。
 * 画面のスクリプトにも toString() でそのまま埋め込むので、この関数の外のものを使わないこと。
 */
export function searchKey(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .toLowerCase()
    .replace(/\s+/g, "");
}
