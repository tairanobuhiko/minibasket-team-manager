import type { Child } from "hono/jsx";
import { canAdmin, staffLabel } from "../auth/access";
import type { SessionUser } from "../env";

const CSS = `
:root {
  color-scheme: light dark;
  --main: #1f7a3a; --main-dark: #17602d; --main-pale: #e7f2ea; --main-line: #bcd6c4; --on-main: #ffffff;
  --text: #1c2420; --sub: #66706a; --line: #e3e8e4; --input-line: #cfd6d2;
  --warn: #b3261e; --warn-pale: #fdecea; --warn-line: #f3c4bf;
  --game: #1f5fa8; --game-dark: #174a85; --game-pale: #e6eef8; --on-game: #ffffff;
  --help: #b45309; --help-dark: #92400e; --help-pale: #fdf0e1; --on-help: #ffffff;
  --maybe: #7a5600; --maybe-pale: #fff3c4; --star: #b87d00;
  --bg: #f3f5f4; --surface: #ffffff; --press: #f7f9f8; --chevron: #b5bdb8; --tab-off: #8a938e; --chip-gray: #edf0ee;
  --radius: 14px; --shadow: 0 1px 2px rgba(0,0,0,.05), 0 2px 8px rgba(0,0,0,.05);
  --tab-h: 60px;
}
/* 暗い色の組。端末の設定がダークのとき（ライトを選んだ人を除く）と、ダークを選んだときに使う */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --main: #6fd394; --main-dark: #58b97b; --main-pale: #1e3a29; --main-line: #2f5a3f; --on-main: #0d1f14;
    --text: #e6ebe8; --sub: #9aa5a0; --line: #2c3531; --input-line: #3a4440;
    --warn: #ff8a80; --warn-pale: #3a1f1d; --warn-line: #6b302b;
    --game: #7fb2f0; --game-dark: #9cc4f5; --game-pale: #1c2b3d; --on-game: #0d1a2b;
    --help: #f5a65b; --help-dark: #f8bd84; --help-pale: #3a2816; --on-help: #2a1605;
    --maybe: #f2cc5c; --maybe-pale: #3a3115; --star: #f2cc5c;
    --bg: #121614; --surface: #1b201d; --press: #232a26; --chevron: #5f6a65; --tab-off: #7d8883; --chip-gray: #2a312d;
    --shadow: 0 1px 2px rgba(0,0,0,.4), 0 2px 8px rgba(0,0,0,.3);
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --main: #6fd394; --main-dark: #58b97b; --main-pale: #1e3a29; --main-line: #2f5a3f; --on-main: #0d1f14;
  --text: #e6ebe8; --sub: #9aa5a0; --line: #2c3531; --input-line: #3a4440;
  --warn: #ff8a80; --warn-pale: #3a1f1d; --warn-line: #6b302b;
  --game: #7fb2f0; --game-dark: #9cc4f5; --game-pale: #1c2b3d; --on-game: #0d1a2b;
  --help: #f5a65b; --help-dark: #f8bd84; --help-pale: #3a2816; --on-help: #2a1605;
  --maybe: #f2cc5c; --maybe-pale: #3a3115; --star: #f2cc5c;
  --bg: #121614; --surface: #1b201d; --press: #232a26; --chevron: #5f6a65; --tab-off: #7d8883; --chip-gray: #2a312d;
  --shadow: 0 1px 2px rgba(0,0,0,.4), 0 2px 8px rgba(0,0,0,.3);
}
:root[data-theme="light"] { color-scheme: light; }
/* ここから部品 */
* { box-sizing: border-box; }
body { margin: 0; font-family: "Zen Maru Gothic", system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; color: var(--text); background: var(--bg); line-height: 1.6; -webkit-text-size-adjust: 100%; }
/* エラーの文などへ画面を動かしたとき、上に固定した見出し（高さ約 69px）の下に隠れないよう、その分の余白をとる */
html { scroll-padding-top: 5rem; }
header { position: sticky; top: 0; z-index: 10; background: var(--surface); border-bottom: 1px solid var(--line); }
header .inner { max-width: 720px; margin: 0 auto; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
header .team { display: flex; align-items: center; }
header .logo { height: 44px; width: auto; display: block; }
.login-logo { display: block; width: 300px; max-width: 80%; height: auto; margin: 8px auto 20px; }
header .who { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 14px; font-weight: 400; color: var(--text); white-space: nowrap; }
header .who-icon { flex: none; width: 22px; height: 22px; fill: none; stroke: var(--sub); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
header .who-name { overflow: hidden; text-overflow: ellipsis; }
header .who .chip { flex: none; }
main { max-width: 720px; margin: 0 auto; padding: 16px 16px 24px; }
body.has-tabs main { padding-bottom: calc(var(--tab-h) + 24px + env(safe-area-inset-bottom)); }
h1 { font-size: 22px; margin: 4px 0 14px; line-height: 1.4; }
h2 { font-size: 16px; font-weight: 700; color: var(--text); background: var(--line); border-radius: 6px; padding: 6px 12px; margin: 24px 0 10px; line-height: 1.5; }
a { color: var(--main); text-decoration: none; font-weight: 600; }
:focus-visible { outline: 2px solid var(--main); outline-offset: 2px; }
.card { background: var(--surface); border-radius: var(--radius); box-shadow: var(--shadow); padding: 14px 16px; margin: 10px 0; overflow-wrap: anywhere; }
a.card-link { display: block; color: inherit; text-decoration: none; }
a.card-link .card { position: relative; padding-right: 36px; }
a.card-link .card::after { content: ""; position: absolute; right: 16px; top: 50%; width: 8px; height: 8px; border-top: 2px solid var(--chevron); border-right: 2px solid var(--chevron); transform: translateY(-50%) rotate(45deg); }
a.card-link:active .card { background: var(--press); }
.muted { color: var(--sub); font-size: 13px; }
.error { color: var(--warn); font-weight: 700; }
.notice { background: var(--main-pale); border-radius: var(--radius); padding: 12px 14px; margin: 10px 0; }
.warn { background: var(--warn-pale); border: 1px solid var(--warn-line); border-radius: var(--radius); padding: 12px 14px; margin: 10px 0; }
.card.warn { box-shadow: none; }
/* 予定のカードの種類: 左端の帯（影で描くので中の幅は変わらない）。練習はチームの緑、試合は青 */
.card.practice { box-shadow: inset 4px 0 0 var(--main), var(--shadow); }
.card.game { box-shadow: inset 4px 0 0 var(--game), var(--shadow); }
.card.game .chip { background: var(--game-pale); color: var(--game-dark); }
/* 家庭ごとに聞くお手伝いの募集は、試合と見分けやすいようオレンジ */
.card.help { box-shadow: inset 4px 0 0 var(--help), var(--shadow); }
.card.help .chip { background: var(--help-pale); color: var(--help-dark); }
/* 予定タブの過ぎた予定。日付と題名の文字の濃さの差は、ライトとダークの両方で 4.5 以上を保つ */
.card.past { opacity: 0.65; }
/* まとめて削除の選ぶ欄。押しやすいよう 44px 四方を押せる範囲にする */
.card.pickable { display: flex; align-items: flex-start; gap: 2px; }
.card.pickable > .pick-body { flex: 1; min-width: 0; }
label.pick { flex: none; display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; margin: -10px 0 0 -12px; cursor: pointer; }
label.pick input { width: 22px; height: 22px; margin: 0; accent-color: var(--main); }
/* 「すべて選ぶ」の欄。チェックの位置をカードの選ぶ欄とそろえ、押せる範囲は 44px の高さにする */
label.pick-all { display: flex; align-items: center; gap: 10px; min-height: 44px; padding-left: 15px; margin: 0; cursor: pointer; }
label.pick-all input { width: 22px; height: 22px; margin: 0; accent-color: var(--main); }
/* 試合に個別に加える子どもの一覧（学年ごと） */
.extra-grade { padding: 6px 0; border-top: 1px solid var(--line); }
.extra-grade:first-of-type { border-top: 0; }
.extra-grade .label { color: var(--sub); font-size: 13px; font-weight: 600; margin: 0; }
button, .button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; padding: 8px 18px; border-radius: 12px; border: 1px solid var(--main); background: var(--main); color: var(--on-main); font: inherit; font-size: 16px; font-weight: 600; text-decoration: none; cursor: pointer; }
button:active, .button:active { background: var(--main-dark); }
button.secondary, .button.secondary { background: var(--surface); color: var(--main); border-color: var(--main-line); }
button.danger { background: var(--warn); border-color: var(--warn); }
.button.danger-outline, button.danger-outline { background: var(--surface); color: var(--warn); border-color: var(--warn-line); }
.button.small, button.small { min-height: 36px; padding: 4px 14px; font-size: 14px; }
.button.back::before, .button.prev::before, .button.next::after { content: ""; width: 7px; height: 7px; border-top: 2px solid currentColor; border-right: 2px solid currentColor; }
.button.back::before, .button.prev::before { transform: rotate(-135deg); margin-left: 2px; }
.button.next::after { transform: rotate(45deg); margin-right: 2px; }
.button.back { background: transparent; border-color: transparent; color: var(--main); padding-left: 4px; min-height: 36px; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 12px 0; }
.actions > form { margin: 0; }
/* お知らせの「リンクをコピー」。コピーできたらボタンの右にチェックの印を、線を描き足す動きで出す */
.copy-link { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.copy-done { display: inline-flex; align-items: center; gap: 4px; color: var(--main); font-size: 14px; font-weight: 600; animation: copy-pop .2s ease-out; }
.copy-done svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 24; stroke-dashoffset: 24; animation: copy-check .35s .1s ease-out forwards; }
@keyframes copy-pop { from { opacity: 0; transform: scale(.8); } }
@keyframes copy-check { to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) { .copy-done, .copy-done svg { animation: none; stroke-dashoffset: 0; } }
form.inline { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
form.inline input { flex: 1 1 180px; }
.chips { display: inline-flex; flex-wrap: wrap; gap: 6px; vertical-align: middle; }
.chip { display: inline-block; padding: 1px 10px; border-radius: 999px; background: var(--main-pale); color: var(--main-dark); font-size: 12px; font-weight: 600; line-height: 1.8; white-space: nowrap; }
.chip.gray { background: var(--chip-gray); color: var(--sub); }
.chip.alert { background: var(--warn-pale); color: var(--warn); }
/* 回答の △（行けるか分からない） */
.chip.maybe { background: var(--maybe-pale); color: var(--maybe); }
.chip.game { background: var(--game-pale); color: var(--game); }
/* 未読の印（お知らせの一覧） */
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--warn); margin-right: 6px; vertical-align: middle; }
/* 回答の締め切り（お知らせ画面） */
.deadline { color: var(--warn); font-weight: 700; }
/* 途中で折り返さない語（回答状況の表の苗字や名前） */
.nw { white-space: nowrap; }
table.answers th { white-space: nowrap; }
table.answers th, table.answers td { padding: 8px 4px; }
/* 回答状況の表の子どもの欄: 名前は左、回答のチップは欄の右端にそろえる */
.answer-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.answer-row .chip { flex: none; }
/* ホーム画面に追加する案内（ホーム） */
.install-guide ol { margin: 6px 0 10px; padding-left: 22px; }
.install-guide .actions { margin: 8px 0 0; }
.chip.kind.practice { background: var(--main); color: var(--on-main); }
.chip.kind.game { background: var(--game); color: var(--on-game); }
.chip.kind.help { background: var(--help); color: var(--on-help); }
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 4px; }
.meta .label { color: var(--sub); font-size: 13px; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 8px; margin: 10px 0; }
.stat { background: var(--surface); border-radius: 12px; box-shadow: var(--shadow); padding: 10px 8px; text-align: center; }
.stat .num { display: block; font-size: 24px; font-weight: 700; line-height: 1.2; }
.stat .label { display: block; color: var(--sub); font-size: 12px; }
.list { background: var(--surface); border-radius: var(--radius); box-shadow: var(--shadow); margin: 10px 0; overflow: hidden; }
a.list-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 40px 12px 16px; color: var(--text); font-weight: 600; position: relative; border-top: 1px solid var(--line); }
a.list-row:first-child { border-top: 0; }
a.list-row::after { content: ""; position: absolute; right: 18px; top: 50%; width: 8px; height: 8px; border-top: 2px solid var(--chevron); border-right: 2px solid var(--chevron); transform: translateY(-50%) rotate(45deg); }
a.list-row:active { background: var(--press); }
a.list-row .muted { font-weight: normal; }
a.list-row .sub { display: block; }
/* 行の右側（チップと「子ども 何人」）。数の欄の幅をそろえて、チップの右端を縦にそろえる */
a.list-row .row-end { display: flex; align-items: center; gap: 6px; flex: none; }
a.list-row .row-end .count { min-width: 5.5em; text-align: right; }
/* お気に入りの星。一覧では行の右上（矢印の左）、本文の画面ではタイトルの右に置く */
.star-row { position: relative; border-top: 1px solid var(--line); }
.star-row:first-child { border-top: 0; }
.star-row a.list-row { border-top: 0; padding-right: 76px; }
.star-row .star-form { position: absolute; top: 2px; right: 30px; }
.title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.title-row .star-form { flex: none; margin-top: -4px; }
button.star { min-height: 44px; width: 44px; padding: 0; border: 0; background: transparent; border-radius: 50%; }
button.star:active { background: var(--press); }
button.star svg { fill: none; stroke: var(--sub); stroke-width: 1.8; stroke-linejoin: round; }
button.star[aria-pressed="true"] svg { fill: var(--star); stroke: var(--star); }
details { margin: 10px 0; }
/* お知らせの本文（マークダウン）。見出しは画面の小見出しより大きく、本文の色で出す */
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
/* 本文の中の見出しは、段階ごとに大きさを変える。画面の題名（22px）より小さくし、#### 以下も本文より小さくしない */
.md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { font-size: 16px; font-weight: 700; color: var(--text); margin: 16px 0 6px; letter-spacing: normal; line-height: 1.4; background: none; padding: 0; }
.md h1 { font-size: 20px; }
.md h2 { font-size: 18px; }
.md p { margin: 0 0 10px; }
.md ul, .md ol { margin: 0 0 10px; padding-left: 1.4em; }
.md a { text-decoration: underline; }
.md hr { border: 0; border-top: 1px solid var(--line); margin: 14px 0; }
.md blockquote { margin: 0 0 10px; padding: 2px 0 2px 12px; border-left: 4px solid var(--main); }
.md blockquote > :last-child { margin-bottom: 0; }
/* コードブロックは、字下げや桁がそろうよう折り返さず、枠の中だけを横に動かして読む（表と同じ） */
.md code { font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; font-size: 14px; }
.md :not(pre) > code { background: var(--press); border-radius: 4px; padding: 1px 4px; }
.md pre { margin: 0 0 10px; padding: 10px 12px; background: var(--press); border: 1px solid var(--line); border-radius: 10px; overflow-x: auto; white-space: pre; overflow-wrap: normal; }
.md table { display: block; overflow-x: auto; width: auto; max-width: 100%; margin: 0 0 10px; overflow-wrap: normal; }
.md th { white-space: nowrap; }
.md img { display: block; max-width: 100%; height: auto; margin: 0 0 10px; border-radius: 10px; }
pre.md-sample { margin: 8px 0 0; padding: 10px 12px; background: var(--press); color: var(--text); border-radius: 10px; font-size: 14px; white-space: pre-wrap; }
summary { list-style: none; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; padding: 8px 14px; border: 1px solid var(--main-line); border-radius: 12px; background: var(--surface); color: var(--main); font-weight: 600; }
summary::-webkit-details-marker { display: none; }
summary::after { content: ""; width: 8px; height: 8px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); margin: -4px 4px 0 0; transition: transform .15s; }
details[open] > summary::after { transform: rotate(-135deg); margin-top: 4px; }
details[open] > summary { margin-bottom: 8px; }
input.search { width: 100%; margin: 4px 0 8px; }
/* 連絡先名簿の家庭名。大きい文字で、カードの中でいちばん目立たせる */
h2.family-name { font-size: 24px; font-weight: 700; color: var(--text); margin: 0 0 6px; letter-spacing: .04em; background: none; padding: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
h2.family-name .chip { letter-spacing: 0; }
/* 連絡先名簿のメイン窓口の行。バッジを右端に寄せ、名前と離れても同じ行と分かるよう薄い背景を付ける（文字の位置はほかの行とそろえる） */
.roster-main { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--chip-gray); border-radius: 8px; padding: 2px 8px; margin: 2px -8px; }
.kv { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; margin: 8px 0; }
.kv dt { color: var(--sub); font-size: 13px; }
.kv dd { margin: 0; }
dl.kv.card { padding: 14px 16px; }
a.proxy-link { color: var(--main); }
input, select, textarea { font: inherit; font-size: 16px; padding: 10px 12px; border: 1px solid var(--input-line); border-radius: 10px; background: var(--surface); color: var(--text); max-width: 100%; }
input:focus-visible, select:focus-visible, textarea:focus-visible { border-color: var(--main); }
textarea { width: 100%; }
textarea.grow { resize: none; overflow: hidden; }
input:not([type]), input[type="text"], input[type="search"], input[type="url"] { width: 100%; }
label { display: block; margin: 10px 0 4px; font-weight: 600; font-size: 14px; }
.choices label { display: inline-flex; align-items: center; gap: 6px; margin: 4px 14px 4px 0; font-weight: normal; font-size: 16px; }
.choices input { width: 22px; height: 22px; accent-color: var(--main); }
/* 選べない選択肢と欄は薄くする（回答の画面で、子どもが全員「×」のときなど） */
.choices label:has(input:disabled), input:disabled { opacity: 0.4; }
/* 当番の「交換する」「代わってもらう」の切り替え。選んでいない方の欄は fieldset ごと押せなくして薄くする */
label.mode { display: flex; align-items: center; gap: 10px; min-height: 44px; margin: 12px 0 0; font-size: 16px; font-weight: 700; cursor: pointer; }
label.mode input { width: 22px; height: 22px; margin: 0; accent-color: var(--main); }
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
fieldset:disabled { opacity: 0.4; }
/* 当番を替える前の確かめの窓 */
dialog.confirm { width: min(340px, calc(100% - 32px)); border: 0; border-radius: 16px; padding: 20px; background: var(--surface); color: var(--text); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3); }
dialog.confirm::backdrop { background: rgba(0, 0, 0, 0.45); }
dialog.confirm .title { margin: 0 0 12px; font-size: 18px; font-weight: 700; }
dialog.confirm .line1, dialog.confirm .line2 { margin: 4px 0; font-size: 16px; }
dialog.confirm .row { justify-content: flex-end; margin-top: 20px; }
table { border-collapse: collapse; width: 100%; font-size: 14px; background: var(--surface); }
th, td { border-bottom: 1px solid var(--line); padding: 8px 6px; text-align: left; vertical-align: top; }
th { color: var(--sub); font-weight: 600; font-size: 13px; }
.table-wrap { overflow-x: auto; background: var(--surface); border-radius: var(--radius); box-shadow: var(--shadow); padding: 4px 8px; margin: 10px 0; }
/* 欠席の連絡の一覧。顔写真で行が高くなるので、種類とひとことも名前と同じく上下中央にそろえる。折り返すのはひとことだけ */
table.absences td { vertical-align: middle; }
table.absences td:not(:last-child) { white-space: nowrap; }
table.absences tr:last-child td { border-bottom: 0; }
/* 練習の画面で、子どもの一覧を男女に分けるときの小見出し */
.group { font-size: 13px; font-weight: 700; color: var(--sub); padding: 8px 0 2px; }
.card .group:not(:first-child) { margin-top: 8px; }
th.group { border-bottom: 0; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.row > form { margin: 0; }
.card.row { flex-wrap: nowrap; justify-content: space-between; }
.card.row > form { flex: none; }
.swap .row { flex-wrap: nowrap; }
.swap select { flex: 1; min-width: 0; }
.swap button { flex: none; }
.big { font-size: 20px; font-weight: 700; }
ul { padding-left: 20px; }
.person { display: flex; align-items: center; gap: 10px; padding: 4px 0; }
.icon { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex: none; background: var(--line); }
.icon.large { width: 72px; height: 72px; }
.icon.none { display: inline-flex; align-items: center; justify-content: center; color: var(--sub); font-weight: 700; }
.icon.large.none { font-size: 24px; }
.icon-upload { margin: 8px 0; }
.icon-upload input[type=file] { display: block; margin-top: 4px; font-size: 14px; border: 0; padding: 4px 0; }
.icon-upload .save { margin-top: 8px; }
/* お知らせの画像を選ぶボタン。ブラウザの「選択されていません」は載せたあとにも戻って紛らわしいので、入力欄は見えなくしてボタンだけ出す */
.pick-images { position: relative; }
.pick-images input[type=file] { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; overflow: hidden; }
.pick-images:has(input:focus-visible) { outline: 2px solid var(--main); outline-offset: 2px; }
/* お知らせの画像で選んだ写真（選び間違いにも気付けるよう全部並べ、送れたものに ✓、送れなかったものに × を付ける） */
.picked-images { list-style: none; padding: 0; margin: 4px 0 0; }
.picked-images li { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: 14px; }
.picked-images img, .picked-images .thumb-none { width: 48px; height: 48px; object-fit: cover; border-radius: 6px; flex: none; background: var(--line); }
.picked-images .name { flex: 1; min-width: 0; word-break: break-all; }
.picked-images .mark { flex: none; width: 24px; text-align: center; font-size: 20px; font-weight: 700; color: var(--sub); }
.picked-images .mark.ok { color: var(--main); }
.picked-images .mark.ng { color: var(--warn); }
/* 試合の画像の欄（登録と直す画面）。載せた画像を小さく並べ、右上の × で外す */
.game-image-list { list-style: none; padding: 0; margin: 4px 0 8px; display: flex; flex-wrap: wrap; gap: 12px; }
.game-image-list:empty { display: none; }
.game-image-list li { position: relative; }
.game-image-list img { display: block; width: 72px; height: 72px; object-fit: cover; border-radius: 6px; background: var(--line); }
.game-image-list .remove { position: absolute; top: -10px; right: -10px; width: 32px; height: 32px; min-height: 0; padding: 0; border-radius: 50%; border: 2px solid var(--surface); background: var(--text); color: var(--surface); font-size: 18px; line-height: 1; }
/* 試合の案内の画像。横に並べ、スワイプすると 1 枚ずつ止まる。本文の左右の余白の内側に置き、画面の端から戻るスワイプと重ならないようにする */
.game-images { margin: 10px 0; }
.game-images-track { display: flex; align-items: flex-start; gap: 10px; overflow-x: auto; scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scrollbar-width: none; }
.game-images-track::-webkit-scrollbar { display: none; }
.game-images-track a { flex: 0 0 100%; scroll-snap-align: start; }
.game-images-track img { display: block; width: 100%; height: auto; border-radius: 10px; background: var(--line); }
.game-images-count { text-align: center; margin: 4px 0 0; }
[hidden] { display: none !important; }
nav.tabs { position: fixed; left: 0; right: 0; bottom: 0; z-index: 10; background: var(--surface); border-top: 1px solid var(--line); padding-bottom: env(safe-area-inset-bottom); }
nav.tabs .inner { max-width: 720px; margin: 0 auto; display: flex; }
nav.tabs a { position: relative; flex: 1; height: var(--tab-h); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; color: var(--tab-off); font-size: 11px; text-decoration: none; }
nav.tabs a[aria-current="page"] { color: var(--main); font-weight: 700; }
nav.tabs svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
/* 未読の数のバッジ（下のタブの「お知らせ」）。タブの地の色で縁どりして、アイコンと重なっても読めるようにする */
nav.tabs .badge { position: absolute; top: 3px; left: calc(50% + 4px); min-width: 10px; height: 16px; padding: 0 3px; border-radius: 10px; border: 2px solid var(--surface); box-sizing: content-box; background: var(--warn); color: var(--surface); font-size: 11px; font-weight: 700; line-height: 16px; text-align: center; }
`;

/** 下のタブ。アイコンは線で描いた 24x24 の SVG */
const TABS = [
  { href: "/", label: "ホーム", icon: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" },
  { href: "/notices", label: "お知らせ", icon: "M6 10a6 6 0 0 1 12 0c0 5 2 7 2 7H4s2-2 2-7zM10 20.5a2.2 2.2 0 0 0 4 0" },
  { href: "/schedule", label: "予定", icon: "M4 5h16v15H4zM4 9h16M8 3v4M16 3v4" },
  { href: "/videos", label: "動画", icon: "M3 6h18v12H3zM10 9.5v5l4.5-2.5z" },
  { href: "/family", label: "家庭", icon: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.5 3.3-5.5 6.5-5.5s5.9 2 6.5 5.5M16 4.5a3 3 0 0 1 0 6M18 14.8c2 .6 3.2 2.3 3.5 5.2" },
];
/** ヘッダー右上の家庭名の前に出す人のアイコン */
const WHO_ICON = "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 21c.7-4 3.8-6.5 7.5-6.5s6.8 2.5 7.5 6.5";
const ADMIN_TAB ={ href: "/admin", label: "管理", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7.5 7.5 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 1.7-1l2.4 1 2-3.4z" };

/** 今いる画面のタブに印を付ける（/ はホームだけ、ほかは前方一致） */
const ACTIVE_TAB_SCRIPT = `(function(){var p=location.pathname;document.querySelectorAll("nav.tabs a").forEach(function(a){var h=a.getAttribute("href");if(h==="/"?p==="/":p===h||p.indexOf(h+"/")===0||(h==="/schedule"&&/^\\/(practices|games)\\//.test(p)))a.setAttribute("aria-current","page");});})();`;

/**
 * ログインした画面で Service Worker を登録し、通知を押したときに Service Worker が端末に控えたお知らせの画面に移る。
 * 控えを見るのは、画面を開いたとき、裏から前に出たとき、Service Worker から伝言を受け取ったとき。
 * 移るのは、このシステムの中の URL で、5 分以内に控えたものだけ。使った控えは消す
 */
export const SW_CLIENT_SCRIPT = `(function(){var sw=navigator.serviceWorker;if(!sw)return;function open(){if(typeof caches==="undefined")return;caches.open("minibasket-open").then(function(c){return c.match("/open").then(function(r){if(!r)return null;return c.delete("/open").then(function(){return r.json();});});}).then(function(p){if(p&&typeof p.url==="string"&&p.url.indexOf(location.origin+"/")===0&&Date.now()-p.at<300000)location.href=p.url;}).catch(function(){});}sw.addEventListener("message",function(e){if(e.data&&e.data.type==="open")open();});document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")open();});window.addEventListener("pageshow",open);sw.startMessages();sw.register("/sw.js").catch(function(){});open();})();`;

export function Layout(props: { title: string; user: SessionUser | null; children?: Child }) {
  const { user } = props;
  const tabs = user ? (canAdmin(user, "") ? [...TABS, ADMIN_TAB] : TABS) : [];
  const label = user && staffLabel(user);
  return (
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="robots" content="noindex" />
        <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#121614" media="(prefers-color-scheme: dark)" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.webmanifest" />
        {/* 書体 Zen Maru Gothic。読み込みが終わるまでは、下の CSS の 2 番目以降の書体で出す（display=swap） */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@400;700&display=swap" />
        <title>{`${props.title} | 〇〇ミニバス`}</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body class={user ? "has-tabs" : undefined}>
        <header>
          <div class="inner">
            <a class="team" href="/">
              <img class="logo" src="/logo.png" alt="〇〇ミニバス" width="104" height="44" />
            </a>
            {user && (
              <a class="who" href="/family">
                <svg class="who-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d={WHO_ICON} />
                </svg>
                <span class="who-name">{user.familyName} さん</span>
                {label && <span class="chip">{label}</span>}
              </a>
            )}
          </div>
        </header>
        <main>{props.children}</main>
        {user && (
          <nav class="tabs" aria-label="メニュー">
            <div class="inner">
              {tabs.map((t) => (
                <a href={t.href}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d={t.icon} />
                  </svg>
                  {t.label}
                </a>
              ))}
            </div>
            <script dangerouslySetInnerHTML={{ __html: ACTIVE_TAB_SCRIPT }} />
            <script dangerouslySetInnerHTML={{ __html: SW_CLIENT_SCRIPT }} />
          </nav>
        )}
      </body>
    </html>
  );
}

export function forbiddenPage(user: SessionUser | null) {
  return (
    <Layout title="使えません" user={user}>
      <h1>この画面は使えません</h1>
      <p>世話人だけが使える画面です。</p>
      <p>
        <a href="/" class="button secondary">
          ホームへ戻る
        </a>
      </p>
    </Layout>
  );
}

export function messagePage(user: SessionUser | null, title: string, message: string, back = "/") {
  return (
    <Layout title={title} user={user}>
      <h1>{title}</h1>
      <p>{message}</p>
      <p>
        <a href={back} class="button secondary">
          戻る
        </a>
      </p>
    </Layout>
  );
}
