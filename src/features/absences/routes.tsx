import { Hono } from "hono";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { readForm, str } from "../../lib/form";
import { weekdayOf } from "../../lib/time";
import type { AbsenceKind } from "../../types";
import { type Child, getChild } from "../families/repo";
import { getPractice, listPracticesBetween, type Practice } from "../practices/repo";
import { practiceDetailPage } from "../practices/routes";
import { effectiveKind, isEligibleForPractice } from "./logic";
import { deleteAbsence, getAbsenceRecord, upsertAbsence } from "./repo";

export const absenceRoutes = new Hono<AppEnv>();

const KINDS: AbsenceKind[] = ["absent", "late", "early"];

/** 同じ日の、その子が対象の練習（自分自身を含む） */
export async function sameDayPractices(db: D1Database, p: Practice, child: Child): Promise<Practice[]> {
  return (await listPracticesBetween(db, p.date, p.date)).filter((q) => isEligibleForPractice(child, q));
}

/** 欠席・遅刻・早退を取り消す。毎週の休みの日は「今回は参加」の印を残す */
async function cancelOne(db: D1Database, p: Practice, child: Child, guardianId: number, now: Date) {
  if (child.offWeekdays.includes(weekdayOf(p.date))) await upsertAbsence(db, p.id, child.id, "attend", "", guardianId, now);
  else await deleteAbsence(db, p.id, child.id);
}

absenceRoutes.post("/practices/:id/absences", async (c) => {
  const user = currentUser(c);
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  if (!p) return c.notFound();
  const body = await readForm(c);
  const child = await getChild(c.env.DB, Number(str(body, "child_id")));
  if (!child || child.familyId !== user.familyId) {
    return practiceDetailPage(c, p, { error: "自分の家庭の子どもだけ連絡できます。", status: 403 });
  }
  if (!isEligibleForPractice(child, p)) return practiceDetailPage(c, p, { error: "この練習の対象ではありません。" });
  const kind = str(body, "kind") as AbsenceKind;
  if (!KINDS.includes(kind)) return practiceDetailPage(c, p, { error: "欠席・遅刻・早退から選んでください。" });
  // 欠席は「その日は来ない」連絡なので、同じ日のほかの練習も欠席にする（遅刻・早退は押した練習だけ）
  const targets = kind === "absent" ? await sameDayPractices(c.env.DB, p, child) : [p];
  for (const q of targets) {
    await upsertAbsence(c.env.DB, q.id, child.id, kind, str(body, "memo"), user.guardianId, c.var.deps.now());
  }
  return c.redirect(`/practices/${p.id}`);
});

absenceRoutes.post("/practices/:id/absences/:childId/cancel", async (c) => {
  const user = currentUser(c);
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  const child = await getChild(c.env.DB, Number(c.req.param("childId")));
  if (!p || !child) return c.notFound();
  if (child.familyId !== user.familyId) {
    return practiceDetailPage(c, p, { error: "自分の家庭の子どもだけ連絡できます。", status: 403 });
  }
  const now = c.var.deps.now();
  if (effectiveKind(p, child, await getAbsenceRecord(c.env.DB, p.id, child.id)) === "absent") {
    // 欠席の取り消しは、同じ日のほかの練習の欠席も一緒に取り消す（遅刻・早退は残す）
    for (const q of await sameDayPractices(c.env.DB, p, child)) {
      if (effectiveKind(q, child, await getAbsenceRecord(c.env.DB, q.id, child.id)) === "absent") {
        await cancelOne(c.env.DB, q, child, user.guardianId, now);
      }
    }
  } else {
    await cancelOne(c.env.DB, p, child, user.guardianId, now);
  }
  return c.redirect(`/practices/${p.id}`);
});
