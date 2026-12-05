import type { Env } from "../../env";
import { buildPushRequest } from "../../lib/webpush";
import { familiesNeedingAnswer } from "../games/needs";
import { getGame } from "../games/repo";
import { unreadBadgeCount } from "../notices/badge";
import { getNotice, isVisible } from "../notices/repo";
import { deletePushSubscriptionById, getPushSubscription, listPushSubscriptionIds, listPushSubscriptionIdsOfFamilies } from "./repo";

/**
 * 送る予定（Queues）に入れる 1 件。宛先 1 つに、お知らせ 1 件か、試合とお手伝いのリマインド 1 件か、タイトルと文と開く画面を決めた通知 1 件。
 * hours は、締め切りの何時間前のリマインドか
 */
export type PushMessage =
  | { subscriptionId: number; noticeId: number }
  | { subscriptionId: number; gameId: number; hours: number }
  | { subscriptionId: number; title: string; text: string; url: string };

/**
 * お知らせの通知を、宛先ごとに 1 件ずつ送る予定に入れる。送るのは Queues の側（handlePushBatch）。
 * 無料枠では 1 回の処理で外へ送れるのが 50 件までなので、ここでは送らずに分けて送る。
 * 送る側の鍵か Queues がなければ（手元やテスト）、何もしない
 */
export async function enqueueNoticePush(env: Env, noticeId: number): Promise<void> {
  if (!env.PUSH_QUEUE || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  const ids = await listPushSubscriptionIds(env.DB);
  // 1 回に入れられるのは 100 件まで
  for (let i = 0; i < ids.length; i += 100) {
    await env.PUSH_QUEUE.sendBatch(ids.slice(i, i + 100).map((subscriptionId) => ({ body: { subscriptionId, noticeId } })));
  }
}

/**
 * 家庭ごとに、その家庭の全部の端末へ、決めた文の通知を送る予定に入れる（当番が替わったときなど）。
 * 操作した本人（exceptGuardianId）の端末には送らない。同じ家庭のもう 1 人の端末には送る。
 * 人の操作がきっかけなので、すぐに送り、夜中も止めない。送る側の鍵か Queues がなければ何もしない
 */
export async function enqueueFamilyPush(
  env: Env,
  notices: { familyId: number; title: string; text: string; url: string }[],
  exceptGuardianId: number,
): Promise<void> {
  if (!env.PUSH_QUEUE || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  const msgs: PushMessage[] = [];
  for (const n of notices) {
    for (const subscriptionId of await listPushSubscriptionIdsOfFamilies(env.DB, [n.familyId], exceptGuardianId)) msgs.push({ subscriptionId, title: n.title, text: n.text, url: n.url });
  }
  // 1 回に入れられるのは 100 件まで
  for (let i = 0; i < msgs.length; i += 100) await env.PUSH_QUEUE.sendBatch(msgs.slice(i, i + 100).map((body) => ({ body })));
}

/**
 * 通知のタイトルと文と、押したら開く場所。送るまでの間に状況が変わって、もう送らなくてよいときは null。
 * タイトルは通知の種類の名前にする（iPhone はアプリの名前を「from 〇〇ミニバス」と自動で出すので、アプリの名前は入れない）。
 * お知らせ: 消えたか、下書きに戻ったとき。リマインド: 試合が消えたか、締め切りを過ぎたか、その家庭が回答し終えたとき
 */
async function contentOf(env: Env, msg: PushMessage, familyId: number, now: Date): Promise<{ title: string; body: string; url: string } | null> {
  if ("text" in msg) return { title: msg.title, body: msg.text, url: msg.url };
  if ("noticeId" in msg) {
    const n = await getNotice(env.DB, msg.noticeId);
    return n && isVisible(n, now) ? { title: "お知らせ", body: n.title, url: `/notices/${n.id}` } : null;
  }
  const game = await getGame(env.DB, msg.gameId);
  if (!game || !(await familiesNeedingAnswer(env.DB, game, now)).includes(familyId)) return null;
  return { title: "回答の締め切り", body: `「${game.title}」の締め切りまで、あと ${msg.hours} 時間です。`, url: `/games/${game.id}` };
}

/**
 * 予定に入れた通知を送る。宛先が「もうない」（404、410）と返ったら宛先を消し、混んでいる（429、5xx）ときは送り直す。
 * 送るまでに状況が変わって、もう送らなくてよいときは送らない（contentOf）
 */
export async function handlePushBatch(batch: MessageBatch<PushMessage>, env: Env, deps: { fetch: typeof fetch; now: Date }): Promise<void> {
  const vapid = { publicKey: env.VAPID_PUBLIC_KEY ?? "", privateKey: env.VAPID_PRIVATE_KEY ?? "" };
  for (const msg of batch.messages) {
    const target = await getPushSubscription(env.DB, msg.body.subscriptionId);
    const content = target && (await contentOf(env, msg.body, target.familyId, deps.now));
    if (!target || !content) {
      msg.ack();
      continue;
    }
    // badge はホーム画面のアイコンに出す数（下のタブの数字と同じ）
    const badge = await unreadBadgeCount(env.DB, target.guardianId, target.familyId, deps.now);
    const payload = JSON.stringify({ ...content, badge });
    const res = await deps.fetch(await buildPushRequest(target, payload, vapid, env.APP_ORIGIN, deps.now));
    if (res.status === 404 || res.status === 410) {
      await deletePushSubscriptionById(env.DB, msg.body.subscriptionId);
    } else if (res.status === 429 || res.status >= 500) {
      msg.retry();
      continue;
    } else if (!res.ok) {
      console.error(`push failed: ${res.status}`);
    }
    msg.ack();
  }
}
