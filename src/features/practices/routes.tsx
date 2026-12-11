import { type Context, Hono } from "hono";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { type FormBody, ids, readForm, str } from "../../lib/form";
import { formatJpDate, isMonth, jstParts, monthRange, shiftMonth } from "../../lib/time";
import { ABSENCE_LABEL, BAG_LABEL, type Bag, DIVISION_LABEL, type Division } from "../../types";
import { BulkDeleteButton, BulkDeleteConfirm, LinkChips, PICK_ALL_SCRIPT, PickAll, PickBox } from "../../views/bulk-delete";
import { Layout } from "../../views/layout";
import { type AbsenceRow, effectiveAbsences } from "../absences/logic";
import { listAbsenceRecordsFor } from "../absences/repo";
import { AbsenceSection } from "../absences/view";
import { type Family, dutyFamilies, listChildren, listFamilies } from "../families/repo";
import { type Game, listGamesBetween } from "../games/repo";
import { GameSummary, kindClass } from "../games/routes";
import { enqueueFamilyPush } from "../push/send";
import { findOverlaps, slotText } from "./overlap";
import { parseDate, parsePracticeRows, parseTime, type PasteError, type SkippedRow } from "./paste";
import {
  type NewPractice,
  type Practice,
  type PracticeLinks,
  countPracticeLinks,
  deletePractice,
  deletePractices,
  exchangeDuties,
  getPractice,
  insertPractices,
  listDutyChanges,
  listPracticesBetween,
  listPracticesByIds,
  swapDuty,
  updatePractice,
} from "./repo";

/** ?m=YYYY-MM を読む。なければ今月 */
export function monthParam(c: Context<AppEnv>): string {
  const m = c.req.query("m") ?? "";
  return isMonth(m) ? m : jstParts(c.var.deps.now()).date.slice(0, 7);
}

export function familyNameOf(families: Family[], id: number | null): string {
  if (id === null) return "未定";
  return families.find((f) => f.id === id)?.displayName ?? "未定";
}

/** 1 枠のあらまし（予定一覧・管理画面で使う） */
export function PracticeSummary(props: { p: Practice; families: Family[] }) {
  const { p, families } = props;
  const receiver = p.bagReceiverSlot === 1 ? p.duty1FamilyId : p.bagReceiverSlot === 2 ? p.duty2FamilyId : undefined;
  return (
    <>
      <div>
        <strong>{formatJpDate(p.date)}</strong> {p.startTime}〜{p.endTime}{" "}
        <span class="chips">
          <span class="chip kind practice">練習</span>
          <span class="chip">{DIVISION_LABEL[p.division]}</span>
        </span>
      </div>
      <div class="meta">
        <span class="label">場所</span>
        <span>{p.place}</span>
      </div>
      <div class="meta">
        <span class="label">当番</span>
        <span class="chips">
          <span class={p.duty1FamilyId === null ? "chip gray" : "chip"}>{familyNameOf(families, p.duty1FamilyId)}</span>
          <span class={p.duty2FamilyId === null ? "chip gray" : "chip"}>{familyNameOf(families, p.duty2FamilyId)}</span>
        </span>
      </div>
      {p.bag !== "none" && (
        <div class="muted">
          {BAG_LABEL[p.bag]}
          {p.bagPickupDate && `は ${formatJpDate(p.bagPickupDate)} に ${p.bagPickupPlace} で受取`}
          {receiver !== undefined && (
            <>
              （受け取る家庭: <span class="nw">{familyNameOf(families, receiver)}</span>）
            </>
          )}
        </div>
      )}
      {p.memo && <div class="muted">メモ: {p.memo}</div>}
    </>
  );
}

/** 送られた入力を、読み取る前のまま練習の形にする（エラーで入力の画面に戻すとき、入れていた内容を残すため） */
function formValues(body: FormBody): NewPractice {
  const duty = (key: string) => (str(body, key) === "" ? null : Number(str(body, key)));
  const receiverSlot = str(body, "bag_receiver_slot");
  return {
    date: str(body, "date"),
    startTime: str(body, "start_time"),
    endTime: str(body, "end_time"),
    place: str(body, "place"),
    division: str(body, "division") as Division,
    duty1FamilyId: duty("duty1_family_id"),
    duty2FamilyId: duty("duty2_family_id"),
    bag: str(body, "bag") as Bag,
    bagPickupPlace: str(body, "bag_pickup_place"),
    bagPickupDate: str(body, "bag_pickup_date"),
    memo: str(body, "memo"),
    bagReceiverSlot: receiverSlot === "1" ? 1 : receiverSlot === "2" ? 2 : null,
  };
}

function parsePracticeForm(body: FormBody, families: Family[]): NewPractice | { error: string; values: NewPractice } {
  const values = formValues(body);
  const fail = (error: string) => ({ error, values });
  const { place, division, bag, duty1FamilyId, duty2FamilyId } = values;
  const date = parseDate(values.date, 0);
  const startTime = parseTime(values.startTime);
  const endTime = parseTime(values.endTime);
  // 当番に入れるのは部員の家庭だけ（コーチの家庭や、ない家庭の番号は受け付けない）
  const familyIds = new Set(dutyFamilies(families).map((f) => f.id));
  const unknownDuty = [duty1FamilyId, duty2FamilyId].some((id) => id !== null && !familyIds.has(id));
  const bagPickupDate = values.bagPickupDate ? parseDate(values.bagPickupDate, 0) : "";
  if (!date) return fail("日付を入れてください。");
  if (!startTime || !endTime) return fail("開始と終了の時刻を入れてください（例: 9:00）。");
  if (endTime <= startTime) return fail("終了が開始より前になっています。");
  if (!place) return fail("場所を入れてください。");
  if (!(division in DIVISION_LABEL)) return fail("区分を選んでください。");
  if (!(bag in BAG_LABEL)) return fail("バッグを選んでください。");
  if (unknownDuty) return fail("当番の家庭が見つかりません。選び直してください。");
  if (duty1FamilyId !== null && duty1FamilyId === duty2FamilyId) return fail("当番 1 と当番 2 に同じ家庭が入っています。");
  if (bagPickupDate === null) return fail("受取日が読めません。");
  return { ...values, date, startTime, endTime, bagPickupDate };
}

function PracticeFields(props: { p?: NewPractice; families: Family[] }) {
  const { p, families } = props;
  const FamilySelect = (sp: { name: string; value: number | null }) => (
    <select name={sp.name}>
      <option value="">未定</option>
      {dutyFamilies(families).map((f) => (
        <option value={String(f.id)} selected={sp.value === f.id}>
          {f.displayName}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <label>日付</label>
      <input type="date" name="date" value={p?.date ?? ""} required />
      <label>時間</label>
      <div class="row">
        <input type="time" name="start_time" value={p?.startTime ?? ""} required /> 〜
        <input type="time" name="end_time" value={p?.endTime ?? ""} required />
      </div>
      <label>場所</label>
      <input name="place" value={p?.place ?? ""} required />
      <label>区分</label>
      <select name="division">
        {(Object.keys(DIVISION_LABEL) as Division[]).map((d) => (
          <option value={d} selected={p?.division === d}>
            {DIVISION_LABEL[d]}
          </option>
        ))}
      </select>
      <label>当番</label>
      <div class="row">
        <FamilySelect name="duty1_family_id" value={p?.duty1FamilyId ?? null} />
        <FamilySelect name="duty2_family_id" value={p?.duty2FamilyId ?? null} />
      </div>
      <label>当番バッグ</label>
      <select name="bag">
        {(Object.keys(BAG_LABEL) as Bag[]).map((b) => (
          <option value={b} selected={(p?.bag ?? "none") === b}>
            {BAG_LABEL[b]}
          </option>
        ))}
      </select>
      <label>バッグを受け取る当番</label>
      <select name="bag_receiver_slot">
        <option value="">なし</option>
        {([1, 2] as const).map((s) => (
          <option value={String(s)} selected={p?.bagReceiverSlot === s}>
            当番 {s}
          </option>
        ))}
      </select>
      <label>バッグの受取場所と日付</label>
      <div class="row">
        <input name="bag_pickup_place" value={p?.bagPickupPlace ?? ""} placeholder="みなみ小" />
        <input type="date" name="bag_pickup_date" value={p?.bagPickupDate ?? ""} />
      </div>
      <label>ひとことメモ</label>
      <input name="memo" value={p?.memo ?? ""} />
    </>
  );
}

function OverlapCheck() {
  return (
    <div class="choices">
      <label>
        <input type="checkbox" name="allow_overlap" value="1" />
        重なっていても登録する（同じ時間に別の場所で練習する日など）
      </label>
    </div>
  );
}

/** 登録済みの枠と、新しい行どうしの重なりを、警告の文にする。重なりがなければ空 */
async function overlapMessages(db: D1Database, rows: NewPractice[], lineOf: (i: number) => string): Promise<string[]> {
  const dates = rows.map((r) => r.date).sort();
  const existing = await listPracticesBetween(db, dates[0], dates[dates.length - 1]);
  return findOverlaps(rows, existing).map(
    (o) =>
      `${lineOf(o.index)}（${slotText(rows[o.index])}）は、${
        o.otherIndex === null ? `登録済みの ${slotText(o.other)}の練習` : lineOf(o.otherIndex)
      }と重なっています。`,
  );
}

const PASTE_SAMPLE = "12/5(土)\t合同\tみなみ小\t12:00 ～ 14:45\t平 ・ 鈴木\tみなみ小\t11/29(日)\t土バック";

// ---- 管理（世話人と当番表係） ----

export const practiceAdminRoutes = new Hono<AppEnv>();

async function adminListPage(
  c: Context<AppEnv>,
  month: string,
  opts: {
    errors?: PasteError[];
    text?: string;
    /** 貼り付けで送られた年 */
    year?: string;
    /** 1 枠ずつ追加のエラーの文と、入れていた内容 */
    formError?: { message: string; values: NewPractice };
    done?: { count: number; skipped: SkippedRow[] };
    /** 貼り付けで重なった行の警告の文 */
    overlaps?: string[];
    /** 1 枠ずつ追加で重なったときの警告の文と、入力した内容 */
    formOverlap?: { message: string; input: NewPractice };
    /** まとめて削除で 1 件も選ばなかったときの文 */
    bulkError?: string;
  } = {},
) {
  const { from, to } = monthRange(month);
  const [practices, families] = await Promise.all([listPracticesBetween(c.env.DB, from, to), listFamilies(c.env.DB)]);
  const failed = Boolean(opts.errors?.length || opts.formError || opts.bulkError);
  return c.html(
    <Layout title="練習と当番の登録" user={currentUser(c)}>
      <h1>練習と当番の登録</h1>

      <h2>当番表から貼り付けて登録する</h2>
      <p class="muted">
        当番表（Excel や Google スプレッドシート）の、日にちから当番バッグまでの行をそのままコピーして貼り付けてください。表のタイトルや見出しの行は混ざっていてもかまいません。大会だけの行は登録せずに飛ばします。
      </p>
      {opts.done && (
        <div class="notice">
          <p>
            <strong>{opts.done.count} 件登録しました。</strong>下の一覧で確かめてください。
          </p>
          {opts.done.skipped.length > 0 && (
            <>
              <p>練習ではないので飛ばした行（試合は「試合の登録」から登録してください）:</p>
              <ul>
                {opts.done.skipped.map((r) => (
                  <li>
                    {r.line} 行目: {r.text}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {/* エラーの文は「登録する」のすぐ上にあるので、戻ったときにそこまで画面を動かす */}
      <form method="post" action="/admin/practices/paste#paste-error">
        <label>年（「12/5」のように年を書かない日付に使います）</label>
        <input name="year" type="number" value={opts.year ?? month.slice(0, 4)} required />
        <label>貼り付ける行</label>
        <textarea name="rows" rows={8} placeholder={PASTE_SAMPLE}>
          {opts.text ?? ""}
        </textarea>
        {opts.errors && opts.errors.length > 0 && (
          <div class="warn" id="paste-error">
            <p class="error">誤りがあるので、まだ 1 件も登録していません。直してからもう一度送ってください。</p>
            <ul>
              {opts.errors.map((e) => (
                <li>
                  {e.line} 行目: {e.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        {opts.overlaps && opts.overlaps.length > 0 && (
          <div class="warn" id="paste-error">
            <p class="error">時間が重なる練習があるので、まだ 1 件も登録していません。</p>
            <ul>
              {opts.overlaps.map((m) => (
                <li>{m}</li>
              ))}
            </ul>
            <OverlapCheck />
          </div>
        )}
        <p>
          <button type="submit">登録する</button>
        </p>
      </form>

      <h2>1 枠ずつ追加する</h2>
      <details open={Boolean(opts.formError || opts.formOverlap)}>
        <summary>入力欄を開く</summary>
        <form method="post" action="/admin/practices#practice-error">
          <PracticeFields families={families} p={opts.formError?.values ?? opts.formOverlap?.input} />
          {opts.formError && (
            <p class="error" id="practice-error">
              {opts.formError.message}
            </p>
          )}
          {opts.formOverlap && (
            <div class="warn" id="practice-error">
              <p class="error">{opts.formOverlap.message}</p>
              <OverlapCheck />
            </div>
          )}
          <p>
            <button type="submit">追加する</button>
          </p>
        </form>
      </details>

      <h2>{Number(month.slice(5))}月の枠（{practices.length} 件）</h2>
      <p class="row">
        <a href={`/admin/practices?m=${shiftMonth(month, -1)}`} class="button secondary prev">
          {Number(shiftMonth(month, -1).slice(5))}月
        </a>
        <a href={`/admin/practices?m=${shiftMonth(month, 1)}`} class="button secondary next">
          {Number(shiftMonth(month, 1).slice(5))}月
        </a>
      </p>
      {practices.length > 0 && (
        <form method="post" action="/admin/practices/bulk-delete#bulk-error">
          <input type="hidden" name="m" value={month} />
          <PickAll label="この月の枠をすべて選ぶ" />
          {practices.map((p) => (
            <div class="card pickable">
              <PickBox id={p.id} label={`${formatJpDate(p.date)} ${p.startTime}〜${p.endTime} を選ぶ`} />
              <div class="pick-body">
                <PracticeSummary p={p} families={families} />
                <div class="actions">
                  <a href={`/admin/practices/${p.id}`} class="button secondary small">
                    編集
                  </a>
                </div>
              </div>
            </div>
          ))}
          <BulkDeleteButton error={opts.bulkError} />
        </form>
      )}
      {practices.length > 0 && <script dangerouslySetInnerHTML={{ __html: PICK_ALL_SCRIPT }} />}
    </Layout>,
    failed ? 400 : 200,
  );
}

practiceAdminRoutes.get("/practices", (c) => adminListPage(c, monthParam(c)));

/** まとめて削除の戻り先の月（送られた m が月の形でなければ今月） */
function bulkMonth(c: Context<AppEnv>, body: FormBody): string {
  const m = str(body, "m");
  return isMonth(m) ? m : jstParts(c.var.deps.now()).date.slice(0, 7);
}

// 「/practices/:id」より先に登録する（bulk-delete を枠の id として読まないため）
practiceAdminRoutes.post("/practices/bulk-delete", async (c) => {
  const body = await readForm(c);
  const month = bulkMonth(c, body);
  const practices = await listPracticesByIds(c.env.DB, ids(body, "ids"));
  if (practices.length === 0) return adminListPage(c, month, { bulkError: "削除する予定を選んでください。" });
  const [families, links] = await Promise.all([
    listFamilies(c.env.DB),
    countPracticeLinks(
      c.env.DB,
      practices.map((p) => p.id),
    ),
  ]);
  const sum = (f: (l: PracticeLinks) => number) => [...links.values()].reduce((n, l) => n + f(l), 0);
  return c.html(
    <Layout title="練習の削除の確認" user={currentUser(c)}>
      <BulkDeleteConfirm
        heading={`${practices.length} 件の練習を削除します`}
        links={[`欠席の連絡 ${sum((l) => l.absences)} 件`, `当番の交代の記録 ${sum((l) => l.dutyChanges)} 件`]}
        action="/admin/practices/bulk-delete/confirm"
        backHref={`/admin/practices?m=${month}`}
        ids={practices.map((p) => p.id)}
        hidden={{ m: month }}
      >
        {practices.map((p) => (
          <div class="card">
            <PracticeSummary p={p} families={families} />
            <LinkChips
              counts={[
                ["欠席の連絡", links.get(p.id)!.absences],
                ["当番の交代の記録", links.get(p.id)!.dutyChanges],
              ]}
            />
          </div>
        ))}
      </BulkDeleteConfirm>
    </Layout>,
  );
});

practiceAdminRoutes.post("/practices/bulk-delete/confirm", async (c) => {
  const body = await readForm(c);
  await deletePractices(c.env.DB, ids(body, "ids"));
  return c.redirect(`/admin/practices?m=${bulkMonth(c, body)}`);
});

practiceAdminRoutes.post("/practices/paste", async (c) => {
  const body = await readForm(c);
  const year = Number(str(body, "year"));
  const text = typeof body.rows === "string" ? body.rows : "";
  const families = await listFamilies(c.env.DB);
  const { rows, rowLines, errors, skipped } = parsePracticeRows(text, year, dutyFamilies(families));
  const fallbackMonth = monthParam(c);
  const kept = { text, year: str(body, "year") };
  if (errors.length > 0) return adminListPage(c, fallbackMonth, { errors, ...kept });
  if (rows.length === 0) return adminListPage(c, fallbackMonth, { errors: [{ line: 1, message: "貼り付ける行がありません。" }], ...kept });
  if (str(body, "allow_overlap") !== "1") {
    const overlaps = await overlapMessages(c.env.DB, rows, (i) => `${rowLines[i]} 行目`);
    if (overlaps.length > 0) return adminListPage(c, rows[0].date.slice(0, 7), { overlaps, ...kept });
  }
  await insertPractices(c.env.DB, rows);
  return adminListPage(c, rows[0].date.slice(0, 7), { done: { count: rows.length, skipped } });
});

practiceAdminRoutes.post("/practices", async (c) => {
  const families = await listFamilies(c.env.DB);
  const body = await readForm(c);
  const input = parsePracticeForm(body, families);
  if ("error" in input) return adminListPage(c, monthParam(c), { formError: { message: input.error, values: input.values } });
  if (str(body, "allow_overlap") !== "1") {
    const [message] = await overlapMessages(c.env.DB, [input], () => "この枠");
    if (message) return adminListPage(c, input.date.slice(0, 7), { formOverlap: { message, input } });
  }
  await insertPractices(c.env.DB, [input]);
  return c.redirect(`/admin/practices?m=${input.date.slice(0, 7)}`);
});

async function editPage(c: Context<AppEnv>, p: Practice, failed?: { error: string; values: NewPractice }) {
  const families = await listFamilies(c.env.DB);
  return c.html(
    <Layout title="練習の枠を直す" user={currentUser(c)}>
      <p>
        <a href={`/admin/practices?m=${p.date.slice(0, 7)}`} class="button back">
          一覧へ戻る
        </a>
      </p>
      <h1>練習の枠を直す</h1>
      <form method="post" action={`/admin/practices/${p.id}#practice-error`}>
        <PracticeFields p={failed?.values ?? p} families={families} />
        {failed && (
          <p class="error" id="practice-error">
            {failed.error}
          </p>
        )}
        <p>
          <button type="submit">保存する</button>
        </p>
      </form>
      <form method="post" action={`/admin/practices/${p.id}/delete`}>
        <button type="submit" class="danger">
          この枠を消す（欠席連絡も消えます）
        </button>
      </form>
    </Layout>,
    failed ? 400 : 200,
  );
}

practiceAdminRoutes.get("/practices/:id", async (c) => {
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  return p ? editPage(c, p) : c.notFound();
});

practiceAdminRoutes.post("/practices/:id", async (c) => {
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  if (!p) return c.notFound();
  const input = parsePracticeForm(await readForm(c), await listFamilies(c.env.DB));
  if ("error" in input) return editPage(c, p, input);
  await updatePractice(c.env.DB, p.id, input);
  return c.redirect(`/admin/practices?m=${input.date.slice(0, 7)}`);
});

practiceAdminRoutes.post("/practices/:id/delete", async (c) => {
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  if (!p) return c.notFound();
  await deletePractice(c.env.DB, p.id);
  return c.redirect(`/admin/practices?m=${p.date.slice(0, 7)}`);
});

// ---- 予定一覧・枠の詳細・当番の交代（ログインした人） ----

export const practiceRoutes = new Hono<AppEnv>();

/**
 * 当番の交代と交換を送る前に、何がどう替わるかを画面の中の確かめの窓（dialog）で聞く。窓の「確定する」で送り、「キャンセル」なら送らない。
 * 交換の相手の家庭の名前は、選んだ当番の見出し（optgroup）から取る。窓を出せない古いブラウザーでは、今までどおりそのまま送る
 */
export const DUTY_CONFIRM_SCRIPT = `(function(){var d=document.getElementById("duty-confirm");if(!d||typeof d.showModal!=="function")return;var q=function(c){return d.querySelector("."+c);};var title=q("title"),l1=q("line1"),l2=q("line2"),target=null;function show(t,a,b){title.textContent=t;l1.textContent=a;l2.textContent=b;l2.hidden=!b;}document.querySelectorAll("form[data-swap-date],form[data-exchange-date]").forEach(function(form){form.addEventListener("submit",function(e){e.preventDefault();var sel=form.querySelector("select");var opt=sel.options[sel.selectedIndex];var date=form.getAttribute("data-swap-date");if(date!==null){var from=form.getAttribute("data-swap-from");if(from)show("当番を交代します",date+" "+from+" → "+opt.text,"");else show("当番に入れます",date+" "+opt.text+" さんを入れます","");}else{var me=form.getAttribute("data-exchange-me");var other=opt.parentNode.label;show("当番を交換します",form.getAttribute("data-exchange-date")+" "+me+" → "+other,opt.getAttribute("data-date")+" "+other+" → "+me);}target=form;d.showModal();});});q("ok").addEventListener("click",function(){var f=target;target=null;d.close();if(f)f.submit();});q("cancel").addEventListener("click",function(){target=null;d.close();});})();`;

/** 「交換する」と「代わってもらう」のラジオボタンで、選んだ方の欄だけ押せるようにする */
export const DUTY_MODE_SCRIPT = `(function(){document.querySelectorAll('input[name="duty-mode"]').forEach(function(r){r.addEventListener("change",function(){document.querySelectorAll("fieldset[data-mode]").forEach(function(f){f.disabled=f.getAttribute("data-mode")!==r.value;});});});})();`;

practiceRoutes.get("/schedule", async (c) => {
  const month = monthParam(c);
  const { from, to } = monthRange(month);
  const [practices, games, families] = await Promise.all([
    listPracticesBetween(c.env.DB, from, to),
    listGamesBetween(c.env.DB, from, to),
    listFamilies(c.env.DB),
  ]);
  const items = mergeSchedule(practices, games);
  const myAbsences = await myAbsencesByPractice(c.env.DB, practices, currentUser(c).familyId);
  const today = jstParts(c.var.deps.now()).date;
  return c.html(
    <Layout title="予定" user={currentUser(c)}>
      <h1>
        {month.slice(0, 4)}年{Number(month.slice(5))}月の予定
      </h1>
      <p class="row">
        <a href={`/schedule?m=${shiftMonth(month, -1)}`} class="button secondary prev">
          {Number(shiftMonth(month, -1).slice(5))}月
        </a>
        <a href={`/schedule?m=${shiftMonth(month, 1)}`} class="button secondary next">
          {Number(shiftMonth(month, 1).slice(5))}月
        </a>
      </p>
      {items.length === 0 && <p class="muted">この月の予定はまだありません。</p>}
      {items.map((item) => (
        <ScheduleCard item={item} families={families} myAbsences={myAbsences} past={itemDate(item) < today} />
      ))}
    </Layout>,
  );
});

export type ScheduleItem = { kind: "practice"; practice: Practice } | { kind: "game"; game: Game };

const itemDate = (i: ScheduleItem) => (i.kind === "practice" ? i.practice.date : i.game.date);

/** 練習と試合を日付・時刻の順に混ぜる */
export function mergeSchedule(practices: Practice[], games: Game[]): ScheduleItem[] {
  const key = (i: ScheduleItem) =>
    i.kind === "practice" ? `${i.practice.date}T${i.practice.startTime}` : `${i.game.date}T${i.game.meetTime}`;
  return [
    ...practices.map((practice): ScheduleItem => ({ kind: "practice", practice })),
    ...games.map((game): ScheduleItem => ({ kind: "game", game })),
  ].sort((a, b) => key(a).localeCompare(key(b)));
}

/** 自分の家庭の子どもの、練習ごとの欠席・遅刻・早退（毎週の休みを含む。練習の対象でない子は入らない） */
export async function myAbsencesByPractice(db: D1Database, practices: Practice[], familyId: number): Promise<Map<number, AbsenceRow[]>> {
  const children = await listChildren(db, familyId);
  const records = await listAbsenceRecordsFor(
    db,
    practices.map((p) => p.id),
    children.map((ch) => ch.id),
  );
  return new Map(practices.map((p) => [p.id, effectiveAbsences(p, children, records.get(p.id) ?? [])]));
}

/** 下の名前（「たいら うみ」→「うみ」。空白がなければそのまま） */
const givenName = (nameKana: string) => nameKana.trim().split(/[\s　]+/).pop() ?? nameKana;

/** past: 日付が今日より前の予定。予定タブで薄く出す */
export function ScheduleCard(props: { item: ScheduleItem; families: Family[]; myAbsences?: Map<number, AbsenceRow[]>; past?: boolean }) {
  const { item } = props;
  const href = item.kind === "practice" ? `/practices/${item.practice.id}` : `/games/${item.game.id}`;
  const absences = item.kind === "practice" ? (props.myAbsences?.get(item.practice.id) ?? []) : [];
  return (
    <a href={href} class="card-link">
      {/* 家庭ごとに聞くお手伝いは、試合と分けてオレンジの帯にする */}
      <div class={`card ${item.kind === "game" ? kindClass(item.game) : item.kind}${props.past ? " past" : ""}`}>
        {item.kind === "practice" ? <PracticeSummary p={item.practice} families={props.families} /> : <GameSummary g={item.game} />}
        {absences.length > 0 && (
          <div class="meta">
            <span class="chips">
              {absences.map((a) => (
                <span class="chip alert">{`${givenName(a.child.nameKana)} ${ABSENCE_LABEL[a.kind]}`}</span>
              ))}
            </span>
          </div>
        )}
      </div>
    </a>
  );
}

/** その枠の当番に入っている自分の家庭の枠（1 か 2）。入っていなければ null */
function mySlot(p: Practice, familyId: number): 1 | 2 | null {
  if (p.duty1FamilyId === familyId) return 1;
  if (p.duty2FamilyId === familyId) return 2;
  return null;
}

type ExchangeChoice = { family: Family; seats: { practice: Practice; slot: 1 | 2 }[] };

/** 交換できる相手の当番を、家庭ごとに日付の順でまとめる（自分の家庭、この練習、決まっていない枠は入れない） */
function exchangeChoices(upcoming: Practice[], families: Family[], here: Practice, myFamilyId: number): ExchangeChoice[] {
  return families
    .filter((f) => f.id !== myFamilyId)
    .map((family) => ({
      family,
      seats: upcoming
        .filter((p) => p.id !== here.id)
        .flatMap((practice) => ([1, 2] as const).filter((slot) => (slot === 1 ? practice.duty1FamilyId : practice.duty2FamilyId) === family.id).map((slot) => ({ practice, slot }))),
    }))
    .filter((c) => c.seats.length > 0);
}

/** 当番が替わった通知に出す練習の名前（「12/5(土) 合同の練習」） */
const practiceLabel = (p: Practice) => `${formatJpDate(p.date)} ${DIVISION_LABEL[p.division]}の練習`;

/** 当番が替わった通知の終わりに付ける、だれが替えたか。世話人がほかの家庭の当番を替えたときだけ「世話人の」を付ける */
const operatorNote = (user: ReturnType<typeof currentUser>, ownFamily: boolean) =>
  `（${user.role === "sewanin" && !ownFamily ? "世話人の " : ""}${user.familyName} さんが操作）`;

/** 交換は、自分の家庭の今日以降の当番でだけできる（世話人も、自分の家庭の当番なら保護者と同じくできる） */
const canExchange = (user: ReturnType<typeof currentUser>, p: Practice, today: string) => mySlot(p, user.familyId) !== null && p.date >= today;

export async function practiceDetailPage(c: Context<AppEnv>, p: Practice, opts: { error?: string; status?: 200 | 400 | 403 } = {}) {
  const user = currentUser(c);
  const [families, changes] = await Promise.all([listFamilies(c.env.DB), listDutyChanges(c.env.DB, p.id)]);
  const slot = mySlot(p, user.familyId);
  const swappableSlots: (1 | 2)[] = user.role === "sewanin" ? [1, 2] : slot ? [slot] : [];
  const today = jstParts(c.var.deps.now()).date;
  const choices = canExchange(user, p, today)
    ? exchangeChoices(await listPracticesBetween(c.env.DB, today, "9999-12-31"), families, p, user.familyId)
    : [];
  return c.html(
    <Layout title={`${formatJpDate(p.date)} の練習`} user={user}>
      <p>
        <a href={`/schedule?m=${p.date.slice(0, 7)}`} class="button back">
          予定一覧へ
        </a>
      </p>
      <h1>
        {formatJpDate(p.date)} {DIVISION_LABEL[p.division]}の練習
      </h1>
      <div class="card">
        <PracticeSummary p={p} families={families} />
      </div>
      {opts.error && <p class="error">{opts.error}</p>}

      <AbsenceSection db={c.env.DB} practice={p} familyId={user.familyId} now={c.var.deps.now()} />

      {swappableSlots.length > 0 && (
        <>
          <h2>当番を交代する</h2>
          <p class="muted">交代や交換をする相手とは、先に LINE で話をつけてください。</p>
          {choices.length > 0 && (
            <>
              <label class="mode">
                <input type="radio" name="duty-mode" value="exchange" autocomplete="off" checked />
                交換する
              </label>
              <form
                method="post"
                action={`/practices/${p.id}/exchange`}
                class="swap"
                data-exchange-date={formatJpDate(p.date)}
                data-exchange-me={user.familyName}
              >
                <fieldset data-mode="exchange">
                  <label for="exchange">{formatJpDate(p.date)} の当番と、相手の当番を入れ替えます。</label>
                  <div class="row">
                    <select id="exchange" name="target" required>
                      {choices.map((ch) => (
                        <optgroup label={ch.family.displayName}>
                          {ch.seats.map((s) => (
                            <option value={`${s.practice.id}-${s.slot}`} data-date={formatJpDate(s.practice.date)}>
                              {`${ch.family.displayName} ${formatJpDate(s.practice.date)} ${DIVISION_LABEL[s.practice.division]}`}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button type="submit" class="secondary">
                      交換する
                    </button>
                  </div>
                </fieldset>
              </form>
              <label class="mode">
                <input type="radio" name="duty-mode" value="swap" autocomplete="off" />
                代わってもらう
              </label>
            </>
          )}
          {swappableSlots.map((s) => {
            const current = s === 1 ? p.duty1FamilyId : p.duty2FamilyId;
            const other = s === 1 ? p.duty2FamilyId : p.duty1FamilyId;
            return (
              <form
                method="post"
                action={`/practices/${p.id}/swap`}
                class="swap"
                data-swap-date={formatJpDate(p.date)}
                data-swap-from={current === null ? "" : familyNameOf(families, current)}
              >
                {/* 交換の欄があるときは、既定で交換を選ぶので、こちらは押せなくしておく */}
                <fieldset data-mode="swap" disabled={choices.length > 0}>
                  <input type="hidden" name="slot" value={String(s)} />
                  <label for={`swap-${s}`}>
                    {current === null ? `当番 ${s} はまだ決まっていません。入れる家庭:` : `${familyNameOf(families, current)} さんの代わりに`}
                  </label>
                  {p.bag !== "none" && p.bagReceiverSlot === s && (
                    <p class="muted">この当番は{BAG_LABEL[p.bag]}を受け取ります。交代すると、受取も新しい家庭に移ります。</p>
                  )}
                  <div class="row">
                    <select id={`swap-${s}`} name="to_family_id" required>
                      {families
                        .filter((f) => f.kind === "member" && f.id !== current && f.id !== other)
                        .map((f) => (
                          <option value={String(f.id)}>{f.displayName}</option>
                        ))}
                    </select>
                    <button type="submit" class="secondary">
                      {current === null ? "当番に入れる" : "交代する"}
                    </button>
                  </div>
                </fieldset>
              </form>
            );
          })}
          {choices.length > 0 && <script dangerouslySetInnerHTML={{ __html: DUTY_MODE_SCRIPT }} />}
          <dialog id="duty-confirm" class="confirm" aria-labelledby="duty-confirm-title">
            <p id="duty-confirm-title" class="title"></p>
            <p class="line1"></p>
            <p class="line2"></p>
            <div class="row">
              <button type="button" class="secondary cancel">
                キャンセル
              </button>
              <button type="button" class="ok">
                確定する
              </button>
            </div>
          </dialog>
          <script dangerouslySetInnerHTML={{ __html: DUTY_CONFIRM_SCRIPT }} />
        </>
      )}

      {changes.length > 0 && (
        <>
          <h2>当番交代の記録</h2>
          <div class="card">
            {changes.map((ch) => (
              <div class="meta">
                <span class="label">{jstParts(new Date(ch.changedAt)).dateTime.replace("T", " ")}</span>
                <span>
                  {/* 交代前が空（前の書き方では「未定」）なら、未定の枠に入れた記録 */}
                  {ch.fromName === "" || ch.fromName === "未定"
                    ? `${ch.toName} さんを当番に入れました（${ch.changedByName} さんが操作）`
                    : `${ch.fromName} さんから ${ch.toName} さんに交代（${ch.changedByName} さんが操作）`}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Layout>,
    opts.status ?? (opts.error ? 400 : 200),
  );
}

practiceRoutes.get("/practices/:id", async (c) => {
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  return p ? practiceDetailPage(c, p) : c.notFound();
});

practiceRoutes.post("/practices/:id/swap", async (c) => {
  const user = currentUser(c);
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  if (!p) return c.notFound();
  const body = await readForm(c);
  const slot = str(body, "slot") === "2" ? 2 : 1;
  if (user.role !== "sewanin" && mySlot(p, user.familyId) !== slot) {
    return practiceDetailPage(c, p, { error: "自分の家庭が入っている当番だけ交代できます。", status: 403 });
  }
  const to = Number(str(body, "to_family_id"));
  const result = await swapDuty(c.env.DB, p.id, slot, to, user.familyName, c.var.deps.now());
  if (result === "same-as-other") return practiceDetailPage(c, p, { error: "もう一方の当番と同じ家庭です。別の家庭を選んでください。" });
  if (result === "not-found") return practiceDetailPage(c, p, { error: "交代先の家庭が見つかりません。" });
  const from = slot === 1 ? p.duty1FamilyId : p.duty2FamilyId;
  const url = `/practices/${p.id}`;
  const by = operatorNote(user, to === user.familyId || from === user.familyId);
  await enqueueFamilyPush(
    c.env,
    [
      { familyId: to, title: "当番の交代", text: `${practiceLabel(p)}の当番になりました${by}`, url },
      ...(from === null ? [] : [{ familyId: from, title: "当番の交代", text: `${practiceLabel(p)}の当番から外れました${by}`, url }]),
    ],
    user.guardianId,
  );
  return c.redirect(url);
});

practiceRoutes.post("/practices/:id/exchange", async (c) => {
  const user = currentUser(c);
  const p = await getPractice(c.env.DB, Number(c.req.param("id")));
  if (!p) return c.notFound();
  const slot = mySlot(p, user.familyId);
  if (slot === null) {
    return practiceDetailPage(c, p, { error: "自分の家庭が入っている当番だけ交換できます。", status: 403 });
  }
  const today = jstParts(c.var.deps.now()).date;
  const m = /^(\d+)-([12])$/.exec(str(await readForm(c), "target"));
  const target = m ? await getPractice(c.env.DB, Number(m[1])) : null;
  const notFound = () => practiceDetailPage(c, p, { error: "交換する相手の当番が見つかりません。" });
  // 終わった練習とは交換しない
  if (!m || !target || !canExchange(user, p, today) || target.date < today) return notFound();
  const theirSlot = m[2] === "2" ? 2 : 1;
  const theirFamily = theirSlot === 1 ? target.duty1FamilyId : target.duty2FamilyId;
  const result = await exchangeDuties(
    c.env.DB,
    { practiceId: p.id, slot },
    { practiceId: target.id, slot: theirSlot },
    user.familyName,
    c.var.deps.now(),
  );
  if (result === "not-found") return notFound();
  if (result !== "ok") {
    return practiceDetailPage(c, p, {
      error: `${formatJpDate(result.conflict.date)} のもう 1 つの当番に、すでに ${result.familyName} さんが入っています。`,
    });
  }
  // どちらの家庭にも、新しく当番になった練習を開く通知を送る（自分の家庭は、もう 1 人の保護者の端末に届く）
  if (theirFamily !== null) {
    const by = operatorNote(user, true);
    await enqueueFamilyPush(
      c.env,
      [
        { familyId: theirFamily, title: "当番の交換", text: `${formatJpDate(p.date)} が当番、${formatJpDate(target.date)} は当番から外れました${by}`, url: `/practices/${p.id}` },
        { familyId: user.familyId, title: "当番の交換", text: `${formatJpDate(target.date)} が当番、${formatJpDate(p.date)} は当番から外れました${by}`, url: `/practices/${target.id}` },
      ],
      user.guardianId,
    );
  }
  return c.redirect(`/practices/${p.id}`);
});
