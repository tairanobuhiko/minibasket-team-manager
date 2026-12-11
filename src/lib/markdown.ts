import { Marked } from "marked";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * お知らせの本文と、試合の注意事項のマークダウン。改行はそのまま改行にする（今までの見た目を変えない）。
 * 書かれた HTML は文字として出し、リンクは http と https だけにする。
 * このシステムの中の画面（origin で始まる URL）へのリンクは同じ画面で開き、外のサイトは別の画面で開く
 * （ホーム画面に追加したアプリから別の画面で開くと、ログインが分かれていてログインの画面になることがあるため）。
 * 画像は、お知らせに載せた画像（/notices/images/番号）だけを出し、ほかのサイトの画像は説明の文字だけ出す
 */
function markedFor(origin: string | undefined) {
  return new Marked({ gfm: true, breaks: true }).use({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      link({ href, tokens }) {
        const label = this.parser.parseInline(tokens);
        if (!/^https?:\/\//i.test(href)) return label;
        if (origin && (href === origin || href.startsWith(`${origin}/`))) return `<a href="${escapeHtml(href)}">${label}</a>`;
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      },
      image({ href, text }) {
        if (!/^\/notices\/images\/\d+$/.test(href)) return escapeHtml(text);
        return `<img src="${href}" alt="${escapeHtml(text)}" loading="lazy">`;
      },
    },
  });
}

/** origin は、このシステムの本番の URL（APP_ORIGIN） */
export function renderMarkdown(body: string, origin?: string): string {
  return markedFor(origin).parse(body, { async: false });
}
