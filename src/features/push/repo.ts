import type { PushTarget } from "../../lib/webpush";

/** 端末の宛先を覚える。同じ端末で設定し直したら、今ログインしている人の宛先にする */
export async function savePushSubscription(db: D1Database, guardianId: number, t: PushTarget, now: Date): Promise<void> {
  await db
    .prepare(
      `INSERT INTO push_subscriptions (guardian_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET guardian_id = excluded.guardian_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    )
    .bind(guardianId, t.endpoint, t.p256dh, t.auth, now.toISOString())
    .run();
}

/** 「通知を止める」。自分の宛先だけを消す */
export async function deletePushSubscription(db: D1Database, guardianId: number, endpoint: string): Promise<void> {
  await db.prepare("DELETE FROM push_subscriptions WHERE guardian_id = ? AND endpoint = ?").bind(guardianId, endpoint).run();
}

export async function listPushSubscriptionIds(db: D1Database): Promise<number[]> {
  const { results } = await db.prepare("SELECT id FROM push_subscriptions ORDER BY id").all<{ id: number }>();
  return results.map((r) => r.id);
}

/** その家庭の保護者の宛先（父と母の端末をどちらも）。exceptGuardianId の保護者の宛先は入れない */
export async function listPushSubscriptionIdsOfFamilies(db: D1Database, familyIds: number[], exceptGuardianId = 0): Promise<number[]> {
  if (familyIds.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT s.id FROM push_subscriptions s JOIN guardians g ON g.id = s.guardian_id
       WHERE g.family_id IN (${familyIds.map(() => "?").join(", ")}) AND g.id <> ? ORDER BY s.id`,
    )
    .bind(...familyIds, exceptGuardianId)
    .all<{ id: number }>();
  return results.map((r) => r.id);
}

/** 宛先と、その宛先の保護者と家庭（アイコンに出す未読の数を数えるため） */
export async function getPushSubscription(
  db: D1Database,
  id: number,
): Promise<(PushTarget & { guardianId: number; familyId: number }) | null> {
  return db
    .prepare(
      `SELECT s.endpoint, s.p256dh, s.auth, s.guardian_id AS guardianId, g.family_id AS familyId
       FROM push_subscriptions s JOIN guardians g ON g.id = s.guardian_id WHERE s.id = ?`,
    )
    .bind(id)
    .first();
}

export async function deletePushSubscriptionById(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(id).run();
}
