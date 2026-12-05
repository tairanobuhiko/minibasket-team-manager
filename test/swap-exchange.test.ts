import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { getPractice, insertPractices, type NewPractice } from "../src/features/practices/repo";
import { DUTY_MODE_SCRIPT } from "../src/features/practices/routes";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const base: NewPractice = {
  date: "2026-12-05",
  startTime: "12:00",
  endTime: "14:45",
  place: "みなみ小",
  division: "all",
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "none",
  bagPickupPlace: "",
  bagPickupDate: "",
  memo: "",
};

/**
 * 今日は 11/27。おおの（自分）の当番は 12/5 と 12/19。
 * 桜井の当番は 11/20（終わった練習）と 12/12 と 12/19（もう 1 枠はおおの）。中島の当番は 12/5（もう 1 枠）と 12/26。
 */
async function setup() {
  const me = await makeFamily("おおの");
  const kuroha = await makeFamily("桜井");
  const nakajima = await makeFamily("中島");
  await insertPractices(env.DB, [
    { ...base, date: "2026-12-05", duty1FamilyId: me, duty2FamilyId: nakajima, bag: "sat", bagPickupPlace: "みなみ小", bagPickupDate: "2026-11-28", bagReceiverSlot: 1 },
    { ...base, date: "2026-12-12", duty1FamilyId: kuroha },
    { ...base, date: "2026-12-19", division: "boys", duty1FamilyId: kuroha, duty2FamilyId: me },
    { ...base, date: "2026-11-20", duty1FamilyId: kuroha },
    { ...base, date: "2026-12-26", duty1FamilyId: nakajima },
  ]);
  const ids = await env.DB.prepare("SELECT id, date FROM practices").all<{ id: number; date: string }>();
  const id = (date: string) => ids.results.find((r) => r.date === date)!.id;
  return {
    me,
    kuroha,
    nakajima,
    mine: id("2026-12-05"),
    kuroha1212: id("2026-12-12"),
    kuroha1219: id("2026-12-19"),
    kuroha1120: id("2026-11-20"),
    nakajima1226: id("2026-12-26"),
    cookie: await loginCookie(await makeGuardian(me)),
  };
}

const pageAs = async (id: number, cookie: string) => (await testApp().request(`/practices/${id}`, { headers: { cookie } }, env)).text();
const exchange = (s: Awaited<ReturnType<typeof setup>>, target: string, cookie = s.cookie) =>
  postForm(testApp(), `/practices/${s.mine}/exchange`, { target }, cookie);
const duties = async (id: number) => {
  const p = (await getPractice(env.DB, id))!;
  return [p.duty1FamilyId, p.duty2FamilyId];
};
const changeCount = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM duty_changes").first<{ n: number }>())!.n;

describe("当番の交換（画面）", () => {
  it("自分の当番の練習に、ほかの家庭の今日以降の当番を、家庭ごと（交代の欄と同じ家庭の順）にまとめて出す。閉じた欄でも相手が分かるよう、家庭の名前も書く", async () => {
    const s = await setup();
    const page = await pageAs(s.mine, s.cookie);
    expect(page).toContain(`<form method="post" action="/practices/${s.mine}/exchange" class="swap" data-exchange-date="12/5(土)" data-exchange-me="おおの">`);
    expect(page).toContain(
      `<optgroup label="中島"><option value="${s.nakajima1226}-1" data-date="12/26(土)">中島 12/26(土) 合同</option></optgroup>` +
        `<optgroup label="桜井"><option value="${s.kuroha1212}-1" data-date="12/12(土)">桜井 12/12(土) 合同</option>` +
        `<option value="${s.kuroha1219}-1" data-date="12/19(土)">桜井 12/19(土) 男子</option></optgroup>`,
    );
    expect(page).not.toContain(`value="${s.kuroha1120}-1"`); // 終わった練習
    expect(page).not.toContain(`value="${s.mine}-2"`); // この練習のもう 1 枠
  });

  it("交換と代わってもらうをラジオボタンで選ぶ。交換を上に置いて既定で選び、代わってもらう欄は押せなくしておく", async () => {
    const s = await setup();
    const page = await pageAs(s.mine, s.cookie);
    const exchangeRadio = '<label class="mode"><input type="radio" name="duty-mode" value="exchange" autocomplete="off" checked=""/>交換する</label>';
    const swapRadio = '<label class="mode"><input type="radio" name="duty-mode" value="swap" autocomplete="off"/>代わってもらう</label>';
    const order = [exchangeRadio, `action="/practices/${s.mine}/exchange"`, swapRadio, `action="/practices/${s.mine}/swap"`].map((x) => page.indexOf(x));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(page).toContain('<fieldset data-mode="exchange">');
    expect(page).toContain('<fieldset data-mode="swap" disabled="">');
    expect(page).toContain(`<script>${DUTY_MODE_SCRIPT}</script>`);
  });

  it("この練習の当番でない世話人と保護者には、交換の欄を出さない", async () => {
    const s = await setup();
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("東野"), "sewanin"));
    const other = await loginCookie(await makeGuardian(await makeFamily("たいら")));
    for (const cookie of [sewanin, other]) {
      const page = await pageAs(s.mine, cookie);
      expect(page).not.toContain("/exchange");
      expect(page).not.toContain('name="duty-mode"');
      expect(page).not.toContain(DUTY_MODE_SCRIPT);
      expect(page).not.toContain('disabled="');
    }
  });

  it("終わった練習の画面には、交換の欄もラジオボタンも出さず、代わってもらう欄は押せるままにする", async () => {
    const s = await setup();
    const page = await pageAs(s.kuroha1120, await loginCookie(await makeGuardian(s.kuroha)));
    expect(page).toContain("/swap");
    expect(page).not.toContain("/exchange");
    expect(page).not.toContain('name="duty-mode"');
    expect(page).not.toContain('disabled="');
  });
});

describe("世話人の家庭の当番の交換", () => {
  it("世話人でも、自分の家庭が当番の練習では交換の欄を出し、交換できる。交代の欄は 2 枠とも、既定で押せなくしておく", async () => {
    const s = await setup();
    const cookie = await loginCookie(await makeGuardian(s.me, "sewanin"));
    const page = await pageAs(s.mine, cookie);
    expect(page).toContain(`action="/practices/${s.mine}/exchange"`);
    expect(page).toContain('name="duty-mode" value="exchange"');
    expect(page.match(/<fieldset data-mode="swap" disabled="">/g)).toHaveLength(2);
    const res = await exchange(s, `${s.kuroha1212}-1`, cookie);
    expect(res.status).toBe(302);
    expect(await duties(s.mine)).toEqual([s.kuroha, s.nakajima]);
    expect(await duties(s.kuroha1212)).toEqual([s.me, null]);
  });
});

describe("当番の交換（送ったとき）", () => {
  it("2 つの練習の当番を入れ替え、バッグの受取も新しい家庭に移る", async () => {
    const s = await setup();
    const res = await exchange(s, `${s.kuroha1212}-1`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/practices/${s.mine}`);
    expect(await duties(s.mine)).toEqual([s.kuroha, s.nakajima]);
    expect(await duties(s.kuroha1212)).toEqual([s.me, null]);
    expect((await getPractice(env.DB, s.mine))!.bagReceiverSlot).toBe(1); // 受取は枠で持つので、桜井に移る
  });

  it("2 つの練習の画面に、それぞれ記録を残す", async () => {
    const s = await setup();
    await exchange(s, `${s.kuroha1212}-1`);
    expect(await pageAs(s.mine, s.cookie)).toContain("おおの さんから 桜井 さんに交代（おおの さんが操作）");
    expect(await pageAs(s.kuroha1212, s.cookie)).toContain("桜井 さんから おおの さんに交代（おおの さんが操作）");
  });

  it("相手の練習のもう 1 枠に自分の家庭がいるときは、どちらも替えずに理由を出す", async () => {
    const s = await setup();
    const res = await exchange(s, `${s.kuroha1219}-1`);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("12/19(土) のもう 1 つの当番に、すでに おおの さんが入っています。");
    expect(await duties(s.mine)).toEqual([s.me, s.nakajima]);
    expect(await duties(s.kuroha1219)).toEqual([s.kuroha, s.me]);
    expect(await changeCount()).toBe(0);
  });

  it("この練習のもう 1 枠に相手の家庭がいるときも、どちらも替えずに理由を出す", async () => {
    const s = await setup();
    const res = await exchange(s, `${s.nakajima1226}-1`);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("12/5(土) のもう 1 つの当番に、すでに 中島 さんが入っています。");
    expect(await duties(s.mine)).toEqual([s.me, s.nakajima]);
    expect(await duties(s.nakajima1226)).toEqual([s.nakajima, null]);
    expect(await changeCount()).toBe(0);
  });

  it("終わった練習、決まっていない枠、自分の家庭の枠とは交換しない", async () => {
    const s = await setup();
    for (const target of [`${s.kuroha1120}-1`, `${s.kuroha1212}-2`, `${s.kuroha1219}-2`, `${s.mine}-2`, "abc"]) {
      const res = await exchange(s, target);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("交換する相手の当番が見つかりません。");
    }
    expect(await changeCount()).toBe(0);
  });

  it("この練習の当番でない世話人と保護者は、交換できない", async () => {
    const s = await setup();
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("東野"), "sewanin"));
    const other = await loginCookie(await makeGuardian(await makeFamily("たいら")));
    for (const cookie of [sewanin, other]) {
      const res = await exchange(s, `${s.kuroha1212}-1`, cookie);
      expect(res.status).toBe(403);
    }
    expect(await changeCount()).toBe(0);
  });
});

describe("交換と代わってもらうの切り替え（スクリプト）", () => {
  it("選んだ方の欄だけ押せるようにし、もう一方は押せなくする", () => {
    type Listener = () => void;
    const radio = (value: string) => ({
      value,
      on: {} as Record<string, Listener>,
      addEventListener(type: string, f: Listener) {
        this.on[type] = f;
      },
    });
    const radios = [radio("exchange"), radio("swap")];
    const fieldset = (mode: string, disabled: boolean) => ({ disabled, getAttribute: () => mode });
    const fieldsets = [fieldset("exchange", false), fieldset("swap", true), fieldset("swap", true)]; // 世話人のように交代の欄が 2 つでも同じ
    const document = { querySelectorAll: (sel: string) => (sel.startsWith("input") ? radios : fieldsets) };
    new Function("document", DUTY_MODE_SCRIPT)(document);

    radios[1].on.change();
    expect(fieldsets.map((f) => f.disabled)).toEqual([true, false, false]);
    radios[0].on.change();
    expect(fieldsets.map((f) => f.disabled)).toEqual([false, true, true]);
  });
});
