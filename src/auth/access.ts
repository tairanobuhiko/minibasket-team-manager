import type { SessionUser } from "../env";
import { JOB_LABEL, type Job } from "../types";

/** 係ごとに開ける管理の画面（/admin/{ここ} の最初の区切り）。世話人はすべて開ける */
const JOB_ADMIN: Record<Job, readonly string[]> = {
  roster: ["practices"],
};

/** 管理の画面 /admin/{area} を使えるか。area が "" なら管理のメニュー（係があれば開ける） */
export function canAdmin(user: SessionUser | null, area: string): boolean {
  if (!user) return false;
  if (user.role === "sewanin") return true;
  if (!user.job) return false;
  return area === "" || JOB_ADMIN[user.job].includes(area);
}

/** 名前の横と管理の見出しに出す呼び名。世話人でも係でもなければ null */
export function staffLabel(user: SessionUser): string | null {
  if (user.role === "sewanin") return "世話人";
  return user.job ? JOB_LABEL[user.job] : null;
}

/**
 * お知らせを直す、消す、下書きと予約中を見る、既読の家庭の名前を見ることができるか。
 * 世話人と、投稿した家庭の人（家庭単位）だけ。投稿した家庭の記録がないお知らせは、世話人だけ
 */
export function canManageNotice(user: SessionUser, n: { createdByFamilyId: number | null }): boolean {
  return user.role === "sewanin" || (n.createdByFamilyId !== null && n.createdByFamilyId === user.familyId);
}
