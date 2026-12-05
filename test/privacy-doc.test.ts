import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import readme from "../README.md?raw";
import doc from "../docs/個人情報の取り扱い.md?raw";
import opsDoc from "../docs/運用手順書.md?raw";
import parentDoc from "../docs/保護者向け手順書.md?raw";
import { createSession } from "../src/auth/session";
import { issueInvite, removeGuardian } from "../src/features/families/repo";
import { isKanaName } from "../src/lib/names";
import { NOW, clearDb, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

// 個人情報の取り扱いの資料に書いた約束が、実際の動きと合っているかを確かめる（仕組みを変えたら資料も直す）
describe("個人情報の取り扱いの資料と、実際の動き", () => {
  it("子どもの名前はひらがなとカタカナだけで、漢字は受け付けない", () => {
    expect(doc).toContain("子どもの名前は、ひらがなとカタカナだけを受け付けます。漢字は受け付けません。");
    expect(isKanaName("さくらい ショー")).toBe(true);
    expect(isKanaName("桜井 翔")).toBe(false);
  });

  it("LINE から受け取るのは、人を見分ける番号と表示名だけ（メールアドレスは求めない）", async () => {
    expect(doc).toContain("LINE の表示名");
    expect(doc).toContain("LINE のプロフィール画像");
    const res = await testApp().request("/auth/line/start", {}, env);
    const scope = new URL(res.headers.get("location")!).searchParams.get("scope");
    expect(scope).toBe("openid profile");
  });

  it("LINE の表示名は、ログインした家庭のみんなが連絡先名簿で見られる（世話人だけ、とは書かない）", () => {
    expect(doc).toContain("| LINE の表示名 | 見られる（連絡先名簿） | 見られる |");
    for (const [name, text] of Object.entries({ doc, opsDoc, parentDoc, readme })) {
      expect(text, name).not.toMatch(/世話人の画面にだけ|ほかの家庭には見えません/);
    }
  });

  it("お知らせの画像（地図や案内など）を受け取り、子どもが写った写真は載せない。写真は子どもの画像だけ、とは書かない", () => {
    expect(doc).toContain("| お知らせの画像（地図や案内など） | お知らせを投稿した人 |");
    expect(doc).toContain("長い辺 1280px");
    for (const [name, text] of Object.entries({ doc, opsDoc, parentDoc })) {
      expect(text, name).toContain("子どもが写った写真は載せません");
    }
    for (const [name, text] of Object.entries({ doc, opsDoc, parentDoc, readme })) {
      expect(text, name).not.toMatch(/子どもの画像のほか(は|の写真は)載せません|載せる写真は、子どもの画像（任意）だけです|画像は、まだ載せられません/);
    }
  });

  it("お気に入りの記録を受け取り、本人だけが見られ、お知らせと一緒に消える。未読に戻すと開いた記録が消える", () => {
    expect(doc).toContain("| お気に入りにしたお知らせ | 家庭 | あとで読み返すお知らせを、一覧の上にまとめて出すため |");
    expect(doc).toContain("| お気に入りにしたお知らせ | 見られない（本人だけが見られる） | 見られない |");
    expect(doc).toContain("| お気に入りの記録 | お知らせと一緒に消えます。お気に入りでも、お知らせが消えるときに一緒に消えます |");
    expect(doc).toContain("お知らせを開いた記録は、本人が「未読に戻す」を押すと消えます。");
    expect(parentDoc).toContain("「未読に戻す」");
    expect(parentDoc).toContain("「お気に入りにする」");
    expect(parentDoc).toContain("お知らせの一覧の各行の右上や、本文の画面のタイトルの右にある星（☆）を押しても、お気に入りにできます。");
    expect(parentDoc).toContain("お気に入りでも、常設でないお知らせは、最後に直してから 1 年たつと消えます。");
    expect(opsDoc).toContain("保護者が自分で「未読に戻す」を押すと、その人は開いていない扱いになります。");
  });

  it("下書きと、直したり下書きに戻したりすると全員が未読に戻ることを書き、未読に戻らないとは書かない", () => {
    expect(doc).toContain("お知らせを直して「保存する」か「投稿する」を押したときも、そのお知らせを開いた記録は全員分消えます（「未読に戻さずに保存」「未読に戻さずに投稿」を押したときは消えません）。");
    expect(opsDoc).toContain("### 下書きで保存する");
    expect(opsDoc).toContain("「下書きで保存」を押します。");
    expect(opsDoc).toContain("「下書きに戻す」");
    expect(opsDoc).toContain("直して「保存する」を押すと、全員が未読に戻ります。");
    expect(opsDoc).toContain("「未読に戻さずに保存」");
    expect(opsDoc).toContain("「未読に戻さずに投稿」");
    expect(parentDoc).toContain("お知らせが直されると、開いたことのあるお知らせにも、また赤い丸の印が付くことがあります。");
    for (const [name, text] of Object.entries({ doc, opsDoc, parentDoc, readme })) {
      expect(text, name).not.toContain("直しても、すでに開いた人の画面は未読に戻りません");
    }
  });

  it("お知らせはだれでも投稿でき、直すのと消すのは投稿した家庭の人と世話人だけ。既読の家庭の数はみんな、家庭の名前は投稿した家庭の人と世話人が見られる", () => {
    expect(doc).toContain("| お知らせの既読状況（既読の家庭の数） | 見られる | 見られる |");
    expect(doc).toContain("| お知らせの既読状況（既読と未読の家庭の名前） | 投稿した家庭の人だけが見られる | 見られる |");
    for (const [name, text] of Object.entries({ opsDoc, parentDoc })) {
      expect(text, name).toContain("お知らせは、ログインした人ならだれでも投稿できます。");
      expect(text, name).toContain("直したり消したりできるのは、投稿した家庭の人と世話人だけです。");
    }
    expect(parentDoc).toContain("## 12. お知らせを見る");
    expect(parentDoc).toContain("### お知らせを投稿する");
    for (const [name, text] of Object.entries({ doc, opsDoc, parentDoc, readme })) {
      expect(text, name).not.toMatch(/「お知らせの投稿」|お知らせを投稿できるのは世話人だけ|見え方を確かめる/);
    }
  });

  it("運用手順書に、日時を決めて投稿する（予約投稿）の使い方を書く", () => {
    expect(opsDoc).toContain("### 日時を決めて投稿する");
    expect(opsDoc).toContain("「予約する日時（日本時間）」に日時を入れ、「日時を決めて投稿する」を押します。");
    expect(opsDoc).toContain("今より前の日時を入れると「今より後の日時を入れてください。」と出て、予約されません。");
    expect(opsDoc).toContain("予約できるのは、まだ保護者に出ていないお知らせだけです。");
    expect(opsDoc).toContain("予約した日時になっても、LINE にもスマホにも通知は届きません。");
  });

  it("運用手順書の冒頭の囲みに、当番表係ができるのは 3. の操作だけと書き、任命のしかたも書く", () => {
    const top = opsDoc.slice(0, opsDoc.indexOf("## 1."));
    expect(top).toContain("> **当番表係の方へ**");
    expect(top).toContain("当番表係ができるのは「3. 練習と当番を登録する（1 か月分）」の操作だけです。");
    expect(top).toContain("運用手順書が出るのは世話人と当番表係だけで");
    expect(opsDoc).toContain("## 3. 練習と当番を登録する（1 か月分）");
    expect(opsDoc).toContain("### 当番表係にする・外す");
    expect(opsDoc).toContain("「当番表係にする」を押します。");
    expect(opsDoc).toContain("世話人には当番表係を付けられません");
  });

  it("見られる範囲に、当番表係は世話人だけの情報を見られないと書く", () => {
    expect(doc).toContain("当番表係（当番表を作る係の人）は");
    expect(doc).toContain("「世話人だけ」の欄の情報は見られません。");
  });

  it("ログインした状態は 60 日で切れる", async () => {
    expect(doc).toContain("ログインした状態は 60 日続きます");
    const g = await makeGuardian(await makeFamily("桜井"));
    await createSession(env.DB, g, NOW);
    const row = await env.DB.prepare("SELECT expires_at FROM sessions").first<{ expires_at: string }>();
    expect(new Date(row!.expires_at).getTime() - NOW.getTime()).toBe(60 * 86_400_000);
  });

  it("招待リンクは 14 日で使えなくなる", async () => {
    expect(doc).toContain("14 日で使えなくなります");
    await issueInvite(env.DB, await makeFamily("桜井"), NOW);
    const row = await env.DB.prepare("SELECT expires_at FROM invites").first<{ expires_at: string }>();
    expect(new Date(row!.expires_at).getTime() - NOW.getTime()).toBe(14 * 86_400_000);
  });

  it("LINE アカウントを外すと、そのアカウントのログインした状態も消える", async () => {
    expect(doc).toContain("「この LINE アカウントを外す」");
    const f = await makeFamily("桜井");
    await makeGuardian(f, "sewanin");
    const g = await makeGuardian(f);
    await createSession(env.DB, g, NOW);
    await removeGuardian(env.DB, g);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>())!.n).toBe(0);
  });
});
