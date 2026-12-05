import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { issueInvite } from "../src/features/families/repo";
import { NOW, clearDb, cookiesFrom, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

type App = ReturnType<typeof testApp>;

/** （招待リンク →）LINE の認可画面 → コールバック、の順に進める */
async function loginThroughLine(app: App, token?: string) {
  const r1 = token ? await app.request(`/invite/${token}`, {}, env) : undefined;
  const r2 = await app.request("/auth/line/start", { headers: { cookie: r1 ? cookiesFrom(r1) : "" } }, env);
  const state = new URL(r2.headers.get("location")!).searchParams.get("state")!;
  const cookie = cookiesFrom(...(r1 ? [r1, r2] : [r2]));
  return app.request(`/auth/line/callback?code=x&state=${state}`, { headers: { cookie } }, env);
}

const nameOf = async (lineUserId: string) =>
  (await env.DB.prepare("SELECT line_display_name AS n FROM guardians WHERE line_user_id = ?").bind(lineUserId).first<{ n: string | null }>())!.n;
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));

describe("LINE の表示名", () => {
  it("ログインすると LINE の表示名を保存し、次のログインで新しい表示名に書き換える", async () => {
    const f = await makeFamily("桜井");
    await loginThroughLine(testApp(NOW, { lineUserId: "U-mother", lineDisplayName: "さくらい母" }), await issueInvite(env.DB, f, NOW));
    expect(await nameOf("U-mother")).toBe("さくらい母");
    await loginThroughLine(testApp(NOW, { lineUserId: "U-mother", lineDisplayName: "さくらい ママ" }));
    expect(await nameOf("U-mother")).toBe("さくらい ママ");
  });

  it("LINE から表示名が届かなかったときは、前の表示名のままにする", async () => {
    const f = await makeFamily("桜井");
    await loginThroughLine(testApp(NOW, { lineUserId: "U-mother", lineDisplayName: "さくらい母" }), await issueInvite(env.DB, f, NOW));
    await loginThroughLine(testApp(NOW, { lineUserId: "U-mother" }));
    expect(await nameOf("U-mother")).toBe("さくらい母");
  });

  it("長すぎる表示名は 100 文字までにして保存する", async () => {
    const f = await makeFamily("桜井");
    await loginThroughLine(testApp(NOW, { lineUserId: "U-long", lineDisplayName: "あ".repeat(150) }), await issueInvite(env.DB, f, NOW));
    expect(await nameOf("U-long")).toBe("あ".repeat(100));
  });

  it("世話人の家庭の画面で、保護者の欄に表示名を出し、まだ表示名がない人は「保護者 2」のように出す", async () => {
    const f = await makeFamily("桜井");
    await makeChild(f, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
    await loginThroughLine(testApp(NOW, { lineUserId: "U-mother", lineDisplayName: "さくらい母" }), await issueInvite(env.DB, f, NOW));
    await makeGuardian(f);
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
    const page = mainOf(await (await testApp().request(`/admin/families/${f}`, { headers: { cookie: sewanin } }, env)).text());
    expect(page).toContain("さくらい母");
    expect(page).toContain("保護者 2");
    expect(page).not.toContain("保護者 1");
  });

  it("保護者の画面（自分の家庭、ホーム）には表示名を出さない", async () => {
    const f = await makeFamily("桜井");
    await makeChild(f, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
    const res = await loginThroughLine(testApp(NOW, { lineUserId: "U-mother", lineDisplayName: "さくらい母" }), await issueInvite(env.DB, f, NOW));
    const cookie = cookiesFrom(res);
    for (const path of ["/", "/family"]) {
      const page = await (await testApp().request(path, { headers: { cookie } }, env)).text();
      expect(page, path).not.toContain("さくらい母");
    }
  });
});
