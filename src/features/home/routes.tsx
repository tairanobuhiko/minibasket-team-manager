import { Hono } from "hono";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { addDays, formatJpDateTime, jstParts } from "../../lib/time";
import { Layout } from "../../views/layout";
import { listFamilies } from "../families/repo";
import { gamesNeedingAnswer } from "../games/needs";
import { KindChip, kindClass } from "../games/routes";
import { listGamesBetween } from "../games/repo";
import { listPracticesBetween } from "../practices/repo";
import { ScheduleCard, mergeSchedule, myAbsencesByPractice } from "../practices/routes";

export const homeRoutes = new Hono<AppEnv>();

/**
 * ホーム画面に追加する案内を出すかどうかを、端末で決める。
 * ホーム画面から開いたとき、「閉じる」を押した端末、パソコンでは出さない。
 * LINE の中のブラウザでは追加できないので、外のブラウザで開き直す案内を出す（URL に openExternalBrowser=1 を付けると LINE が外のブラウザで開く）。
 * Android の Chrome は、条件がそろうと beforeinstallprompt が届くので、追加のボタンを出す
 */
const INSTALL_GUIDE_SCRIPT = `(function(){
  var box = document.getElementById("install-guide");
  if (!box) return;
  var standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  var closed = false;
  try { closed = localStorage.getItem("install-guide-closed") === "1"; } catch (e) {}
  if (standalone || closed) return;
  var ua = navigator.userAgent;
  var os = /\\bLine\\//.test(ua) ? "line" : /iPhone|iPad|iPod/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : null;
  if (!os) return;
  box.querySelector('[data-os="' + os + '"]').hidden = false;
  box.hidden = false;
  if (os === "line") {
    var url = new URL(location.href);
    url.searchParams.set("openExternalBrowser", "1");
    document.getElementById("open-external").href = url.toString();
  }
  var deferred = null;
  var button = document.getElementById("install-button");
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferred = e; button.hidden = false; });
  button.addEventListener("click", function () { if (deferred) { deferred.prompt(); deferred = null; button.hidden = true; } });
  document.getElementById("install-close").addEventListener("click", function () {
    try { localStorage.setItem("install-guide-closed", "1"); } catch (e) {}
    box.hidden = true;
  });
})();`;

/** ホーム画面に追加する案内（はじめは隠し、上のスクリプトで端末に合わせた手順だけを出す） */
function InstallGuide() {
  return (
    <>
      <div class="card install-guide" id="install-guide" hidden>
        <strong>ホーム画面に追加すると、次から 1 回で開けます</strong>
        <div data-os="ios" hidden>
          <ol>
            <li>画面の下（または上）の共有のボタン（四角から矢印が出ている印）を押します。</li>
            <li>「ホーム画面に追加」を押します。</li>
            <li>右上の「追加」を押します。</li>
          </ol>
        </div>
        <div data-os="android" hidden>
          <ol>
            <li>右上のメニュー（縦に並んだ 3 つの点）を押します。</li>
            <li>「ホーム画面に追加」か「アプリをインストール」を押します。</li>
          </ol>
          <button type="button" id="install-button" hidden>ホーム画面に追加する</button>
        </div>
        <div data-os="line" hidden>
          <p>LINE の中で開いているときは、ホーム画面に追加できません。下のボタンで Safari や Chrome で開き直してから、追加してください。</p>
          <a id="open-external" class="button secondary" href="/?openExternalBrowser=1">Safari や Chrome で開く</a>
        </div>
        <div class="actions">
          <button type="button" id="install-close" class="secondary small">閉じる</button>
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: INSTALL_GUIDE_SCRIPT }} />
    </>
  );
}

homeRoutes.get("/", async (c) => {
  const user = currentUser(c);
  const now = c.var.deps.now();
  const today = jstParts(now).date;
  const [weekPractices, weekGames, monthPractices, needAnswer, families] = await Promise.all([
    listPracticesBetween(c.env.DB, today, addDays(today, 6)),
    listGamesBetween(c.env.DB, today, addDays(today, 6)),
    listPracticesBetween(c.env.DB, today, addDays(today, 30)),
    gamesNeedingAnswer(c.env.DB, user.familyId, now),
    listFamilies(c.env.DB),
  ]);
  const myDuties = monthPractices.filter((p) => p.duty1FamilyId === user.familyId || p.duty2FamilyId === user.familyId);
  // 今週の練習は 30 日以内の練習に含まれるので、まとめて 1 回で読む
  const myAbsences = await myAbsencesByPractice(c.env.DB, monthPractices, user.familyId);

  return c.html(
    <Layout title="ホーム" user={user}>
      <InstallGuide />
      {needAnswer.length > 0 && (
        <>
          <h2>回答してください</h2>
          {needAnswer.map((g) => (
            <a href={`/games/${g.id}`} class="card-link">
              {/* 試合は青、お手伝いはオレンジの帯とチップで、予定タブとそろえる */}
              <div class={`card warn ${kindClass(g)}`}>
                <strong>{g.title}</strong>（締め切り {formatJpDateTime(g.deadline)}）<KindChip g={g} />
              </div>
            </a>
          ))}
        </>
      )}

      <h2>自分の家庭の当番（30 日以内）</h2>
      {myDuties.length === 0 && <p class="muted">当番はありません。</p>}
      {myDuties.map((p) => (
        <ScheduleCard item={{ kind: "practice", practice: p }} families={families} myAbsences={myAbsences} />
      ))}

      <h2>今週の予定</h2>
      {weekPractices.length + weekGames.length === 0 && <p class="muted">今週の予定はありません。</p>}
      {mergeSchedule(weekPractices, weekGames).map((item) => (
        <ScheduleCard item={item} families={families} myAbsences={myAbsences} />
      ))}
      <div class="actions">
        <a href="/schedule" class="button secondary next">
          月ごとの予定を見る
        </a>
      </div>
    </Layout>,
  );
});
