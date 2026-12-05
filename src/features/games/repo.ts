import type { Answer, Car, Division, Escort } from "../../types";

export type Game = {
  id: number;
  title: string;
  date: string;
  meetTime: string;
  endTime: string;
  place: string;
  dress: string;
  items: string;
  notes: string;
  targetDivision: Division;
  gradeMin: number;
  gradeMax: number;
  deadline: string;
  /** 車出しと乗せられる人数を聞くか */
  askCar: boolean;
  /** 学年の範囲のほかに、個別に対象へ加えた子ども（ユニフォームメンバーなど）の id */
  extraChildIds: number[];
  /** 回答のしかた。child は子どもごとに出欠を聞く（試合）、family は家庭ごとに可否を聞く（お手伝いの募集など） */
  answerBy: AnswerBy;
};
export type AnswerBy = "child" | "family";
export type NewGame = Omit<Game, "id">;
export type ChildAnswer = { childId: number; answer: Answer };
/** answer は家庭ごとに聞くときの ○△×（子どもごとの試合では null） */
export type FamilyAnswer = { familyId: number; escort: Escort; car: Car; seats: number; memo: string; answer: Answer | null };

type Row = {
  id: number;
  title: string;
  date: string;
  meet_time: string;
  end_time: string;
  place: string;
  dress: string;
  items: string;
  notes: string;
  target_division: Division;
  grade_min: number;
  grade_max: number;
  deadline: string;
  ask_car: number;
  answer_by: AnswerBy;
};

function toGame(r: Row, extraChildIds: number[] = []): Game {
  return {
    id: r.id,
    title: r.title,
    date: r.date,
    meetTime: r.meet_time,
    endTime: r.end_time,
    place: r.place,
    dress: r.dress,
    items: r.items,
    notes: r.notes,
    targetDivision: r.target_division,
    gradeMin: r.grade_min,
    gradeMax: r.grade_max,
    deadline: r.deadline,
    askCar: r.ask_car === 1,
    extraChildIds,
    answerBy: r.answer_by,
  };
}

/** 試合の行に、個別に加えた子どもの id を付けて返す */
async function withExtras(db: D1Database, rows: Row[]): Promise<Game[]> {
  if (rows.length === 0) return [];
  const extras = await db
    .prepare(`SELECT game_id, child_id FROM game_extra_children WHERE game_id IN (${rows.map(() => "?").join(", ")}) ORDER BY child_id`)
    .bind(...rows.map((r) => r.id))
    .all<{ game_id: number; child_id: number }>();
  return rows.map((r) =>
    toGame(
      r,
      extras.results.filter((e) => e.game_id === r.id).map((e) => e.child_id),
    ),
  );
}

/** 個別に加えた子どもを、渡した id の一覧に置き換える文 */
function saveExtras(db: D1Database, gameId: number, childIds: number[]): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM game_extra_children WHERE game_id = ?").bind(gameId),
    ...childIds.map((childId) => db.prepare("INSERT INTO game_extra_children (game_id, child_id) VALUES (?, ?)").bind(gameId, childId)),
  ];
}

function values(g: NewGame) {
  return [g.title, g.date, g.meetTime, g.endTime, g.place, g.dress, g.items, g.notes, g.targetDivision, g.gradeMin, g.gradeMax, g.deadline, g.askCar ? 1 : 0, g.answerBy];
}

export async function createGame(db: D1Database, g: NewGame): Promise<number> {
  const r = await db
    .prepare(
      `INSERT INTO games (title, date, meet_time, end_time, place, dress, items, notes, target_division, grade_min, grade_max, deadline, ask_car, answer_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(...values(g))
    .first<{ id: number }>();
  if (g.extraChildIds.length > 0) await db.batch(saveExtras(db, r!.id, g.extraChildIds));
  return r!.id;
}

export async function updateGame(db: D1Database, id: number, g: NewGame): Promise<void> {
  await db.batch([
    db
      .prepare(
      `UPDATE games SET title = ?, date = ?, meet_time = ?, end_time = ?, place = ?, dress = ?, items = ?, notes = ?,
       target_division = ?, grade_min = ?, grade_max = ?, deadline = ?, ask_car = ?, answer_by = ? WHERE id = ?`,
      )
      .bind(...values(g), id),
    ...saveExtras(db, id, g.extraChildIds),
  ]);
}

export async function deleteGame(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM games WHERE id = ?").bind(id).run();
}

/** id の試合を、日付・集合時刻の順に（ない id は飛ばす） */
export async function listGamesByIds(db: D1Database, ids: number[]): Promise<Game[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .prepare(`SELECT * FROM games WHERE id IN (${ids.map(() => "?").join(", ")}) ORDER BY date, meet_time`)
    .bind(...ids)
    .all<Row>();
  return withExtras(db, rows.results);
}

export type GameAnswerCounts = { children: number; families: number };

/** 試合を消すと一緒に消える、子どもの出欠の回答と家庭の回答の件数（試合の id ごと。回答がない試合は 0 件） */
export async function countGameAnswers(db: D1Database, ids: number[]): Promise<Map<number, GameAnswerCounts>> {
  const marks = ids.map(() => "?").join(", ");
  const [ch, fa] = await db.batch<{ id: number; n: number }>([
    db.prepare(`SELECT game_id AS id, COUNT(*) AS n FROM game_child_answers WHERE game_id IN (${marks}) GROUP BY game_id`).bind(...ids),
    db.prepare(`SELECT game_id AS id, COUNT(*) AS n FROM game_family_answers WHERE game_id IN (${marks}) GROUP BY game_id`).bind(...ids),
  ]);
  const counts = new Map<number, GameAnswerCounts>(ids.map((id) => [id, { children: 0, families: 0 }]));
  for (const r of ch.results) counts.get(r.id)!.children = r.n;
  for (const r of fa.results) counts.get(r.id)!.families = r.n;
  return counts;
}

/** 試合をまとめて消す（回答は ON DELETE CASCADE で一緒に消える） */
export async function deleteGames(db: D1Database, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await db.prepare(`DELETE FROM games WHERE id IN (${ids.map(() => "?").join(", ")})`).bind(...ids).run();
}

export async function getGame(db: D1Database, id: number): Promise<Game | null> {
  const r = await db.prepare("SELECT * FROM games WHERE id = ?").bind(id).first<Row>();
  return r ? (await withExtras(db, [r]))[0] : null;
}

export async function listGamesBetween(db: D1Database, from: string, to: string): Promise<Game[]> {
  const rows = await db.prepare("SELECT * FROM games WHERE date BETWEEN ? AND ? ORDER BY date, meet_time").bind(from, to).all<Row>();
  return withExtras(db, rows.results);
}

export async function listChildAnswers(db: D1Database, gameId: number): Promise<ChildAnswer[]> {
  const rows = await db
    .prepare("SELECT child_id, answer FROM game_child_answers WHERE game_id = ?")
    .bind(gameId)
    .all<{ child_id: number; answer: Answer }>();
  return rows.results.map((r) => ({ childId: r.child_id, answer: r.answer }));
}

export async function listFamilyAnswers(db: D1Database, gameId: number): Promise<FamilyAnswer[]> {
  const rows = await db
    .prepare("SELECT family_id, escort, car, seats, memo, answer FROM game_family_answers WHERE game_id = ?")
    .bind(gameId)
    .all<{ family_id: number; escort: Escort; car: Car; seats: number; memo: string; answer: Answer | null }>();
  return rows.results.map((r) => ({ familyId: r.family_id, escort: r.escort, car: r.car, seats: r.seats, memo: r.memo, answer: r.answer }));
}

/** 子どもごとの ○△× と家庭ごとの引率・車をまとめて上書き保存する */
export async function saveAnswers(
  db: D1Database,
  gameId: number,
  familyId: number,
  childAnswers: ChildAnswer[],
  family: Omit<FamilyAnswer, "familyId" | "answer">,
  now: Date,
): Promise<void> {
  const at = now.toISOString();
  await db.batch([
    ...childAnswers.map((a) =>
      db
        .prepare(
          `INSERT INTO game_child_answers (game_id, child_id, answer, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (game_id, child_id) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`,
        )
        .bind(gameId, a.childId, a.answer, at),
    ),
    db
      .prepare(
        `INSERT INTO game_family_answers (game_id, family_id, escort, car, seats, memo, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (game_id, family_id) DO UPDATE SET escort = excluded.escort, car = excluded.car, seats = excluded.seats,
         memo = excluded.memo, updated_at = excluded.updated_at`,
      )
      .bind(gameId, familyId, family.escort, family.car, family.seats, family.memo, at),
  ]);
}

/** 家庭ごとに聞くときの家庭の ○△× とメモを上書き保存する（引率と車出しは聞かないので、未定・0 人にする） */
export async function saveFamilyAnswer(db: D1Database, gameId: number, familyId: number, answer: Answer, memo: string, now: Date): Promise<void> {
  await db
    .prepare(
      `INSERT INTO game_family_answers (game_id, family_id, escort, car, seats, memo, answer, updated_at) VALUES (?, ?, 'undecided', 'undecided', 0, ?, ?, ?)
       ON CONFLICT (game_id, family_id) DO UPDATE SET memo = excluded.memo, answer = excluded.answer, updated_at = excluded.updated_at`,
    )
    .bind(gameId, familyId, memo, answer, now.toISOString())
    .run();
}
