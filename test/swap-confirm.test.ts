import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertPractices } from "../src/features/practices/repo";
import { DUTY_CONFIRM_SCRIPT } from "../src/features/practices/routes";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

/** 当番 1 は桜井、当番 2 は未定の練習 */
async function setup() {
  const kuroha = await makeFamily("桜井");
  await makeFamily("中島");
  await insertPractices(env.DB, [
    {
      date: "2026-12-05",
      startTime: "12:00",
      endTime: "14:45",
      place: "みなみ小",
      division: "all",
      duty1FamilyId: kuroha,
      duty2FamilyId: null,
      bag: "none",
      bagPickupPlace: "",
      bagPickupDate: "",
      memo: "",
    },
  ]);
  const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
  return { id, kuroha };
}

const pageAs = async (id: number, cookie: string) => (await testApp().request(`/practices/${id}`, { headers: { cookie } }, env)).text();

const DIALOG =
  '<dialog id="duty-confirm" class="confirm" aria-labelledby="duty-confirm-title"><p id="duty-confirm-title" class="title"></p>' +
  '<p class="line1"></p><p class="line2"></p><div class="row"><button type="button" class="secondary cancel">キャンセル</button>' +
  '<button type="button" class="ok">確定する</button></div></dialog>';

describe("当番を替える前の確かめの窓（画面）", () => {
  it("交代のフォームに、練習の日付と今の家庭の名前の印を付け、確かめの窓とスクリプトを入れる", async () => {
    const s = await setup();
    const page = await pageAs(s.id, await loginCookie(await makeGuardian(await makeFamily("東野"), "sewanin")));
    expect(page).toContain('data-swap-date="12/5(土)" data-swap-from="桜井"');
    expect(page).toContain('data-swap-date="12/5(土)" data-swap-from=""'); // 未定の枠
    expect(page).toContain(DIALOG);
    expect(page).toContain(`<script>${DUTY_CONFIRM_SCRIPT}</script>`);
  });

  it("説明の文は、相手と先に話をつけることだけにする（押したあとに確かめの窓が出るので、すぐ替わるとは書かない）", async () => {
    const s = await setup();
    const page = await pageAs(s.id, await loginCookie(await makeGuardian(s.kuroha)));
    expect(page).toContain('<p class="muted">交代や交換をする相手とは、先に LINE で話をつけてください。</p>');
    expect(page).not.toContain("押すとすぐに入れ替わります");
  });

  it("保護者の画面にも入れる", async () => {
    const s = await setup();
    const page = await pageAs(s.id, await loginCookie(await makeGuardian(s.kuroha)));
    expect(page).toContain('data-swap-date="12/5(土)" data-swap-from="桜井"');
    expect(page).toContain(DIALOG);
    expect(page).toContain(`<script>${DUTY_CONFIRM_SCRIPT}</script>`);
  });

  it("交代の欄がない画面には入れない", async () => {
    const s = await setup();
    const page = await pageAs(s.id, await loginCookie(await makeGuardian(await makeFamily("たいら"))));
    expect(page).not.toContain("data-swap-date");
    expect(page).not.toContain("duty-confirm");
  });
});

describe("当番を替える前の確かめの窓（スクリプト）", () => {
  type Listener = (e?: { preventDefault: () => void }) => void;
  const part = () => ({
    textContent: "",
    hidden: false,
    on: {} as Record<string, Listener>,
    addEventListener(type: string, f: Listener) {
      this.on[type] = f;
    },
  });

  /**
   * 交代か交換のフォームを 1 つ置いて送る。窓を出せない古いブラウザーは withDialog: false
   * 交代: 選べる家庭は中島と東野で、東野を選んでいる。交換: 桜井の 12/12 を選んでいる
   */
  function submit(attrs: Record<string, string>, opts: { withDialog?: boolean } = {}) {
    const parts = { title: part(), line1: part(), line2: part(), ok: part(), cancel: part() };
    const dialog = {
      open: false,
      querySelector: (sel: string) => parts[sel.slice(1) as keyof typeof parts],
      showModal: opts.withDialog === false ? undefined : () => (dialog.open = true),
      close: () => (dialog.open = false),
    };
    const exchange = { text: "桜井 12/12(土) 合同", getAttribute: () => "12/12(土)", parentNode: { label: "桜井" } };
    const options = "data-exchange-date" in attrs ? [exchange] : [{ text: "中島" }, { text: "東野" }];
    let submitted = 0;
    const form = {
      on: {} as Record<string, Listener>,
      getAttribute: (name: string) => attrs[name] ?? null,
      querySelector: () => ({ options, selectedIndex: options.length - 1 }),
      addEventListener(type: string, f: Listener) {
        this.on[type] = f;
      },
      submit: () => (submitted += 1),
    };
    const document = { getElementById: () => dialog, querySelectorAll: () => [form] };
    new Function("document", DUTY_CONFIRM_SCRIPT)(document);
    let stopped = false;
    form.on.submit?.({ preventDefault: () => (stopped = true) }); // 見張りを付けていなければ、ブラウザーはそのまま送る
    const text = () => ({
      title: parts.title.textContent,
      lines: [parts.line1.textContent, ...(parts.line2.hidden ? [] : [parts.line2.textContent])],
    });
    return { dialog, parts, stopped, text, submitted: () => submitted };
  }

  const SWAP = { "data-swap-date": "12/5(土)", "data-swap-from": "桜井" };
  const FILL = { "data-swap-date": "12/5(土)", "data-swap-from": "" };
  const EXCHANGE = { "data-exchange-date": "12/5(土)", "data-exchange-me": "おおの" };

  it("交代では、送るのを止めて窓を開き、だれからだれに替わるかを出す（窓のボタンはどれも「確定する」）", () => {
    const r = submit(SWAP);
    expect(r.stopped).toBe(true);
    expect(r.dialog.open).toBe(true);
    expect(r.text()).toEqual({ title: "当番を交代します", lines: ["12/5(土) 桜井 → 東野"] });
  });

  it("未定の枠では、選んだ家庭を入れることを出す", () => {
    expect(submit(FILL).text()).toEqual({ title: "当番に入れます", lines: ["12/5(土) 東野 さんを入れます"] });
  });

  it("交換では、2 つの練習で何がどう替わるかを 2 行で出す", () => {
    expect(submit(EXCHANGE).text()).toEqual({
      title: "当番を交換します",
      lines: ["12/5(土) おおの → 桜井", "12/12(土) 桜井 → おおの"],
    });
  });

  it("窓のボタンを押すと窓を閉じて送り、「キャンセル」なら閉じるだけで送らない", () => {
    const ok = submit(SWAP);
    ok.parts.ok.on.click();
    expect(ok.dialog.open).toBe(false);
    expect(ok.submitted()).toBe(1);
    ok.parts.ok.on.click(); // 2 回押しても 1 回だけ送る
    expect(ok.submitted()).toBe(1);

    const cancel = submit(SWAP);
    cancel.parts.cancel.on.click();
    expect(cancel.dialog.open).toBe(false);
    expect(cancel.submitted()).toBe(0);
  });

  it("窓を出せない古いブラウザーでは、止めずにそのまま送る", () => {
    expect(submit(SWAP, { withDialog: false }).stopped).toBe(false);
  });
});
