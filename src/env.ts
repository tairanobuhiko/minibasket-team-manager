import type { LineClient } from "./auth/line";
import type { PushMessage } from "./features/push/send";
import type { Job, Role } from "./types";

export interface Env {
  DB: D1Database;
  /** public/ の静的ファイル（手順書の PDF を返すときに使う） */
  ASSETS: Fetcher;
  LINE_CHANNEL_ID: string;
  LINE_CHANNEL_SECRET: string;
  APP_ORIGIN: string;
  JIMDO_URL: string;
  DEV_LOGIN?: string;
  /** お知らせの通知を送る予定（Queues）。宛先ごとに分けて送る */
  PUSH_QUEUE?: Queue<PushMessage>;
  /** 通知を送る側の鍵（秘密の値として登録する。scripts/vapid-keys.mjs で作る）。なければ通知の機能を出さない */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
}

export interface SessionUser {
  guardianId: number;
  familyId: number;
  familyName: string;
  role: Role;
  job: Job | null;
  /** アプリ管理者の印（世話人のときだけ意味を持つ。auth/access.ts の isAppAdmin で見る） */
  appAdmin: boolean;
}

export interface AppDeps {
  line: LineClient;
  now: () => Date;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser | null; deps: AppDeps };
};
