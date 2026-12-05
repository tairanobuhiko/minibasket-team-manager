import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";
import { consumeInviteAndLink, findGuardianByLineUserId, findUsableInvite, setLineDisplayName } from "../features/families/repo";
import { MANUALS, ManualLink } from "../features/manuals/routes";
import { randomToken } from "../lib/crypto";
import { Layout, messagePage } from "../views/layout";
import { LINE_AUTHORIZE_URL, lineCallbackUrl } from "./line";
import {
  clearSessionCookie,
  createSession,
  destroySession,
  isSecureOrigin,
  readSessionCookie,
  setSessionCookie,
  takeNextPath,
} from "./session";

export const authRoutes = new Hono<AppEnv>();

/** ログインの途中だけ使う短い cookie（10 分） */
function setShortCookie(c: Context<AppEnv>, name: string, value: string) {
  setCookie(c, name, value, { httpOnly: true, secure: isSecureOrigin(c), sameSite: "Lax", path: "/", maxAge: 600 });
}

authRoutes.get("/login", (c) =>
  c.html(
    <Layout title="ログイン" user={null}>
      <img class="login-logo" src="/logo.png" alt="〇〇ミニバス" width="300" height="127" />
      <h1>チーム専用ページ</h1>
      <p>〇〇ミニバスの部員の家庭だけが使えるページです。</p>
      <p>
        <a class="button" href="/auth/line/start">
          LINE でログイン
        </a>
      </p>
      <p class="muted">初めての方は、世話人から届いた招待リンクを開いてください。</p>
      <p>
        <ManualLink manual={MANUALS.parent} />
      </p>
      <p>
        <a href={c.env.JIMDO_URL} class="button secondary">
          チームの紹介（ホームページ）
        </a>
      </p>
    </Layout>,
  ),
);

authRoutes.get("/invite/:token", async (c) => {
  const token = c.req.param("token");
  const invite = await findUsableInvite(c.env.DB, token, c.var.deps.now());
  if (!invite) {
    return c.html(
      messagePage(
        null,
        "招待リンクが使えません",
        "このリンクは、使用済みか期限切れ（14 日）です。世話人に新しいリンクをお願いしてください。",
        "/login",
      ),
      410,
    );
  }
  setShortCookie(c, "invite", token);
  return c.html(
    <Layout title="招待" user={null}>
      <h1>〇〇ミニバスへの招待</h1>
      <p>下のボタンから LINE でログインすると、このページを使えるようになります。</p>
      <p>
        <a class="button" href="/auth/line/start">
          LINE でログイン
        </a>
      </p>
      <p class="muted">LINE からは、あなたを見分けるための番号だけを受け取ります。名前やメールアドレスは受け取りません。</p>
    </Layout>,
  );
});

authRoutes.get("/auth/line/start", (c) => {
  const state = randomToken();
  const nonce = randomToken();
  setShortCookie(c, "oauth", `${state}.${nonce}`);
  const url = new URL(LINE_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: c.env.LINE_CHANNEL_ID,
    redirect_uri: lineCallbackUrl(c.env),
    state,
    // profile は LINE の表示名を受け取るため（世話人の家庭の画面に出す）。プロフィール画像は使わない
    scope: "openid profile",
    nonce,
  }).toString();
  return c.redirect(url.toString());
});

authRoutes.get("/auth/line/callback", async (c) => {
  const oauth = getCookie(c, "oauth");
  const inviteToken = getCookie(c, "invite");
  deleteCookie(c, "oauth", { path: "/" });

  if (c.req.query("error")) return c.redirect("/login");

  const [state, nonce] = oauth?.split(".") ?? [];
  const code = c.req.query("code");
  const retry = (status: 400 | 502) =>
    c.html(
      messagePage(null, "もう一度ログインしてください", "ログインの途中で情報が途切れました。もう一度ログインしてください。", "/login"),
      status,
    );
  if (!state || !nonce || !code || state !== c.req.query("state")) return retry(400);

  let lineUserId: string;
  let lineDisplayName: string | null;
  try {
    ({ userId: lineUserId, displayName: lineDisplayName } = await c.var.deps.line.exchangeCode(code, nonce));
  } catch {
    return retry(502);
  }

  // 招待 cookie はここで消す。途中で失敗したときは残して、そのままやり直せるようにする
  deleteCookie(c, "invite", { path: "/" });
  const now = c.var.deps.now();
  let guardianId: number | null = null;
  if (inviteToken) {
    const invite = await findUsableInvite(c.env.DB, inviteToken, now);
    if (invite) guardianId = await consumeInviteAndLink(c.env.DB, invite.id, invite.familyId, lineUserId, now);
  }
  guardianId ??= await findGuardianByLineUserId(c.env.DB, lineUserId);
  if (guardianId === null) {
    return c.html(
      messagePage(
        null,
        "招待リンクから開いてください",
        "このページは部員の家庭だけが使えます。世話人から届いた招待リンクを開いてから、LINE でログインしてください。",
        "/login",
      ),
      403,
    );
  }
  if (lineDisplayName) await setLineDisplayName(c.env.DB, guardianId, lineDisplayName);
  setSessionCookie(c, await createSession(c.env.DB, guardianId, now));
  return c.redirect(takeNextPath(c));
});

authRoutes.post("/logout", async (c) => {
  const raw = readSessionCookie(c);
  if (raw) await destroySession(c.env.DB, raw);
  clearSessionCookie(c);
  return c.redirect("/login");
});

/** 手元で試すための開発用ログイン。DEV_LOGIN=1 で、かつ URL が http://localhost のときだけ動く */
authRoutes.get("/dev/login/:guardianId", async (c) => {
  if (c.env.DEV_LOGIN !== "1" || !c.env.APP_ORIGIN.startsWith("http://localhost")) return c.notFound();
  const id = Number(c.req.param("guardianId"));
  const exists = await c.env.DB.prepare("SELECT id FROM guardians WHERE id = ?").bind(id).first();
  if (!exists) return c.notFound();
  setSessionCookie(c, await createSession(c.env.DB, id, c.var.deps.now()));
  return c.redirect("/");
});
