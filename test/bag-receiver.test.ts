import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0008_practices_bag_receiver.sql?raw";
import { parsePracticeRows } from "../src/features/practices/paste";
import { getPractice, insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();

const fams = [
  { id: 1, displayName: "桜井" },
  { id: 2, displayName: "中島" },
  { id: 3, displayName: "鈴木（茉）" },
];

describe("当番表の ○ を、バッグを受け取る当番として読む", () => {
  const sheet = [
    "12/7(月)\t合同\tみなみ小\t16:00 ～ 18:15\t○桜井 ・ 中島\tみなみ小\t11/30(月)\t月バック",
    "12/14(月)\t合同\tみなみ小\t16:00 ～ 18:15\t桜井 ・ 〇鈴木(茉)\tみなみ小\t12/7(月)\t月バック",
    "12/27(日)\t敗退時\tみなみ小\t10:00 ～ 12:00\t○中島 ・ 桜井\tみなみ小\t12/26(土)\t土バック",
    "12/28(月)\t合同\tみなみ小\t16:00 ～ 18:15\t桜井 ・ 中島\tみなみ小\t12/21(月)\t月バック",
  ].join("\n");
  const { rows, errors } = parsePracticeRows(sheet, 2026, fams);

  it("○ の付いた当番を受け取る当番にし、○ を外した名前で家庭を登録する", () => {
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ duty1FamilyId: 1, duty2FamilyId: 2, bagReceiverSlot: 1 });
    expect(rows[1]).toMatchObject({ duty1FamilyId: 1, duty2FamilyId: 3, bagReceiverSlot: 2 });
  });

  it("メモに「○: 名前」を残さない（区分のメモはそのまま）", () => {
    expect(rows[0].memo).toBe("");
    expect(rows[2]).toMatchObject({ memo: "敗退時", bagReceiverSlot: 1 });
  });

  it("○ がない行は、受け取る当番なし", () => {
    expect(rows[3].bagReceiverSlot).toBeNull();
  });

  it("11 列の並びでも、名前の前の ○ を受け取る当番として読む", () => {
    const r = parsePracticeRows("12/5\t12:00\t14:45\tみなみ小\t合同\t桜井\t○中島\t月\tみなみ小\t11/29\t", 2026, fams);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ duty2FamilyId: 2, bagReceiverSlot: 2, memo: "" });
  });
});

const base: NewPractice = {
  date: "2026-12-07",
  startTime: "16:00",
  endTime: "18:15",
  place: "みなみ小",
  division: "all",
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "mon",
  bagPickupPlace: "みなみ小",
  bagPickupDate: "2026-11-30",
  memo: "",
};

/** 桜井（当番 1、月バッグを受け取る）と中島（当番 2）の枠。交代の相手のたいら */
async function setup() {
  const sakurai = await makeFamily("桜井");
  const nakajima = await makeFamily("中島");
  const taira = await makeFamily("たいら");
  await insertPractices(env.DB, [{ ...base, duty1FamilyId: sakurai, duty2FamilyId: nakajima, bagReceiverSlot: 1 }]);
  const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
  return { id, sakurai, nakajima, taira };
}

describe("受け取る家庭の表示と交代", () => {
  it("バッグの行に、受け取る家庭を書く（家庭名の途中では折り返さない）", async () => {
    const s = await setup();
    const page = await get(`/practices/${s.id}`, await loginCookie(await makeGuardian(s.nakajima)));
    expect(page).toContain('月バッグは 11/30(月) に みなみ小 で受取（受け取る家庭: <span class="nw">桜井</span>）');
  });

  it("受け取る当番がない枠には、受け取る家庭を書かない", async () => {
    const sakurai = await makeFamily("桜井");
    await insertPractices(env.DB, [{ ...base, duty1FamilyId: sakurai }]);
    const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    const page = await get(`/practices/${id}`, await loginCookie(await makeGuardian(sakurai)));
    expect(page).toContain("月バッグは 11/30(月) に みなみ小 で受取");
    expect(page).not.toContain("受け取る家庭");
  });

  it("受け取る当番の家庭が交代すると、受け取る家庭も新しい家庭になる", async () => {
    const s = await setup();
    const cookie = await loginCookie(await makeGuardian(s.sakurai));
    const res = await postForm(testApp(), `/practices/${s.id}/swap`, { slot: "1", to_family_id: String(s.taira) }, cookie);
    expect(res.status).toBe(302);
    const page = await get(`/practices/${s.id}`, await loginCookie(await makeGuardian(s.nakajima)));
    expect(page).toContain('（受け取る家庭: <span class="nw">たいら</span>）');
    expect(page).not.toContain('<span class="nw">桜井</span>）');
  });

  it("受け取る当番の交代の欄にだけ、受取も一緒に移ることを書く", async () => {
    const s = await setup();
    const note = "この当番は月バッグを受け取ります。交代すると、受取も新しい家庭に移ります。";
    expect(await get(`/practices/${s.id}`, await loginCookie(await makeGuardian(s.sakurai)))).toContain(note);
    expect(await get(`/practices/${s.id}`, await loginCookie(await makeGuardian(s.nakajima)))).not.toContain(note);
  });
});

describe("世話人の練習の枠の画面", () => {
  it("受け取る当番（なし、当番 1、当番 2）を選べ、今の値が選ばれている", async () => {
    const s = await setup();
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const page = await get(`/admin/practices/${s.id}`, sewanin);
    expect(page).toContain('<select name="bag_receiver_slot">');
    expect(page).toContain('<option value="">なし</option>');
    expect(page).toContain('<option value="1" selected="">当番 1</option>');
    expect(page).toContain('<option value="2">当番 2</option>');
  });

  it("直して保存すると、受け取る当番が変わる", async () => {
    const s = await setup();
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const form = {
      date: "2026-12-07",
      start_time: "16:00",
      end_time: "18:15",
      place: "みなみ小",
      division: "all",
      duty1_family_id: String(s.sakurai),
      duty2_family_id: String(s.nakajima),
      bag: "mon",
      bag_receiver_slot: "2",
      bag_pickup_place: "みなみ小",
      bag_pickup_date: "2026-11-30",
      memo: "",
    };
    expect((await postForm(testApp(), `/admin/practices/${s.id}`, form, sewanin)).status).toBe(302);
    expect((await getPractice(env.DB, s.id))?.bagReceiverSlot).toBe(2);
    await postForm(testApp(), `/admin/practices/${s.id}`, { ...form, bag_receiver_slot: "" }, sewanin);
    expect((await getPractice(env.DB, s.id))?.bagReceiverSlot).toBeNull();
  });
});

describe("移行: 登録済みの練習のメモの「○: 名前」を、受け取る当番に置き換える", () => {
  /** 移行ファイルのうち、列を足したあとの書き換え（UPDATE）だけを流す */
  async function runUpdates() {
    const updates = migrationSql
      .replace(/--.*$/gm, "")
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.startsWith("UPDATE"));
    expect(updates.length).toBeGreaterThan(0);
    for (const sql of updates) await env.DB.prepare(sql).run();
  }

  async function practiceWith(p: Partial<NewPractice>) {
    await insertPractices(env.DB, [{ ...base, ...p }]);
    return (await env.DB.prepare("SELECT id FROM practices ORDER BY id DESC").first<{ id: number }>())!.id;
  }

  it("当番 1 か当番 2 の家庭と名前が合えば、受け取る当番にしてメモから消す", async () => {
    const sakurai = await makeFamily("桜井");
    const suzuki = await makeFamily("鈴木（茉）");
    const a = await practiceWith({ duty1FamilyId: sakurai, memo: "○: 桜井" });
    // 当番表のかっこは半角のこともある。区分のメモは残す
    const b = await practiceWith({ duty1FamilyId: sakurai, duty2FamilyId: suzuki, memo: "敗退時 / ○: 鈴木(茉)" });
    await runUpdates();
    expect(await getPractice(env.DB, a)).toMatchObject({ bagReceiverSlot: 1, memo: "" });
    expect(await getPractice(env.DB, b)).toMatchObject({ bagReceiverSlot: 2, memo: "敗退時" });
  });

  it("もう交代していて名前が当番の家庭と合わないときは、メモをそのまま残す", async () => {
    const sakurai = await makeFamily("桜井");
    await makeFamily("中島");
    const id = await practiceWith({ duty1FamilyId: sakurai, memo: "○: 中島" });
    await runUpdates();
    expect(await getPractice(env.DB, id)).toMatchObject({ bagReceiverSlot: null, memo: "○: 中島" });
  });

  it("○ のないメモには触れない", async () => {
    const sakurai = await makeFamily("桜井");
    const id = await practiceWith({ duty1FamilyId: sakurai, memo: "鍵は職員室" });
    await runUpdates();
    expect(await getPractice(env.DB, id)).toMatchObject({ bagReceiverSlot: null, memo: "鍵は職員室" });
  });
});
