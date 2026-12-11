import { type Context, Hono, type MiddlewareHandler } from "hono";
import { canManageNotice } from "../../auth/access";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { readForm, str } from "../../lib/form";
import { renderMarkdown } from "../../lib/markdown";
import { searchKey } from "../../lib/search";
import { formatJpDate, formatJpDateTime, formatJpDateTimeWithYear, jstParts, parseJst } from "../../lib/time";
import { forbiddenPage, Layout } from "../../views/layout";
import { listFamilies } from "../families/repo";
import { gamesNeedingAnswer } from "../games/needs";
import { unreadBadgeCount } from "./badge";
import { KindChip, kindClass } from "../games/routes";
import { enqueueNoticePush } from "../push/send";
import { attachImages, imageIdsIn, MAX_IMAGES_PER_NOTICE, NoticeImageUploader } from "./images";
import {
  type Notice,
  type NoticeInput,
  type SaveMode,
  addFavorite,
  createNotice,
  deleteNotice,
  familyIdsWithGuardians,
  favoriteNoticeIds,
  getNotice,
  isScheduled,
  isVisible,
  listUnpublishedNotices,
  listPublishedNotices,
  markRead,
  markUnread,
  readFamilyIds,
  readNoticeIds,
  removeFavorite,
  shownAt,
  updateNotice,
} from "./repo";

/** 投稿した日（日本時間）。まだ投稿していない下書きは作った日 */
const postedOn = (n: Notice) => formatJpDate(jstParts(new Date(n.publishedAt ?? n.createdAt)).date);

/**
 * 本文の画面に出す「投稿: 桜井 2026/12/3(木) 09:05」と「更新: 中島 2026/12/4(金) 18:30」の行。
 * 家庭の記録がない（前からあるお知らせ、家庭を消したとき）ときは日時だけ出す。
 * 更新は、保護者に出たあとに直したときだけ出す（公開の前の下書きの保存は数えない）
 */
function authorLines(n: Notice, names: Map<number, string>): string[] {
  const name = (id: number | null) => (id === null ? undefined : names.get(id));
  const at = (iso: string) => formatJpDateTimeWithYear(jstParts(new Date(iso)).dateTime);
  const line = (label: string, id: number | null, iso: string) => `${label}: ${[name(id), at(iso)].filter(Boolean).join(" ")}`;
  const lines = [line("投稿", n.createdByFamilyId, n.publishedAt ?? n.createdAt)];
  if (n.publishedAt !== null && n.updatedAt > n.publishedAt) lines.push(line("更新", n.updatedByFamilyId, n.updatedAt));
  return lines;
}

/**
 * 「リンクをコピー」。ホーム画面に追加した iPhone ではアドレスバーがなく、リンクをコピーする方法がないため。
 * コピーできたらボタンの右にチェックの印を出す（押すたびに印を描き直す）。コピーできない端末では、URL を選べる欄に出す
 */
const COPY_LINK_SCRIPT = `(function(){var b=document.querySelector("[data-copy-link]");if(!b)return;var d=document.getElementById("copy-link-done"),f=document.getElementById("copy-link-fail"),u=document.getElementById("copy-link-url");function fail(){d.hidden=true;f.hidden=false;u.hidden=false;u.focus();u.select();}b.addEventListener("click",function(){if(!navigator.clipboard||!window.isSecureContext){fail();return;}navigator.clipboard.writeText(b.getAttribute("data-copy-link")).then(function(){f.hidden=true;u.hidden=true;d.hidden=true;void d.offsetWidth;d.hidden=false;},fail);});})();`;

function CopyLink(props: { url: string }) {
  return (
    <>
      {/* フォームのボタンと並べると高さがずれるので、「未読に戻す」などの下の行に置く */}
      <p class="copy-link">
        <button type="button" class="secondary" data-copy-link={props.url}>
          リンクをコピー
        </button>
        <span class="copy-done" id="copy-link-done" role="status" hidden>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          コピーしました
        </span>
      </p>
      <p class="muted" id="copy-link-fail" hidden>
        コピーできませんでした。下のリンクを長押ししてコピーしてください。
      </p>
      <input type="url" id="copy-link-url" readonly hidden value={props.url} />
      <script dangerouslySetInnerHTML={{ __html: COPY_LINK_SCRIPT }} />
    </>
  );
}

/** 予約中のお知らせが保護者に出る日時（日本時間の入力欄の形 "YYYY-MM-DDTHH:MM"） */
const scheduledAt = (n: Notice) => jstParts(new Date(n.publishedAt!)).dateTime;

/** 一覧と本文に出す印（常設、LINE のノート） */
function NoticeChips(props: { n: Notice }) {
  const { n } = props;
  if (!n.pinned && !n.lineNote) return null;
  return (
    <span class="chips">
      {n.pinned && <span class="chip">常設</span>}
      {n.lineNote && <span class="chip gray">LINE のノートに詳細あり</span>}
    </span>
  );
}

/**
 * 下のタブの「お知らせ」に、未読のお知らせと回答が必要な試合を足した数のバッジを付ける（10 以上は「9+」）。
 * ホーム画面のアイコンの数も、同じ数にそろえる（0 なら消す。Badging API がない端末では何もしない）。
 * HTML の画面を返すときだけ数えるので、画像などの読み込みでは何もしない
 */
export const noticeBadgeMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const user = c.var.user;
  if (!user || !c.res.headers.get("content-type")?.startsWith("text/html")) return;
  const count = await unreadBadgeCount(c.env.DB, user.guardianId, user.familyId, c.var.deps.now());
  const badge = `<span class="badge" aria-label="未読 ${count} 件">${count > 9 ? "9+" : count}</span>`;
  const appBadge = `<script>(function(n){if(!("setAppBadge" in navigator))return;(n?navigator.setAppBadge(n):navigator.clearAppBadge()).catch(function(){});})(${count});</script>`;
  const rewriter = new HTMLRewriter().on("body", { element: (e) => void e.append(appBadge, { html: true }) });
  if (count > 0) rewriter.on('nav.tabs a[href="/notices"]', { element: (e) => void e.append(badge, { html: true }) });
  c.res = rewriter.transform(c.res);
};

// ---- お知らせ画面（ログインした人） ----

/** お気に入りを付け外しする星。一覧から押したときは一覧に戻す（本文の画面に戻すと既読になるため） */
function StarForm(props: { id: number; on: boolean; back?: "list" }) {
  const { id, on, back } = props;
  return (
    <form method="post" action={`/notices/${id}/favorite${on ? "/delete" : ""}`} class="star-form">
      {back && <input type="hidden" name="back" value={back} />}
      <button type="submit" class="star" aria-pressed={on ? "true" : "false"} aria-label={on ? "お気に入りから外す" : "お気に入りにする"}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M12 2.8l2.8 5.8 6.4.8-4.7 4.4 1.2 6.3L12 17l-5.7 3.1 1.2-6.3-4.7-4.4 6.4-.8z" />
        </svg>
      </button>
    </form>
  );
}

/** お知らせの検索で比べる文字（題名と本文） */
const noticeSearchKey = (n: Notice) => searchKey(`${n.title} ${n.body}`);

/**
 * 入力するたびに、お知らせの一覧をその場で絞り込む（サーバーには問い合わせない）。
 * 欄（data-notice-section）ごとに数え、当てはまる行がない欄は見出しごと隠す。入力が空なら元の表示に戻す
 */
const NOTICE_SEARCH_SCRIPT = `(function () {
  var searchKey = ${searchKey.toString()};
  var input = document.getElementById("notice-search");
  var sections = Array.prototype.slice.call(document.querySelectorAll("[data-notice-section]"));
  var empty = document.getElementById("notice-empty");
  input.addEventListener("input", function () {
    var q = searchKey(input.value);
    var shown = 0;
    sections.forEach(function (sec) {
      var hits = 0;
      Array.prototype.slice.call(sec.querySelectorAll("[data-search]")).forEach(function (row) {
        var hit = row.getAttribute("data-search").indexOf(q) >= 0;
        row.hidden = !hit;
        if (hit) hits++;
      });
      sec.hidden = q !== "" && hits === 0;
      shown += hits;
    });
    empty.hidden = q === "" || shown > 0;
  });
})();`;

/** お知らせの一覧の行（未読の丸、常設と LINE のノートの印、右上の星）。星はリンクの外に置く */
function NoticeList(props: { notices: Notice[]; read: Set<number>; favorites: Set<number> }) {
  return (
    <div class="list">
      {props.notices.map((n) => (
        <div class="star-row" data-search={noticeSearchKey(n)}>
          <a href={`/notices/${n.id}`} class="list-row">
            <span>
              {!props.read.has(n.id) && <span class="dot" aria-label="未読"></span>}
              {n.title}
              <span class="muted sub">
                {postedOn(n)} <NoticeChips n={n} />
              </span>
            </span>
          </a>
          <StarForm id={n.id} on={props.favorites.has(n.id)} back="list" />
        </div>
      ))}
    </div>
  );
}

/** 星を押したときの戻り先（一覧か本文の画面だけ） */
const backTo = (back: string, id: number) => (back === "list" ? "/notices" : `/notices/${id}`);

export const noticeRoutes = new Hono<AppEnv>();

noticeRoutes.get("/notices", async (c) => {
  const user = currentUser(c);
  const now = c.var.deps.now();
  const [games, notices, unpublished, read, favorites] = await Promise.all([
    gamesNeedingAnswer(c.env.DB, user.familyId, now),
    listPublishedNotices(c.env.DB, now),
    listUnpublishedNotices(c.env.DB, now),
    readNoticeIds(c.env.DB, user.guardianId),
    favoriteNoticeIds(c.env.DB, user.guardianId),
  ]);
  const favs = notices.filter((n) => favorites.has(n.id));
  const others = notices.filter((n) => !favorites.has(n.id));
  const mine = unpublished.filter((n) => canManageNotice(user, n));
  return c.html(
    <Layout title="お知らせ" user={user}>
      <h1>お知らせ</h1>
      <p>
        <a class="button" href="/notices/new">
          新しく投稿する
        </a>
      </p>
      <input type="search" id="notice-search" class="search" placeholder="題名や本文の言葉で探す" aria-label="お知らせを探す" />
      <p id="notice-empty" class="muted" hidden>
        当てはまるお知らせはありません。
      </p>
      {mine.length > 0 && (
        <section data-notice-section>
          <h2>下書きと予約中</h2>
          <p class="muted">ほかの保護者には、まだ出ていません。</p>
          <div class="list">
            {mine.map((n) => (
              <a href={`/notices/${n.id}`} class="list-row" data-search={noticeSearchKey(n)}>
                <span>
                  {n.title} {n.draft ? <span class="chip maybe">下書き</span> : <span class="chip game">予約</span>}
                  <span class="muted sub">{n.draft ? postedOn(n) : `${formatJpDateTime(scheduledAt(n))} に保護者に出ます`}</span>
                </span>
              </a>
            ))}
          </div>
        </section>
      )}
      <h2>回答が必要な試合</h2>
      {games.length === 0 && <p class="muted">回答が必要な試合はありません。</p>}
      {games.map((g) => (
        <a href={`/games/${g.id}`} class="card-link">
          {/* 試合は青、お手伝いはオレンジの帯とチップで、予定タブとそろえる */}
          <div class={`card ${kindClass(g)}`}>
            <strong>{g.title}</strong> <KindChip g={g} />
            <div class="muted">{formatJpDate(g.date)}</div>
            <div class="deadline">締め切り {formatJpDateTime(g.deadline)}</div>
          </div>
        </a>
      ))}
      {favs.length > 0 && (
        <section data-notice-section>
          <h2>お気に入り</h2>
          <NoticeList notices={favs} read={read} favorites={favorites} />
          <p class="muted">お気に入りでも、常設でないお知らせは、最後に直してから 1 年たつと消えます。</p>
        </section>
      )}
      <section data-notice-section>
        <h2>お知らせ</h2>
        {notices.length === 0 && <p class="muted">お知らせはまだありません。</p>}
        {others.length > 0 && <NoticeList notices={others} read={read} favorites={favorites} />}
      </section>
      <script dangerouslySetInnerHTML={{ __html: NOTICE_SEARCH_SCRIPT }} />
    </Layout>,
  );
});

// 投稿の入力画面は、本文の画面 /notices/:id より先に置く
noticeRoutes.get("/notices/new", (c) => noticeFormPage(c, {}));

noticeRoutes.get("/notices/:id", async (c) => {
  const user = currentUser(c);
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  // 下書きと予約中のものは、直せる人（投稿した家庭の人と世話人）だけが確かめられる。開いても既読にしない
  const now = c.var.deps.now();
  if (!n) return c.notFound();
  const visible = isVisible(n, now);
  const manage = canManageNotice(user, n);
  if (!visible && !manage) return c.notFound();
  if (visible) await markRead(c.env.DB, n.id, user.guardianId, now);
  const [favoriteIds, families, readSet, readable] = await Promise.all([
    favoriteNoticeIds(c.env.DB, user.guardianId),
    listFamilies(c.env.DB),
    readFamilyIds(c.env.DB, n.id),
    familyIdsWithGuardians(c.env.DB),
  ]);
  const favorite = favoriteIds.has(n.id);
  const link = `${c.env.APP_ORIGIN}/notices/${n.id}`;
  const author = authorLines(n, new Map(families.map((f) => [f.id, f.displayName])));
  // 既読状況は家庭単位（家庭のだれか 1 人が開いていれば既読。LINE アカウントがつながっている部員の家庭だけを数える）
  const targets = families.filter((f) => readable.has(f.id));
  const readFamilies = targets.filter((f) => readSet.has(f.id));
  const unreadFamilies = targets.filter((f) => !readSet.has(f.id));
  return c.html(
    <Layout title={n.title} user={user}>
      <p>
        <a href="/notices" class="button back">
          お知らせの一覧へ
        </a>
      </p>
      {n.draft && <p class="notice">下書きです。保護者にはまだ出ていません。</p>}
      {isScheduled(n, now) && <p class="notice">予約中です。{formatJpDateTime(scheduledAt(n))} に保護者に出ます。</p>}
      <div class="title-row">
        <h1>{n.title}</h1>
        {visible && <StarForm id={n.id} on={favorite} />}
      </div>
      {(n.pinned || n.lineNote) && (
        <p class="muted">
          <NoticeChips n={n} />
        </p>
      )}
      <p class="muted">
        {author.map((line, i) => (
          <>
            {i > 0 && <br />}
            {line}
          </>
        ))}
      </p>
      {n.lineNote && <p class="notice">LINE のノートにも詳しく書いています。</p>}
      {n.body && (
        <div class="card">
          {/* renderMarkdown が本文の HTML を文字に直すので、そのまま埋め込んでよい */}
          <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(n.body, c.env.APP_ORIGIN) }} />
        </div>
      )}
      {manage && (
        <p>
          <a href={`/notices/${n.id}/edit`} class="button secondary">
            編集
          </a>
        </p>
      )}
      {visible && (
        <div class="actions">
          <form method="post" action={`/notices/${n.id}/unread`}>
            <button type="submit" class="secondary">
              未読に戻す
            </button>
          </form>
          <form method="post" action={`/notices/${n.id}/favorite${favorite ? "/delete" : ""}`}>
            <button type="submit" class="secondary">
              {favorite ? "お気に入りから外す" : "お気に入りにする"}
            </button>
          </form>
        </div>
      )}
      {visible && <CopyLink url={link} />}
      {visible && (
        <>
          <h2>既読状況</h2>
          <p>
            既読 {readFamilies.length} / {targets.length} 家庭
          </p>
          <p class="muted">家庭のだれか 1 人が開いていれば「既読」です。LINE アカウントがつながっている家庭だけを数えます。</p>
          {/* 家庭の名前は、投稿した家庭の人と世話人だけに出す（未読の家庭に声をかけられるように） */}
          {manage && (
            <>
              <h2>未読の家庭</h2>
              {unreadFamilies.length === 0 ? (
                <p class="muted">ありません。</p>
              ) : (
                <span class="chips">
                  {unreadFamilies.map((f) => (
                    <span class="chip gray">{f.displayName}</span>
                  ))}
                </span>
              )}
              <h2>既読の家庭</h2>
              {readFamilies.length === 0 ? (
                <p class="muted">ありません。</p>
              ) : (
                <span class="chips">
                  {readFamilies.map((f) => (
                    <span class="chip">{f.displayName}</span>
                  ))}
                </span>
              )}
            </>
          )}
        </>
      )}
    </Layout>,
  );
});

/** 未読に戻したら、一覧に戻す（本文の画面に戻ると、開いたことになってまた既読になるため） */
noticeRoutes.post("/notices/:id/unread", async (c) => {
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  if (!n || !isVisible(n, c.var.deps.now())) return c.notFound();
  await markUnread(c.env.DB, n.id, currentUser(c).guardianId);
  return c.redirect("/notices");
});

noticeRoutes.post("/notices/:id/favorite", async (c) => {
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  if (!n || !isVisible(n, c.var.deps.now())) return c.notFound();
  await addFavorite(c.env.DB, n.id, currentUser(c).guardianId, c.var.deps.now());
  return c.redirect(backTo(str(await readForm(c), "back"), n.id));
});

noticeRoutes.post("/notices/:id/favorite/delete", async (c) => {
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  if (!n || !isVisible(n, c.var.deps.now())) return c.notFound();
  await removeFavorite(c.env.DB, n.id, currentUser(c).guardianId);
  return c.redirect(backTo(str(await readForm(c), "back"), n.id));
});

// ---- 投稿と編集（投稿はだれでも。直すのと消すのは、投稿した家庭の人と世話人だけ） ----

/** 誤りがあっても、入れた内容は input で返す（入力画面に戻したときに消さないため） */
function parseNoticeForm(body: Awaited<ReturnType<typeof readForm>>): NoticeInput | { error: string; input: NoticeInput } {
  const input = { title: str(body, "title"), body: str(body, "body"), pinned: str(body, "pinned") === "1", lineNote: str(body, "line_note") === "1" };
  if (!input.title) return { error: "タイトルを入れてください。", input };
  if (imageIdsIn(input.body).length > MAX_IMAGES_PER_NOTICE) {
    return { error: `画像は 1 つのお知らせに ${MAX_IMAGES_PER_NOTICE} 枚までです。本文から画像を消してください。`, input };
  }
  return input;
}

/**
 * 押したボタンから、保存のしかたを決める。誤りなら文を返す。
 * 保護者に一度出たお知らせは、投稿し直しても下書きに戻しても、出た日時を変えない
 */
function saveMode(n: Notice | undefined, body: Awaited<ReturnType<typeof readForm>>, now: Date): SaveMode | { error: string } {
  const action = str(body, "action");
  const at = n ? shownAt(n) : null;
  const shown = at !== null && at <= now.toISOString() ? at : null;
  if (action === "schedule") {
    if (shown) return { error: "このお知らせは、もう保護者に出たので予約できません。" };
    const raw = str(body, "publish_at");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return { error: "予約する日時を入れてください。" };
    const publishAt = parseJst(raw);
    if (publishAt.getTime() <= now.getTime()) return { error: "今より後の日時を入れてください。" };
    return { draft: false, publishedAt: publishAt.toISOString(), resetReads: false };
  }
  // 予約中のものを下書きに戻すと、予約を取り消して、まだ投稿していない下書きに戻る
  if (action === "draft") return { draft: true, publishedAt: shown, resetReads: false };
  return { draft: false, publishedAt: shown ?? now.toISOString(), resetReads: action !== "publish_keep" };
}

const MARKDOWN_SAMPLE = `## 見出し
**太字**
- 箇条書き
1. 番号つき
> 引用
[リンクの文字](https://...)
---（区切り線）
| 時間 | 内容 |
|---|---|
| 9:00 | 集合 |`;

function noticeFormPage(c: Context<AppEnv>, opts: { n?: Notice; input?: NoticeInput; publishAt?: string; error?: string }) {
  const v = opts.input ?? opts.n;
  const now = c.var.deps.now();
  const scheduled = opts.n !== undefined && isScheduled(opts.n, now);
  /** 保護者に出ているお知らせを直すとき */
  const published = opts.n !== undefined && isVisible(opts.n, now);
  /** 予約できるのは、まだ保護者に出ていないもの（新しいお知らせ、まだ投稿していない下書き、予約中） */
  const schedulable = opts.n === undefined || shownAt(opts.n) === null || scheduled;
  /** 一度投稿してから下書きに戻したお知らせ */
  const reverted = opts.n !== undefined && opts.n.draft && opts.n.publishedAt !== null;
  return c.html(
    <Layout title={opts.n ? "お知らせを直す" : "お知らせを投稿する"} user={currentUser(c)}>
      <p>
        {opts.n ? (
          <a href={`/notices/${opts.n.id}`} class="button back">
            お知らせに戻る
          </a>
        ) : (
          <a href="/notices" class="button back">
            お知らせの一覧へ
          </a>
        )}
      </p>
      <h1>{opts.n ? "お知らせを直す" : "お知らせを投稿する"}</h1>
      {/* エラーの文は本文や画像の欄より下にあるので、戻ったときにそこまで画面を動かす */}
      <form method="post" action={`${opts.n ? `/notices/${opts.n.id}` : "/notices"}#notice-error`}>
        <label>タイトル</label>
        <input name="title" value={v?.title ?? ""} required placeholder="体育館の使い方" />
        <label>本文</label>
        <textarea name="body" rows={8}>
          {v?.body ?? ""}
        </textarea>
        <p class="muted">マークダウンの書き方が使えます。改行は、そのまま改行になります。</p>
        <details>
          <summary>書き方の見本</summary>
          <pre class="md-sample">{MARKDOWN_SAMPLE}</pre>
        </details>
        <NoticeImageUploader />
        <div class="choices">
          <label>
            <input type="checkbox" name="pinned" value="1" checked={v?.pinned ?? false} />
            常設にする（一覧の上に出し、自動で消さない）
          </label>
          <label>
            <input type="checkbox" name="line_note" value="1" checked={v?.lineNote ?? false} />
            LINE のノートにも詳しく書いた
          </label>
        </div>
        {opts.error && (
          <p class="error" id="notice-error">
            {opts.error}
          </p>
        )}
        {scheduled && <p class="notice">予約中です。{formatJpDateTime(scheduledAt(opts.n!))} に保護者に出ます。</p>}
        {published && (
          <p class="notice">「保存する」を押すと、全員が未読に戻ります。誤字の直しなど、もう一度読んでもらうほどではないときは「未読に戻さずに保存」を押します。</p>
        )}
        {reverted && (
          <p class="notice">
            前に投稿したお知らせです。「投稿する」を押すと、全員が未読に戻ります。誤字の直しなど、もう一度読んでもらうほどではないときは「未読に戻さずに投稿」を押します。
          </p>
        )}
        <div class="actions">
          <button type="submit" name="action" value="publish">
            {published ? "保存する" : scheduled ? "すぐ投稿する" : "投稿する"}
          </button>
          {(published || reverted) && (
            <button type="submit" name="action" value="publish_keep" class="secondary">
              {published ? "未読に戻さずに保存" : "未読に戻さずに投稿"}
            </button>
          )}
          <button type="submit" name="action" value="draft" class="secondary">
            {published || scheduled ? "下書きに戻す" : opts.n ? "下書きのまま保存" : "下書きで保存"}
          </button>
        </div>
        {schedulable && (
          <div class="card">
            <label>予約する日時（日本時間）</label>
            <input type="datetime-local" name="publish_at" value={opts.publishAt ?? (scheduled ? scheduledAt(opts.n!) : "")} />
            <p class="muted">日時を入れて「{scheduled ? "予約の日時を保存" : "日時を決めて投稿する"}」を押すと、その日時に保護者に出ます。</p>
            <button type="submit" name="action" value="schedule" class="secondary">
              {scheduled ? "予約の日時を保存" : "日時を決めて投稿する"}
            </button>
          </div>
        )}
      </form>
      {opts.n && (
        <form method="post" action={`/notices/${opts.n.id}/delete`}>
          <button type="submit" class="danger">
            このお知らせを消す
          </button>
        </form>
      )}
    </Layout>,
    opts.error ? 400 : 200,
  );
}

/** 直せる人でなければ、断る画面を返す。直せるときは null */
function forbidUnlessManage(c: Context<AppEnv>, n: Notice) {
  const user = currentUser(c);
  return canManageNotice(user, n) ? null : c.html(forbiddenPage(user), 403);
}

/**
 * 保存して初めて保護者に出たときだけ、通知を送る（新しく公開したときと、下書きを公開したとき）。
 * 直したときは「保存する」でも送らない。予約は、時刻になっても今は送らない
 */
async function notifyIfFirstShown(c: Context<AppEnv>, before: Notice | undefined, id: number) {
  const now = c.var.deps.now();
  const after = await getNotice(c.env.DB, id);
  if (after && isVisible(after, now) && !(before && isVisible(before, now))) await enqueueNoticePush(c.env, id);
}

noticeRoutes.post("/notices", async (c) => {
  const form = await readForm(c);
  const input = parseNoticeForm(form);
  const publishAt = str(form, "publish_at");
  if ("error" in input) return noticeFormPage(c, { ...input, publishAt });
  const mode = saveMode(undefined, form, c.var.deps.now());
  if ("error" in mode) return noticeFormPage(c, { input, publishAt, error: mode.error });
  const id = await createNotice(c.env.DB, input, mode, c.var.deps.now(), currentUser(c).familyId);
  await attachImages(c.env.DB, id, input.body);
  await notifyIfFirstShown(c, undefined, id);
  return c.redirect(`/notices/${id}`);
});

noticeRoutes.get("/notices/:id/edit", async (c) => {
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  if (!n) return c.notFound();
  return forbidUnlessManage(c, n) ?? noticeFormPage(c, { n });
});

noticeRoutes.post("/notices/:id", async (c) => {
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  if (!n) return c.notFound();
  const forbidden = forbidUnlessManage(c, n);
  if (forbidden) return forbidden;
  const form = await readForm(c);
  const input = parseNoticeForm(form);
  const publishAt = str(form, "publish_at");
  if ("error" in input) return noticeFormPage(c, { n, ...input, publishAt });
  const mode = saveMode(n, form, c.var.deps.now());
  if ("error" in mode) return noticeFormPage(c, { n, input, publishAt, error: mode.error });
  await updateNotice(c.env.DB, n.id, input, mode, c.var.deps.now(), currentUser(c).familyId);
  await attachImages(c.env.DB, n.id, input.body);
  await notifyIfFirstShown(c, n, n.id);
  return c.redirect(`/notices/${n.id}`);
});

noticeRoutes.post("/notices/:id/delete", async (c) => {
  const n = await getNotice(c.env.DB, Number(c.req.param("id")));
  if (!n) return c.notFound();
  const forbidden = forbidUnlessManage(c, n);
  if (forbidden) return forbidden;
  await deleteNotice(c.env.DB, n.id);
  return c.redirect("/notices");
});
