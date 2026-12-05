import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import parentDoc from "../docs/保護者向け手順書.md?raw";
import sewaninDoc from "../docs/運用手順書.md?raw";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { handlePushBatch, type PushMessage } from "../src/features/push/send";
import { NOW, clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";
import { decrypt, makeDevice, makeVapid } from "./webpush-helpers";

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
 * 12/5 は おおの と 未定、12/12 は 桜井 と 中島、12/19 は 東野 と 未定。今日は 11/27。
 * 各家庭の保護者が通知を受け取る設定をしている。おおの、桜井、東野は母と父の 2 台。東野の母は世話人
 */
async function setup() {
  const vapid = await makeVapid();
  const queued: PushMessage[] = [];
  const queue = { sendBatch: async (msgs: { body: PushMessage }[]) => void queued.push(...msgs.map((m) => m.body)) } as unknown as Queue<PushMessage>;
  const e = { ...env, PUSH_QUEUE: queue, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey };
  const fam = {
    oono: await makeFamily("おおの"),
    kuroha: await makeFamily("桜井"),
    nakajima: await makeFamily("中島"),
    higashino: await makeFamily("東野"),
  };
  await insertPractices(env.DB, [
    { ...base, date: "2026-12-05", duty1FamilyId: fam.oono },
    { ...base, date: "2026-12-12", duty1FamilyId: fam.kuroha, duty2FamilyId: fam.nakajima },
    { ...base, date: "2026-12-19", duty1FamilyId: fam.higashino },
  ]);
  const ids = await env.DB.prepare("SELECT id, date FROM practices").all<{ id: number; date: string }>();
  const practice = (date: string) => ids.results.find((r) => r.date === date)!.id;
  /** 端末の宛先の id から、だれの端末かを引く */
  const owner = new Map<number, string>();
  const guardians: Record<string, number> = {};
  const subscribe = async (who: string, familyId: number, role: "parent" | "sewanin" = "parent") => {
    const g = await makeGuardian(familyId, role);
    guardians[who] = g;
    const row = await env.DB.prepare("INSERT INTO push_subscriptions (guardian_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, 'p', 'a', ?) RETURNING id")
      .bind(g, `https://push.example/${g}`, NOW.toISOString())
      .first<{ id: number }>();
    owner.set(row!.id, who);
  };
  await subscribe("おおの母", fam.oono);
  await subscribe("おおの父", fam.oono);
  await subscribe("桜井母", fam.kuroha);
  await subscribe("桜井父", fam.kuroha);
  await subscribe("中島母", fam.nakajima);
  await subscribe("東野母", fam.higashino, "sewanin");
  await subscribe("東野父", fam.higashino);
  const post = async (who: string, path: string, fields: Record<string, string>) =>
    testApp().request(
      path,
      {
        method: "POST",
        headers: { cookie: await loginCookie(guardians[who]), origin: "https://minibasket.example", "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields),
      },
      e,
    );
  /** 送る予定に入った通知を、だれの端末かとタイトルと文と開く画面にする */
  const sent = () =>
    queued.map((m) => {
      if (!("text" in m)) throw new Error("当番の通知ではない");
      return { to: owner.get(m.subscriptionId), title: m.title, text: m.text, url: m.url };
    });
  return { e, fam, queued, sent, post, dec5: practice("2026-12-05"), dec12: practice("2026-12-12"), dec19: practice("2026-12-19") };
}

describe("当番が替わった家庭への通知", () => {
  it("保護者が自分の当番を渡すと、当番になった家庭の全部の端末と、自分の家庭のもう 1 人の端末に送る（操作した本人には送らない）", async () => {
    const s = await setup();
    const res = await s.post("おおの母", `/practices/${s.dec5}/swap`, { slot: "1", to_family_id: String(s.fam.kuroha) });
    expect(res.status).toBe(302);
    const url = `/practices/${s.dec5}`;
    expect(s.sent()).toEqual([
      { to: "桜井母", title: "当番の交代", text: "12/5(土) 合同の練習の当番になりました（おおの さんが操作）", url },
      { to: "桜井父", title: "当番の交代", text: "12/5(土) 合同の練習の当番になりました（おおの さんが操作）", url },
      { to: "おおの父", title: "当番の交代", text: "12/5(土) 合同の練習の当番から外れました（おおの さんが操作）", url },
    ]);
  });

  it("世話人がほかの家庭の当番を替えると、当番になった家庭と外れた家庭の両方に「世話人の」を付けて送る。世話人の家庭には送らない", async () => {
    const s = await setup();
    await s.post("東野母", `/practices/${s.dec12}/swap`, { slot: "2", to_family_id: String(s.fam.oono) });
    const url = `/practices/${s.dec12}`;
    expect(s.sent()).toEqual([
      { to: "おおの母", title: "当番の交代", text: "12/12(土) 合同の練習の当番になりました（世話人の 東野 さんが操作）", url },
      { to: "おおの父", title: "当番の交代", text: "12/12(土) 合同の練習の当番になりました（世話人の 東野 さんが操作）", url },
      { to: "中島母", title: "当番の交代", text: "12/12(土) 合同の練習の当番から外れました（世話人の 東野 さんが操作）", url },
    ]);
  });

  it("世話人が未定の枠に家庭を入れると、入った家庭にだけ送る", async () => {
    const s = await setup();
    await s.post("東野母", `/practices/${s.dec5}/swap`, { slot: "2", to_family_id: String(s.fam.nakajima) });
    expect(s.sent()).toEqual([{ to: "中島母", title: "当番の交代", text: "12/5(土) 合同の練習の当番になりました（世話人の 東野 さんが操作）", url: `/practices/${s.dec5}` }]);
  });

  it("世話人が自分の家庭の当番を替えたときは、保護者と同じく「世話人の」を付けない", async () => {
    const s = await setup();
    await s.post("東野母", `/practices/${s.dec19}/swap`, { slot: "1", to_family_id: String(s.fam.nakajima) });
    const url = `/practices/${s.dec19}`;
    expect(s.sent()).toEqual([
      { to: "中島母", title: "当番の交代", text: "12/19(土) 合同の練習の当番になりました（東野 さんが操作）", url },
      { to: "東野父", title: "当番の交代", text: "12/19(土) 合同の練習の当番から外れました（東野 さんが操作）", url },
    ]);
  });

  it("世話人がほかの家庭の枠に自分の家庭を入れたときも、「世話人の」を付けない", async () => {
    const s = await setup();
    await s.post("東野母", `/practices/${s.dec12}/swap`, { slot: "1", to_family_id: String(s.fam.higashino) });
    const url = `/practices/${s.dec12}`;
    expect(s.sent()).toEqual([
      { to: "東野父", title: "当番の交代", text: "12/12(土) 合同の練習の当番になりました（東野 さんが操作）", url },
      { to: "桜井母", title: "当番の交代", text: "12/12(土) 合同の練習の当番から外れました（東野 さんが操作）", url },
      { to: "桜井父", title: "当番の交代", text: "12/12(土) 合同の練習の当番から外れました（東野 さんが操作）", url },
    ]);
  });

  it("交換すると、相手の家庭と自分の家庭のもう 1 人に送り、押すとそれぞれ新しく当番になった練習を開く", async () => {
    const s = await setup();
    const res = await s.post("おおの母", `/practices/${s.dec5}/exchange`, { target: `${s.dec12}-1` });
    expect(res.status).toBe(302);
    const theirs = "12/5(土) が当番、12/12(土) は当番から外れました（おおの さんが操作）";
    expect(s.sent()).toEqual([
      { to: "桜井母", title: "当番の交換", text: theirs, url: `/practices/${s.dec5}` },
      { to: "桜井父", title: "当番の交換", text: theirs, url: `/practices/${s.dec5}` },
      { to: "おおの父", title: "当番の交換", text: "12/12(土) が当番、12/5(土) は当番から外れました（おおの さんが操作）", url: `/practices/${s.dec12}` },
    ]);
  });

  it("世話人が自分の家庭の当番を交換しても、保護者と同じ文で送る", async () => {
    const s = await setup();
    const res = await s.post("東野母", `/practices/${s.dec19}/exchange`, { target: `${s.dec12}-1` });
    expect(res.status).toBe(302);
    expect(s.sent().map((m) => `${m.to}: [${m.title}] ${m.text}`)).toEqual([
      "桜井母: [当番の交換] 12/19(土) が当番、12/12(土) は当番から外れました（東野 さんが操作）",
      "桜井父: [当番の交換] 12/19(土) が当番、12/12(土) は当番から外れました（東野 さんが操作）",
      "東野父: [当番の交換] 12/12(土) が当番、12/19(土) は当番から外れました（東野 さんが操作）",
    ]);
  });

  it("替えられなかったときは送らない", async () => {
    const s = await setup();
    await s.post("東野母", `/practices/${s.dec12}/swap`, { slot: "1", to_family_id: String(s.fam.nakajima) }); // もう一方と同じ家庭
    await s.post("中島母", `/practices/${s.dec5}/swap`, { slot: "1", to_family_id: String(s.fam.nakajima) }); // 自分の当番ではない
    await s.post("おおの母", `/practices/${s.dec5}/exchange`, { target: `${s.dec5}-2` }); // 未定の枠
    expect(s.queued).toEqual([]);
  });

  it("送る側の鍵がなければ、替えるだけで送らない", async () => {
    const s = await setup();
    const res = await testApp().request(
      `/practices/${s.dec5}/swap`,
      {
        method: "POST",
        headers: {
          cookie: await loginCookie(await makeGuardian(s.fam.oono)),
          origin: "https://minibasket.example",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ slot: "1", to_family_id: String(s.fam.kuroha) }),
      },
      { ...s.e, VAPID_PRIVATE_KEY: undefined },
    );
    expect(res.status).toBe(302);
    expect(s.queued).toEqual([]);
  });

  it("届いた通知には、その文と開く画面が入る", async () => {
    const s = await setup();
    const device = await makeDevice();
    const g = await makeGuardian(s.fam.kuroha);
    const subId = (await env.DB.prepare("INSERT INTO push_subscriptions (guardian_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
      .bind(g, device.target.endpoint, device.target.p256dh, device.target.auth, NOW.toISOString())
      .first<{ id: number }>())!.id;
    const msg: PushMessage = { subscriptionId: subId, title: "当番の交代", text: "12/5(土) 合同の練習の当番になりました（おおの さんが操作）", url: `/practices/${s.dec5}` };
    const sentReqs: Request[] = [];
    let acked = false;
    const batch = { messages: [{ body: msg, ack: () => (acked = true), retry: () => {} }] } as unknown as MessageBatch<PushMessage>;
    const fetch = (async (req: Request) => (sentReqs.push(req), new Response(null, { status: 201 }))) as typeof globalThis.fetch;
    await handlePushBatch(batch, s.e, { fetch, now: NOW });
    expect(JSON.parse(await decrypt(new Uint8Array(await sentReqs[0].arrayBuffer()), device))).toEqual({
      title: "当番の交代",
      body: "12/5(土) 合同の練習の当番になりました（おおの さんが操作）",
      url: `/practices/${s.dec5}`,
      badge: 0,
    });
    expect(acked).toBe(true);
  });
});

describe("文書", () => {
  it("運用手順書の当番の交代に、世話人も自分の家庭の当番を交換できることと、替えた家庭に通知が届くことを書く", () => {
    expect(sewaninDoc).toContain(
      "当番を替えると、当番に入った家庭と外れた家庭に通知が届きます（通知を受け取る設定をした端末だけ。操作した本人の端末には届きません）。ほかの家庭の当番を替えたときは、通知に「世話人の ○○ さんが操作」と出ます。世話人も、自分の家庭が当番の練習では、保護者と同じく「交換する」を使えます。",
    );
  });

  it("保護者向け手順書の通知の説明に、当番が替わったときにも届くことを書く", () => {
    expect(parentDoc).toContain(
      "- 当番が替わって、自分の家庭が当番に入ったときや、当番から外れたときにも通知が届きます。通知を押すと、その練習の画面が開きます。自分で替えたときは、自分の端末には届きません（同じ家庭のほかの保護者の端末には届きます）。",
    );
  });
});
