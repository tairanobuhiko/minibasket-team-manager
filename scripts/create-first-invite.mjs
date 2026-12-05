// 最初の世話人を作るための招待リンクを作る（管理画面に入れる人がまだいないときに 1 回だけ使う）
// 使い方: node scripts/create-first-invite.mjs <家庭のID> <本番のURL>
// 例:     node scripts/create-first-invite.mjs 1 https://minibasket.example.workers.dev
// 表示された SQL を `npx wrangler d1 execute minibasket --remote --command "..."` で流してから、リンクを開く。
import { createHash, randomBytes } from "node:crypto";

const [familyId, origin] = process.argv.slice(2);
if (!/^\d+$/.test(familyId ?? "") || !/^https?:\/\//.test(origin ?? "")) {
  console.error("使い方: node scripts/create-first-invite.mjs <家庭のID> <本番のURL>");
  process.exit(1);
}

const token = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");
const expiresAt = new Date(Date.now() + 14 * 86_400_000).toISOString();

console.log("1. 次の SQL を流してください:");
console.log(`INSERT INTO invites (family_id, token_hash, expires_at) VALUES (${Number(familyId)}, '${hash}', '${expiresAt}');`);
console.log("");
console.log("2. 次の招待リンクをスマホで開き、LINE でログインしてください（14 日で使えなくなります）:");
console.log(`${origin.replace(/\/$/, "")}/invite/${token}`);
