import { type Context, Hono } from "hono";
import { canAdmin } from "../../auth/access";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { type FormBody, ids, int, readForm, str } from "../../lib/form";
import { renderMarkdown } from "../../lib/markdown";
import { addDays, formatJpDate, formatJpDateTime, gradeOf, jstParts } from "../../lib/time";
import {
  ANSWER_LABEL,
  type Answer,
  CAR_LABEL,
  type Car,
  DIVISION_LABEL,
  type Division,
  ESCORT_LABEL,
  type Escort,
  GENDER_LABEL,
} from "../../types";
import { BulkDeleteButton, BulkDeleteConfirm, LinkChips, PickBox } from "../../views/bulk-delete";
import { Layout } from "../../views/layout";
import { type Child, getFamily, listChildren, listFamilies } from "../families/repo";
import { parseDate, parseTime } from "../practices/paste";
import { attachGameImages, GameImageField, GameImages, listGameImageIds, MAX_IMAGES_PER_GAME } from "./images";
import {
  type DivisionSummary,
  type FamilySummary,
  buildReminderText,
  extrasToSave,
  isPastDeadline,
  isTargetChild,
  summarizeFamilyGame,
  summarizeGame,
} from "./logic";
import {
  type AnswerBy,
  type ChildAnswer,
  type FamilyAnswer,
  type Game,
  type GameAnswerCounts,
  type NewGame,
  countGameAnswers,
  createGame,
  deleteGame,
  deleteGames,
  getGame,
  listChildAnswers,
  listFamilyAnswers,
  listGamesBetween,
  listGamesByIds,
  saveAnswers,
  saveFamilyAnswer,
  updateGame,
} from "./repo";

/** 試合の対象（区分と学年）のチップ。個別に加えた子がいれば、その人数のチップも出す */
export function TargetChips(props: { g: Game }) {
  const { g } = props;
  return (
    <span class="chips">
      <span class="chip">{g.targetDivision === "all" ? "男女" : DIVISION_LABEL[g.targetDivision]}</span>
      {/* 家庭ごとに聞くときは学年を聞かないので、学年のチップは出さない */}
      {g.answerBy === "child" && <span class="chip">{g.gradeMin <= 1 && g.gradeMax >= 6 ? "全学年" : `${g.gradeMin}〜${g.gradeMax}年`}</span>}
      {g.extraChildIds.length > 0 && <span class="chip">{`追加 ${g.extraChildIds.length}人`}</span>}
    </span>
  );
}

/** 案内ページの「対象」の下に、個別に加えた子を学年ごとに 1 行ずつ名前で出す（例: 4年 さくらい ショー、なかじま そら） */
function ExtraNames(props: { g: Game; roster: Child[] }) {
  const extras = props.roster.filter((ch) => props.g.extraChildIds.includes(ch.id));
  if (extras.length === 0) return null;
  return (
    <>
      <dt>追加</dt>
      <dd>
        {byGrade(extras, props.g.date).map(([grade, kids]) => (
          <div>{`${grade}年 ${kids.map((ch) => ch.nameKana).join("、")}`}</div>
        ))}
      </dd>
    </>
  );
}

/** 試合か、家庭ごとに聞くお手伝いかのカードの種類（card game は青、card help はオレンジの帯） */
export const kindClass = (g: Game) => (g.answerBy === "family" ? "help" : "game");

/** 試合か、家庭ごとに聞くお手伝いかのチップ（お手伝いはオレンジ） */
export function KindChip(props: { g: Game }) {
  return props.g.answerBy === "family" ? <span class="chip kind help">お手伝い</span> : <span class="chip kind game">試合</span>;
}

/** 予定一覧などに出す試合のあらまし */
export function GameSummary(props: { g: Game }) {
  const { g } = props;
  return (
    <>
      <div>
        <strong>{formatJpDate(g.date)}</strong> {g.title}{" "}
        <span class="chips">
          <KindChip g={g} />
        </span>
      </div>
      <div class="meta">
        {g.meetTime && (
          <>
            <span class="label">集合</span>
            <span>{g.meetTime}</span>
          </>
        )}
        <span class="label">会場</span>
        <span>{g.place}</span>
      </div>
      <div class="meta">
        <span class="label">対象</span>
        <TargetChips g={g} />
      </div>
      <div class="muted">回答の締め切り {formatJpDateTime(g.deadline)}</div>
    </>
  );
}

/** 送られた入力を、読み取る前のまま試合の形にする（エラーで入力の画面に戻すとき、入れていた内容を残すため） */
function formValues(body: FormBody, fixedAnswerBy?: AnswerBy): NewGame {
  const answerBy: AnswerBy = fixedAnswerBy ?? (str(body, "answer_by") === "family" ? "family" : "child");
  const family = answerBy === "family";
  return {
    title: str(body, "title"),
    date: str(body, "date"),
    meetTime: str(body, "meet_time"),
    endTime: str(body, "end_time"),
    place: str(body, "place"),
    dress: str(body, "dress"),
    items: str(body, "items"),
    notes: str(body, "notes"),
    targetDivision: str(body, "target_division") as Division,
    // 家庭ごとに聞くときは、学年、個別に加える子ども、車出しを聞かない（対象は区分の部員がいる家庭すべて）
    gradeMin: family ? 1 : (int(body, "grade_min") ?? 1),
    gradeMax: family ? 6 : (int(body, "grade_max") ?? 6),
    deadline: str(body, "deadline").slice(0, 16),
    askCar: !family && str(body, "ask_car") === "1",
    // 保存の前に extrasToSave で、範囲の外の在籍中の子だけに絞る
    extraChildIds: family ? [] : ids(body, "extra_child_ids"),
    answerBy,
  };
}

/** fixedAnswerBy は、回答が付いて回答のしかたを変えられない試合の、今の回答のしかた */
function parseGameForm(body: FormBody, fixedAnswerBy?: AnswerBy): NewGame | { error: string; values: NewGame } {
  const values = formValues(body, fixedAnswerBy);
  const fail = (error: string) => ({ error, values });
  const { title, place, targetDivision, gradeMin, gradeMax, deadline } = values;
  const family = values.answerBy === "family";
  const date = parseDate(values.date, 0);
  // 家庭ごとに聞くときは、時間帯を注意事項に書くことがあるので、集合時刻は空でもよい
  const meetTime = family && !values.meetTime ? "" : parseTime(values.meetTime);
  const endTime = values.endTime ? parseTime(values.endTime) : "";
  if (!title) return fail(family ? "名前を入れてください。" : "試合の名前を入れてください。");
  if (!date) return fail("日付を入れてください。");
  if (meetTime === null || (!family && !meetTime)) return fail("集合時刻を入れてください（例: 8:45）。");
  if (endTime === null) return fail("終了予定の時刻が読めません。");
  if (!place) return fail("会場を入れてください。");
  if (!(targetDivision in DIVISION_LABEL)) return fail("対象（男子・女子・全員）を選んでください。");
  if (gradeMin < 1 || gradeMax > 6 || gradeMin > gradeMax) return fail("学年は 1〜6 の範囲で、下限を上限以下にしてください。");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(deadline)) return fail("回答の締め切りを入れてください。");
  // 確かめのために過去の日付で登録することはあるので、日付そのものは止めず、締め切りと試合の前後だけを見る
  if (meetTime && deadline > `${date}T${meetTime}`) return fail("回答の締め切りは、試合の集合時刻までにしてください。");
  if (!meetTime && deadline > `${date}T23:59`) return fail("回答の締め切りは、試合の日までにしてください。");
  return { ...values, date, meetTime, endTime };
}

/** 学年ごとにまとめた子ども（試合の日の学年。在籍中の 1〜6 年だけ。学年の低い順） */
function byGrade(children: Child[], date: string): [grade: number, kids: Child[]][] {
  return [1, 2, 3, 4, 5, 6]
    .map((grade): [number, Child[]] => [grade, children.filter((ch) => gradeOf(ch.graduationYear, date) === grade)])
    .filter(([, kids]) => kids.length > 0);
}

/** 個別に対象へ加える子どもを選ぶ欄（はじめは閉じる。選んでいる子がいれば開く） */
function ExtraChildrenField(props: { roster: Child[]; date: string; selected: number[] }) {
  const n = props.selected.length;
  return (
    <details open={n > 0}>
      <summary>{`追加で対象にする子ども（ユニフォームメンバーなど）${n > 0 ? `（${n}人）` : ""}`}</summary>
      <p class="muted">学年の範囲に入っていない子を、個別に対象に加えます。範囲に入っている子は、選ばなくても対象です。</p>
      {byGrade(props.roster, props.date).map(([grade, kids]) => (
        <div class="extra-grade">
          <div class="label">{grade}年</div>
          <div class="choices">
            {kids.map((ch) => (
              <label>
                <input type="checkbox" name="extra_child_ids" value={String(ch.id)} checked={props.selected.includes(ch.id)} />
                {ch.nameKana}
                <span class="chip gray">{GENDER_LABEL[ch.gender]}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </details>
  );
}

const ANSWER_BY_LABEL: Record<AnswerBy, string> = { child: "子どもごとに出欠を聞く（試合）", family: "家庭ごとに可否を聞く（お手伝いなど）" };

/** locked は回答が付いて、回答のしかたを変えられないとき */
/** imageIds は、今載せている画像（送った順） */
function GameFields(props: { g?: NewGame; imageIds: number[]; roster: Child[]; today: string; locked?: boolean }) {
  const { g } = props;
  const answerBy = g?.answerBy ?? "child";
  const family = answerBy === "family";
  return (
    <>
      <label>回答のしかた</label>
      {props.locked ? (
        <>
          <input type="hidden" name="answer_by" value={answerBy} />
          <p>{ANSWER_BY_LABEL[answerBy]}</p>
          <p class="muted">回答が付いたので、回答のしかたは変えられません。</p>
        </>
      ) : (
        <div class="choices">
          {(["child", "family"] as AnswerBy[]).map((v) => (
            <label>
              <input type="radio" name="answer_by" value={v} checked={answerBy === v} />
              {ANSWER_BY_LABEL[v]}
            </label>
          ))}
        </div>
      )}
      <label data-label-child="試合の名前" data-label-family="名前">
        {family ? "名前" : "試合の名前"}
      </label>
      <input name="title" value={g?.title ?? ""} required placeholder="練習試合" />
      <label>日付</label>
      <input type="date" name="date" value={g?.date ?? ""} required />
      <label>集合時刻・終了予定</label>
      <div class="row">
        <input type="time" name="meet_time" value={g?.meetTime ?? ""} required={!family} /> 〜
        <input type="time" name="end_time" value={g?.endTime ?? ""} />
      </div>
      <p class="muted" data-family-only="" hidden={!family}>
        家庭ごとに聞くときは、空でもかまいません。時間帯は注意事項に書いてください。
      </p>
      <label>会場</label>
      <input name="place" value={g?.place ?? ""} required />
      <label>服装</label>
      <textarea name="dress" rows={1} class="grow">
        {g?.dress ?? ""}
      </textarea>
      <label>持ち物</label>
      <textarea name="items" rows={1} class="grow">
        {g?.items ?? ""}
      </textarea>
      <label>注意事項</label>
      <textarea name="notes" rows={5}>
        {g?.notes ?? ""}
      </textarea>
      <GameImageField ids={props.imageIds} />
      <label>対象</label>
      <select name="target_division">
        {(["all", "boys", "girls"] as Division[]).map((d) => (
          <option value={d} selected={g?.targetDivision === d}>
            {d === "all" ? "全員（男女）" : DIVISION_LABEL[d]}
          </option>
        ))}
      </select>
      <div data-child-only="" hidden={family}>
        <div class="row">
          <select name="grade_min">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option value={String(n)} selected={(g?.gradeMin ?? 1) === n}>
                {n}年
              </option>
            ))}
          </select>
          〜
          <select name="grade_max">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option value={String(n)} selected={(g?.gradeMax ?? 6) === n}>
                {n}年
              </option>
            ))}
          </select>
        </div>
        <p class="muted">例: U10 なら 1年〜4年</p>
      </div>
      <div data-child-only="" hidden={family}>
        <ExtraChildrenField roster={props.roster} date={g?.date || props.today} selected={g?.extraChildIds ?? []} />
      </div>
      <label>回答の締め切り</label>
      <input type="datetime-local" name="deadline" value={g?.deadline ?? ""} required />
      <div class="choices" data-child-only="" hidden={family}>
        <label>
          <input type="checkbox" name="ask_car" value="1" checked={g?.askCar ?? false} />
          車出しを聞く（車が必要な試合のときだけチェック）
        </label>
      </div>
      <script dangerouslySetInnerHTML={{ __html: GROW_SCRIPT }} />
      <script dangerouslySetInnerHTML={{ __html: ANSWER_BY_SCRIPT }} />
    </>
  );
}

/** 回答のしかたを切り替えると、家庭ごとでは使わない欄を隠し、名前の欄の見出しと集合時刻を要るかどうかを切り替える */
const ANSWER_BY_SCRIPT = `(function(){var r=document.querySelector('input[type=radio][name="answer_by"]');if(!r)return;var form=r.form;form.addEventListener("change",function(e){if(e.target.name!=="answer_by")return;var family=e.target.value==="family";form.querySelectorAll("[data-child-only]").forEach(function(el){el.hidden=family;});form.querySelectorAll("[data-family-only]").forEach(function(el){el.hidden=!family;});form.querySelectorAll("[data-label-family]").forEach(function(el){el.textContent=el.getAttribute(family?"data-label-family":"data-label-child");});form.querySelector('input[name="meet_time"]').required=!family;});})();`;

/**
 * 回答の画面で、対象の子どもが全員「×」なら、引率を「なし」、車出しを「出せない」にして、ほかを押せなくする。
 * 「○」か「△」に戻すと、また選べる（選んだ値はそのまま）。保存のときにもサーバーで確かめる
 */
export const ABSENT_SCRIPT = `(function(){var form=document.querySelector("form[data-absent-lock]");if(!form)return;function sync(){var chosen={};form.querySelectorAll('input[type=radio][name^="answer_"]').forEach(function(r){if(!(r.name in chosen))chosen[r.name]="";if(r.checked)chosen[r.name]=r.value;});var names=Object.keys(chosen);var lock=names.length>0&&names.every(function(n){return chosen[n]==="no";});[["escort","none"],["car","no"]].forEach(function(p){form.querySelectorAll('input[name="'+p[0]+'"]').forEach(function(r){if(lock)r.checked=r.value===p[1];r.disabled=lock&&r.value!==p[1];});});var seats=form.querySelector("input[name=seats]");if(seats){if(lock)seats.value="0";seats.disabled=lock;}form.querySelector("[data-absent-note]").hidden=!lock;}form.addEventListener("change",sync);sync();})();`;

/** 服装と持ち物の欄の高さを、入れた行の数に合わせて伸び縮みさせる（+2 は上下の枠線の分） */
const GROW_SCRIPT = `document.querySelectorAll("textarea.grow").forEach(function(t){function fit(){t.style.height="auto";t.style.height=t.scrollHeight+2+"px";}t.addEventListener("input",fit);fit();});`;

// ---- 管理（世話人） ----

export const gameAdminRoutes = new Hono<AppEnv>();

async function gameListPage(c: Context<AppEnv>, bulkError?: string) {
  const today = jstParts(c.var.deps.now()).date;
  const games = await listGamesBetween(c.env.DB, addDays(today, -60), addDays(today, 365));
  return c.html(
    <Layout title="試合の登録と集計" user={currentUser(c)}>
      <h1>試合の登録と集計</h1>
      <p>
        <a class="button" href="/admin/games/new">
          試合を登録する
        </a>
      </p>
      {games.length === 0 && <p class="muted">登録された試合はありません。</p>}
      {games.length > 0 && (
        <form method="post" action="/admin/games/bulk-delete#bulk-error">
          {games.map((g) => (
            <div class="card pickable">
              <PickBox id={g.id} label={`${formatJpDate(g.date)} ${g.title} を選ぶ`} />
              <div class="pick-body">
                <GameSummary g={g} />
                <div class="actions">
                  <a href={`/admin/games/${g.id}/summary`} class="button small">
                    集計を見る
                  </a>
                  <a href={`/games/${g.id}`} class="button secondary small">
                    案内ページ
                  </a>
                  <a href={`/admin/games/${g.id}/edit`} class="button secondary small">
                    編集
                  </a>
                </div>
              </div>
            </div>
          ))}
          <BulkDeleteButton error={bulkError} />
        </form>
      )}
    </Layout>,
    bulkError ? 400 : 200,
  );
}

gameAdminRoutes.get("/games", (c) => gameListPage(c));

// 「/games/:id」より先に登録する（bulk-delete を試合の id として読まないため）
gameAdminRoutes.post("/games/bulk-delete", async (c) => {
  const games = await listGamesByIds(c.env.DB, ids(await readForm(c), "ids"));
  if (games.length === 0) return gameListPage(c, "削除する予定を選んでください。");
  const answers = await countGameAnswers(
    c.env.DB,
    games.map((g) => g.id),
  );
  const sum = (f: (a: GameAnswerCounts) => number) => [...answers.values()].reduce((n, a) => n + f(a), 0);
  return c.html(
    <Layout title="試合の削除の確認" user={currentUser(c)}>
      <BulkDeleteConfirm
        heading={`${games.length} 件の試合を削除します`}
        links={[`子どもの出欠の回答 ${sum((a) => a.children)} 件`, `家庭の回答（引率、車、メモ）${sum((a) => a.families)} 件`]}
        action="/admin/games/bulk-delete/confirm"
        backHref="/admin/games"
        ids={games.map((g) => g.id)}
      >
        {games.map((g) => (
          <div class="card">
            <GameSummary g={g} />
            <LinkChips
              counts={[
                ["子どもの出欠の回答", answers.get(g.id)!.children],
                ["家庭の回答", answers.get(g.id)!.families],
              ]}
            />
          </div>
        ))}
      </BulkDeleteConfirm>
    </Layout>,
  );
});

gameAdminRoutes.post("/games/bulk-delete/confirm", async (c) => {
  await deleteGames(c.env.DB, ids(await readForm(c), "ids"));
  return c.redirect("/admin/games");
});

/** values はエラーで戻すときに入れていた内容（g は直す試合で、送り先と削除に使う） */
/** 子どもの出欠か家庭の回答が 1 件でも付いているか */
async function hasAnswers(db: D1Database, gameId: number): Promise<boolean> {
  const n = (await countGameAnswers(db, [gameId])).get(gameId)!;
  return n.children + n.families > 0;
}

/**
 * copyOf は、複製するときの元の試合（入力の欄に元の内容を入れて、新しい試合として登録する。画像は写さない）。
 * imageIds は、エラーで戻すときに載せていた画像（ないときは、直す試合の今の画像）
 */
async function gameFormPage(c: Context<AppEnv>, opts: { g?: Game; values?: NewGame; error?: string; copyOf?: Game; imageIds?: number[] }) {
  // エラーの文は「保存する」のすぐ上にあるので、戻ったときにそこまで画面を動かす
  const action = `${opts.g ? `/admin/games/${opts.g.id}` : "/admin/games"}#game-error`;
  const [children, locked, imageIds] = await Promise.all([
    listChildren(c.env.DB),
    opts.g ? hasAnswers(c.env.DB, opts.g.id) : false,
    opts.imageIds ?? (opts.g ? listGameImageIds(c.env.DB, opts.g.id) : []),
  ]);
  return c.html(
    <Layout title={opts.g ? "試合を直す" : "試合を登録する"} user={currentUser(c)}>
      <p>
        <a href="/admin/games" class="button back">
          試合の一覧へ
        </a>
      </p>
      <h1>{opts.g ? "試合を直す" : "試合を登録する"}</h1>
      {opts.copyOf && (
        <p class="notice">{`「${opts.copyOf.title}」（${formatJpDate(opts.copyOf.date)}）の内容を写しました。日付と回答の締め切りを入れて、保存してください。回答は写していません。`}</p>
      )}
      <form method="post" action={action}>
        <GameFields g={opts.values ?? opts.g} imageIds={imageIds} roster={children} today={jstParts(c.var.deps.now()).date} locked={locked} />
        {opts.error && (
          <p class="error" id="game-error">
            {opts.error}
          </p>
        )}
        <p>
          <button type="submit">保存する</button>
        </p>
      </form>
      {opts.g && (
        <p>
          <a href={`/admin/games/${opts.g.id}/copy`} class="button secondary">
            この試合を複製する
          </a>
        </p>
      )}
      {opts.g && (
        <form method="post" action={`/admin/games/${opts.g.id}/delete`}>
          <button type="submit" class="danger">
            この試合を消す（回答も消えます）
          </button>
        </form>
      )}
    </Layout>,
    opts.error ? 400 : 200,
  );
}

gameAdminRoutes.get("/games/new", (c) => gameFormPage(c, {}));

/** 載せた画像の番号。上限を超えたときはエラーの文 */
function imagesIn(body: FormBody): { imageIds: number[]; error?: string } {
  const imageIds = ids(body, "image_ids");
  return imageIds.length > MAX_IMAGES_PER_GAME
    ? { imageIds, error: `画像は 1 つの試合に ${MAX_IMAGES_PER_GAME} 枚までです。× で外してから保存してください。` }
    : { imageIds };
}

gameAdminRoutes.post("/games", async (c) => {
  const body = await readForm(c);
  const input = parseGameForm(body);
  const { imageIds, error } = imagesIn(body);
  if ("error" in input) return gameFormPage(c, { values: input.values, error: input.error, imageIds });
  if (error) return gameFormPage(c, { values: input, error, imageIds });
  const id = await createGame(c.env.DB, { ...input, extraChildIds: extrasToSave(input, await listChildren(c.env.DB)) });
  await attachGameImages(c.env.DB, id, imageIds);
  return c.redirect(`/games/${id}`);
});

gameAdminRoutes.get("/games/:id/edit", async (c) => {
  const g = await getGame(c.env.DB, Number(c.req.param("id")));
  return g ? gameFormPage(c, { g }) : c.notFound();
});

// 大会の次の試合など、内容がほとんど同じ試合を登録するとき。日付と締め切りは直し忘れないよう空にする
gameAdminRoutes.get("/games/:id/copy", async (c) => {
  const g = await getGame(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  const { id: _, ...values } = g;
  return gameFormPage(c, { values: { ...values, date: "", deadline: "" }, copyOf: g, imageIds: [] });
});

gameAdminRoutes.post("/games/:id", async (c) => {
  const g = await getGame(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  const body = await readForm(c);
  // 回答が付いたあとは、回答のしかたを変えない（子どもごとと家庭ごとの回答が混ざらないように）
  const input = parseGameForm(body, (await hasAnswers(c.env.DB, g.id)) ? g.answerBy : undefined);
  const { imageIds, error } = imagesIn(body);
  if ("error" in input) return gameFormPage(c, { g, values: input.values, error: input.error, imageIds });
  if (error) return gameFormPage(c, { g, values: input, error, imageIds });
  await updateGame(c.env.DB, g.id, { ...input, extraChildIds: extrasToSave(input, await listChildren(c.env.DB)) });
  await attachGameImages(c.env.DB, g.id, imageIds);
  return c.redirect(`/games/${g.id}`);
});

gameAdminRoutes.post("/games/:id/delete", async (c) => {
  await deleteGame(c.env.DB, Number(c.req.param("id")));
  return c.redirect("/admin/games");
});

// ---- 案内と回答（ログインした人） ----

export const gameRoutes = new Hono<AppEnv>();

/** 回答する家庭。世話人は ?family_id= で別の家庭の代わりに入れられる */
function answeringFamilyId(c: Context<AppEnv>): number {
  const user = currentUser(c);
  const q = Number(c.req.query("family_id"));
  return user.role === "sewanin" && Number.isInteger(q) && q > 0 ? q : user.familyId;
}

function Stat(props: { num: number; label: string }) {
  return (
    <div class="stat">
      <span class="num">{props.num}</span>
      <span class="label">{props.label}</span>
    </div>
  );
}

/** 区分ごとの回答状況（案内ページでは全員に、集計画面では世話人に見せる） */
/** 回答のチップの色。○ は緑、△（行けるか分からない）は黄色、×（来ない）はグレー、未回答は赤系 */
function answerChipClass(answer: Answer | null): string {
  if (answer === null) return "chip alert";
  if (answer === "maybe") return "chip maybe";
  return answer === "no" ? "chip gray" : "chip";
}

function SummaryTables(props: { g: Game; summaries: DivisionSummary[]; sewanin?: boolean }) {
  const { g, summaries, sewanin } = props;
  // 男女のきょうだいがいる家庭は、両方の区分に同じ引率・車を数えている
  const both = new Set(
    summaries.length === 2
      ? summaries[0].rows.map((r) => r.familyId).filter((id) => summaries[1].rows.some((r) => r.familyId === id))
      : [],
  );
  return (
    <>
      {summaries.map((s) => (
        <>
          <h2>{DIVISION_LABEL[s.division]}</h2>
          <p class="muted">
            対象 {s.targetCount}人のうち {s.answeredCount}人が回答
          </p>
          <div class="stats">
            <Stat num={s.yes} label="○" />
            <Stat num={s.maybe} label="△" />
            <Stat num={s.no} label="×" />
            <Stat num={s.unanswered} label="未回答" />
          </div>
          <div class="stats">
            <Stat num={s.escorts} label="引率" />
            <Stat num={s.escortsUndecided} label="引率が未定" />
            {g.askCar && <Stat num={s.seats} label="車の空き席" />}
            {g.askCar && <Stat num={s.seatsNeeded} label="乗せる子" />}
          </div>
          {g.askCar && (
            <p class={s.seatShortage > 0 ? "warn" : "notice"}>
              {s.seatShortage > 0 ? `車の席があと ${s.seatShortage} 席足りません。` : "車の席は足りています。"}
            </p>
          )}
          {s.rows.some((r) => both.has(r.familyId)) && (
            <p class="muted">「男女両方」の印がある家庭は、男子と女子の両方に同じ引率{g.askCar ? "・車" : ""}を数えています。実際にどちらへ行くかは家庭に確かめてください。</p>
          )}
          <div class="table-wrap">
            <table class="answers">
              <tr>
                <th>家庭</th>
                <th>子ども</th>
                <th>引率</th>
                {g.askCar && <th>車</th>}
                <th>メモ</th>
              </tr>
              {s.rows.map((r) => (
                <tr>
                  <td>
                    {sewanin ? (
                      <a href={`/games/${g.id}?family_id=${r.familyId}`} class="proxy-link nw">
                        {r.familyName}
                      </a>
                    ) : (
                      <span class="nw">{r.familyName}</span>
                    )}
                    {both.has(r.familyId) && (
                      <div>
                        <span class="chip gray">男女両方</span>
                      </div>
                    )}
                  </td>
                  <td>
                    {/* 名前は左、回答のチップは欄の右端にそろえる。苗字、名前、回答のそれぞれの途中では折り返さない */}
                    {r.children.map((ch) => (
                      <div class="answer-row">
                        <span class="answer-name">
                          {ch.nameKana
                            .trim()
                            .split(/[\s　]+/)
                            .map((part, i) => (
                              <>
                                {i > 0 && " "}
                                <span class="nw">{part}</span>
                              </>
                            ))}
                        </span>
                        <span class={answerChipClass(ch.answer)}>{ch.answer ? ANSWER_LABEL[ch.answer] : "未回答"}</span>
                      </div>
                    ))}
                  </td>
                  <td>{r.family ? ESCORT_LABEL[r.family.escort] : "-"}</td>
                  {g.askCar && (
                    <td>{r.family ? `${CAR_LABEL[r.family.car]}${r.family.car === "yes" ? `（${r.family.seats}席）` : ""}` : "-"}</td>
                  )}
                  <td>{r.family?.memo ?? ""}</td>
                </tr>
              ))}
            </table>
          </div>
          {sewanin && <p class="muted">家庭の名前を押すと、その家庭の回答を代わりに入れられます（締め切り後も入れられます）。</p>}
        </>
      ))}
    </>
  );
}

/** 家庭ごとに聞くときの回答の欄。家庭の名前で ○△× を 1 つとメモを聞く */
function FamilyAnswerForm(props: {
  g: Game;
  familyName: string;
  target: boolean;
  proxy: boolean;
  closed: boolean;
  fam: FamilyAnswer | undefined;
  query: string;
}) {
  const { g, fam } = props;
  if (!props.target) return <p class="muted">{props.proxy ? "この家庭" : "あなたの家庭"}は、この募集の対象ではありません。</p>;
  if (props.closed) {
    return (
      <>
        <p class="warn">締め切りを過ぎました。変更は世話人に LINE で連絡してください。</p>
        <dl class="kv card">
          <dt>{props.familyName}</dt>
          <dd>{fam?.answer ? ANSWER_LABEL[fam.answer] : "未回答"}</dd>
          {fam?.memo && (
            <>
              <dt>メモ</dt>
              <dd>{fam.memo}</dd>
            </>
          )}
        </dl>
      </>
    );
  }
  return (
    <form method="post" action={`/games/${g.id}/answer${props.query}`}>
      <div class="card">
        <strong>{props.familyName}</strong>
        <div class="choices">
          {(["yes", "maybe", "no"] as Answer[]).map((a) => (
            <label>
              <input type="radio" name="answer" value={a} checked={fam?.answer === a} required />
              {ANSWER_LABEL[a]}
            </label>
          ))}
        </div>
      </div>
      <label>ひとことメモ</label>
      <input name="memo" value={fam?.memo ?? ""} placeholder="例: ①と②ができます" />
      <p>
        <button type="submit">回答する</button>
      </p>
    </form>
  );
}

/** 家庭ごとに聞くときの回答状況。家庭の数で数え、家庭ごとの回答とメモを並べる */
function FamilySummaryTable(props: { g: Game; s: FamilySummary; sewanin?: boolean }) {
  const { g, s, sewanin } = props;
  return (
    <>
      <p class="muted">
        対象 {s.targetCount}家庭のうち {s.answeredCount}家庭が回答
      </p>
      <div class="stats">
        <Stat num={s.yes} label="○" />
        <Stat num={s.maybe} label="△" />
        <Stat num={s.no} label="×" />
        <Stat num={s.unanswered} label="未回答" />
      </div>
      <div class="table-wrap">
        <table class="answers">
          <tr>
            <th>家庭</th>
            <th>回答</th>
            <th>メモ</th>
          </tr>
          {s.rows.map((r) => (
            <tr>
              <td>
                {sewanin ? (
                  <a href={`/games/${g.id}?family_id=${r.familyId}`} class="proxy-link nw">
                    {r.familyName}
                  </a>
                ) : (
                  <span class="nw">{r.familyName}</span>
                )}
              </td>
              <td>
                <span class={answerChipClass(r.answer)}>{r.answer ? ANSWER_LABEL[r.answer] : "未回答"}</span>
              </td>
              <td>{r.memo}</td>
            </tr>
          ))}
        </table>
      </div>
      {sewanin && <p class="muted">家庭の名前を押すと、その家庭の回答を代わりに入れられます（締め切り後も入れられます）。</p>}
    </>
  );
}

async function gamePage(c: Context<AppEnv>, g: Game, opts: { error?: string; status?: 200 | 400 | 403 } = {}) {
  const user = currentUser(c);
  const familyId = answeringFamilyId(c);
  const proxy = familyId !== user.familyId;
  const [family, families, allChildren, childAnswers, familyAnswers, imageIds] = await Promise.all([
    getFamily(c.env.DB, familyId),
    listFamilies(c.env.DB),
    listChildren(c.env.DB),
    listChildAnswers(c.env.DB, g.id),
    listFamilyAnswers(c.env.DB, g.id),
    listGameImageIds(c.env.DB, g.id),
  ]);
  const summaries = summarizeGame(g, families, allChildren, childAnswers, familyAnswers);
  const targets = allChildren.filter((ch) => ch.familyId === familyId && isTargetChild(g, ch));
  const answerOf = (childId: number) => childAnswers.find((a) => a.childId === childId)?.answer;
  const fam = familyAnswers.find((a) => a.familyId === familyId);
  const closed = isPastDeadline(g, c.var.deps.now()) && user.role !== "sewanin";
  const query = proxy ? `?family_id=${familyId}` : "";

  return c.html(
    <Layout title={g.title} user={user}>
      <h1>
        {formatJpDate(g.date)} {g.title}
      </h1>
      {g.answerBy === "family" && (
        <p class="chips">
          <KindChip g={g} />
        </p>
      )}
      <div class="card">
        <dl class="kv">
          {g.meetTime && (
            <>
              <dt>集合</dt>
              <dd>
                {g.meetTime}
                {g.endTime && `（終了予定 ${g.endTime}）`}
              </dd>
            </>
          )}
          <dt>会場</dt>
          <dd>{g.place}</dd>
          {g.dress && (
            <>
              <dt>服装</dt>
              <dd style="white-space: pre-wrap;">{g.dress}</dd>
            </>
          )}
          {g.items && (
            <>
              <dt>持ち物</dt>
              <dd style="white-space: pre-wrap;">{g.items}</dd>
            </>
          )}
          <dt>対象</dt>
          <dd>
            <TargetChips g={g} />
          </dd>
          <ExtraNames g={g} roster={allChildren} />
        </dl>
      </div>
      <GameImages ids={imageIds} />
      {/* 管理の一覧に出ない過去の試合も、予定タブからここへ来て直したり消したりできるように */}
      {canAdmin(user, "games") && (
        <p class="actions">
          <a href={`/admin/games/${g.id}/edit`} class="button secondary small">
            編集
          </a>
          <a href={`/admin/games/${g.id}/copy`} class="button secondary small">
            この試合を複製する
          </a>
        </p>
      )}
      {g.notes && (
        <>
          <h2>注意事項</h2>
          {/* renderMarkdown が注意事項の HTML を文字に直すので、そのまま埋め込んでよい */}
          <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(g.notes, c.env.APP_ORIGIN) }} />
        </>
      )}
      <h2>{g.answerBy === "family" ? "可否の回答" : "出欠の回答"}</h2>
      <p>締め切り: {formatJpDateTime(g.deadline)}</p>
      {c.req.query("done") && <p class="notice">回答しました。締め切りまでは何度でも変えられます。</p>}
      {opts.error && <p class="error">{opts.error}</p>}
      {proxy && <p class="notice">世話人として「{family?.displayName ?? "?"}」の回答を入れています。</p>}
      {g.answerBy === "family" ? (
        <FamilyAnswerForm g={g} familyName={family?.displayName ?? "?"} target={targets.length > 0} proxy={proxy} closed={closed} fam={fam} query={query} />
      ) : targets.length === 0 ? (
        <p class="muted">{proxy ? "この家庭" : "あなたの家庭"}には、この試合の対象の子どもがいません。</p>
      ) : closed ? (
        <>
          <p class="warn">締め切りを過ぎました。変更は世話人に LINE で連絡してください。</p>
          <dl class="kv card">
            {targets.map((ch) => (
              <>
                <dt>{ch.nameKana}</dt>
                <dd>{answerOf(ch.id) ? ANSWER_LABEL[answerOf(ch.id)!] : "未回答"}</dd>
              </>
            ))}
            {fam && (
              <>
                <dt>引率</dt>
                <dd>{ESCORT_LABEL[fam.escort]}</dd>
              </>
            )}
            {fam && g.askCar && (
              <>
                <dt>車出し</dt>
                <dd>
                  {CAR_LABEL[fam.car]}
                  {fam.car === "yes" && `（あと ${fam.seats} 人乗せられる）`}
                </dd>
              </>
            )}
          </dl>
        </>
      ) : (
        <form method="post" action={`/games/${g.id}/answer${query}`} data-absent-lock>
          {targets.map((ch) => (
            <div class="card">
              <strong>{ch.nameKana}</strong>
              <div class="choices">
                {(["yes", "maybe", "no"] as Answer[]).map((a) => (
                  <label>
                    <input type="radio" name={`answer_${ch.id}`} value={a} checked={answerOf(ch.id) === a} required />
                    {ANSWER_LABEL[a]}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <p class="muted" data-absent-note hidden>
            子どもが全員「×」なので、引率は「なし」{g.askCar && "、車出しは「出せない」"}になります。
          </p>
          <label>引率</label>
          <div class="choices">
            {(Object.keys(ESCORT_LABEL) as Escort[]).map((e) => (
              <label>
                <input type="radio" name="escort" value={e} checked={(fam?.escort ?? "undecided") === e} />
                {ESCORT_LABEL[e]}
              </label>
            ))}
          </div>
          {g.askCar && (
            <>
              <label>車出し</label>
              <div class="choices">
                {(Object.keys(CAR_LABEL) as Car[]).map((v) => (
                  <label>
                    <input type="radio" name="car" value={v} checked={(fam?.car ?? "undecided") === v} />
                    {CAR_LABEL[v]}
                  </label>
                ))}
              </div>
              <label>車を出せる場合、自分の家庭以外に乗せられる人数</label>
              <input type="number" name="seats" min="0" max="20" value={String(fam?.seats ?? 0)} />
            </>
          )}
          <label>ひとことメモ</label>
          <input name="memo" value={fam?.memo ?? ""} placeholder="例: 父が休みなら父が引率します" />
          <p>
            <button type="submit">回答する</button>
          </p>
          <script dangerouslySetInnerHTML={{ __html: ABSENT_SCRIPT }} />
        </form>
      )}

      <h2>回答状況</h2>
      <p class="muted">LINE の投票と同じく、チームの全員が見られます。</p>
      {g.answerBy === "family" ? (
        <FamilySummaryTable g={g} s={summarizeFamilyGame(g, families, allChildren, familyAnswers)} />
      ) : (
        <SummaryTables g={g} summaries={summaries} />
      )}
    </Layout>,
    opts.status ?? (opts.error ? 400 : 200),
  );
}

gameRoutes.get("/games/:id", async (c) => {
  const g = await getGame(c.env.DB, Number(c.req.param("id")));
  return g ? gamePage(c, g) : c.notFound();
});

gameRoutes.post("/games/:id/answer", async (c) => {
  const user = currentUser(c);
  const g = await getGame(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  if (isPastDeadline(g, c.var.deps.now()) && user.role !== "sewanin") {
    return gamePage(c, g, { error: "締め切りを過ぎたので、回答は変えられません。", status: 403 });
  }
  const familyId = answeringFamilyId(c);
  const body = await readForm(c);
  const targets = (await listChildren(c.env.DB, familyId)).filter((ch) => isTargetChild(g, ch));
  if (g.answerBy === "family") {
    if (targets.length === 0) return gamePage(c, g, { error: "この家庭は、この募集の対象ではありません。" });
    const a = str(body, "answer") as Answer;
    if (!(a in ANSWER_LABEL)) return gamePage(c, g, { error: "○△× を選んでください。" });
    await saveFamilyAnswer(c.env.DB, g.id, familyId, a, str(body, "memo"), c.var.deps.now());
    if (familyId !== user.familyId) return c.redirect(`/admin/games/${g.id}/summary`);
    return c.redirect(`/games/${g.id}?done=1`);
  }
  const childAnswers: ChildAnswer[] = [];
  for (const ch of targets) {
    const a = str(body, `answer_${ch.id}`) as Answer;
    if (!(a in ANSWER_LABEL)) return gamePage(c, g, { error: `${ch.nameKana} の ○△× を選んでください。` });
    childAnswers.push({ childId: ch.id, answer: a });
  }
  if (childAnswers.length === 0) return gamePage(c, g, { error: "この試合の対象の子どもがいません。" });
  const escort = str(body, "escort") as Escort;
  if (!(escort in ESCORT_LABEL)) return gamePage(c, g, { error: g.askCar ? "引率と車出しを選んでください。" : "引率を選んでください。" });
  // 車出しを聞かない試合は、未定・0 人として保存する
  const car = g.askCar ? (str(body, "car") as Car) : "undecided";
  if (!(car in CAR_LABEL)) return gamePage(c, g, { error: "引率と車出しを選んでください。" });
  // 子どもが行かないのに引率や車に数えないよう、対象の子どもが全員「×」なら「なし」と「出せない」だけを受け付ける
  if (childAnswers.every((a) => a.answer === "no") && (escort !== "none" || (g.askCar && car !== "no"))) {
    return gamePage(c, g, {
      error: g.askCar ? "子どもが全員「×」のときは、引率は「なし」、車出しは「出せない」を選んでください。" : "子どもが全員「×」のときは、引率は「なし」を選んでください。",
    });
  }
  const seats = car === "yes" ? Math.max(0, Math.min(20, int(body, "seats") ?? 0)) : 0;
  await saveAnswers(c.env.DB, g.id, familyId, childAnswers, { escort, car, seats, memo: str(body, "memo") }, c.var.deps.now());
  if (familyId !== user.familyId) return c.redirect(`/admin/games/${g.id}/summary`);
  return c.redirect(`/games/${g.id}?done=1`);
});

// ---- 集計（世話人） ----

const COPY_SCRIPT = `
document.getElementById("copy-reminder").addEventListener("click", async () => {
  const text = document.getElementById("reminder");
  const msg = document.getElementById("copy-message");
  try {
    await navigator.clipboard.writeText(text.value);
    msg.textContent = "コピーしました。LINE に貼り付けてください。";
  } catch {
    text.focus();
    text.select();
    msg.textContent = "うまくコピーできませんでした。文を長押しして選び、コピーしてください。";
  }
});`;

gameAdminRoutes.get("/games/:id/summary", async (c) => {
  const g = await getGame(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  const [families, children, childAnswers, familyAnswers] = await Promise.all([
    listFamilies(c.env.DB),
    listChildren(c.env.DB),
    listChildAnswers(c.env.DB, g.id),
    listFamilyAnswers(c.env.DB, g.id),
  ]);
  const summaries = summarizeGame(g, families, children, childAnswers, familyAnswers);
  const familySummary = summarizeFamilyGame(g, families, children, familyAnswers);
  const unansweredNames =
    g.answerBy === "family"
      ? familySummary.unansweredFamilies
      : families.map((f) => f.displayName).filter((name) => summaries.some((s) => s.unansweredFamilies.includes(name)));
  const reminder = buildReminderText({
    title: g.title,
    date: g.date,
    deadline: g.deadline,
    familyNames: unansweredNames,
    url: `${c.env.APP_ORIGIN}/games/${g.id}`,
    subject: g.answerBy === "family" ? "可否の回答" : undefined,
  });

  return c.html(
    <Layout title={`${g.title} の集計`} user={currentUser(c)}>
      <p>
        <a href="/admin/games" class="button back">
          試合の一覧へ
        </a>
      </p>
      <h1>
        {formatJpDate(g.date)} {g.title} の集計
      </h1>
      <p class="muted">締め切り: {formatJpDateTime(g.deadline)}</p>

      <h2>催促文</h2>
      {unansweredNames.length === 0 ? (
        <p>未回答の家庭はありません。</p>
      ) : (
        <>
          <textarea id="reminder" readonly rows={5}>
            {reminder}
          </textarea>
          <p class="row">
            <button type="button" id="copy-reminder">
              催促文をコピー
            </button>
            <span id="copy-message" class="muted"></span>
          </p>
          <script dangerouslySetInnerHTML={{ __html: COPY_SCRIPT }} />
        </>
      )}

      {g.answerBy === "family" ? (
        <FamilySummaryTable g={g} s={familySummary} sewanin />
      ) : (
        <SummaryTables g={g} summaries={summaries} sewanin />
      )}
    </Layout>,
  );
});
