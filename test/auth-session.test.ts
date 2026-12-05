import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createSession, loadUser } from "../src/auth/session";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

it("ログインしていないと /login へ飛ばされ、ログイン画面に Jimdo へのリンクがある", async () => {
  const app = testApp();
  const res = await app.request("/", {}, env);
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("/login");
  const page = await (await app.request("/login", {}, env)).text();
  expect(page).toContain("LINE でログイン");
  expect(page).toContain("https://example.com");
});

it("ログインすると家庭名つきのホームが開き、最終ログイン日時が入る", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const res = await testApp().request("/", { headers: { cookie: await loginCookie(g) } }, env);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("たいら");
  const row = await env.DB.prepare("SELECT last_login_at FROM guardians WHERE id = ?").bind(g).first();
  expect(row!.last_login_at).not.toBeNull();
});

it("60 日を過ぎたセッションは使えない", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const sid = await createSession(env.DB, g, new Date("2026-01-01T00:00:00Z"));
  expect(await loadUser(env.DB, sid, new Date("2026-03-01T00:00:00Z"))).not.toBeNull();
  expect(await loadUser(env.DB, sid, new Date("2026-03-03T00:00:00Z"))).toBeNull();
});

it("セッション ID はハッシュで保存し、生の値は DB にない", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const sid = await createSession(env.DB, g, new Date());
  const row = await env.DB.prepare("SELECT id_hash FROM sessions").first<{ id_hash: string }>();
  expect(row!.id_hash).not.toBe(sid);
  expect(row!.id_hash).toMatch(/^[0-9a-f]{64}$/);
});

it("保護者は管理画面を開けない", async () => {
  const g = await makeGuardian(await makeFamily("たいら"), "parent");
  const res = await testApp().request("/admin/families", { headers: { cookie: await loginCookie(g) } }, env);
  expect(res.status).toBe(403);
  expect(await res.text()).toContain("世話人だけが使える画面です");
});

it("DEV_LOGIN がないと開発用ログインは 404", async () => {
  const res = await testApp().request("/dev/login/1", {}, env);
  expect(res.status).toBe(404);
});

it("POST /logout でセッションが消える", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const cookie = await loginCookie(g);
  const app = testApp();
  const out = await postForm(app, "/logout", {}, cookie);
  expect(out.status).toBe(302);
  expect(out.headers.get("location")).toBe("/login");
  const res = await app.request("/", { headers: { cookie } }, env);
  expect(res.status).toBe(302);
});

it("別のサイトからの POST は受け付けない", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const res = await testApp().request(
    "/logout",
    {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
        cookie: await loginCookie(g),
      },
      body: "",
    },
    env,
  );
  expect(res.status).toBe(403);
});

it("DEV_LOGIN があっても、本番（https）の URL では開発用ログインは 404", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const res = await testApp().request(`/dev/login/${g}`, {}, { ...env, DEV_LOGIN: "1" });
  expect(res.status).toBe(404);
});

it("手元（http://localhost）で DEV_LOGIN=1 なら開発用ログインが使える", async () => {
  const g = await makeGuardian(await makeFamily("たいら"));
  const res = await testApp().request(`/dev/login/${g}`, {}, { ...env, DEV_LOGIN: "1", APP_ORIGIN: "http://localhost:8787" });
  expect(res.status).toBe(302);
});

describe("画面の下のタブ", () => {
  const tabsOf = (page: string) => page.match(/<nav class="tabs"[\s\S]*?<\/nav>/)?.[0] ?? "";

  it("保護者には ホーム・予定・動画・家庭 の 4 つのタブが出て、管理は出ない", async () => {
    const g = await makeGuardian(await makeFamily("たいら"), "parent");
    const tabs = tabsOf(await (await testApp().request("/", { headers: { cookie: await loginCookie(g) } }, env)).text());
    for (const href of ['href="/"', 'href="/schedule"', 'href="/videos"', 'href="/family"']) expect(tabs).toContain(href);
    expect(tabs).not.toContain('href="/admin"');
  });

  it("世話人には 管理 のタブも出る", async () => {
    const g = await makeGuardian(await makeFamily("たいら"), "sewanin");
    const tabs = tabsOf(await (await testApp().request("/", { headers: { cookie: await loginCookie(g) } }, env)).text());
    expect(tabs).toContain('href="/admin"');
  });

  it("ログアウトはタブに出さず、自分の家庭の画面に出す", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら")));
    const home = await (await testApp().request("/", { headers: { cookie } }, env)).text();
    expect(home).not.toContain('action="/logout"');
    const family = await (await testApp().request("/family", { headers: { cookie } }, env)).text();
    expect(family).toContain('action="/logout"');
  });

  it("ログイン前の画面にはタブを出さない", async () => {
    const page = await (await testApp().request("/login", {}, env)).text();
    expect(page).not.toContain('class="tabs"');
  });
});

it("画面に埋め込んだ CSS の引用符はそのまま出る（書き換えられると書体やタブの印が効かない）", async () => {
  const page = await (await testApp().request("/login", {}, env)).text();
  expect(page).toContain('"Hiragino Sans"');
  expect(page).toContain('a[aria-current="page"]');
  expect(page).not.toMatch(/<style>[^<]*&quot;/);
});
