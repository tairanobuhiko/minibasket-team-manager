import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { findGuardianByLineUserId, issueInvite } from "../src/features/families/repo";
import { NOW, clearDb, cookiesFrom, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

type App = ReturnType<typeof testApp>;

/** 招待リンク → LINE の認可画面 → コールバック、の順に進める */
async function loginThroughLine(app: App, token?: string) {
  const r1 = token ? await app.request(`/invite/${token}`, {}, env) : undefined;
  const c1 = r1 ? cookiesFrom(r1) : "";
  const r2 = await app.request("/auth/line/start", { headers: { cookie: c1 } }, env);
  const loc = new URL(r2.headers.get("location")!);
  const state = loc.searchParams.get("state")!;
  const cookie = cookiesFrom(...(r1 ? [r1, r2] : [r2]));
  const r3 = await app.request(`/auth/line/callback?code=x&state=${state}`, { headers: { cookie } }, env);
  return { r1, r2, r3, loc };
}

describe("招待と LINE ログイン", () => {
  it("招待リンク → LINE ログインで家庭に結びつき、ログイン状態になる", async () => {
    const f = await makeFamily("たいら");
    const token = await issueInvite(env.DB, f, NOW);
    const app = testApp(NOW, { lineUserId: "U-abc" });
    const { r1, r3, loc } = await loginThroughLine(app, token);
    expect(await r1!.text()).toContain("LINE でログイン");
    expect(loc.origin + loc.pathname).toBe("https://access.line.me/oauth2/v2.1/authorize");
    expect(loc.searchParams.get("scope")).toBe("openid profile");
    expect(loc.searchParams.get("redirect_uri")).toBe("https://minibasket.example/auth/line/callback");
    expect(r3.status).toBe(302);
    expect(r3.headers.get("location")).toBe("/");
    expect(cookiesFrom(r3)).toContain("sid=");
    const g = await findGuardianByLineUserId(env.DB, "U-abc");
    const row = await env.DB.prepare("SELECT family_id FROM guardians WHERE id = ?").bind(g).first();
    expect(row!.family_id).toBe(f);
  });

  it("一度結びついた LINE アカウントは招待なしでログインできる", async () => {
    const f = await makeFamily("たいら");
    await loginThroughLine(testApp(NOW, { lineUserId: "U-abc" }), await issueInvite(env.DB, f, NOW));
    const { r3 } = await loginThroughLine(testApp(NOW, { lineUserId: "U-abc" }));
    expect(cookiesFrom(r3)).toContain("sid=");
  });

  it("招待は 1 回しか使えない", async () => {
    const token = await issueInvite(env.DB, await makeFamily("たいら"), NOW);
    await loginThroughLine(testApp(NOW, { lineUserId: "U-1" }), token);
    const res = await testApp(NOW).request(`/invite/${token}`, {}, env);
    expect(await res.text()).toContain("招待リンクが使えません");
  });

  it("14 日を過ぎた招待は使えない", async () => {
    const token = await issueInvite(env.DB, await makeFamily("たいら"), NOW);
    const later = new Date(NOW.getTime() + 15 * 86_400_000);
    const res = await testApp(later).request(`/invite/${token}`, {}, env);
    expect(await res.text()).toContain("世話人に新しいリンクをお願いしてください");
  });

  it("同じ家庭に招待を出し直すと、古いリンクは使えない", async () => {
    const f = await makeFamily("たいら");
    const old = await issueInvite(env.DB, f, NOW);
    await issueInvite(env.DB, f, NOW);
    const res = await testApp(NOW).request(`/invite/${old}`, {}, env);
    expect(await res.text()).toContain("招待リンクが使えません");
  });

  it("招待なしで知らない LINE アカウントがログインすると、何も見せずに案内を出す", async () => {
    const { r3 } = await loginThroughLine(testApp(NOW, { lineUserId: "U-stranger" }));
    expect(await r3.text()).toContain("招待リンクから開いてください");
    expect(cookiesFrom(r3)).not.toContain("sid=");
    expect(await findGuardianByLineUserId(env.DB, "U-stranger")).toBeNull();
  });

  it("state が合わないときは 400 で「もう一度ログインしてください」を出す", async () => {
    const res = await testApp(NOW, { lineUserId: "U-abc" }).request("/auth/line/callback?code=x&state=zzz", {}, env);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("もう一度ログインしてください");
  });

  it("LINE 側でキャンセルされたらログイン画面へ戻す", async () => {
    const res = await testApp(NOW).request("/auth/line/callback?error=access_denied&state=x", {}, env);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
  });

  it("LINE から保存するのはユーザー ID と表示名だけで、メールやプロフィール画像の列はない", async () => {
    const cols = await env.DB.prepare("PRAGMA table_info(guardians)").all<{ name: string }>();
    expect(cols.results.map((c) => c.name).sort()).toEqual(
      ["app_admin", "created_at", "family_id", "id", "job", "last_login_at", "line_display_name", "line_user_id", "role"],
    );
  });

  it("招待トークンはハッシュで保存する", async () => {
    const token = await issueInvite(env.DB, await makeFamily("たいら"), NOW);
    const row = await env.DB.prepare("SELECT token_hash FROM invites").first<{ token_hash: string }>();
    expect(row!.token_hash).not.toBe(token);
  });

  it("別の家庭の招待で入り直すと、その家庭に付け替わる", async () => {
    const a = await makeFamily("たいら");
    const b = await makeFamily("おおの");
    await makeGuardian(a);
    await loginThroughLine(testApp(NOW, { lineUserId: "U-move" }), await issueInvite(env.DB, a, NOW));
    await loginThroughLine(testApp(NOW, { lineUserId: "U-move" }), await issueInvite(env.DB, b, NOW));
    const g = await findGuardianByLineUserId(env.DB, "U-move");
    const row = await env.DB.prepare("SELECT family_id FROM guardians WHERE id = ?").bind(g).first();
    expect(row!.family_id).toBe(b);
  });
});

describe("ログインのやり直し", () => {
  it("state が合わなくても招待 cookie は残り、そのままやり直せば家庭に結びつく", async () => {
    const f = await makeFamily("たいら");
    const token = await issueInvite(env.DB, f, NOW);
    const app = testApp(NOW, { lineUserId: "U-retry" });
    const r1 = await app.request(`/invite/${token}`, {}, env);
    const bad = await app.request("/auth/line/callback?code=x&state=zzz", { headers: { cookie: cookiesFrom(r1) } }, env);
    expect(bad.status).toBe(400);
    const cookie = cookiesFrom(r1, bad);
    expect(cookie).toContain("invite=");
    const r2 = await app.request("/auth/line/start", { headers: { cookie } }, env);
    const state = new URL(r2.headers.get("location")!).searchParams.get("state")!;
    const r3 = await app.request(`/auth/line/callback?code=x&state=${state}`, { headers: { cookie: cookiesFrom(r1, bad, r2) } }, env);
    expect(cookiesFrom(r3)).toContain("sid=");
    expect(await findGuardianByLineUserId(env.DB, "U-retry")).not.toBeNull();
  });
});
