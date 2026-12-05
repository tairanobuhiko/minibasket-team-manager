import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import manifestText from "../public/manifest.webmanifest?raw";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const text = async (path: string, cookie = "") => (await testApp().request(path, { headers: { cookie } }, env)).text();
const headOf = (page: string) => page.slice(page.indexOf("<head>"), page.indexOf("</head>"));
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const parentCookie = async () => loginCookie(await makeGuardian(await makeFamily("桜井")));

describe("Web アプリの説明（manifest）", () => {
  it("すべての画面の head で manifest を読み込む（ログイン前も）", async () => {
    const cookie = await parentCookie();
    for (const page of [await text("/login"), await text("/", cookie)]) {
      expect(headOf(page)).toContain('<link rel="manifest" href="/manifest.webmanifest"/>');
    }
  });

  it("名前、開くページ、表示のしかた、192px と 512px のアイコンを書く（Android の Chrome がインストールの案内を出す条件）", () => {
    const m = JSON.parse(manifestText);
    expect(m.name).toBe("〇〇ミニバス");
    expect(m.short_name).toBe("ミニバス");
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.icons).toEqual([
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ]);
  });
});

describe("ホーム画面に追加する案内", () => {
  it("ホームに、はじめは隠した案内のカードがあり、iPhone、Android、LINE の中のブラウザの手順を持つ", async () => {
    const page = mainOf(await text("/", await parentCookie()));
    expect(page).toContain('<div class="card install-guide" id="install-guide" hidden="">');
    expect(page).toContain("ホーム画面に追加すると、次から 1 回で開けます");
    for (const os of ["ios", "android", "line"]) {
      expect(page).toContain(`<div data-os="${os}" hidden="">`);
    }
    expect(page).toContain('<button type="button" id="install-button" hidden="">ホーム画面に追加する</button>');
    expect(page).toContain('<a id="open-external" class="button secondary" href="/?openExternalBrowser=1">Safari や Chrome で開く</a>');
    expect(page).toContain('<button type="button" id="install-close" class="secondary small">閉じる</button>');
  });

  it("案内を出すかどうかは端末で決める（ホーム画面から開いたときと、閉じた端末では出さない）", async () => {
    const page = mainOf(await text("/", await parentCookie()));
    expect(page).toContain('matchMedia("(display-mode: standalone)")');
    expect(page).toContain("navigator.standalone");
    expect(page).toContain('localStorage.getItem("install-guide-closed")');
    expect(page).toContain("beforeinstallprompt");
    expect(page).toContain("openExternalBrowser");
  });

  it("案内のスクリプトは、ブラウザが JavaScript として読める（書き方の誤りで動かないことがない）", async () => {
    const page = mainOf(await text("/", await parentCookie()));
    const start = page.indexOf("<script>", page.indexOf('id="install-guide"')) + "<script>".length;
    const code = page.slice(start, page.indexOf("</script>", start));
    expect(code).toContain("install-guide");
    expect(() => new Function(code)).not.toThrow();
    expect(code).toContain("/\\bLine\\//.test(ua)");
  });

  it("ホームのほかの画面とログイン画面には出さない", async () => {
    const cookie = await parentCookie();
    for (const page of [await text("/notices", cookie), await text("/schedule", cookie), await text("/login")]) {
      expect(page).not.toContain('id="install-guide"');
    }
  });
});
