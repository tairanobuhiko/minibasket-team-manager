// プッシュ通知を送るための鍵（VAPID）を 1 組作る。最初に 1 回だけ使う
// 使い方: node scripts/vapid-keys.mjs
// 表示された 2 つの値を、`npx wrangler secret put VAPID_PUBLIC_KEY` と `npx wrangler secret put VAPID_PRIVATE_KEY` で本番に登録する。
// 鍵を作り直すと、それまでに通知を受け取る設定をした端末には届かなくなる（設定し直しが要る）。
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const raw = Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("base64url");
const { d } = await crypto.subtle.exportKey("jwk", privateKey);

console.log("VAPID_PUBLIC_KEY（公開してよい値）:");
console.log(raw);
console.log("");
console.log("VAPID_PRIVATE_KEY（秘密の値。チャットやファイルに残さない）:");
console.log(d);
