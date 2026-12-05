import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame } from "../src/features/games/repo";
import { insertPractices } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie?: string) =>
  (await testApp().request(path, cookie ? { headers: { cookie } } : {}, env)).text();

/** <main> の中だけ（ヘッダーとタブを除く） */
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));

async function setup() {
  const f = await makeFamily("平");
  await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  const other = await makeFamily("鈴木");
  const sewanin = await loginCookie(await makeGuardian(f, "sewanin"));
  await insertPractices(env.DB, [
    {
      date: "2026-12-05",
      startTime: "12:00",
      endTime: "14:45",
      place: "みなみ小",
      division: "all",
      duty1FamilyId: f,
      duty2FamilyId: other,
      bag: "sat",
      bagPickupPlace: "みなみ小",
      bagPickupDate: "2026-11-29",
      memo: "",
    },
  ]);
  await createGame(env.DB, {
    title: "練習試合",
    date: "2026-12-06",
    meetTime: "08:45",
    endTime: "",
    place: "みなみ小",
    dress: "",
    items: "",
    notes: "",
    targetDivision: "girls",
    gradeMin: 1,
    gradeMax: 4,
    deadline: "2026-12-04T20:00",
    askCar: true,
    answerBy: "child",
    extraChildIds: [],
  });
  return { f, other, sewanin };
}

describe("ロゴ", () => {
  it("ヘッダーとログイン画面に、チームのロゴ画像が出る", async () => {
    const { sewanin } = await setup();
    expect(await get("/", sewanin)).toContain('<img class="logo" src="/logo.png" alt="〇〇ミニバス"');
    expect(await get("/login")).toContain('src="/logo.png"');
  });

  it("上の帯のロゴは高さ 44px、ログイン画面のロゴは幅 300px（スマホでは画面の幅の 80% まで）", async () => {
    const { sewanin } = await setup();
    const page = await get("/", sewanin);
    expect(page).toContain('<img class="logo" src="/logo.png" alt="〇〇ミニバス" width="104" height="44"/>');
    expect(page).toContain("header .logo { height: 44px; width: auto; display: block; }");
    expect(page).toContain(".login-logo { display: block; width: 300px; max-width: 80%; height: auto; margin: 8px auto 20px; }");
    expect(await get("/login")).toContain('<img class="login-logo" src="/logo.png" alt="〇〇ミニバス" width="300" height="127"/>');
  });
});

describe("書体", () => {
  it("Google Fonts から Zen Maru Gothic の 400 と 700 を読み込み、読み込み中は今の書体で出す", async () => {
    const head = (page: string) => page.slice(page.indexOf("<head>"), page.indexOf("</head>"));
    const { sewanin } = await setup();
    for (const page of [await get("/login"), await get("/", sewanin)]) {
      expect(head(page)).toContain('<link rel="preconnect" href="https://fonts.googleapis.com"/>');
      expect(head(page)).toContain('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin=""/>');
      expect(head(page)).toContain(
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@400;700&amp;display=swap"/>',
      );
    }
  });

  it("すべての画面の文字を Zen Maru Gothic にし、読み込めないときは端末のゴシック体にする", async () => {
    const page = await get("/login");
    expect(page).toContain('body { margin: 0; font-family: "Zen Maru Gothic", system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif;');
  });
});

describe("予定のカードの色分け", () => {
  it("予定のタブで、練習のカードは緑、試合のカードは青の印を付け、種類のチップを出す", async () => {
    const { sewanin } = await setup();
    const page = mainOf(await get("/schedule?m=2026-12", sewanin));
    expect(page).toMatch(/<div class="card practice"><div><strong>[^<]*<\/strong>[^<]*<span class="chips"><span class="chip kind practice">練習<\/span><span class="chip">合同<\/span>/);
    expect(page).toMatch(/<div class="card game"><div><strong>[^<]*<\/strong> 練習試合 <span class="chips"><span class="chip kind game">試合<\/span>/);
  });

  it("左端の帯と種類のチップの色は、練習が緑、試合が青", async () => {
    const page = await get("/login");
    expect(page).toContain(".card.practice { box-shadow: inset 4px 0 0 var(--main), var(--shadow); }");
    expect(page).toContain(".card.game { box-shadow: inset 4px 0 0 var(--game), var(--shadow); }");
    expect(page).toContain(".chip.kind.practice { background: var(--main); color: var(--on-main); }");
    expect(page).toContain(".chip.kind.game { background: var(--game); color: var(--on-game); }");
  });

  it("試合の青は、ライトとダークの両方の色の組に定義する", async () => {
    const page = await get("/login");
    expect(page).toContain("--game: #1f5fa8; --game-dark: #174a85; --game-pale: #e6eef8; --on-game: #ffffff;");
    expect(page.split("--game: #7fb2f0; --game-dark: #9cc4f5; --game-pale: #1c2b3d; --on-game: #0d1a2b;").length - 1).toBe(2);
  });

  it("試合のカードの中のチップ（対象など）は薄い青にし、種類のチップは濃い青のままにする", async () => {
    const page = await get("/login");
    const gameChip = page.indexOf(".card.game .chip { background: var(--game-pale); color: var(--game-dark); }");
    expect(gameChip).toBeGreaterThan(0);
    expect(page.indexOf(".chip.kind.game {")).toBeGreaterThan(gameChip);
  });
});

describe("当番の交代の欄", () => {
  it("説明の文を 1 行目に、選ぶ欄とボタンを 2 行目に並べる（名前の長さで形が変わらない）", async () => {
    const { sewanin } = await setup();
    const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    const page = mainOf(await get(`/practices/${id}`, sewanin));
    expect(page).toMatch(/<form method="post" action="\/practices\/\d+\/swap" class="swap"[ >]/);
    expect(page).toContain('<label for="swap-1">平 さんの代わりに</label><div class="row"><select id="swap-1" name="to_family_id" required="">');
    expect(page).toContain('<label for="swap-2">鈴木 さんの代わりに</label><div class="row"><select id="swap-2" name="to_family_id" required="">');
  });

  it("2 行目は折り返さず、選ぶ欄をボタンを除いた残りの幅いっぱいに広げる", async () => {
    const page = await get("/login");
    expect(page).toContain(".swap .row { flex-wrap: nowrap; }");
    expect(page).toContain(".swap select { flex: 1; min-width: 0; }");
    expect(page).toContain(".swap button { flex: none; }");
  });
});

describe("アイコン", () => {
  it("ログイン前も後も、head にタブ用とホーム画面用のアイコンの指定がある", async () => {
    const { sewanin } = await setup();
    for (const page of [await get("/login"), await get("/", sewanin), await get("/admin/games/new", sewanin)]) {
      const head = page.slice(page.indexOf("<head>"), page.indexOf("</head>"));
      expect(head).toMatch(/<link rel="icon" type="image\/png" sizes="32x32" href="\/favicon.png"\s*\/?>/);
      expect(head).toMatch(/<link rel="apple-touch-icon" href="\/apple-touch-icon.png"\s*\/?>/);
    }
  });
});

describe("文字の入力欄の幅", () => {
  it("種類の指定がない欄と text・search・url の欄は横幅いっぱいにし、日付・時刻・数字の欄は含めない", async () => {
    const page = await get("/login");
    expect(page).toContain('input:not([type]), input[type="text"], input[type="search"], input[type="url"] { width: 100%; }');
  });

  it("横に並べるフォームの欄は、今までどおりボタンと並ぶ", async () => {
    const page = await get("/login");
    expect(page).toContain("form.inline input { flex: 1 1 180px; }");
  });

  it("試合の登録画面の「試合の名前」「会場」は、種類の指定がない文字の欄（服装と持ち物は複数行の欄）", async () => {
    const { sewanin } = await setup();
    const page = mainOf(await get("/admin/games/new", sewanin));
    for (const name of ["title", "place"]) {
      expect(page, name).toMatch(new RegExp(`<input name="${name}"(?![^>]*type=)[^>]*>`));
    }
  });
});

describe("横並びの中のボタン", () => {
  it("横に並べた中のフォームには下の余白を付けず、ボタンが隣の文字とそろう", async () => {
    const page = await get("/login");
    expect(page).toContain(".row > form { margin: 0; }");
  });

  it("登録した動画の行は、タイトルを左、「消す」を右端に置き、長いタイトルはタイトルの側で折り返す", async () => {
    const page = await get("/login");
    expect(page).toContain(".card.row { flex-wrap: nowrap; justify-content: space-between; }");
    expect(page).toContain(".card.row > form { flex: none; }");
  });
});

describe("記号での区切りをやめる", () => {
  it("子どもの性別と学年は、中黒ではなくチップで出す", async () => {
    const { f, sewanin } = await setup();
    for (const path of ["/family", `/admin/families/${f}`]) {
      const page = mainOf(await get(path, sewanin));
      expect(page).toContain('<span class="chip">女子</span>');
      expect(page).toContain('<span class="chip">4年</span>');
      expect(page).not.toContain("女子・4年");
    }
  });

  it("練習の当番は、中黒ではなく家庭ごとのチップで出す", async () => {
    const { sewanin } = await setup();
    const page = mainOf(await get("/schedule?m=2026-12", sewanin));
    expect(page).toContain('<span class="chip">平</span><span class="chip">鈴木</span>');
    expect(page).not.toContain("平・鈴木");
  });

  it("試合の対象と締め切りは、スラッシュでつながない", async () => {
    const { sewanin } = await setup();
    const page = mainOf(await get("/schedule?m=2026-12", sewanin));
    expect(page).toContain('<span class="chip">女子</span><span class="chip">1〜4年</span>');
    expect(page).not.toMatch(/対象: [^<]* \/ /);
  });

  it("欠席・遅刻・早退の人数は、スラッシュではなく 3 つのタイルで出す", async () => {
    const { sewanin } = await setup();
    const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    const page = mainOf(await get(`/practices/${id}`, sewanin));
    expect(page).toContain('<div class="stats">');
    expect(page).not.toMatch(/欠席 \d+人 \/ 遅刻/);
  });
});

describe("リンクと開閉の部品", () => {
  it("家庭の一覧は点の一覧ではなく、押せる行で、子どもの人数を添える", async () => {
    const { sewanin } = await setup();
    const page = mainOf(await get("/admin/families", sewanin));
    expect(page).not.toContain("<ul>");
    expect(page).toMatch(/<a href="\/admin\/families\/\d+" class="list-row"[^>]*>/);
    expect(page).toContain("子ども 1人");
  });

  it("画面を移るリンクと削除は、下線の文字ではなくボタンにする", async () => {
    const { f, sewanin } = await setup();
    const detail = mainOf(await get(`/admin/families/${f}`, sewanin));
    expect(detail).toMatch(/<a href="\/admin\/families" class="button back">/);
    expect(detail).toMatch(/<a href="\/admin\/families\/\d+\/delete" class="button danger-outline">/);
    const practices = mainOf(await get("/admin/practices?m=2026-12", sewanin));
    expect(practices).toMatch(/<a href="\/admin\/practices\?m=2026-11" class="button secondary prev">/);
    expect(practices).toMatch(/<a href="\/admin\/practices\?m=2027-01" class="button secondary next">/);
  });

  it("<main> の中に、class のないリンクが残っていない", async () => {
    const { f, sewanin } = await setup();
    const gameId = (await env.DB.prepare("SELECT id FROM games").first<{ id: number }>())!.id;
    const practiceId = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    const paths = ["/", "/schedule?m=2026-12", `/practices/${practiceId}`, `/games/${gameId}`, "/videos", "/family", "/admin",
      "/admin/families", `/admin/families/${f}`, "/admin/practices?m=2026-12", "/admin/games", `/admin/games/${gameId}/summary`, "/admin/videos"];
    for (const path of paths) {
      const page = mainOf(await get(path, sewanin));
      expect(page, path).not.toMatch(/<a href="[^"]*">/);
    }
  });

  it("開閉の部品は、ブラウザ標準の三角を消し、矢印で開閉を示す", async () => {
    const page = await get("/login");
    expect(page).toContain("summary::-webkit-details-marker { display: none; }");
    expect(page).toMatch(/details\[open\] > summary::after \{[^}]*rotate/);
  });

  it("リンクに下線を付けず、キーボードで移動したときのフォーカスの線を隣と重ならない位置に出す", async () => {
    const page = await get("/login");
    expect(page).toMatch(/a \{[^}]*text-decoration: none/);
    expect(page).toMatch(/:focus-visible \{[^}]*outline-offset: 2px/);
  });
});
