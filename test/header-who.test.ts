import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();
const headerOf = (page: string) => page.slice(page.indexOf("<header>"), page.indexOf("</header>"));

describe("ヘッダー右上の家庭名", () => {
  it("人のアイコン、名前、世話人のバッジを並べ、押すと家庭タブに移る", async () => {
    const header = headerOf(await get("/", await loginCookie(await makeGuardian(await makeFamily("桜井"), "sewanin"))));
    expect(header).toContain('<a class="who" href="/family">');
    expect(header).toContain('<svg class="who-icon" viewBox="0 0 24 24" aria-hidden="true">');
    expect(header).toContain('<span class="who-name">桜井 さん</span><span class="chip">世話人</span></a>');
    expect(header).not.toContain("（世話人）");
  });

  it("世話人でも係でもない人には、バッジを出さない", async () => {
    const header = headerOf(await get("/", await loginCookie(await makeGuardian(await makeFamily("中島")))));
    expect(header).toContain('<span class="who-name">中島 さん</span></a>');
    expect(header).not.toContain('class="chip"');
  });

  it("名前とバッジを横に並べ、長い名前は名前の側で省略する", async () => {
    const page = await get("/", await loginCookie(await makeGuardian(await makeFamily("中島"))));
    expect(page).toContain("header .who { display: flex; align-items: center; gap: 8px; min-width: 0;");
    expect(page).toContain("header .who-name { overflow: hidden; text-overflow: ellipsis; }");
    expect(page).toContain("header .who .chip { flex: none; }");
  });
});
