const KANA_NAME = /^[ぁ-ゖァ-ヺー・ 　]+$/;

/** ひらがな・カタカナ（混在可）の名前か。漢字・英字は受け付けない */
export function isKanaName(s: string): boolean {
  const t = s.trim();
  return KANA_NAME.test(t) && /[^ 　]/.test(t);
}

/** 並べるときの読み。カタカナをひらがなに、全角の空白を半角にそろえる（画面に出す名前は変えない） */
const kanaKey = (s: string) => s.trim().replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60)).replace(/　/g, " ");

/** かなの名前を五十音の順に比べる。カタカナの名前もひらがなと同じ位置に並ぶ */
export function compareKana(a: string, b: string): number {
  const x = kanaKey(a);
  const y = kanaKey(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
