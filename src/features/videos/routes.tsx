import { type Context, Hono } from "hono";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { readForm, str } from "../../lib/form";
import { formatJpDate } from "../../lib/time";
import { Layout } from "../../views/layout";
import { parseDate } from "../practices/paste";

type Video = { id: number; title: string; date: string; youtubeUrl: string };

/** YouTube の動画か再生リストのリンクか（youtu.be/…、youtube.com/watch?v=…、youtube.com/live/…、youtube.com/playlist?list=…。m.youtube.com も可） */
export function isYoutubeUrl(s: string): boolean {
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname === "youtu.be") return url.pathname.length > 1;
  if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) return false;
  return (
    (url.pathname === "/watch" && url.searchParams.has("v")) ||
    url.pathname.startsWith("/live/") ||
    (url.pathname === "/playlist" && !!url.searchParams.get("list"))
  );
}

async function listVideos(db: D1Database): Promise<Video[]> {
  const rows = await db
    .prepare("SELECT id, title, date, youtube_url FROM videos ORDER BY date DESC, id DESC")
    .all<{ id: number; title: string; date: string; youtube_url: string }>();
  return rows.results.map((r) => ({ id: r.id, title: r.title, date: r.date, youtubeUrl: r.youtube_url }));
}

const NOTICE = "動画は YouTube の限定公開です。リンクを知っている人は誰でも見られるので、リンクをチームの外に送らないでください。";

export const videoRoutes = new Hono<AppEnv>();

videoRoutes.get("/videos", async (c) => {
  const videos = await listVideos(c.env.DB);
  return c.html(
    <Layout title="動画" user={currentUser(c)}>
      <h1>試合の動画</h1>
      <p class="notice">{NOTICE}</p>
      {videos.length === 0 && <p class="muted">まだ動画はありません。</p>}
      {videos.length > 0 && (
        <div class="list">
          {videos.map((v) => (
            <a href={v.youtubeUrl} class="list-row" target="_blank" rel="noopener noreferrer">
              <span>{v.title}</span>
              <span class="muted">{formatJpDate(v.date)}</span>
            </a>
          ))}
        </div>
      )}
    </Layout>,
  );
});

export const videoAdminRoutes = new Hono<AppEnv>();

type VideoValues = { title: string; date: string; youtubeUrl: string };

/** failed は、エラーの文と入れていた内容（エラーで戻すとき、入れ直さなくてよいように残す） */
async function adminPage(c: Context<AppEnv>, failed?: { error: string; values: VideoValues }) {
  const v = failed?.values;
  const videos = await listVideos(c.env.DB);
  return c.html(
    <Layout title="動画の登録" user={currentUser(c)}>
      <h1>動画の登録</h1>
      <p class="muted">{NOTICE}</p>
      <form method="post" action="/admin/videos#video-error">
        <label>タイトル</label>
        <input name="title" value={v?.title ?? ""} required placeholder="〇〇区大会 1 回戦" />
        <label>試合の日付</label>
        <input type="date" name="date" value={v?.date ?? ""} required />
        <label>YouTube のリンク</label>
        <input name="youtube_url" value={v?.youtubeUrl ?? ""} required placeholder="https://youtu.be/..." />
        {failed && (
          <p class="error" id="video-error">
            {failed.error}
          </p>
        )}
        <p>
          <button type="submit">登録する</button>
        </p>
      </form>
      <h2>登録した動画</h2>
      {videos.map((v) => (
        <div class="card row">
          <span>
            {formatJpDate(v.date)} {v.title}
          </span>
          <form method="post" action={`/admin/videos/${v.id}/delete`}>
            <button type="submit" class="secondary">
              消す
            </button>
          </form>
        </div>
      ))}
    </Layout>,
    failed ? 400 : 200,
  );
}

videoAdminRoutes.get("/videos", (c) => adminPage(c));

videoAdminRoutes.post("/videos", async (c) => {
  const body = await readForm(c);
  const values = { title: str(body, "title"), date: str(body, "date"), youtubeUrl: str(body, "youtube_url") };
  const fail = (error: string) => adminPage(c, { error, values });
  const { title, youtubeUrl: url } = values;
  const date = parseDate(values.date, 0);
  if (!title) return fail("タイトルを入れてください。");
  if (!date) return fail("試合の日付を入れてください。");
  if (!isYoutubeUrl(url)) return fail("YouTube のリンクを入れてください（https://youtu.be/… など）。");
  await c.env.DB.prepare("INSERT INTO videos (title, date, youtube_url) VALUES (?, ?, ?)").bind(title, date, url).run();
  return c.redirect("/admin/videos");
});

videoAdminRoutes.post("/videos/:id/delete", async (c) => {
  await c.env.DB.prepare("DELETE FROM videos WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.redirect("/admin/videos");
});
