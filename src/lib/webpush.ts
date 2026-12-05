/**
 * Web Push で通知を送るための中身を作る。ブラウザー標準の暗号（Web Crypto）だけで作り、外の部品は使わない。
 * - 中身の暗号化: RFC 8291（aes128gcm）。受け取る端末の鍵で暗号化するので、配る仕組み（Apple、Google など）には読めない
 * - 送り主の証明: RFC 8292（VAPID）。送る側の鍵で署名する
 */

export const b64url = {
  encode(bytes: Uint8Array): string {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  decode(text: string): Uint8Array {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};

/** 端末ごとの宛先（ブラウザーが通知を受け取る設定をしたときに作るもの） */
export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** 送る側の鍵。publicKey は 65 バイトの公開鍵、privateKey は秘密鍵の d（どちらも base64url） */
export type VapidKeys = { publicKey: string; privateKey: string };

/** 通知を配る仕組みの宛先か。ほかのサイトへ送らないように、配る仕組みの名前（ホスト）で決める */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export function isPushEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  return url.protocol === "https:" && PUSH_HOSTS.some((h) => h.test(url.hostname));
}

const enc = (s: string) => new TextEncoder().encode(s);
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** 本文を、受け取る端末の鍵で暗号化する（RFC 8291 の 1 レコード） */
async function encrypt(target: PushTarget, payload: string): Promise<Uint8Array> {
  const uaPublic = b64url.decode(target.p256dh);
  const local = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", local.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  // Workers の型では public を $public と書くが、動くときの名前は public
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, local.privateKey, 256));
  const ikm = await hkdf(b64url.decode(target.auth), ecdh, concat(enc("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // 最後のレコードの印 0x02 を付ける（詰め物はしない）
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(enc(payload), new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** 送り主の証明（VAPID の JWT）。送る先のサイト向けに、1 時間だけ使える */
async function vapidToken(endpoint: string, vapid: VapidKeys, subject: string, now: Date): Promise<string> {
  const pub = b64url.decode(vapid.publicKey);
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", d: vapid.privateKey, x: b64url.encode(pub.slice(1, 33)), y: b64url.encode(pub.slice(33, 65)) },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const part = (o: object) => b64url.encode(enc(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 3600, sub: subject })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc(unsigned)));
  return `${unsigned}.${b64url.encode(sig)}`;
}

/** 1 台の端末へ送るリクエストを作る。届かないときは 1 日で諦めてもらう（TTL） */
export async function buildPushRequest(target: PushTarget, payload: string, vapid: VapidKeys, subject: string, now: Date): Promise<Request> {
  return new Request(target.endpoint, {
    method: "POST",
    headers: {
      authorization: `vapid t=${await vapidToken(target.endpoint, vapid, subject, now)}, k=${vapid.publicKey}`,
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "86400",
    },
    body: await encrypt(target, payload),
  });
}
