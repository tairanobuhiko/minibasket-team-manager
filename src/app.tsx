import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { authRoutes } from "./auth/routes";
import { canAdmin, staffLabel } from "./auth/access";
import { currentUser, requireAdmin, requireLogin, requireStaff, sessionMiddleware } from "./auth/session";
import type { AppDeps, AppEnv } from "./env";
import { absenceRoutes } from "./features/absences/routes";
import { iconAdminRoutes, iconRoutes } from "./features/families/icons";
import { familyAdminRoutes, familyRoutes } from "./features/families/routes";
import { settingsRoutes, themeMiddleware } from "./features/settings/theme";
import { gameImageAdminRoutes, gameImageRoutes } from "./features/games/images";
import { gameAdminRoutes, gameRoutes } from "./features/games/routes";
import { homeRoutes } from "./features/home/routes";
import { manualRoutes } from "./features/manuals/routes";
import { noticeImageRoutes } from "./features/notices/images";
import { noticeBadgeMiddleware, noticeRoutes } from "./features/notices/routes";
import { pushRoutes } from "./features/push/routes";
import { practiceAdminRoutes, practiceRoutes } from "./features/practices/routes";
import { videoAdminRoutes, videoRoutes } from "./features/videos/routes";
import { Layout } from "./views/layout";

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("deps", deps);
    await next();
  });
  app.use("*", themeMiddleware);
  app.use("*", csrf({ origin: (origin, c) => origin === c.env.APP_ORIGIN }));
  app.use("*", sessionMiddleware);
  app.use("*", noticeBadgeMiddleware);

  // ログインしなくても開ける画面
  app.get("/health", (c) => c.text("ok"));
  app.route("/", authRoutes);
  // 手順書: 保護者向けはログイン前でも開ける。運用手順書は世話人と係の人だけ
  app.use("/manuals/sewanin.pdf", requireStaff);
  app.route("/", manualRoutes);

  // お知らせの投稿は管理の画面からお知らせの画面に移した。前の URL はお知らせの画面に移す
  app.get("/admin/notices", (c) => c.redirect("/notices"));

  // 管理の画面（世話人と係の人。係ごとに開ける画面は auth/access.ts で決める）
  app.use("/admin", requireAdmin);
  app.use("/admin/*", requireAdmin);
  app.get("/admin", (c) => {
    const user = currentUser(c);
    return c.html(
      <Layout title="管理" user={user}>
        <h1>管理（{staffLabel(user)}）</h1>
        <div class="list">
          {[
            ["families", "家庭と子ども", "招待リンクの発行、世話人と当番表係の任命もここから"],
            ["practices", "練習と当番の登録", "当番表の貼り付け、1 枠ずつの追加"],
            ["games", "試合の登録と集計", "回答の集計、催促文のコピー"],
            ["videos", "動画の登録", "YouTube の限定公開のリンク"],
          ]
            .filter(([area]) => canAdmin(user, area))
            .map(([area, label, sub]) => (
              <a href={`/admin/${area}`} class="list-row">
                <span>
                  {label}
                  <span class="muted sub">
                    {sub}
                  </span>
                </span>
              </a>
            ))}
        </div>
      </Layout>,
    );
  });
  app.route("/admin", familyAdminRoutes);
  app.route("/admin", iconAdminRoutes);
  app.route("/admin", practiceAdminRoutes);
  // /admin/games/images は、試合を直す /admin/games/:id より先に置く
  app.route("/admin", gameImageAdminRoutes);
  app.route("/admin", gameAdminRoutes);
  app.route("/admin", videoAdminRoutes);

  // ここから下はログインが必要
  app.use("*", requireLogin);
  app.route("/", familyRoutes);
  app.route("/", settingsRoutes);
  app.route("/", iconRoutes);
  app.route("/", practiceRoutes);
  app.route("/", absenceRoutes);
  app.route("/", gameImageRoutes);
  app.route("/", gameRoutes);
  app.route("/", videoRoutes);
  // /notices/images は、お知らせを直す /notices/:id より先に置く
  app.route("/", noticeImageRoutes);
  app.route("/", noticeRoutes);
  app.route("/", pushRoutes);
  app.route("/", homeRoutes);
  return app;
}
