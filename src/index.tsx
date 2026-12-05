import { createApp } from "./app";
import { HttpLineClient } from "./auth/line";
import { cleanup } from "./cron/cleanup";
import type { Env } from "./env";
import { enqueueAnswerReminders } from "./features/push/reminders";
import { handlePushBatch, type PushMessage } from "./features/push/send";

/** 毎日 18:00 UTC（日本時間 3:00）の片付け。wrangler.jsonc の crons と同じ文字にする。ほかの定期実行（15 分ごと）はリマインド */
const CLEANUP_CRON = "0 18 * * *";

export async function runScheduled(cron: string, env: Env, now: Date): Promise<void> {
  if (cron === CLEANUP_CRON) await cleanup(env.DB, now);
  else await enqueueAnswerReminders(env, now);
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    return createApp({ line: new HttpLineClient(env), now: () => new Date() }).fetch(req, env, ctx);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(controller.cron, env, new Date()));
  },
  async queue(batch: MessageBatch<PushMessage>, env: Env) {
    // fetch をそのまま渡すと、deps.fetch(...) と呼んだときに this が変わって Illegal invocation になる
    await handlePushBatch(batch, env, { fetch: (req) => fetch(req), now: new Date() });
  },
} satisfies ExportedHandler<Env, PushMessage>;
