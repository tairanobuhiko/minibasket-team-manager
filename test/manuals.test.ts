import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import wranglerText from "../wrangler.jsonc?raw";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const get = (path: string, cookie = "") => testApp().request(path, { headers: { cookie } }, env);
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const parentCookie = async () => loginCookie(await makeGuardian(await makeFamily("桜井")));
const sewaninCookie = async () => loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));

const isPdf = async (res: Response) => new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5)) === "%PDF-";

const PARENT_LINK = '<a href="/manuals/parent.pdf" class="button secondary" target="_blank" rel="noopener">保護者向け手順書を開く</a>';
const SEWANIN_LINK = '<a href="/manuals/sewanin.pdf" class="button secondary" target="_blank" rel="noopener">運用手順書を開く</a>';

describe("手順書の PDF の配信", () => {
  it("手順書の道筋だけ、静的ファイルを返す前にプログラムを通す（役割を確かめるため）", () => {
    // wrangler.jsonc の行の頭のコメントを外してから読む
    const config = JSON.parse(wranglerText.replace(/^\s*\/\/.*$/gm, ""));
    expect(config.assets).toEqual({ directory: "./public", binding: "ASSETS", run_worker_first: ["/manuals/*"] });
  });

  it("保護者向け手順書は、ログインしていなくても開ける", async () => {
    const res = await get("/manuals/parent.pdf");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(await isPdf(res)).toBe(true);
  });

  it("保存するときの名前は日本語の手順書の名前にする", async () => {
    const res = await get("/manuals/parent.pdf");
    expect(res.headers.get("content-disposition")).toBe(`inline; filename*=UTF-8''${encodeURIComponent("保護者向け手順書.pdf")}`);
  });

  it("運用手順書は、世話人なら開ける", async () => {
    const res = await get("/manuals/sewanin.pdf", await sewaninCookie());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(`inline; filename*=UTF-8''${encodeURIComponent("運用手順書.pdf")}`);
    expect(await isPdf(res)).toBe(true);
  });

  it("運用手順書は、ログインしていないとログイン画面に戻し、保護者には見せない", async () => {
    const out = await get("/manuals/sewanin.pdf");
    expect(out.status).toBe(302);
    expect(out.headers.get("location")).toBe("/login");
    const parent = await get("/manuals/sewanin.pdf", await parentCookie());
    expect(parent.status).toBe(403);
    expect(await isPdf(parent)).toBe(false);
  });
});

describe("手順書へのリンク", () => {
  it("ログイン画面に、保護者向け手順書へのリンクがある（運用手順書はない）", async () => {
    const page = mainOf(await (await get("/login")).text());
    expect(page).toContain(PARENT_LINK);
    expect(page).not.toContain("/manuals/sewanin.pdf");
  });

  it("保護者の家庭タブには、保護者向け手順書だけを出す", async () => {
    const page = mainOf(await (await get("/family", await parentCookie())).text());
    expect(page).toContain("<h2>手順書</h2>");
    expect(page).toContain(PARENT_LINK);
    expect(page).not.toContain("/manuals/sewanin.pdf");
  });

  it("世話人の家庭タブには、保護者向け手順書と運用手順書の両方を出す", async () => {
    const page = mainOf(await (await get("/family", await sewaninCookie())).text());
    expect(page).toContain(PARENT_LINK);
    expect(page).toContain(SEWANIN_LINK);
  });
});
