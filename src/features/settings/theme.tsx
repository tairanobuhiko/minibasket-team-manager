import { type Context, Hono, type MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { isSecureOrigin } from "../../auth/session";
import type { AppEnv } from "../../env";
import { readForm, str } from "../../lib/form";

export type Theme = "auto" | "light" | "dark";
const THEMES: Theme[] = ["auto", "light", "dark"];
const LABEL: Record<Theme, string> = { auto: "端末の設定に合わせる", light: "ライト", dark: "ダーク" };
const COOKIE = "theme";

/** 端末ごとの cookie から表示モードを読む。読めない値は「端末の設定に合わせる」 */
export function readTheme(c: Context<AppEnv>): Theme {
  const v = getCookie(c, COOKIE);
  return v === "light" || v === "dark" ? v : "auto";
}

/**
 * ライトかダークを選んでいる端末には、画面を返す前に <html data-theme> と帯の色を書き込む。
 * サーバーで書き込むので、開いた瞬間に違う色で光らない。
 */
export const themeMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const theme = readTheme(c);
  if (theme === "auto" || !c.res.headers.get("content-type")?.startsWith("text/html")) return;
  c.res = new HTMLRewriter()
    .on("html", { element: (e) => void e.setAttribute("data-theme", theme) })
    .on('meta[name="theme-color"]', {
      element: (e) => {
        if (e.getAttribute("media")?.includes(theme)) e.removeAttribute("media");
        else e.remove();
      },
    })
    .transform(c.res);
};

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.post("/settings/theme", async (c) => {
  const theme = str(await readForm(c), "theme") as Theme;
  if (!THEMES.includes(theme)) return c.text("表示モードを選んでください。", 400);
  setCookie(c, COOKIE, theme, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "Lax", secure: isSecureOrigin(c) });
  return c.redirect("/family");
});

/** 家庭の画面の「表示モード」の欄 */
export function ThemeSection(props: { theme: Theme }) {
  return (
    <>
      <h2>表示モード</h2>
      <form method="post" action="/settings/theme" class="card">
        <div class="choices">
          {THEMES.map((t) => (
            <label>
              <input type="radio" name="theme" value={t} checked={props.theme === t} />
              {LABEL[t]}
            </label>
          ))}
        </div>
        <p class="muted">この端末だけに残ります。ほかの端末では、それぞれ選んでください。</p>
        <button type="submit" class="secondary">
          保存する
        </button>
      </form>
    </>
  );
}
