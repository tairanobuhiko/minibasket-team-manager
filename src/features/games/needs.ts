import { addDays, jstParts } from "../../lib/time";
import { listChildren } from "../families/repo";
import { isPastDeadline, isTargetChild } from "./logic";
import { type Game, listGamesBetween } from "./repo";

/**
 * その家庭が回答する必要のある試合（締め切り前で、対象の子のうちまだ回答していない子がいる試合）。
 * 家庭ごとに聞くもの（お手伝いの募集など）は、対象の子がいて、家庭としてまだ ○△× を回答していないもの。
 * ホームの「回答してください」と、お知らせ画面とタブの未読の数のバッジで使う
 */
export async function gamesNeedingAnswer(db: D1Database, familyId: number, now: Date): Promise<Game[]> {
  const today = jstParts(now).date;
  const [games, children] = await Promise.all([listGamesBetween(db, today, addDays(today, 365)), listChildren(db, familyId)]);
  const open = games.filter((g) => !isPastDeadline(g, now) && children.some((ch) => isTargetChild(g, ch)));
  if (open.length === 0) return [];
  const marks = open.map(() => "?").join(", ");
  const ids = open.map((g) => g.id);
  const [answers, familyAnswers] = await db.batch<{ game_id: number; child_id: number }>([
    db.prepare(`SELECT game_id, child_id FROM game_child_answers WHERE game_id IN (${marks})`).bind(...ids),
    db.prepare(`SELECT game_id, 0 AS child_id FROM game_family_answers WHERE family_id = ? AND answer IS NOT NULL AND game_id IN (${marks})`).bind(familyId, ...ids),
  ]);
  const answered = new Set(answers.results.map((a) => `${a.game_id}:${a.child_id}`));
  const familyAnswered = new Set(familyAnswers.results.map((a) => a.game_id));
  return open.filter((g) =>
    g.answerBy === "family" ? !familyAnswered.has(g.id) : children.some((ch) => isTargetChild(g, ch) && !answered.has(`${g.id}:${ch.id}`)),
  );
}

/**
 * その試合に回答する必要のある家庭（gamesNeedingAnswer と同じ決まりを、試合の側から見たもの）。
 * 締め切りを過ぎていれば空。子どもごとに聞く試合は、対象の子のうちまだ回答していない子がいる家庭（1 人だけ回答済みの家庭も入る）。
 * 家庭ごとに聞くものは、対象の子がいて、家庭としてまだ ○△× を回答していない家庭。締め切り前のリマインドで使う
 */
export async function familiesNeedingAnswer(db: D1Database, game: Game, now: Date): Promise<number[]> {
  if (isPastDeadline(game, now)) return [];
  const targets = (await listChildren(db)).filter((ch) => isTargetChild(game, ch));
  if (game.answerBy === "family") {
    const { results } = await db
      .prepare("SELECT family_id FROM game_family_answers WHERE game_id = ? AND answer IS NOT NULL")
      .bind(game.id)
      .all<{ family_id: number }>();
    const answered = new Set(results.map((r) => r.family_id));
    return [...new Set(targets.map((ch) => ch.familyId))].filter((f) => !answered.has(f));
  }
  const { results } = await db.prepare("SELECT child_id FROM game_child_answers WHERE game_id = ?").bind(game.id).all<{ child_id: number }>();
  const answered = new Set(results.map((r) => r.child_id));
  return [...new Set(targets.filter((ch) => !answered.has(ch.id)).map((ch) => ch.familyId))];
}
