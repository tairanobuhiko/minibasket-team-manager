import { Marked } from "marked";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * お知らせの本文のマークダウン。改行はそのまま改行にする（今までの本文の見た目を変えない）。
 * 本文に書かれた HTML は文字として出し、リンクは http と https だけにする。
 * 画像は、お知らせに載せた画像（/notices/images/番号）だけを出し、ほかのサイトの画像は説明の文字だけ出す
 */
const marked = new Marked({ gfm: true, breaks: true }).use({
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (!/^https?:\/\//i.test(href)) return label;
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    },
    image({ href, text }) {
      if (!/^\/notices\/images\/\d+$/.test(href)) return escapeHtml(text);
      return `<img src="${href}" alt="${escapeHtml(text)}" loading="lazy">`;
    },
  },
});

export function renderMarkdown(body: string): string {
  return marked.parse(body, { async: false });
}
