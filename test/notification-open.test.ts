import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import sw from "../public/sw.js?raw";
import { SW_CLIENT_SCRIPT } from "../src/views/layout";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

type Listener = (e: unknown) => unknown;
const ORIGIN = "https://minibasket.example";

/** Service Worker と画面で共有する Cache Storage の代わり */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const s = stores.get(name)!;
      return {
        put: async (key: string, res: Response) => void s.set(key, res),
        match: async (key: string) => s.get(key)?.clone(),
        delete: async (key: string) => s.delete(key),
      };
    },
  };
}

/** sw.js を、ブラウザーの代わりの self と clients の上で動かす */
function loadSw(windows: { postMessage: (m: unknown) => void; focus: () => Promise<unknown>; visibilityState?: string }[], caches = fakeCaches()) {
  const listeners: Record<string, Listener> = {};
  const calls: unknown[][] = [];
  const reports: unknown[] = [];
  const self = {
    addEventListener: (type: string, f: Listener) => (listeners[type] = f),
    skipWaiting: () => (calls.push(["skipWaiting"]), Promise.resolve()),
    location: { origin: ORIGIN },
    registration: { showNotification: async (title: string, opts: unknown) => void calls.push(["showNotification", title, opts]) },
    navigator: {},
  };
  const clients = {
    matchAll: async () => windows,
    openWindow: async (url: string) => (calls.push(["openWindow", url]), null),
    claim: async () => void calls.push(["claim"]),
  };
  const fetch = async (path: string, init: { body: string }) => (reports.push([path, JSON.parse(init.body)]), new Response(null, { status: 204 }));
  new Function("self", "clients", "caches", "fetch", sw)(self, clients, caches, fetch);
  /** イベントを送り、waitUntil に渡された処理が終わるまで待つ */
  const fire = async (type: string, extra: object = {}) => {
    let done: unknown;
    listeners[type]({ ...extra, waitUntil: (p: unknown) => (done = p) });
    await done;
  };
  return { calls, reports, caches, fire };
}

const clickOn = (notification: { data?: unknown; tag?: string }) => ({ notification: { close: () => {}, ...notification } });
const pendingOf = async (caches: ReturnType<typeof fakeCaches>) => {
  const res = await (await caches.open("minibasket-open")).match("/open");
  return res ? ((await res.json()) as { url: string; at: number }) : null;
};

describe("通知を押したら、そのお知らせの画面を開く（Service Worker）", () => {
  it("通知には、開くお知らせの場所を data と tag の両方に入れる", async () => {
    const s = loadSw([]);
    await s.fire("push", { data: { json: () => ({ title: "〇〇ミニバス", body: "体育館の使い方", url: "/notices/12" }) } });
    expect(s.calls[0]).toEqual(["showNotification", "〇〇ミニバス", { body: "体育館の使い方", icon: "/icon-192.png", data: { url: "/notices/12" }, tag: "/notices/12" }]);
  });

  it("開くお知らせを端末に控えてから、開いている画面を前に出して伝える", async () => {
    const got: unknown[] = [];
    const win = { postMessage: (m: unknown) => void got.push(["postMessage", m]), focus: async () => void got.push(["focus"]), visibilityState: "hidden" };
    const s = loadSw([win]);
    await s.fire("notificationclick", clickOn({ data: { url: "/notices/12" }, tag: "/notices/12" }));
    expect((await pendingOf(s.caches))?.url).toBe(`${ORIGIN}/notices/12`);
    expect(got).toEqual([["focus"], ["postMessage", { type: "open", url: `${ORIGIN}/notices/12` }]]);
    expect(s.calls).toEqual([]);
  });

  it("data が空でも、tag から開くお知らせを決める", async () => {
    const s = loadSw([]);
    await s.fire("notificationclick", clickOn({ data: null, tag: "/notices/12" }));
    expect((await pendingOf(s.caches))?.url).toBe(`${ORIGIN}/notices/12`);
    expect(s.calls).toEqual([["openWindow", `${ORIGIN}/notices/12`]]);
  });

  it("どちらも空なら、お知らせの一覧を開く", async () => {
    const s = loadSw([]);
    await s.fire("notificationclick", clickOn({}));
    expect(s.calls).toEqual([["openWindow", `${ORIGIN}/notices`]]);
  });

  it("前に出せなくても、伝えることはする", async () => {
    const got: unknown[] = [];
    const win = { postMessage: (m: unknown) => void got.push(m), focus: () => Promise.reject(new Error("not allowed")) };
    const s = loadSw([win]);
    await s.fire("notificationclick", clickOn({ data: { url: "/notices/12" } }));
    expect(got).toEqual([{ type: "open", url: `${ORIGIN}/notices/12` }]);
  });

  it("押したときに、サーバーへ記録を送らない（原因の確かめは済んだ）", async () => {
    const win = { postMessage: () => {}, focus: async () => {} };
    for (const s of [loadSw([win]), loadSw([])]) {
      await s.fire("notificationclick", clickOn({ data: { url: "/notices/12" }, tag: "/notices/12" }));
      expect(s.reports).toEqual([]);
    }
  });

  it("新しい版の Service Worker は、待たずに入れ替わり、開いている画面をすぐ受け持つ", async () => {
    const s = loadSw([]);
    await s.fire("install");
    await s.fire("activate");
    expect(s.calls).toEqual([["skipWaiting"], ["claim"]]);
  });
});

describe("画面の側で、控えたお知らせを開く", () => {
  /** 画面のスクリプトを、ブラウザーの代わりの navigator、location、caches、document、window の上で動かす */
  function loadPage(caches = fakeCaches()) {
    const listeners: Record<string, Listener> = {};
    const state = { started: false, registered: "" };
    const navigator = {
      serviceWorker: {
        addEventListener: (type: string, f: Listener) => (listeners[`sw:${type}`] = f),
        startMessages: () => (state.started = true),
        register: async (url: string) => (state.registered = url),
      },
    };
    const location = { origin: ORIGIN, href: `${ORIGIN}/schedule` };
    const document = { visibilityState: "visible", addEventListener: (type: string, f: Listener) => (listeners[`doc:${type}`] = f) };
    const window = { addEventListener: (type: string, f: Listener) => (listeners[`win:${type}`] = f) };
    new Function("navigator", "location", "caches", "document", "window", SW_CLIENT_SCRIPT)(navigator, location, caches, document, window);
    const settle = () => new Promise((r) => setTimeout(r, 0));
    return { state, location, caches, listeners, document, settle };
  }
  const keep = async (caches: ReturnType<typeof fakeCaches>, url: string, at = Date.now()) =>
    (await caches.open("minibasket-open")).put("/open", new Response(JSON.stringify({ url, at })));

  it("Service Worker を登録し、開いたときに控えがあれば、そのお知らせの画面に移って控えを消す", async () => {
    const caches = fakeCaches();
    await keep(caches, `${ORIGIN}/notices/12`);
    const p = loadPage(caches);
    await vi.waitFor(() => expect(p.location.href).toBe(`${ORIGIN}/notices/12`));
    expect(p.state).toEqual({ started: true, registered: "/sw.js" });
    expect(await pendingOf(caches)).toBeNull();
  });

  it("裏から前に出たとき（visibilitychange、pageshow）と、伝言を受け取ったときにも、控えを見て移る", async () => {
    for (const event of ["doc:visibilitychange", "win:pageshow", "sw:message"]) {
      const p = loadPage();
      await p.settle();
      await keep(p.caches, `${ORIGIN}/notices/12`);
      p.listeners[event]({ data: { type: "open" } });
      await vi.waitFor(() => expect(p.location.href).toBe(`${ORIGIN}/notices/12`));
    }
  });

  it("このシステムの外の URL と、5 分より前の控えでは移らない", async () => {
    for (const [url, at] of [
      ["https://evil.example/notices/12", Date.now()],
      [`${ORIGIN}.evil.example/x`, Date.now()],
      [`${ORIGIN}/notices/12`, Date.now() - 6 * 60_000],
    ] as const) {
      const caches = fakeCaches();
      await keep(caches, url, at);
      const p = loadPage(caches);
      await p.settle();
      await p.settle();
      expect(p.location.href).toBe(`${ORIGIN}/schedule`);
    }
  });

  it("ログインした画面にだけ入れる", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const page = await (await testApp().request("/schedule", { headers: { cookie } }, env)).text();
    expect(page).toContain(`<script>${SW_CLIENT_SCRIPT}</script>`);
    const login = await (await testApp().request("/login", {}, env)).text();
    expect(login).not.toContain(SW_CLIENT_SCRIPT);
  });
});

describe("押したときの様子の記録（原因の確かめが済んだので消した）", () => {
  it("/push/clicked はもうない。ログインしていなければ、ほかの画面と同じくログインの画面に移す", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await testApp().request("/push/clicked", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }, env);
    expect(res.headers.get("location")).toBe("/login");
    expect(log.mock.calls.some((c) => c[0] === "push clicked")).toBe(false);
    log.mockRestore();
  });
});
