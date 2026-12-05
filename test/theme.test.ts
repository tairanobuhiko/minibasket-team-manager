import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie = "") => (await testApp().request(path, { headers: { cookie } }, env)).text();
const htmlTag = (page: string) => page.match(/<html[^>]*>/)![0];

describe("表示モード", () => {
  it("家庭の画面に表示モードの欄があり、初期値は「端末の設定に合わせる」", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平")));
    const page = await get("/family", cookie);
    expect(page).toContain('action="/settings/theme"');
    expect(page).toMatch(/<input type="radio" name="theme" value="auto" checked=""\/>/);
    expect(page).toContain("ライト");
    expect(page).toContain("ダーク");
    expect(page.indexOf("表示モード")).toBeLessThan(page.indexOf('action="/logout"'));
  });

  it("ダークを選ぶと、端末に 1 年残る cookie が付き、家庭の画面に戻る", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平")));
    const res = await postForm(testApp(), "/settings/theme", { theme: "dark" }, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/family");
    const set = res.headers.getSetCookie().find((c) => c.startsWith("theme="))!;
    expect(set).toContain("theme=dark");
    expect(set).toContain("Max-Age=31536000");
    expect(set).toContain("Path=/");
    const page = await get("/family", `${cookie}; theme=dark`);
    expect(page).toMatch(/<input type="radio" name="theme" value="dark" checked=""\/>/);
  });

  it("選べない値は受け付けない", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平")));
    const res = await postForm(testApp(), "/settings/theme", { theme: "purple" }, cookie);
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("theme="))).toBe(false);
  });

  it("ログインしていないと表示モードは変えられない", async () => {
    const res = await postForm(testApp(), "/settings/theme", { theme: "dark" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
  });

  it("cookie がダークなら、最初からダークの印と帯の色で画面を返す（ログイン画面も）", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平")));
    for (const [path, c] of [["/", `${cookie}; theme=dark`], ["/login", "theme=dark"]]) {
      const page = await get(path, c);
      expect(htmlTag(page)).toContain('data-theme="dark"');
      expect(page).toMatch(/<meta name="theme-color" content="#121614"\s*\/?>/);
    }
  });

  it("cookie がライトなら、端末がダークでもライトの印を付ける", async () => {
    const page = await get("/login", "theme=light");
    expect(htmlTag(page)).toContain('data-theme="light"');
    expect(page).toMatch(/<meta name="theme-color" content="#ffffff"\s*\/?>/);
  });

  it("cookie がないか「端末の設定に合わせる」なら印を付けず、帯の色は端末の設定で切り替える", async () => {
    for (const c of ["", "theme=auto", "theme=purple"]) {
      const page = await get("/login", c);
      expect(htmlTag(page)).not.toContain("data-theme");
      expect(page).toContain('<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"');
      expect(page).toContain('<meta name="theme-color" content="#121614" media="(prefers-color-scheme: dark)"');
    }
  });

  it("ログアウトしても表示モードの cookie は消さない", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平")));
    const res = await postForm(testApp(), "/logout", {}, `${cookie}; theme=dark`);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("theme="))).toBe(false);
  });

  it("暗い色の組は、端末の設定がダークのときと、ダークを選んだときの両方に効く", async () => {
    const page = await get("/login");
    expect(page).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{/);
    expect(page).toMatch(/:root\[data-theme="dark"\] \{/);
  });

  it("色の変数の定義より後ろの CSS には、色を直接書かない", async () => {
    const page = await get("/login");
    const css = page.slice(page.indexOf("<style>"), page.indexOf("</style>"));
    const rules = css.slice(css.indexOf("/* ここから部品 */"));
    expect(rules.length).toBeGreaterThan(1000);
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});
