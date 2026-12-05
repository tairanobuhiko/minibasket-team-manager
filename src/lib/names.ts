const KANA_NAME = /^[ぁ-ゖァ-ヺー・ 　]+$/;

/** ひらがな・カタカナ（混在可）の名前か。漢字・英字は受け付けない */
export function isKanaName(s: string): boolean {
  const t = s.trim();
  return KANA_NAME.test(t) && /[^ 　]/.test(t);
}
