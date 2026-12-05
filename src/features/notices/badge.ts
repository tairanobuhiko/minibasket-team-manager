import { gamesNeedingAnswer } from "../games/needs";
import { countUnreadNotices } from "./repo";

/**
 * 下のタブの「お知らせ」と、ホーム画面のアイコンに出す数。
 * 未読のお知らせ（保護者ごと）と、回答が必要な試合とお手伝い（家庭ごと）を足す
 */
export async function unreadBadgeCount(db: D1Database, guardianId: number, familyId: number, now: Date): Promise<number> {
  const [notices, games] = await Promise.all([countUnreadNotices(db, guardianId, now), gamesNeedingAnswer(db, familyId, now)]);
  return notices + games.length;
}
