import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import parentDoc from "../docs/保護者向け手順書.md?raw";
import { NOW, clearDb, cookiesFrom, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const noticeId = async (title: string) => (await env.DB.prepare("SELECT id FROM notices WHERE title = ?").bind(title).first<{ id: number }>())!.id;

/** 桜井の保護者が、公開と下書きを 1 件ずつ投稿する */
async function setup() {
  const sakurai = await loginCookie(await makeGuardian(await makeFamily("桜井")));
  await postForm(testApp(), "/notices", { title: "体育館の使い方", body: "", action: "publish" }, sakurai);
  await postForm(testApp(), "/notices", { title: "書きかけ", body: "", action: "draft" }, sakurai);
  return { sakurai, published: await noticeId("体育館の使い方"), draft: await noticeId("書きかけ") };
}

/** ログイン画面から LINE でログインする。cookie はログイン前に受け取ったもの */
async function loginWith(cookie: string) {
  const app = testApp(NOW, { lineUserId: "U-sakurai" });
  const start = await app.request("/auth/line/start", { headers: { cookie } }, env);
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const both = [cookie, cookiesFrom(start)].filter(Boolean).join("; ");
  return app.request(`/auth/line/callback?code=x&state=${state}`, { headers: { cookie: both } }, env);
}

/** LINE アカウントがつながった桜井の保護者 */
async function linkSakurai() {
  const g = await makeGuardian(await makeFamily("桜井"));
  await env.DB.prepare("UPDATE guardians SET line_user_id = 'U-sakurai' WHERE id = ?").bind(g).run();
  return g;
}

describe("リンクをコピー", () => {
  it("公開中のお知らせの本文の画面に、記事の URL を持った「リンクをコピー」が出る", async () => {
    const s = await setup();
    const page = mainOf(await (await get(`/notices/${s.published}`, s.sakurai)).text());
    expect(page).toContain(`<p class="copy-link"><button type="button" class="secondary" data-copy-link="https://minibasket.example/notices/${s.published}">リンクをコピー</button>`);
    expect(page).toContain('<p class="muted" id="copy-link-fail" hidden="">コピーできませんでした。下のリンクを長押ししてコピーしてください。</p>');
    expect(page).toContain(`<input type="url" id="copy-link-url" readonly="" hidden="" value="https://minibasket.example/notices/${s.published}"/>`);
    expect(page).toContain("navigator.clipboard.writeText");
  });

  it("「未読に戻す」「お気に入りにする」の並びには入れず、その下の行に置く（フォームのボタンと高さがずれないように）", async () => {
    const s = await setup();
    const page = mainOf(await (await get(`/notices/${s.published}`, s.sakurai)).text());
    const actions = page.slice(page.indexOf('<div class="actions">'), page.indexOf("</div>", page.indexOf('<div class="actions">')));
    expect(actions).toContain("未読に戻す");
    expect(actions).not.toContain("リンクをコピー");
    expect(page.indexOf("お気に入りにする")).toBeLessThan(page.indexOf("リンクをコピー"));
  });

  it("並びの中のフォームに下の余白を付けない（ブラウザーがフォームに付ける 1em の余白で、下の行との間が空きすぎないように）", async () => {
    const s = await setup();
    expect(await (await get(`/notices/${s.published}`, s.sakurai)).text()).toContain(".actions > form { margin: 0; }");
  });

  it("「コピーしました」は、チェックの印を付けてボタンの右に出す。印は線を描き足す動きで出し、動きを減らす設定の端末では動かさない", async () => {
    const s = await setup();
    const res = await get(`/notices/${s.published}`, s.sakurai);
    const page = await res.text();
    expect(mainOf(page)).toContain(
      '</button><span class="copy-done" id="copy-link-done" role="status" hidden=""><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>コピーしました</span></p>',
    );
    expect(page).toContain(".copy-link { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }");
    expect(page).toContain("@keyframes copy-check { to { stroke-dashoffset: 0; } }");
    expect(page).toContain("@media (prefers-reduced-motion: reduce) { .copy-done, .copy-done svg { animation: none; stroke-dashoffset: 0; } }");
  });

  it("下書きには出さない", async () => {
    const s = await setup();
    const page = mainOf(await (await get(`/notices/${s.draft}`, s.sakurai)).text());
    expect(page).not.toContain("リンクをコピー");
  });
});

describe("リンクから開いてログインした人を、元の画面に戻す", () => {
  it("ログインしていない人が記事を開くと、ログイン画面に移し、開こうとした場所を覚える", async () => {
    const res = await testApp().request("/notices/12?from=line", {}, env);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
    const set = res.headers.get("set-cookie")!;
    expect(set).toContain(`next=${encodeURIComponent("/notices/12?from=line")}`);
    expect(set).toContain("Max-Age=600");
    expect(set).toContain("HttpOnly");
  });

  it("LINE でログインすると、覚えた記事に移り、覚えた場所を消す", async () => {
    await linkSakurai();
    const first = await testApp().request("/notices/12", {}, env);
    const res = await loginWith(cookiesFrom(first));
    expect(res.headers.get("location")).toBe("/notices/12");
    expect(res.headers.get("set-cookie")).toMatch(/next=;/);
  });

  it("覚えた場所がなければ、今までどおりホームに移る", async () => {
    await linkSakurai();
    const res = await loginWith("");
    expect(res.headers.get("location")).toBe("/");
  });

  it("ほかのサイトの URL は覚えていても使わず、ホームに移る", async () => {
    await linkSakurai();
    for (const next of ["//evil.example/x", "https://evil.example/x", "/\\evil.example"]) {
      const res = await loginWith(`next=${encodeURIComponent(next)}`);
      expect(res.headers.get("location")).toBe("/");
    }
  });

  it("送る操作（POST）は覚えない", async () => {
    const res = await postForm(testApp(), "/notices/12/favorite", {});
    expect(res.headers.get("location")).toBe("/login");
    expect(res.headers.get("set-cookie") ?? "").not.toContain("next=");
  });
});

describe("保護者向け手順書", () => {
  it("リンクのコピーのしかたと、ログインのあとにお知らせが開くことを書く", () => {
    expect(parentDoc).toContain("### リンクをコピーする");
    expect(parentDoc).toContain("本文の下の「リンクをコピー」を押します。");
    expect(parentDoc).toContain("LINE でログインすると、そのお知らせが開きます。");
  });
});
