// 通知を受け取るための Service Worker。画面の保存（キャッシュ）はしない
// 通知を出すときに、ホーム画面のアイコンの数（未読の数）も変える。Badging API がない端末では何もしない
self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  const badge =
    typeof data.badge === "number" && "setAppBadge" in self.navigator ? self.navigator.setAppBadge(data.badge).catch(() => {}) : undefined;
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || "〇〇ミニバス", {
        body: data.body || "",
        icon: "/icon-192.png",
        data: { url: data.url || "/" },
        // iPhone で data が空で届くことがあるかもしれないので、開く場所を tag にも入れておく
        tag: data.url || "/",
      }),
      badge,
    ]),
  );
});

// 新しい版は待たずに入れ替わり、開いている画面をすぐ受け持つ（sw.js を直したら次に開いたときから使われる）
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));

// 通知を押したら、そのお知らせを開く。
// 開くお知らせを端末（Cache Storage）に控えておき、アプリの画面が前に出たときに画面の側で控えを見て移る（SW_CLIENT_SCRIPT）。
// 伝言（postMessage）が裏の画面に届かなくても、iPhone が最初の画面でアプリを開いても、控えから移れる。
// アプリの画面が開いていれば前に出して伝え、なければそのお知らせの画面で開く
self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  n.close();
  const url = new URL((n.data && n.data.url) || n.tag || "/notices", self.location.origin).href;
  event.waitUntil(
    (async () => {
      await (await caches.open("minibasket-open")).put("/open", new Response(JSON.stringify({ url, at: Date.now() })));
      const win = (await clients.matchAll({ type: "window", includeUncontrolled: true }))[0];
      if (!win) return clients.openWindow(url);
      await win.focus().catch(() => {});
      win.postMessage({ type: "open", url });
    })(),
  );
});
