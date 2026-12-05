import type { Env } from "../env";

/** LINE から受け取るもの。ユーザー ID（ID トークンの sub）と表示名（name）だけ。プロフィール画像は受け取らない */
export type LineUser = { userId: string; displayName: string | null };

export interface LineClient {
  /** 認可コードを、LINE のユーザー ID と表示名に替える */
  exchangeCode(code: string, nonce: string): Promise<LineUser>;
}

export const LINE_AUTHORIZE_URL = "https://access.line.me/oauth2/v2.1/authorize";

export function lineCallbackUrl(env: Env): string {
  return `${env.APP_ORIGIN}/auth/line/callback`;
}

/**
 * LINE ログイン v2.1 との通信。
 * ID トークンの署名の確認は LINE の verify エンドポイントに任せる（JWT ライブラリを入れないため）。
 */
export class HttpLineClient implements LineClient {
  constructor(private readonly env: Env) {}

  async exchangeCode(code: string, nonce: string): Promise<LineUser> {
    const token = await this.postForm("https://api.line.me/oauth2/v2.1/token", {
      grant_type: "authorization_code",
      code,
      redirect_uri: lineCallbackUrl(this.env),
      client_id: this.env.LINE_CHANNEL_ID,
      client_secret: this.env.LINE_CHANNEL_SECRET,
    });
    const idToken = token.id_token;
    if (typeof idToken !== "string") throw new Error("LINE token response has no id_token");
    const verified = await this.postForm("https://api.line.me/oauth2/v2.1/verify", {
      id_token: idToken,
      client_id: this.env.LINE_CHANNEL_ID,
      nonce,
    });
    if (typeof verified.sub !== "string") throw new Error("LINE verify response has no sub");
    // name は scope に profile を入れたときだけ入る
    return { userId: verified.sub, displayName: typeof verified.name === "string" ? verified.name : null };
  }

  private async postForm(url: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
    if (!res.ok) throw new Error(`LINE API ${url} returned ${res.status}`);
    return res.json();
  }
}
