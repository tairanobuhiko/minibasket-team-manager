import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import parentDoc from "../docs/保護者向け手順書.md?raw";
import privacyDoc from "../docs/個人情報の取り扱い.md?raw";
import sewaninDoc from "../docs/運用手順書.md?raw";
import sw from "../public/sw.js?raw";
import wranglerConfig from "../wrangler.jsonc?raw";
import readme from "../README.md?raw";
import { createGame, type NewGame } from "../src/features/games/repo";
import { dueReminderHours, enqueueAnswerReminders } from "../src/features/push/reminders";
import { PUSH_SCRIPT } from "../src/features/push/routes";
import { handlePushBatch, type PushMessage } from "../src/features/push/send";
import { runScheduled } from "../src/index";
import worker from "../src/index";
import { b64url, buildPushRequest } from "../src/lib/webpush";
import { NOW, clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";
import { decrypt, enc, makeDevice, makeVapid } from "./webpush-helpers";

beforeEach(clearDb);

/** 通知を送る仕組みを差し替えた env。送ろうとした中身を queued に貯める */
async function pushEnv() {
  const vapid = await makeVapid();
  const queued: PushMessage[] = [];
  const queue = { sendBatch: async (msgs: { body: PushMessage }[]) => void queued.push(...msgs.map((m) => m.body)) } as unknown as Queue<PushMessage>;
  return { vapid, queued, env: { ...env, PUSH_QUEUE: queue, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey } };
}

const subscriptions = () =>
  env.DB.prepare("SELECT guardian_id, endpoint, p256dh, auth FROM push_subscriptions ORDER BY id").all<{
    guardian_id: number;
    endpoint: string;
    p256dh: string;
    auth: string;
  }>();

const send = (e: object, path: string, body: unknown, cookie: string) =>
  testApp().request(path, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }, e);

const postForm = (e: object, path: string, fields: Record<string, string>, cookie: string) =>
  testApp().request(
    path,
    {
      method: "POST",
      headers: { cookie, origin: "https://minibasket.example", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    },
    e,
  );

const noticeId = async (title: string) => (await env.DB.prepare("SELECT id FROM notices WHERE title = ?").bind(title).first<{ id: number }>())!.id;

/** 桜井の母が通知を受け取る設定をした状態 */
async function subscribed() {
  const p = await pushEnv();
  const mother = await makeGuardian(await makeFamily("桜井"));
  const cookie = await loginCookie(mother);
  const device = await makeDevice();
  await send(p.env, "/push/subscribe", { endpoint: device.target.endpoint, keys: { p256dh: device.target.p256dh, auth: device.target.auth } }, cookie);
  const subId = (await env.DB.prepare("SELECT id FROM push_subscriptions").first<{ id: number }>())!.id;
  return { ...p, mother, cookie, device, subId };
}

describe("送る中身を作る（Web Push の暗号化と VAPID）", () => {
  it("端末の鍵で暗号化し、端末の側で開くと元の文に戻る", async () => {
    const vapid = await makeVapid();
    const device = await makeDevice();
    const req = await buildPushRequest(device.target, '{"title":"〇〇ミニバス"}', vapid, "https://minibasket.example", NOW);
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://web.push.apple.com/QAbc");
    expect(req.headers.get("content-encoding")).toBe("aes128gcm");
    expect(req.headers.get("content-type")).toBe("application/octet-stream");
    expect(req.headers.get("ttl")).toBe("86400");
    expect(await decrypt(new Uint8Array(await req.arrayBuffer()), device)).toBe('{"title":"〇〇ミニバス"}');
  });

  it("送り主の証明（VAPID）は、送る先のサイト向けに 1 時間だけ使え、送る側の鍵で検証できる", async () => {
    const vapid = await makeVapid();
    const device = await makeDevice("https://fcm.googleapis.com/fcm/send/abc");
    const req = await buildPushRequest(device.target, "x", vapid, "https://minibasket.example", NOW);
    const m = req.headers.get("authorization")!.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)!;
    expect(m[4]).toBe(vapid.publicKey);
    expect(JSON.parse(new TextDecoder().decode(b64url.decode(m[1])))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(b64url.decode(m[2])))).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: NOW.getTime() / 1000 + 3600,
      sub: "https://minibasket.example",
    });
    const key = await crypto.subtle.importKey("raw", b64url.decode(vapid.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64url.decode(m[3]), enc(`${m[1]}.${m[2]}`))).toBe(true);
  });
});

describe("通知を受け取る設定（端末ごと）", () => {
  it("ログインした人の端末の宛先を覚える。同じ端末で別の人がログインして設定し直すと、その人の宛先になる", async () => {
    const s = await subscribed();
    expect((await subscriptions()).results).toEqual([{ guardian_id: s.mother, ...{ endpoint: s.device.target.endpoint, p256dh: s.device.target.p256dh, auth: s.device.target.auth } }]);
    const father = await makeGuardian(await makeFamily("中島"));
    const res = await send(s.env, "/push/subscribe", { endpoint: s.device.target.endpoint, keys: { p256dh: s.device.target.p256dh, auth: s.device.target.auth } }, await loginCookie(father));
    expect(res.status).toBe(204);
    expect((await subscriptions()).results.map((r) => r.guardian_id)).toEqual([father]);
  });

  it("通知を配る仕組み（Apple、Google、Mozilla、Microsoft）以外の宛先と、形の違う鍵は断る", async () => {
    const p = await pushEnv();
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const { target } = await makeDevice();
    const keys = { p256dh: target.p256dh, auth: target.auth };
    for (const endpoint of ["https://evil.example/push", "http://web.push.apple.com/x", "https://push.apple.com.evil.example/x", "not a url"]) {
      expect((await send(p.env, "/push/subscribe", { endpoint, keys }, cookie)).status).toBe(400);
    }
    for (const endpoint of [
      "https://web.push.apple.com/x",
      "https://fcm.googleapis.com/fcm/send/x",
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://wns2-par02p.notify.windows.com/w/?token=x",
    ]) {
      expect((await send(p.env, "/push/subscribe", { endpoint, keys }, cookie)).status).toBe(204);
    }
    expect((await send(p.env, "/push/subscribe", { endpoint: target.endpoint, keys: { p256dh: "abc", auth: target.auth } }, cookie)).status).toBe(400);
    expect((await send(p.env, "/push/subscribe", { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: "abc" } }, cookie)).status).toBe(400);
    expect((await send(p.env, "/push/subscribe", "x", cookie)).status).toBe(400);
  });

  it("ログインしていないと、ログインの画面に移す", async () => {
    const res = await send(env, "/push/subscribe", {}, "");
    expect(res.headers.get("location")).toBe("/login");
  });

  it("「通知を止める」では、自分の宛先だけを消す", async () => {
    const s = await subscribed();
    const other = await loginCookie(await makeGuardian(await makeFamily("中島")));
    expect((await send(s.env, "/push/unsubscribe", { endpoint: s.device.target.endpoint }, other)).status).toBe(204);
    expect((await subscriptions()).results).toHaveLength(1);
    await send(s.env, "/push/unsubscribe", { endpoint: s.device.target.endpoint }, s.cookie);
    expect((await subscriptions()).results).toHaveLength(0);
  });

  it("保護者を消す（LINE アカウントを外す）と、宛先も消える", async () => {
    const s = await subscribed();
    await env.DB.prepare("DELETE FROM guardians WHERE id = ?").bind(s.mother).run();
    expect((await subscriptions()).results).toHaveLength(0);
  });

  it("家庭タブに「通知」の欄を出し、送る側の公開鍵を渡す。鍵が登録されていなければ欄を出さない", async () => {
    const p = await pushEnv();
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const page = await (await testApp().request("/family", { headers: { cookie } }, p.env)).text();
    expect(page).toContain("<h2>通知</h2>");
    expect(page).toContain(`<div class="card" id="push" data-push-key="${p.vapid.publicKey}">`);
    expect(page).toContain('<button type="button" id="push-on" hidden="">通知を受け取る</button>');
    expect(page).toContain('<button type="button" class="secondary" id="push-off" hidden="">通知を止める</button>');
    expect(page).toContain('navigator.serviceWorker.register("/sw.js")');
    expect(page).toContain("ホーム画面に追加して開くと、通知を受け取れます。");
    const none = await (await testApp().request("/family", { headers: { cookie } }, env)).text();
    expect(none).not.toContain('id="push"');
  });

  it("Service Worker は、届いた通知を出し、押されたらそのお知らせを開く", () => {
    expect(sw).toContain('self.addEventListener("push"');
    expect(sw).toContain("self.registration.showNotification(");
    expect(sw).toContain('self.addEventListener("notificationclick"');
    expect(sw).toContain("clients.openWindow(");
  });
});

describe("通知を受け取れない端末での案内", () => {
  /** 家庭タブの通知の欄のスクリプトを、通知の仕組みがない端末の代わりの上で動かし、出た文を返す */
  function stateOn(userAgent: string, standalone = false) {
    const el = () => ({ textContent: "", hidden: true, getAttribute: () => "" });
    const els: Record<string, ReturnType<typeof el>> = { push: el(), "push-state": el(), "push-on": el(), "push-off": el() };
    const document = { getElementById: (id: string) => els[id] };
    const navigator = { userAgent, standalone };
    const window = { matchMedia: () => ({ matches: standalone }) };
    new Function("document", "navigator", "window", PUSH_SCRIPT)(document, navigator, window);
    return els["push-state"].textContent;
  }
  const iphone = (v: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1`;
  const OLD = "この iPhone の iOS では、通知を受け取れません。iOS 16.4 以上にすると、受け取れます。";

  it("iOS 16.4 より古い iPhone では、Safari でもホーム画面からでも、iOS 16.4 以上が要ると出す", () => {
    expect(stateOn(iphone("16_3"))).toBe(OLD);
    expect(stateOn(iphone("15_8_3"), true)).toBe(OLD);
    expect(stateOn("Mozilla/5.0 (iPad; CPU OS 16_1 like Mac OS X) AppleWebKit/605.1.15")).toBe(OLD);
  });

  it("iOS 16.4 以上の iPhone を Safari で開いたときは、ホーム画面に追加するよう出す", () => {
    expect(stateOn(iphone("16_4"))).toBe("ホーム画面に追加して開くと、通知を受け取れます。");
    expect(stateOn(iphone("17_1"))).toBe("ホーム画面に追加して開くと、通知を受け取れます。");
  });

  it("iPhone でないブラウザーで仕組みがないときは、このブラウザーでは受け取れないと出す", () => {
    expect(stateOn("Mozilla/5.0 (Linux; Android 9; Pixel 3) AppleWebKit/537.36 Chrome/100.0 Mobile Safari/537.36")).toBe("このブラウザーでは、通知を受け取れません。");
  });
});

describe("お知らせを初めて公開したら、通知を送る", () => {
  it("新しく公開すると、宛先ごとに 1 件ずつ送る予定に入れる", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    expect(s.queued).toEqual([{ subscriptionId: s.subId, noticeId: await noticeId("体育館の使い方") }]);
  });

  it("下書きと予約では送らない。下書きを公開したときに送る", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "書きかけ", body: "", action: "draft" }, s.cookie);
    await postForm(s.env, "/notices", { title: "あとで", body: "", action: "schedule", publish_at: "2026-12-24T09:00" }, s.cookie);
    expect(s.queued).toEqual([]);
    const id = await noticeId("書きかけ");
    await postForm(s.env, `/notices/${id}`, { title: "書きかけ", body: "", action: "publish" }, s.cookie);
    expect(s.queued).toEqual([{ subscriptionId: s.subId, noticeId: id }]);
  });

  it("公開したお知らせを直したときは、「保存する」でも送らない", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    const id = await noticeId("体育館の使い方");
    s.queued.length = 0;
    await postForm(s.env, `/notices/${id}`, { title: "体育館の使い方", body: "直した", action: "publish" }, s.cookie);
    await postForm(s.env, `/notices/${id}`, { title: "体育館の使い方", body: "また直した", action: "publish_keep" }, s.cookie);
    expect(s.queued).toEqual([]);
  });

  it("送る側の鍵が登録されていなければ、何もしない（公開はできる）", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const res = await postForm(env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, cookie);
    expect(res.status).toBe(302);
  });
});

describe("予定に入れた通知を、1 件ずつ送る", () => {
  /** 送った中身を記録する、送り先の代わり */
  function fakePush(status: number) {
    const sent: Request[] = [];
    return { sent, fetch: (async (req: Request) => (sent.push(req), new Response(null, { status }))) as typeof fetch };
  }
  function batchOf(body: PushMessage) {
    const result = { acked: false, retried: false };
    const batch = { messages: [{ body, ack: () => (result.acked = true), retry: () => (result.retried = true) }] } as unknown as MessageBatch<PushMessage>;
    return { batch, result };
  }

  it("お知らせのタイトルを入れて送り、押したら開くお知らせの場所を添える", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    const push = fakePush(201);
    const { batch, result } = batchOf(s.queued[0]);
    await handlePushBatch(batch, s.env, { fetch: push.fetch, now: NOW });
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0].url).toBe(s.device.target.endpoint);
    expect(JSON.parse(await decrypt(new Uint8Array(await push.sent[0].arrayBuffer()), s.device))).toEqual({
      title: "お知らせ",
      body: "体育館の使い方",
      url: `/notices/${(s.queued[0] as { noticeId: number }).noticeId}`,
      badge: 1,
    });
    expect(result).toEqual({ acked: true, retried: false });
  });

  it("アイコンの数として、受け取る人の未読の数（下のタブの数字と同じ）を添える。読んだお知らせは数えない", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    await postForm(s.env, "/notices", { title: "会場の地図", body: "", action: "publish" }, s.cookie);
    const badgeOf = async (msg: PushMessage) => {
      const push = fakePush(201);
      await handlePushBatch(batchOf(msg).batch, s.env, { fetch: push.fetch, now: NOW });
      return JSON.parse(await decrypt(new Uint8Array(await push.sent[0].arrayBuffer()), s.device)).badge;
    };
    expect(await badgeOf(s.queued[1])).toBe(2);
    await testApp().request(`/notices/${(s.queued[0] as { noticeId: number }).noticeId}`, { headers: { cookie: s.cookie } }, s.env);
    expect(await badgeOf(s.queued[1])).toBe(1);
  });

  it("宛先が「もうない」（404、410）と返ったら、その宛先を消す", async () => {
    for (const status of [404, 410]) {
      await clearDb();
      const s = await subscribed();
      await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
      const { batch, result } = batchOf(s.queued[0]);
      await handlePushBatch(batch, s.env, { fetch: fakePush(status).fetch, now: NOW });
      expect((await subscriptions()).results).toHaveLength(0);
      expect(result.acked).toBe(true);
    }
  });

  it("配る仕組みが混んでいる（429、5xx）ときは、あとで送り直す", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    for (const status of [429, 503]) {
      const { batch, result } = batchOf(s.queued[0]);
      await handlePushBatch(batch, s.env, { fetch: fakePush(status).fetch, now: NOW });
      expect(result).toEqual({ acked: false, retried: true });
    }
    expect((await subscriptions()).results).toHaveLength(1);
  });

  it("送るまでにお知らせや宛先が消えたとき、お知らせが下書きに戻ったときは、送らない", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    const msg = s.queued[0];
    await env.DB.prepare("UPDATE notices SET draft = 1").run();
    const push = fakePush(201);
    for (const body of [msg, { ...msg, noticeId: 9999 }, { ...msg, subscriptionId: 9999 }]) {
      const { batch, result } = batchOf(body);
      await handlePushBatch(batch, s.env, { fetch: push.fetch, now: NOW });
      expect(result.acked).toBe(true);
    }
    expect(push.sent).toHaveLength(0);
  });
});

describe("本番の入口（Queues の受け取り）", () => {
  it("本物の fetch を、this を失わずに呼ぶ（Illegal invocation にならない）", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    // 届かない宛先にして、送る直前までの流れを本物の fetch で通す
    await env.DB.prepare("UPDATE push_subscriptions SET endpoint = 'https://invalid.invalid/x'").run();
    const batch = { messages: [{ body: s.queued[0], ack: () => {}, retry: () => {} }] } as unknown as MessageBatch<PushMessage>;
    const error = await worker.queue(batch, s.env as never).then(
      () => "",
      (e: Error) => e.message,
    );
    expect(error).not.toContain("Illegal invocation");
  });

  it("本番のエラーの中身を Cloudflare の画面で読めるように、Workers Logs を有効にする", () => {
    expect(wranglerConfig).toContain('"observability": { "enabled": true }');
  });
});

describe("アプリのアイコンの数（Badging API）", () => {
  const scriptOf = (page: string) => page.match(/<script>\(function\(n\)\{if\(!\("setAppBadge" in navigator\)\)return;.*?\}\)\((\d+)\);<\/script>/);

  it("ログインした画面を開くたびに、アイコンの数を下のタブの数字にそろえる", async () => {
    const s = await subscribed();
    await postForm(s.env, "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.cookie);
    await postForm(s.env, "/notices", { title: "会場の地図", body: "", action: "publish" }, s.cookie);
    const page = await (await testApp().request("/", { headers: { cookie: s.cookie } }, env)).text();
    expect(page).toContain('<span class="badge" aria-label="未読 2 件">2</span>');
    expect(scriptOf(page)?.[1]).toBe("2");
  });

  it("未読がなければ 0 を渡してアイコンの数を消す。数を消す処理を書く", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const page = await (await testApp().request("/", { headers: { cookie } }, env)).text();
    expect(page).not.toContain('class="badge"');
    expect(scriptOf(page)?.[1]).toBe("0");
    expect(page).toContain("navigator.clearAppBadge()");
  });

  it("ログインしていない画面には出さない", async () => {
    const page = await (await testApp().request("/login", {}, env)).text();
    expect(scriptOf(page)).toBeNull();
  });

  it("Service Worker は、通知を受け取ったらアイコンの数も変える。使えない端末では何もしない", () => {
    expect(sw).toContain('"setAppBadge" in self.navigator');
    expect(sw).toContain("self.navigator.setAppBadge(data.badge)");
  });
});

describe("回答の締め切りの前のリマインド", () => {
  // NOW は日本時間 2026-11-27 12:00
  const at = (jst: string) => new Date(`${jst}:00+09:00`);

  it("締め切りの 10、8、4、1 時間前から 30 分のあいだだけ、その段階を返す（15 分ごとに確かめるので、1 回飛んでも拾える）", () => {
    expect(dueReminderHours("2026-11-27T16:00", NOW)).toBe(4);
    expect(dueReminderHours("2026-11-27T15:31", NOW)).toBe(4);
    expect(dueReminderHours("2026-11-27T15:30", NOW)).toBeNull();
    expect(dueReminderHours("2026-11-27T16:01", NOW)).toBeNull();
    expect(dueReminderHours("2026-11-27T22:00", NOW)).toBe(10);
    expect(dueReminderHours("2026-11-27T20:00", NOW)).toBe(8);
    expect(dueReminderHours("2026-11-27T13:00", NOW)).toBe(1);
    expect(dueReminderHours("2026-11-27T12:00", NOW)).toBeNull();
  });

  it("夜中（22:00〜7:00）は送らない。7:00 からは送る", () => {
    expect(dueReminderHours("2026-11-28T02:00", at("2026-11-27T22:00"))).toBeNull();
    expect(dueReminderHours("2026-11-28T01:59", at("2026-11-27T21:59"))).toBe(4);
    expect(dueReminderHours("2026-11-28T09:59", at("2026-11-28T06:59"))).toBeNull();
    expect(dueReminderHours("2026-11-28T11:00", at("2026-11-28T07:00"))).toBe(4);
  });

  const GAME: NewGame = {
    title: "練習試合（みなみ小）",
    date: "2026-11-29",
    meetTime: "08:45",
    endTime: "",
    place: "みなみ小",
    dress: "",
    items: "",
    notes: "",
    targetDivision: "all",
    gradeMin: 1,
    gradeMax: 6,
    deadline: "2026-11-27T16:00",
    askCar: false,
    answerBy: "child",
    extraChildIds: [],
  };

  /** 桜井（子ども 2 人、1 人だけ回答済み）、中島（回答済み）、東野（未回答。通知を受け取っていない）。桜井と中島の母が通知を受け取っている */
  async function reminderSetup(game: Partial<NewGame> = {}) {
    const p = await pushEnv();
    const sakurai = await makeFamily("桜井");
    const nakajima = await makeFamily("中島");
    const higashino = await makeFamily("東野");
    const k1 = await makeChild(sakurai, { nameKana: "さくらい あお", gender: "boy", graduationYear: 2029 });
    await makeChild(sakurai, { nameKana: "さくらい なかじま", gender: "girl", graduationYear: 2031 });
    const m1 = await makeChild(nakajima, { nameKana: "なかじま そら", gender: "girl", graduationYear: 2030 });
    await makeChild(higashino, { nameKana: "ひがしの うみ", gender: "boy", graduationYear: 2029 });
    const gameId = await createGame(env.DB, { ...GAME, ...game });
    const answer = (childId: number) =>
      env.DB.prepare("INSERT INTO game_child_answers (game_id, child_id, answer, updated_at) VALUES (?, ?, 'yes', ?)").bind(gameId, childId, NOW.toISOString()).run();
    await answer(k1);
    await answer(m1);
    const device = await makeDevice();
    const subscribe = async (familyId: number, endpoint: string) => {
      const g = await makeGuardian(familyId);
      await env.DB.prepare("INSERT INTO push_subscriptions (guardian_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(g, endpoint, device.target.p256dh, device.target.auth, NOW.toISOString())
        .run();
      return (await env.DB.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).first<{ id: number }>())!.id;
    };
    const sakuraiSub = await subscribe(sakurai, device.target.endpoint);
    await subscribe(nakajima, "https://fcm.googleapis.com/fcm/send/nakajima");
    return { ...p, gameId, sakurai, nakajima, sakuraiSub, device };
  }

  it("締め切りの 4 時間前に、未回答の子がいる家庭（1 人だけ回答済みでも）の端末へ送る予定に入れる。回答済みの家庭には送らない", async () => {
    const s = await reminderSetup();
    await enqueueAnswerReminders(s.env, NOW);
    expect(s.queued).toEqual([{ subscriptionId: s.sakuraiSub, gameId: s.gameId, hours: 4 }]);
  });

  it("同じ段階は 1 回だけ。次の 15 分の確かめでは送らない", async () => {
    const s = await reminderSetup();
    await enqueueAnswerReminders(s.env, NOW);
    await enqueueAnswerReminders(s.env, new Date(NOW.getTime() + 15 * 60_000));
    expect(s.queued).toHaveLength(1);
  });

  it("家庭ごとに聞くお手伝いは、家庭として ○△× を回答していない家庭に送る", async () => {
    const s = await reminderSetup({ answerBy: "family" });
    await env.DB.prepare("INSERT INTO game_family_answers (game_id, family_id, escort, car, answer, updated_at) VALUES (?, ?, 'none', 'no', 'yes', ?)")
      .bind(s.gameId, s.sakurai, NOW.toISOString())
      .run();
    await enqueueAnswerReminders(s.env, NOW);
    const nakajimaSub = (await env.DB.prepare("SELECT id FROM push_subscriptions WHERE endpoint LIKE '%nakajima'").first<{ id: number }>())!.id;
    expect(s.queued).toEqual([{ subscriptionId: nakajimaSub, gameId: s.gameId, hours: 4 }]);
  });

  it("段階の時刻でない試合、締め切りを過ぎた試合、送る側の鍵がないときは、送らず、送った記録も残さない", async () => {
    const s = await reminderSetup({ deadline: "2026-11-27T17:00" });
    await enqueueAnswerReminders(s.env, NOW);
    await enqueueAnswerReminders(s.env, at("2026-11-27T17:30"));
    await enqueueAnswerReminders({ ...s.env, VAPID_PRIVATE_KEY: undefined }, at("2026-11-27T13:00"));
    expect(s.queued).toEqual([]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM game_reminders").first<{ n: number }>())!.n).toBe(0);
  });

  it("15 分ごとの定期実行でリマインドを、毎日 3:00 の定期実行で片付けを行う", async () => {
    const s = await reminderSetup();
    await runScheduled("*/15 * * * *", s.env, NOW);
    expect(s.queued).toHaveLength(1);
    await runScheduled("0 18 * * *", s.env, at("2026-11-27T15:00"));
    expect(s.queued).toHaveLength(1);
    expect(wranglerConfig).toContain('"crons": ["0 18 * * *", "*/15 * * * *"]');
  });

  /** 送り先の代わり */
  function sendBatch(msg: PushMessage) {
    const sent: Request[] = [];
    const result = { acked: false };
    const batch = { messages: [{ body: msg, ack: () => (result.acked = true), retry: () => {} }] } as unknown as MessageBatch<PushMessage>;
    const fetch = (async (req: Request) => (sent.push(req), new Response(null, { status: 201 }))) as typeof globalThis.fetch;
    return { sent, result, batch, fetch };
  }

  it("リマインドの文には試合の名前と残りの時間を入れ、押したら回答の画面を開く", async () => {
    const s = await reminderSetup();
    await enqueueAnswerReminders(s.env, NOW);
    const b = sendBatch(s.queued[0]);
    await handlePushBatch(b.batch, s.env, { fetch: b.fetch, now: NOW });
    expect(JSON.parse(await decrypt(new Uint8Array(await b.sent[0].arrayBuffer()), s.device))).toEqual({
      title: "回答の締め切り",
      body: "「練習試合（みなみ小）」の締め切りまで、あと 4 時間です。",
      url: `/games/${s.gameId}`,
      badge: 1,
    });
    expect(b.result.acked).toBe(true);
  });

  it("送るまでに回答したとき、締め切りを過ぎたとき、試合が消えたときは送らない", async () => {
    const s = await reminderSetup();
    await enqueueAnswerReminders(s.env, NOW);
    const msg = s.queued[0];
    const later = sendBatch(msg);
    await handlePushBatch(later.batch, s.env, { fetch: later.fetch, now: at("2026-11-27T16:00") });
    const gone = sendBatch({ ...msg, gameId: 9999 } as PushMessage);
    await handlePushBatch(gone.batch, s.env, { fetch: gone.fetch, now: NOW });
    const kids = await env.DB.prepare("SELECT id FROM children WHERE family_id = ?").bind(s.sakurai).all<{ id: number }>();
    for (const k of kids.results) {
      await env.DB.prepare("INSERT OR IGNORE INTO game_child_answers (game_id, child_id, answer, updated_at) VALUES (?, ?, 'no', ?)").bind(s.gameId, k.id, NOW.toISOString()).run();
    }
    const answered = sendBatch(msg);
    await handlePushBatch(answered.batch, s.env, { fetch: answered.fetch, now: NOW });
    for (const b of [later, gone, answered]) {
      expect(b.sent).toHaveLength(0);
      expect(b.result.acked).toBe(true);
    }
  });
});

describe("文書", () => {
  it("保護者向け手順書に、締め切りの前にリマインドが届くことを書く", () => {
    expect(parentDoc).toContain("回答していない試合やお手伝いがあると、締め切りのおよそ 10 時間前、8 時間前、4 時間前、1 時間前に、リマインドの通知が届きます。");
    expect(parentDoc).toContain("夜中（22:00〜7:00）には届きません。");
  });

  it("運用手順書に、締め切りの前に未回答の家庭へリマインドが自動で届くことを書く", () => {
    expect(sewaninDoc).toContain("締め切りのおよそ 10 時間前、8 時間前、4 時間前、1 時間前に、未回答の家庭へリマインドの通知が自動で届きます。");
  });

  it("README の本番のエラーを見る手順は、上のタブの「Observability」を押す", () => {
    expect(readme).toContain("3. 上に並んだタブの「Observability」を押します。");
    expect(readme).not.toContain("上のタブの「ログ」を押します。");
  });

  it("保護者向け手順書に、アイコンに未読の数が出ることと、出ないときの iPhone の設定を書く", () => {
    expect(parentDoc).toContain("ホーム画面のアイコンの右上に、未読の数が出ます。");
    expect(parentDoc).toContain("「設定」→「通知」→「ミニバス」で、「バッジ」をオンにしてください。");
  });

  it("保護者向け手順書に、通知を受け取れる iPhone と Android のバージョンと、その見方を書く", () => {
    expect(parentDoc).toContain("通知を受け取れるのは、iPhone は iOS 16.4 以上、Android は Android 10 以上です。");
    expect(parentDoc).toContain("iPhone は「設定」→「一般」→「情報」の「iOS バージョン」で確かめられます。");
    expect(parentDoc).toContain("Android は「設定」→「デバイス情報」（機種によって「端末情報」など）の「Android バージョン」で確かめられます。");
  });

  it("保護者向け手順書に、Android ではアイコンに数ではなく点が出ることを書く", () => {
    expect(parentDoc).toContain("Android では、数ではなく点が出ます。");
  });

  it("保護者向け手順書に、通知の受け取り方と止め方を書く", () => {
    expect(parentDoc).toContain("### 通知を受け取る");
    expect(parentDoc).toContain("家庭タブの「通知」の欄で、「通知を受け取る」を押します。");
    expect(parentDoc).toContain("iPhone では、ホーム画面に追加したアプリから開いたときだけ、通知を受け取れます。");
    expect(parentDoc).toContain("「通知を止める」を押します。");
  });

  it("運用手順書に、公開すると通知が届くことを書く", () => {
    expect(sewaninDoc).toContain("初めて公開したときに、通知を受け取る設定をした人のスマホに、タイトルが通知で届きます。");
  });

  it("個人情報の取り扱いに、通知の宛先を受け取ること、だれも見られないこと、いつ消えるか、中身を暗号化することを書く", () => {
    expect(privacyDoc).toContain("| 通知の宛先（端末ごとに、通知を届けるための URL と鍵） | 通知を受け取る設定をしたときに自動で | 新しいお知らせを通知するため |");
    expect(privacyDoc).toContain("| 通知の宛先 | 見られない | 見られない（画面に出さない） |");
    expect(privacyDoc).toContain("| 通知の宛先 | 「通知を止める」を押したとき、その端末で通知を受け取れなくなったとき、その保護者や家庭を消したときに消えます |");
    expect(privacyDoc).toContain("通知の中身は暗号化して送るので、通知を届ける Apple や Google には読めません。");
    expect(privacyDoc).toContain("| 動作の記録（開いた画面の URL、日時、エラーの内容） | Cloudflare に 7 日間残り、自動で消えます |");
  });
});
