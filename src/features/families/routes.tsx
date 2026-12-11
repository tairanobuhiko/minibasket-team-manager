import { type Context, Hono } from "hono";
import { canAdmin, isAppAdmin } from "../../auth/access";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { type FormBody, int, readForm, str, strs } from "../../lib/form";
import { isKanaName } from "../../lib/names";
import { searchKey } from "../../lib/search";
import { gradeOf, graduationYearFromGrade, jstParts } from "../../lib/time";
import { GENDER_LABEL, type Gender, JOB_LABEL, ROLE_LABEL, WEEKDAY_LABEL } from "../../types";
import { Layout, messagePage } from "../../views/layout";
import { MANUALS, ManualLink } from "../manuals/routes";
import { PushSection } from "../push/routes";
import { readTheme, ThemeSection } from "../settings/theme";
import { ChildIcon, IconUploader, IconUploadScript } from "./icons";
import { MemberStatsSection, memberStats } from "./stats";
import {
  type Child,
  type ChildInput,
  FAMILY_KIND_LABEL,
  type FamilyKind,
  addChild,
  createFamily,
  deleteChild,
  deleteFamily,
  dutyFamilies,
  familyNameTaken,
  getChild,
  getFamily,
  getGuardian,
  issueInvite,
  listChildren,
  listFamilies,
  listGuardians,
  mainContactOf,
  needsMainContact,
  removeGuardian,
  setJob,
  setMainContact,
  renameFamily,
  setFamilyKind,
  setOffWeekdays,
  setRole,
  sewaninFamilyIds,
  updateChild,
} from "./repo";

export function gradeText(graduationYear: number, date: string): string {
  const g = gradeOf(graduationYear, date);
  if (g > 6) return "卒団";
  if (g < 1) return "入団前";
  return `${g}年`;
}

function today(c: Context<AppEnv>): string {
  return jstParts(c.var.deps.now()).date;
}

/** 子どもの入力欄の内容（学年は今の学年。0 は新1年生） */
type ChildValues = { nameKana: string; gender: string; grade: number | null };

const childValues = (child: Child, date: string): ChildValues => ({
  nameKana: child.nameKana,
  gender: child.gender,
  grade: gradeOf(child.graduationYear, date),
});

/** 子どもの入力欄でエラーになったときの、その欄（childId は直す子。足すときは null）と、エラーの文と入れていた内容 */
type ChildFormError = { childId: number | null; error: string; values: ChildValues };

function parseChildInput(body: FormBody, date: string): ChildInput | { error: string; values: ChildValues } {
  const values = { nameKana: str(body, "name_kana"), gender: str(body, "gender"), grade: int(body, "grade") };
  const fail = (error: string) => ({ error, values });
  const { nameKana, gender, grade } = values;
  if (!isKanaName(nameKana)) return fail("名前はひらがなかカタカナで入れてください（漢字は使えません）。");
  if (gender !== "boy" && gender !== "girl") return fail("男子か女子を選んでください。");
  // 0 は「新1年生（4月から1年）」。1〜3 月に新入部員を登録するときに使う
  if (grade === null || grade < 0 || grade > 6) {
    return fail("学年は 1〜6 から選んでください（4月から1年生になる子は「新1年生」）。");
  }
  return { nameKana, gender, graduationYear: graduationYearFromGrade(grade, date) };
}

/** 子どもの性別と学年のチップ */
function ChildChips(props: { child: Child; date: string }) {
  return (
    <span class="chips">
      <span class="chip">{GENDER_LABEL[props.child.gender]}</span>
      <span class="chip">{gradeText(props.child.graduationYear, props.date)}</span>
    </span>
  );
}

function ChildFields(props: { v?: ChildValues }) {
  const grade = props.v ? props.v.grade : 1;
  return (
    <>
      <label>名前（ひらがな・カタカナ）</label>
      <input name="name_kana" value={props.v?.nameKana ?? ""} required placeholder="なかじま しょう" />
      <div class="choices">
        {(["boy", "girl"] as Gender[]).map((g) => (
          <label>
            <input type="radio" name="gender" value={g} checked={props.v?.gender === g} required />
            {GENDER_LABEL[g]}
          </label>
        ))}
      </div>
      <label>今の学年</label>
      <select name="grade" required>
        {[1, 2, 3, 4, 5, 6, 0].map((n) => (
          <option value={String(n)} selected={grade === n}>
            {n === 0 ? "新1年生（4月から1年）" : `${n}年`}
          </option>
        ))}
      </select>
    </>
  );
}

// ---- 管理（世話人） ----

export const familyAdminRoutes = new Hono<AppEnv>();

/** 入力するたびに、家庭の一覧をその場で絞り込む（サーバーには問い合わせない）。管理の家庭一覧と連絡先名簿で使う */
const FAMILY_SEARCH_SCRIPT = `(function () {
  var searchKey = ${searchKey.toString()};
  var input = document.getElementById("family-search");
  var rows = Array.prototype.slice.call(document.querySelectorAll("[data-search]"));
  var count = document.getElementById("family-count");
  var empty = document.getElementById("family-empty");
  input.addEventListener("input", function () {
    var q = searchKey(input.value);
    var shown = 0;
    rows.forEach(function (row) {
      var hit = row.getAttribute("data-search").indexOf(q) >= 0;
      row.hidden = !hit;
      if (hit) shown++;
    });
    count.textContent = q ? shown + " / " + rows.length + " 家庭" : rows.length + " 家庭";
    empty.hidden = shown > 0;
  });
})();`;

/** 送られた家庭の種類（部員の家庭かコーチ）。知らない値は部員の家庭にする */
const kindOf = (body: FormBody): FamilyKind => (str(body, "kind") === "coach" ? "coach" : "member");

async function familyListPage(c: Context<AppEnv>, opts: { error?: string; value?: string; kind?: FamilyKind } = {}) {
  const [families, children, sewanin] = await Promise.all([listFamilies(c.env.DB), listChildren(c.env.DB), sewaninFamilyIds(c.env.DB)]);
  const childCount = (familyId: number) => children.filter((ch) => ch.familyId === familyId).length;
  return c.html(
    <Layout title="家庭と子ども" user={currentUser(c)}>
      <h1>家庭と子ども</h1>
      <MemberStatsSection stats={memberStats(children, today(c))} />
      <h2>家庭を追加する</h2>
      <form method="post" action="/admin/families#family-error">
        <label>表示名（当番表と同じ苗字。同じ苗字は「大野（く）」のように区別）</label>
        <input name="display_name" value={opts.value ?? ""} required />
        <label>種類</label>
        <div class="choices">
          {(["member", "coach"] as FamilyKind[]).map((k) => (
            <label>
              <input type="radio" name="kind" value={k} checked={k === (opts.kind ?? "member")} />
              {FAMILY_KIND_LABEL[k]}
            </label>
          ))}
        </div>
        <p class="muted">コーチは子どもを登録しません。当番やお知らせの既読の数には入りません。</p>
        {opts.error && (
          <p class="error" id="family-error">
            {opts.error}
          </p>
        )}
        <p>
          <button type="submit">追加する</button>
        </p>
      </form>
      <h2>
        家庭の一覧（<span id="family-count">{families.length} 家庭</span>）
      </h2>
      <input type="search" id="family-search" class="search" placeholder="家庭や子どもの名前で探す" aria-label="家庭を探す" />
      <div class="list">
        {families.map((f) => (
          <a
            href={`/admin/families/${f.id}`}
            class="list-row"
            data-search={searchKey([f.displayName, ...children.filter((ch) => ch.familyId === f.id).map((ch) => ch.nameKana)].join(" "))}
          >
            <span>{f.displayName}</span>
            {/* チップの右端を行ごとにそろえるため、コーチの家庭も「子ども 何人」の場所を空けておく */}
            <span class="row-end">
              {f.kind === "coach" && <span class="chip">コーチ</span>}
              {sewanin.has(f.id) && <span class="chip">世話人</span>}
              <span class="muted count">{f.kind === "member" && `子ども ${childCount(f.id)}人`}</span>
            </span>
          </a>
        ))}
      </div>
      <p id="family-empty" class="muted" hidden>
        当てはまる家庭はありません。
      </p>
      <script dangerouslySetInnerHTML={{ __html: FAMILY_SEARCH_SCRIPT }} />
    </Layout>,
    opts.error ? 400 : 200,
  );
}

/** childForm と rename は、その入力欄のエラー。入れていた内容を残し、エラーの文を欄のすぐ下に出す */
async function familyDetailPage(
  c: Context<AppEnv>,
  familyId: number,
  opts: { error?: string; inviteUrl?: string; childForm?: ChildFormError; rename?: { error: string; value: string } } = {},
) {
  const family = await getFamily(c.env.DB, familyId);
  if (!family) return c.notFound();
  const date = today(c);
  const [children, guardians] = await Promise.all([
    listChildren(c.env.DB, familyId),
    listGuardians(c.env.DB, familyId),
  ]);
  /** その子の入力欄（足す欄は null）のエラー */
  const childError = (childId: number | null) => (opts.childForm?.childId === childId ? opts.childForm : undefined);
  const ChildError = (props: { failed?: ChildFormError }) =>
    props.failed ? (
      <p class="error" id="child-error">
        {props.failed.error}
      </p>
    ) : null;
  return c.html(
    <Layout title={family.displayName} user={currentUser(c)}>
      <p>
        <a href="/admin/families" class="button back">
          家庭の一覧へ
        </a>
      </p>
      <h1>{family.displayName}</h1>
      {opts.error && <p class="error">{opts.error}</p>}
      {opts.inviteUrl && (
        <div class="notice">
          <p>招待リンクを作りました。このリンクを LINE の個別トークで送ってください。14 日で使えなくなります。</p>
          <textarea readonly rows={3}>
            {opts.inviteUrl}
          </textarea>
          <p class="muted">このリンクはこの画面でしか表示されません。もう一度出すと、前のリンクは使えなくなります。</p>
        </div>
      )}

      <h2>子ども</h2>
      {family.kind === "coach" && <p class="muted">コーチとして登録されています。子どもは登録しません。</p>}
      {family.kind === "member" && children.length === 0 && <p class="muted">まだ登録されていません。</p>}
      {children.map((ch) => (
        <div class="card">
          <div>
            <strong>{ch.nameKana}</strong> <ChildChips child={ch} date={date} />
          </div>
          <details open={Boolean(childError(ch.id))}>
            <summary>直す</summary>
            <form method="post" action={`/admin/children/${ch.id}#child-error`}>
              <ChildFields v={childError(ch.id)?.values ?? childValues(ch, date)} />
              <ChildError failed={childError(ch.id)} />
              <p>
                <button type="submit">保存する</button>
              </p>
            </form>
            {ch.iconVersion && (
              <form method="post" action={`/admin/children/${ch.id}/icon/delete`}>
                <p class="muted">画像が登録されています。不適切な画像のときは、世話人が削除できます。</p>
                <button type="submit" class="secondary">
                  画像を削除する
                </button>
              </form>
            )}
            <form method="post" action={`/admin/children/${ch.id}/delete`}>
              <button type="submit" class="danger">
                この子を削除する
              </button>
            </form>
          </details>
        </div>
      ))}
      {family.kind === "member" && (
        <details open={Boolean(childError(null))}>
          <summary>子どもを追加する</summary>
          <form method="post" action={`/admin/families/${familyId}/children#child-error`}>
            <ChildFields v={childError(null)?.values} />
            <ChildError failed={childError(null)} />
            <p>
              <button type="submit">追加する</button>
            </p>
          </form>
        </details>
      )}

      <h2>保護者（LINE アカウント）</h2>
      {guardians.length === 0 && <p class="muted">まだ誰もログインしていません。</p>}
      {guardians.map((g, i) => (
        <div class="card">
          <div>
            {g.lineDisplayName ?? `保護者 ${i + 1}`}{" "}
            <span class="chips">
              <span class={g.role === "sewanin" ? "chip" : "chip gray"}>{isAppAdmin(g) ? "アプリ管理者" : ROLE_LABEL[g.role]}</span>
              {g.job && <span class="chip">{JOB_LABEL[g.job]}</span>}
            </span>
          </div>
          <div class="muted">
            最後のログイン {g.lastLoginAt ? jstParts(new Date(g.lastLoginAt)).dateTime.replace("T", " ") : "なし"}
          </div>
          <div class="row">
            <form method="post" action={`/admin/guardians/${g.id}/role`}>
              <input type="hidden" name="role" value={g.role === "sewanin" ? "parent" : "sewanin"} />
              <button type="submit" class="secondary">
                {g.role === "sewanin" ? "保護者に戻す" : "世話人にする"}
              </button>
            </form>
            {g.role !== "sewanin" && (
              <form method="post" action={`/admin/guardians/${g.id}/job`}>
                <input type="hidden" name="job" value={g.job ? "none" : "roster"} />
                <button type="submit" class="secondary">
                  {g.job ? "当番表係を外す" : "当番表係にする"}
                </button>
              </form>
            )}
            <form method="post" action={`/admin/guardians/${g.id}/delete`}>
              <button type="submit" class="secondary">
                この LINE アカウントを外す
              </button>
            </form>
          </div>
        </div>
      ))}
      <form method="post" action={`/admin/families/${familyId}/invites`}>
        <button type="submit">招待リンクを発行する</button>
      </form>

      <h2>家庭の種類</h2>
      <form method="post" action={`/admin/families/${familyId}/kind`} class="inline">
        <select name="kind" aria-label="家庭の種類">
          {(["member", "coach"] as FamilyKind[]).map((k) => (
            <option value={k} selected={family.kind === k}>
              {FAMILY_KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <button type="submit" class="secondary">
          変える
        </button>
      </form>

      <h2>家庭の名前を変える</h2>
      <form method="post" action={`/admin/families/${familyId}/rename#rename-error`} class="inline">
        <input name="display_name" value={opts.rename?.value ?? family.displayName} required />
        <button type="submit" class="secondary">
          変える
        </button>
      </form>
      {opts.rename && (
        <p class="error" id="rename-error">
          {opts.rename.error}
        </p>
      )}
      <div class="actions">
        <a href={`/admin/families/${familyId}/delete`} class="button danger-outline">
          この家庭を削除する
        </a>
      </div>
    </Layout>,
    opts.error || opts.childForm || opts.rename ? 400 : 200,
  );
}

familyAdminRoutes.get("/families", (c) => familyListPage(c));

familyAdminRoutes.post("/families", async (c) => {
  const body = await readForm(c);
  const name = str(body, "display_name");
  const kind = kindOf(body);
  if (!name) return familyListPage(c, { error: "表示名を入れてください。", value: name, kind });
  if (await familyNameTaken(c.env.DB, name)) {
    return familyListPage(c, { error: "同じ名前の家庭があります。大野（く）のように区別してください。", value: name, kind });
  }
  const id = await createFamily(c.env.DB, name, kind);
  return c.redirect(`/admin/families/${id}`);
});

familyAdminRoutes.post("/families/:id/kind", async (c) => {
  const id = Number(c.req.param("id"));
  const kind = kindOf(await readForm(c));
  // 子どもが見えなくならないよう、子どもが登録されている家庭はコーチにしない
  if (kind === "coach" && (await listChildren(c.env.DB, id)).length > 0) {
    return familyDetailPage(c, id, { error: "子どもが登録されている家庭は、コーチにできません。" });
  }
  await setFamilyKind(c.env.DB, id, kind);
  return c.redirect(`/admin/families/${id}`);
});

familyAdminRoutes.get("/families/:id", (c) => familyDetailPage(c, Number(c.req.param("id"))));

familyAdminRoutes.post("/families/:id/rename", async (c) => {
  const id = Number(c.req.param("id"));
  const name = str(await readForm(c), "display_name");
  if (!name) return familyDetailPage(c, id, { rename: { error: "表示名を入れてください。", value: name } });
  if (await familyNameTaken(c.env.DB, name, id)) {
    return familyDetailPage(c, id, { rename: { error: "同じ名前の家庭があります。大野（く）のように区別してください。", value: name } });
  }
  await renameFamily(c.env.DB, id, name);
  return c.redirect(`/admin/families/${id}`);
});

familyAdminRoutes.get("/families/:id/delete", async (c) => {
  const family = await getFamily(c.env.DB, Number(c.req.param("id")));
  if (!family) return c.notFound();
  return c.html(
    <Layout title="家庭の削除" user={currentUser(c)}>
      <h1>{family.displayName} を削除しますか</h1>
      <p class="warn">この家庭と子ども、回答をすべて消します。元に戻せません。</p>
      <form method="post" action={`/admin/families/${family.id}/delete`}>
        <button type="submit" class="danger">
          削除する
        </button>
      </form>
      <p>
        <a href={`/admin/families/${family.id}`} class="button secondary">
          やめる
        </a>
      </p>
    </Layout>,
  );
});

familyAdminRoutes.post("/families/:id/delete", async (c) => {
  const id = Number(c.req.param("id"));
  if ((await deleteFamily(c.env.DB, id)) === "last-sewanin") {
    return familyDetailPage(c, id, { error: LAST_SEWANIN_MESSAGE });
  }
  return c.redirect("/admin/families");
});

familyAdminRoutes.post("/families/:id/children", async (c) => {
  const id = Number(c.req.param("id"));
  if (!(await getFamily(c.env.DB, id))) return c.notFound();
  const input = parseChildInput(await readForm(c), today(c));
  if ("error" in input) return familyDetailPage(c, id, { childForm: { childId: null, ...input } });
  await addChild(c.env.DB, id, input);
  return c.redirect(`/admin/families/${id}`);
});

familyAdminRoutes.post("/children/:id", async (c) => {
  const child = await getChild(c.env.DB, Number(c.req.param("id")));
  if (!child) return c.notFound();
  const input = parseChildInput(await readForm(c), today(c));
  if ("error" in input) return familyDetailPage(c, child.familyId, { childForm: { childId: child.id, ...input } });
  await updateChild(c.env.DB, child.id, input);
  return c.redirect(`/admin/families/${child.familyId}`);
});

familyAdminRoutes.post("/children/:id/delete", async (c) => {
  const child = await getChild(c.env.DB, Number(c.req.param("id")));
  if (!child) return c.notFound();
  await deleteChild(c.env.DB, child.id);
  return c.redirect(`/admin/families/${child.familyId}`);
});

familyAdminRoutes.post("/families/:id/invites", async (c) => {
  const id = Number(c.req.param("id"));
  if (!(await getFamily(c.env.DB, id))) return c.notFound();
  const token = await issueInvite(c.env.DB, id, c.var.deps.now());
  return familyDetailPage(c, id, { inviteUrl: `${c.env.APP_ORIGIN}/invite/${token}` });
});

const LAST_SEWANIN_MESSAGE = "世話人が 1 人もいなくなるため、この操作はできません。先に別の人を世話人にしてください。";

familyAdminRoutes.post("/guardians/:id/role", async (c) => {
  const g = await getGuardian(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  const role = str(await readForm(c), "role");
  if (role !== "parent" && role !== "sewanin") return c.text("bad role", 400);
  if ((await setRole(c.env.DB, g.id, role)) === "last-sewanin") {
    return familyDetailPage(c, g.familyId, { error: LAST_SEWANIN_MESSAGE });
  }
  return c.redirect(`/admin/families/${g.familyId}`);
});

familyAdminRoutes.post("/guardians/:id/job", async (c) => {
  const g = await getGuardian(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  const job = str(await readForm(c), "job");
  if (job !== "roster" && job !== "none") return c.text("bad job", 400);
  if ((await setJob(c.env.DB, g, job === "none" ? null : job)) === "sewanin") return c.text("sewanin has no job", 400);
  return c.redirect(`/admin/families/${g.familyId}`);
});

familyAdminRoutes.post("/guardians/:id/delete", async (c) => {
  const g = await getGuardian(c.env.DB, Number(c.req.param("id")));
  if (!g) return c.notFound();
  if ((await removeGuardian(c.env.DB, g.id)) === "last-sewanin") {
    return familyDetailPage(c, g.familyId, { error: LAST_SEWANIN_MESSAGE });
  }
  return c.redirect(`/admin/families/${g.familyId}`);
});

// ---- 自分の家庭（保護者） ----

export const familyRoutes = new Hono<AppEnv>();

familyRoutes.get("/family", async (c) => {
  const user = currentUser(c);
  const date = today(c);
  const [children, family, guardians] = await Promise.all([
    listChildren(c.env.DB, user.familyId),
    getFamily(c.env.DB, user.familyId),
    listGuardians(c.env.DB, user.familyId),
  ]);
  const coach = family?.kind === "coach";
  // メイン窓口は、名簿に載る部員の家庭で、保護者が 2 人以上いるときだけ決める
  const choosesMain = !!family && !coach && guardians.length >= 2;
  const mainId = family ? mainContactOf(family, guardians) : null;
  return c.html(
    <Layout title="自分の家庭" user={user}>
      <h1>{user.familyName} さんの家庭</h1>
      {family && needsMainContact(family, guardians) && (
        <div class="warn" id="main-contact-alert">
          <strong>メイン窓口が決まっていません</strong>
          <p>
            保護者が {guardians.length} 人います。ほかの家庭の保護者が連絡先名簿で誰に連絡すればよいか分かるよう、メイン窓口の人を決めてください。
          </p>
          <a href="#main-contact" class="button">
            メイン窓口を決める
          </a>
        </div>
      )}
      {coach && <p class="muted">コーチとして登録されています。</p>}
      {!coach && children.length === 0 && <p class="muted">子どもが登録されていません。世話人に連絡してください。</p>}
      {children.map((ch) => (
        <div class="card">
          <div class="person">
            <ChildIcon child={ch} large />
            <div>
              <strong>{ch.nameKana}</strong> <ChildChips child={ch} date={date} />
            </div>
          </div>
          <IconUploader child={ch} />
          {ch.iconVersion && (
            <form method="post" action={`/family/children/${ch.id}/icon/delete`}>
              <button type="submit" class="secondary">
                画像を削除する
              </button>
            </form>
          )}
          <form method="post" action={`/family/children/${ch.id}/offs`}>
            <label>毎週休む曜日（チェックした曜日の練習は自動で欠席になります）</label>
            <div class="choices">
              {WEEKDAY_LABEL.map((w, i) => (
                <label>
                  <input type="checkbox" name="weekday" value={String(i)} checked={ch.offWeekdays.includes(i)} />
                  {w}
                </label>
              ))}
            </div>
            <button type="submit" class="secondary">
              保存する
            </button>
          </form>
        </div>
      ))}
      {/* 子ども向けの案内と画像の仕組みは、子どもがいる家庭にだけ出す（コーチや、子どもを登録する前の家庭には出さない） */}
      {children.length > 0 && (
        <>
          <p class="muted">名前や学年が違うときは、世話人に連絡してください。</p>
          <p class="muted">画像は、ログインしたチームの家庭だけが、練習の画面とこの画面で見られます。卒団すると自動で消えます。</p>
          <IconUploadScript />
        </>
      )}
      {choosesMain && (
        <>
          <h2 id="main-contact">メイン窓口</h2>
          <p class="muted">連絡先名簿で、選んだ人に「メイン窓口」の印が付きます。家庭の保護者なら、だれでも選び直せます。</p>
          <form method="post" action="/family/main-contact" class="card">
            <div class="choices">
              {guardians.map((g) => (
                <label>
                  <input type="radio" name="guardian_id" value={String(g.id)} checked={g.id === mainId} />
                  {g.lineDisplayName ?? "表示名はまだありません"}
                  {g.id === user.guardianId && "（あなた）"}
                </label>
              ))}
            </div>
            <button type="submit" class="secondary">
              保存する
            </button>
          </form>
        </>
      )}
      <h2>連絡先名簿</h2>
      <p class="muted">どの子の保護者が、どの LINE アカウントかを確かめられます。</p>
      <a href="/family/roster" class="button secondary">連絡先名簿を見る</a>
      <h2>手順書</h2>
      <p class="muted">使い方の PDF を開きます。</p>
      <p>
        <ManualLink manual={MANUALS.parent} />
      </p>
      {canAdmin(user, "") && (
        <p>
          <ManualLink manual={MANUALS.sewanin} />
        </p>
      )}
      <PushSection publicKey={c.env.VAPID_PUBLIC_KEY} />
      <ThemeSection theme={readTheme(c)} />
      <h2>ログイン</h2>
      <form method="post" action="/logout">
        <button type="submit" class="secondary">
          ログアウト
        </button>
      </form>
    </Layout>,
  );
});

// 部員の家庭だけを載せる（コーチは載せない）。LINE の人を見分ける番号は出さない
familyRoutes.get("/family/roster", async (c) => {
  const date = today(c);
  const [families, children, guardians, sewanin] = await Promise.all([
    listFamilies(c.env.DB),
    listChildren(c.env.DB),
    listGuardians(c.env.DB),
    sewaninFamilyIds(c.env.DB),
  ]);
  const members = dutyFamilies(families);
  return c.html(
    <Layout title="連絡先名簿" user={currentUser(c)}>
      <h1>連絡先名簿</h1>
      <p class="muted">LINE の表示名は、その人が最後にログインしたときの名前です。</p>
      <input type="search" id="family-search" class="search" placeholder="家庭、子ども、LINE の表示名で探す" aria-label="家庭を探す" />
      <p class="muted">
        <span id="family-count">{members.length} 家庭</span>
      </p>
      {members.map((f) => {
        const fChildren = children.filter((ch) => ch.familyId === f.id);
        const fGuardians = guardians.filter((g) => g.familyId === f.id);
        const names = fGuardians.flatMap((g) => (g.lineDisplayName ? [g.lineDisplayName] : []));
        const mainId = mainContactOf(f, fGuardians);
        return (
          <div class="card" data-search={searchKey([f.displayName, ...fChildren.map((ch) => ch.nameKana), ...names].join(" "))}>
            <h2 class="family-name">
              {f.displayName}
              {sewanin.has(f.id) && <span class="chip">世話人</span>}
            </h2>
            {fChildren.map((ch) => (
                <div>
                  {ch.nameKana}（{gradeText(ch.graduationYear, date)}）
                </div>
              ))}
            {fGuardians.length === 0 && <div class="muted">まだ LINE でつながっていません</div>}
            {fGuardians.map((g) =>
              g.id === mainId ? (
                // メイン窓口の人は、名前とバッジが離れても同じ行と分かるよう、行に薄い背景を付ける
                <div class="roster-main">
                  <span>LINE: {g.lineDisplayName ?? "表示名はまだありません（次のログインで出ます）"}</span>
                  <span class="chip">メイン窓口</span>
                </div>
              ) : (
                <div class={g.lineDisplayName ? undefined : "muted"}>
                  LINE: {g.lineDisplayName ?? "表示名はまだありません（次のログインで出ます）"}
                </div>
              ),
            )}
          </div>
        );
      })}
      <p id="family-empty" class="muted" hidden>
        当てはまる家庭はありません。
      </p>
      <script dangerouslySetInnerHTML={{ __html: FAMILY_SEARCH_SCRIPT }} />
      <div class="actions">
        <a href="/family" class="button secondary">
          家庭の画面に戻る
        </a>
      </div>
    </Layout>,
  );
});

familyRoutes.post("/family/main-contact", async (c) => {
  const user = currentUser(c);
  const guardianId = Number(str(await readForm(c), "guardian_id"));
  if (!Number.isInteger(guardianId) || !(await setMainContact(c.env.DB, user.familyId, guardianId))) {
    return c.html(messagePage(user, "保存できません", "自分の家庭の保護者を選んでください。", "/family"), 400);
  }
  return c.redirect("/family");
});

familyRoutes.post("/family/children/:id/offs", async (c) => {
  const user = currentUser(c);
  const child = await getChild(c.env.DB, Number(c.req.param("id")));
  if (!child) return c.notFound();
  if (child.familyId !== user.familyId) {
    return c.html(messagePage(user, "変更できません", "自分の家庭の子どもだけ変更できます。", "/family"), 403);
  }
  const weekdays = [...new Set(strs(await readForm(c), "weekday").map(Number))].filter(
    (w) => Number.isInteger(w) && w >= 0 && w <= 6,
  );
  await setOffWeekdays(c.env.DB, child.id, weekdays);
  return c.redirect("/family");
});
