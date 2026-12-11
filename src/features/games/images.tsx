import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { readForm } from "../../lib/form";
import { isJpeg } from "../families/icons";
import { MAX_NOTICE_IMAGE_BYTES } from "../notices/images";

/** トーナメント表やタイムテーブルなど。お知らせの画像と同じ枚数まで */
export const MAX_IMAGES_PER_GAME = 5;

async function saveGameImage(db: D1Database, data: Uint8Array, now: Date): Promise<number> {
  const r = await db
    .prepare("INSERT INTO game_images (data, created_at) VALUES (?, ?) RETURNING id")
    .bind(data, now.toISOString())
    .first<{ id: number }>();
  return r!.id;
}

/** 試合に付いた画像の番号（送った順） */
export async function listGameImageIds(db: D1Database, gameId: number): Promise<number[]> {
  const r = await db.prepare("SELECT id FROM game_images WHERE game_id = ? ORDER BY id").bind(gameId).all<{ id: number }>();
  return r.results.map((x) => x.id);
}

/**
 * 試合を保存したあとに呼ぶ。送られた画像のうち、まだどこにも付いていないものをこの試合に付け、
 * この試合の画像のうち外されたものを消す（ほかの試合の画像は取り上げない）
 */
export async function attachGameImages(db: D1Database, gameId: number, ids: number[]): Promise<void> {
  const list = ids.length > 0 ? ids.join(", ") : "NULL";
  await db.batch([
    db.prepare(`UPDATE game_images SET game_id = ? WHERE game_id IS NULL AND id IN (${list})`).bind(gameId),
    db.prepare(`DELETE FROM game_images WHERE game_id = ? AND id NOT IN (${list})`).bind(gameId),
  ]);
}

/** 選んだ写真と、もう載せた画像の合計が上限を超えるときの案内。超えないときは null。画面のスクリプトにも埋め込むので、外の名前を使わない */
export function gameImageLimitMessage(already: number, selected: number, max: number): string | null {
  if (already + selected <= max) return null;
  const head = `${selected} 枚選びましたが、画像は 1 つの試合に ${max} 枚までです。どの画像も載せていません。`;
  if (already === 0) return `${head}${max} 枚以内で選び直してください。`;
  const now = `もう ${already} 枚あるので、`;
  return already >= max ? `${head}${now}× で外してから選んでください。` : `${head}${now}あと ${max - already} 枚以内で選び直してください。`;
}

/** 選んだ写真を送り終えたときの案内（total 枚のうち failed 枚が送れなかった）。画面のスクリプトにも埋め込む */
export function gameImageResultMessage(total: number, failed: number): string {
  const retry = "電波のよいところでもう一度選ぶか、別の画像を選んでください。";
  if (failed === 0) return `画像を ${total} 枚載せました。保存すると、試合の案内に出ます。`;
  if (failed < total) return `${total} 枚のうち ${failed} 枚は載せられませんでした。${retry}`;
  return total === 1 ? `この画像は載せられませんでした。${retry}` : `選んだ ${total} 枚とも載せられませんでした。${retry}`;
}

/**
 * 写真を選ぶと（何枚でも）、1 枚ずつブラウザの中で長い辺 1280px の JPEG に作り直して送り、
 * 送れたものを小さな画像で並べる（保存するときに image_ids として一緒に送る）。× を押すと外す
 */
const UPLOAD_SCRIPT = `
var MAX_IMAGES = ${MAX_IMAGES_PER_GAME};
var gameImageLimitMessage = ${gameImageLimitMessage.toString()};
var gameImageResultMessage = ${gameImageResultMessage.toString()};
document.querySelectorAll("[data-game-image-upload]").forEach(function (box) {
  var input = box.querySelector("input[type=file]");
  var msg = box.querySelector(".msg");
  var list = box.querySelector(".game-image-list");
  function load(file) {
    return new Promise(function (ok, ng) {
      var img = new Image();
      img.onload = function () { ok(img); };
      img.onerror = ng;
      img.src = URL.createObjectURL(file);
    });
  }
  async function upload(file) {
    var img = await load(file);
    var scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    var blob = await new Promise(function (r) { canvas.toBlob(r, "image/jpeg", 0.85); });
    if (!blob) throw new Error("toBlob");
    var form = new FormData();
    form.append("image", blob, "image.jpg");
    var res = await fetch(box.getAttribute("data-game-image-upload"), { method: "POST", body: form });
    var text = await res.text();
    if (!res.ok) throw new Error(text);
    return text;
  }
  /** 画面で作るものも、サーバーで作るもの（GameImageItem）と同じ形にする */
  function add(id) {
    var li = document.createElement("li");
    var img = document.createElement("img");
    img.src = "/games/images/" + id;
    img.alt = "";
    var hidden = document.createElement("input");
    hidden.type = "hidden";
    hidden.name = "image_ids";
    hidden.value = id;
    var remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.setAttribute("aria-label", "この画像を外す");
    remove.textContent = "×";
    li.appendChild(img);
    li.appendChild(hidden);
    li.appendChild(remove);
    list.appendChild(li);
  }
  /** エラーの文は赤い太字にして、気付きやすくする */
  function showMessage(text, isError) {
    msg.textContent = text;
    msg.className = isError ? "msg error" : "msg muted";
  }
  list.addEventListener("click", function (e) {
    var button = e.target.closest("button.remove");
    if (!button) return;
    button.closest("li").remove();
    showMessage("", false);
  });
  input.addEventListener("change", async function () {
    var files = Array.prototype.slice.call(input.files);
    input.value = "";
    if (files.length === 0) return;
    var tooMany = gameImageLimitMessage(list.children.length, files.length, MAX_IMAGES);
    if (tooMany) {
      showMessage(tooMany, true);
      return;
    }
    var failed = 0;
    for (var i = 0; i < files.length; i++) {
      showMessage(files.length > 1 ? "載せています…（" + (i + 1) + " / " + files.length + " 枚目）" : "載せています…", false);
      try {
        add(await upload(files[i]));
      } catch (e) {
        failed++;
      }
    }
    showMessage(gameImageResultMessage(files.length, failed), failed > 0);
  });
});`;

function GameImageItem(props: { id: number }) {
  return (
    <li>
      <img src={`/games/images/${props.id}`} alt="" />
      <input type="hidden" name="image_ids" value={String(props.id)} />
      <button type="button" class="remove" aria-label="この画像を外す">
        ×
      </button>
    </li>
  );
}

/** 試合の登録と直す画面の「画像」の欄 */
export function GameImageField(props: { ids: number[] }) {
  return (
    <>
      <label>画像（トーナメント表、タイムテーブルなど）</label>
      <div class="game-image-upload" data-game-image-upload="/admin/games/images">
        <ul class="game-image-list">
          {props.ids.map((id) => (
            <GameImageItem id={id} />
          ))}
        </ul>
        <label class="button secondary pick-images">
          画像を選ぶ
          <input type="file" accept="image/*" multiple />
        </label>
        <p class="muted">
          1 つの試合に {MAX_IMAGES_PER_GAME} 枚まで載せられます（一度に何枚も選べます）。試合の案内で、横にスワイプして見られます。子どもが写った写真は載せないでください。
        </p>
        <p class="msg muted" aria-live="polite" />
      </div>
      <script dangerouslySetInnerHTML={{ __html: UPLOAD_SCRIPT }} />
    </>
  );
}

/** 横にスワイプすると、何枚目かの数字を変える */
const COUNT_SCRIPT = `document.querySelectorAll(".game-images").forEach(function(box){var track=box.querySelector(".game-images-track");var count=box.querySelector(".game-images-count");var n=track.children.length;track.addEventListener("scroll",function(){var i=Math.round(track.scrollLeft/track.clientWidth);count.textContent=Math.min(n,i+1)+" / "+n;},{passive:true});});`;

/** 試合の案内の画面の画像。横に並べ、押すとその画像だけを開いて指で拡大できる */
export function GameImages(props: { ids: number[] }) {
  const n = props.ids.length;
  if (n === 0) return null;
  return (
    <div class="game-images">
      <div class="game-images-track">
        {props.ids.map((id, i) => (
          <a href={`/games/images/${id}`} target="_blank" rel="noopener">
            <img src={`/games/images/${id}`} alt={`試合の画像 ${i + 1} / ${n}`} loading="lazy" />
          </a>
        ))}
      </div>
      {n > 1 && (
        <>
          <p class="muted game-images-count" aria-hidden="true">{`1 / ${n}`}</p>
          <script dangerouslySetInnerHTML={{ __html: COUNT_SCRIPT }} />
        </>
      )}
    </div>
  );
}

/** ログインした人向け: 画像を見る */
export const gameImageRoutes = new Hono<AppEnv>();

gameImageRoutes.get("/games/images/:id", async (c) => {
  const r = await c.env.DB.prepare("SELECT data FROM game_images WHERE id = ?")
    .bind(Number(c.req.param("id")))
    .first<{ data: ArrayBuffer | number[] }>();
  if (!r) return c.notFound();
  return c.body(new Uint8Array(r.data), 200, {
    "content-type": "image/jpeg",
    // ログインした人だけの画像なので、途中の共有の場所には残さない。同じ番号の画像は中身が変わらないので、長めに持ってよい
    "cache-control": "private, max-age=86400",
  });
});

/** 試合の管理ができる人向け（/admin の下）: 画像を送る */
export const gameImageAdminRoutes = new Hono<AppEnv>();

gameImageAdminRoutes.post("/games/images", async (c) => {
  const file = (await readForm(c)).image;
  if (!(file instanceof File) || file.type !== "image/jpeg") return c.text("画像を選び直してください。", 400);
  if (file.size > MAX_NOTICE_IMAGE_BYTES) return c.text("画像が大きすぎます。画面を開き直して、もう一度選んでください。", 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isJpeg(bytes)) return c.text("画像を選び直してください。", 400);
  return c.text(String(await saveGameImage(c.env.DB, bytes, c.var.deps.now())));
});
