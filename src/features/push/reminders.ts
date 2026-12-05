import type { Env } from "../../env";
import { jstParts, parseJst } from "../../lib/time";
import { familiesNeedingAnswer } from "../games/needs";
import { getGame } from "../games/repo";

/** 締め切りの何時間前にリマインドを送るか */
const REMINDER_HOURS = [10, 8, 4, 1];
/** 段階の時刻から、この長さのあいだは送ってよい。定期実行は 15 分ごとなので、1 回飛んでも拾える */
const WINDOW_MS = 30 * 60_000;
const HOUR_MS = 60 * 60_000;

/**
 * 今送るリマインドの段階（締め切りの何時間前か）。どの段階の時刻からも 30 分以内でなければ null。
 * 試合を作ったのが段階の時刻より後なら、その段階は送らない（過ぎた段階を、遅れてまとめて送らない）。
 * 夜中（日本時間 22:00〜7:00）は送らない
 */
export function dueReminderHours(deadline: string, now: Date): number | null {
  const hour = Number(jstParts(now).time.slice(0, 2));
  if (hour >= 22 || hour < 7) return null;
  const remaining = parseJst(deadline).getTime() - now.getTime();
  return REMINDER_HOURS.find((h) => remaining <= h * HOUR_MS && remaining > h * HOUR_MS - WINDOW_MS) ?? null;
}

/**
 * 15 分ごとの定期実行で、締め切りが近い試合とお手伝いのリマインドを、未回答の家庭の端末ごとに送る予定（Queues）に入れる。
 * 段階ごとに送ったことを記録し、同じ段階で 2 回送らない。送る側の鍵か Queues がなければ何もしない
 */
export async function enqueueAnswerReminders(env: Env, now: Date): Promise<void> {
  if (!env.PUSH_QUEUE || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  const from = jstParts(now).dateTime;
  const to = jstParts(new Date(now.getTime() + REMINDER_HOURS[0] * HOUR_MS)).dateTime;
  const { results } = await env.DB.prepare("SELECT id, deadline FROM games WHERE deadline > ? AND deadline <= ?")
    .bind(from, to)
    .all<{ id: number; deadline: string }>();
  for (const row of results) {
    const hours = dueReminderHours(row.deadline, now);
    if (hours === null) continue;
    const game = await getGame(env.DB, row.id);
    if (!game) continue;
    // 先に記録して、すでに送った段階なら何もしない（定期実行が重なっても 1 回だけ）
    const saved = await env.DB.prepare("INSERT OR IGNORE INTO game_reminders (game_id, hours, sent_at) VALUES (?, ?, ?)")
      .bind(game.id, hours, now.toISOString())
      .run();
    if (saved.meta.changes === 0) continue;
    const families = await familiesNeedingAnswer(env.DB, game, now);
    if (families.length === 0) continue;
    const { results: subs } = await env.DB.prepare(
      `SELECT s.id FROM push_subscriptions s JOIN guardians g ON g.id = s.guardian_id
       WHERE g.family_id IN (${families.map(() => "?").join(", ")}) ORDER BY s.id`,
    )
      .bind(...families)
      .all<{ id: number }>();
    // 1 回に入れられるのは 100 件まで
    for (let i = 0; i < subs.length; i += 100) {
      await env.PUSH_QUEUE.sendBatch(subs.slice(i, i + 100).map((s) => ({ body: { subscriptionId: s.id, gameId: game.id, hours } })));
    }
  }
}
