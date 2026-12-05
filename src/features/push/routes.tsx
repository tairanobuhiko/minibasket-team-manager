import { Hono } from "hono";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { b64url, isPushEndpoint, type PushTarget } from "../../lib/webpush";
import { deletePushSubscription, savePushSubscription } from "./repo";

export const pushRoutes = new Hono<AppEnv>();

/** ブラウザーが作った宛先（PushSubscription の JSON）を確かめる。鍵は 65 バイトの公開鍵と 16 バイトの auth */
function parseTarget(body: unknown): PushTarget | null {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const { endpoint } = b ?? {};
  const { p256dh, auth } = b?.keys ?? {};
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (endpoint.length > 1000 || !isPushEndpoint(endpoint)) return null;
  const bytes = (s: string) => (/^[\w-]{1,200}$/.test(s) ? b64url.decode(s) : null);
  const key = bytes(p256dh);
  if (key?.length !== 65 || key[0] !== 4 || bytes(auth)?.length !== 16) return null;
  return { endpoint, p256dh, auth };
}

pushRoutes.post("/push/subscribe", async (c) => {
  const target = parseTarget(await c.req.json().catch(() => null));
  if (!target) return c.body(null, 400);
  await savePushSubscription(c.env.DB, currentUser(c).guardianId, target, c.var.deps.now());
  return c.body(null, 204);
});

pushRoutes.post("/push/unsubscribe", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof body?.endpoint !== "string") return c.body(null, 400);
  await deletePushSubscription(c.env.DB, currentUser(c).guardianId, body.endpoint);
  return c.body(null, 204);
});

/**
 * 家庭タブの「通知」の欄。端末ごとに、通知を受け取るかを決める。
 * iPhone は、ホーム画面に追加したアプリから開いたときだけ受け取れる（iOS 16.4 以上）。許可は、ボタンを押したときにしか求められない。
 * 受け取っている端末では、開くたびに宛先をサーバーに送り直す（宛先が消えていても戻るように）
 */
export const PUSH_SCRIPT = `(function(){
  var box = document.getElementById("push");
  if (!box) return;
  var state = document.getElementById("push-state"), on = document.getElementById("push-on"), off = document.getElementById("push-off");
  function show(text, button) { state.textContent = text; on.hidden = button !== on; off.hidden = button !== off; }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    var standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    var ios = /(iPhone|iPad|iPod).* OS (\\d+)_(\\d+)/.exec(navigator.userAgent);
    var oldIos = ios && (Number(ios[2]) < 16 || (Number(ios[2]) === 16 && Number(ios[3]) < 4));
    show(oldIos ? "この iPhone の iOS では、通知を受け取れません。iOS 16.4 以上にすると、受け取れます。"
      : /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone ? "ホーム画面に追加して開くと、通知を受け取れます。" : "このブラウザーでは、通知を受け取れません。", null);
    return;
  }
  function key() {
    var s = atob(box.getAttribute("data-push-key").replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(s, function (ch) { return ch.charCodeAt(0); });
  }
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); });
  }
  navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
    function refresh(sync) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) {
          show("この端末で、通知を受け取っています。", off);
          if (sync) post("/push/subscribe", sub.toJSON()).catch(function () {});
        } else if (Notification.permission === "denied") {
          show("通知が許可されていません。端末の設定で、このアプリの通知を許可してください。", null);
        } else {
          show("この端末では、通知を受け取っていません。", on);
        }
      });
    }
    on.addEventListener("click", function () {
      on.disabled = true;
      reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key() })
        .then(function (sub) { return post("/push/subscribe", sub.toJSON()).catch(function (e) { return sub.unsubscribe().then(function () { throw e; }); }); })
        .then(function () { return refresh(false); }, function () { return refresh(false).then(function () { if (Notification.permission !== "denied") state.textContent = "通知の設定ができませんでした。もう一度押してください。"; }); })
        .then(function () { on.disabled = false; });
    });
    off.addEventListener("click", function () {
      off.disabled = true;
      reg.pushManager.getSubscription()
        .then(function (sub) { return sub && post("/push/unsubscribe", { endpoint: sub.endpoint }).then(function () { return sub.unsubscribe(); }); })
        .catch(function () {})
        .then(function () { off.disabled = false; return refresh(false); });
    });
    return refresh(true);
  }).catch(function () { show("通知の準備ができませんでした。画面を開き直してください。", null); });
})();`;

export function PushSection(props: { publicKey: string | undefined }) {
  if (!props.publicKey) return null;
  return (
    <>
      <h2>通知</h2>
      <div class="card" id="push" data-push-key={props.publicKey}>
        <p>新しいお知らせが公開されたら、この端末に通知が届きます。端末ごとに設定します。</p>
        <p class="muted" id="push-state" role="status">
          確かめています。
        </p>
        <button type="button" id="push-on" hidden>
          通知を受け取る
        </button>
        <button type="button" class="secondary" id="push-off" hidden>
          通知を止める
        </button>
      </div>
      <script dangerouslySetInnerHTML={{ __html: PUSH_SCRIPT }} />
    </>
  );
}
