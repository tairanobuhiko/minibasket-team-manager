import { Hono } from "hono";
import { canManageNotice } from "../../auth/access";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { readForm } from "../../lib/form";
import { isJpeg } from "../families/icons";

/** 長い辺 1280px の JPEG は 200〜500KB ほど。D1 の 1 つのデータの上限（2MB）より小さく抑える */
export const MAX_NOTICE_IMAGE_BYTES = 1536 * 1024;
export const MAX_IMAGES_PER_NOTICE = 5;

/** 本文に入れる画像の書き方 ![](/notices/images/番号) の番号（重ねて書いても 1 つと数える） */
export function imageIdsIn(body: string): number[] {
  return [...new Set([...body.matchAll(/\/notices\/images\/(\d+)\b/g)].map((m) => Number(m[1])))];
}

export async function saveNoticeImage(db: D1Database, data: Uint8Array, now: Date): Promise<number> {
  const r = await db
    .prepare("INSERT INTO notice_images (data, created_at) VALUES (?, ?) RETURNING id")
    .bind(data, now.toISOString())
    .first<{ id: number }>();
  return r!.id;
}

/** 画像と、付いているお知らせがまだ保護者に出ていない（下書きか予約中）か、そのお知らせを投稿した家庭 */
async function getNoticeImage(
  db: D1Database,
  id: number,
  now: Date,
): Promise<{ data: Uint8Array<ArrayBuffer>; hidden: boolean; createdByFamilyId: number | null } | null> {
  const r = await db
    .prepare(
      "SELECT i.data, (n.draft = 1 OR COALESCE(n.published_at, n.created_at) > ?) AS hidden, n.created_by_family_id FROM notice_images i LEFT JOIN notices n ON n.id = i.notice_id WHERE i.id = ?",
    )
    .bind(now.toISOString(), id)
    .first<{ data: ArrayBuffer | number[]; hidden: number | null; created_by_family_id: number | null }>();
  return r ? { data: new Uint8Array(r.data), hidden: r.hidden === 1, createdByFamilyId: r.created_by_family_id } : null;
}

/**
 * お知らせを保存したあとに呼ぶ。本文に入っている画像のうち、まだどこにも付いていないものをこのお知らせに付け、
 * このお知らせの画像のうち本文から消えたものを消す（ほかのお知らせの画像は取り上げない）
 */
export async function attachImages(db: D1Database, noticeId: number, body: string): Promise<void> {
  const ids = imageIdsIn(body);
  const list = ids.length > 0 ? ids.join(", ") : "NULL";
  await db.batch([
    db.prepare(`UPDATE notice_images SET notice_id = ? WHERE notice_id IS NULL AND id IN (${list})`).bind(noticeId),
    db.prepare(`DELETE FROM notice_images WHERE notice_id = ? AND id NOT IN (${list})`).bind(noticeId),
  ]);
}

/** 選んだ写真と、本文にもう入っている画像の合計が上限を超えるときの案内。超えないときは null。画面のスクリプトにも埋め込むので、外の名前を使わない */
export function tooManyImagesMessage(already: number, selected: number, max: number): string | null {
  if (already + selected <= max) return null;
  const head = `${selected} 枚選びましたが、画像は 1 つのお知らせに ${max} 枚までです。どの画像も載せていません。`;
  if (already === 0) return `${head}${max} 枚以内で選び直してください。`;
  const inBody = `本文にもう ${already} 枚あるので、`;
  return already >= max ? `${head}${inBody}本文の画像を消してから選んでください。` : `${head}${inBody}あと ${max - already} 枚以内で選び直してください。`;
}

/** 選んだ写真を送り終えたときの案内（total 枚のうち failed 枚が送れなかった）。画面のスクリプトにも埋め込む */
export function uploadResultMessage(total: number, failed: number): string {
  const retry = "電波のよいところでもう一度選ぶか、別の画像を選んでください。";
  if (failed === 0) return `本文に画像を ${total} 枚入れました。投稿（保存）すると載ります。`;
  if (failed < total) return `${total} 枚のうち ${failed} 枚は載せられませんでした（ほかの ${total - failed} 枚は本文に入れました）。× の付いた画像を、${retry}`;
  return total === 1 ? `この画像は載せられませんでした。${retry}` : `選んだ ${total} 枚とも載せられませんでした。${retry}`;
}

/**
 * 写真を選ぶと（何枚でも）、1 枚ずつブラウザの中で長い辺 1280px の JPEG に作り直して送り、
 * 返ってきた書き方を選んだ順に本文のカーソルの位置に入れる。
 * 選んだ写真は全部、小さな画像とファイル名で並べ、送れたものに ✓、送れなかったものに × を付ける（選び間違いにも気付けるように）
 */
const UPLOAD_SCRIPT = `
var MAX_IMAGES = ${MAX_IMAGES_PER_NOTICE};
var imageIdsIn = ${imageIdsIn.toString()};
var tooManyImagesMessage = ${tooManyImagesMessage.toString()};
var uploadResultMessage = ${uploadResultMessage.toString()};
document.querySelectorAll("[data-notice-image-upload]").forEach(function (box) {
  var input = box.querySelector("input[type=file]");
  var msg = box.querySelector(".msg");
  var picked = box.querySelector(".picked-images");
  var body = box.closest("form").querySelector("textarea[name=body]");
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
    var res = await fetch(box.getAttribute("data-notice-image-upload"), { method: "POST", body: form });
    var text = await res.text();
    if (!res.ok) throw new Error(text);
    return text;
  }
  /** 選んだ写真を並べ、それぞれの印（はじめは送る前の「…」）を返す */
  function showPicked(files) {
    picked.textContent = "";
    picked.hidden = files.length === 0;
    return files.map(function (file) {
      var li = document.createElement("li");
      var thumb = document.createElement("img");
      thumb.alt = "";
      // 読めない画像は、壊れた画像の印の代わりに灰色の四角にする
      thumb.onerror = function () {
        var none = document.createElement("span");
        none.className = "thumb-none";
        thumb.replaceWith(none);
      };
      thumb.src = URL.createObjectURL(file);
      var name = document.createElement("span");
      name.className = "name";
      name.textContent = file.name;
      var mark = document.createElement("span");
      mark.className = "mark";
      mark.textContent = "…";
      mark.setAttribute("aria-label", "載せる前");
      li.appendChild(thumb);
      li.appendChild(name);
      li.appendChild(mark);
      picked.appendChild(li);
      return mark;
    });
  }
  function failMark(mark) {
    mark.className = "mark ng";
    mark.textContent = "×";
    mark.setAttribute("aria-label", "載せられませんでした");
  }
  /** エラーの文は赤い太字にして、気付きやすくする */
  function showMessage(text, isError) {
    msg.textContent = text;
    msg.className = isError ? "msg error" : "msg muted";
  }
  input.addEventListener("change", async function () {
    var files = Array.prototype.slice.call(input.files);
    input.value = "";
    if (files.length === 0) return;
    showPicked([]);
    var tooMany = tooManyImagesMessage(imageIdsIn(body.value).length, files.length, MAX_IMAGES);
    if (tooMany) {
      showPicked(files).forEach(failMark);
      showMessage(tooMany, true);
      return;
    }
    var marks = showPicked(files);
    var texts = [];
    var failed = 0;
    for (var i = 0; i < files.length; i++) {
      showMessage(files.length > 1 ? "載せています…（" + (i + 1) + " / " + files.length + " 枚目）" : "載せています…", false);
      try {
        texts.push(await upload(files[i]));
        marks[i].className = "mark ok";
        marks[i].textContent = "✓";
        marks[i].setAttribute("aria-label", "本文に入れました");
      } catch (e) {
        failed++;
        failMark(marks[i]);
      }
    }
    if (texts.length > 0) {
      var at = body.selectionStart != null ? body.selectionStart : body.value.length;
      var insert = (at > 0 && body.value[at - 1] !== "\\n" ? "\\n" : "") + texts.join("\\n") + "\\n";
      body.value = body.value.slice(0, at) + insert + body.value.slice(at);
      body.focus();
      body.selectionStart = body.selectionEnd = at + insert.length;
    }
    showMessage(uploadResultMessage(files.length, failed), failed > 0);
  });
});`;

/** お知らせの入力画面の「画像を載せる」の欄 */
export function NoticeImageUploader() {
  return (
    <>
      <div class="notice-image-upload" data-notice-image-upload="/notices/images">
        <label class="button secondary pick-images">
          画像を載せる
          <input type="file" accept="image/*" multiple />
        </label>
        <p class="muted">
          地図や案内などの画像を、1 つのお知らせに {MAX_IMAGES_PER_NOTICE} 枚まで載せられます（一度に何枚も選べます）。子どもが写った写真は載せないでください。
        </p>
        <p class="msg muted" aria-live="polite" />
        <ul class="picked-images" hidden></ul>
      </div>
      <script dangerouslySetInnerHTML={{ __html: UPLOAD_SCRIPT }} />
    </>
  );
}

/** ログインした人向け: 画像を見る、送る */
export const noticeImageRoutes = new Hono<AppEnv>();

noticeImageRoutes.get("/notices/images/:id", async (c) => {
  const img = await getNoticeImage(c.env.DB, Number(c.req.param("id")), c.var.deps.now());
  // 下書きと予約中のお知らせの画像は、そのお知らせを直せる人（投稿した家庭の人と世話人）だけが開ける
  if (!img || (img.hidden && !canManageNotice(currentUser(c), img))) return c.notFound();
  return c.body(img.data, 200, {
    "content-type": "image/jpeg",
    // ログインした人だけの画像なので、途中の共有の場所には残さない。同じ番号の画像は中身が変わらないので、長めに持ってよい
    "cache-control": "private, max-age=86400",
  });
});

noticeImageRoutes.post("/notices/images", async (c) => {
  const file = (await readForm(c)).image;
  if (!(file instanceof File) || file.type !== "image/jpeg") return c.text("画像を選び直してください。", 400);
  if (file.size > MAX_NOTICE_IMAGE_BYTES) return c.text("画像が大きすぎます。画面を開き直して、もう一度選んでください。", 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isJpeg(bytes)) return c.text("画像を選び直してください。", 400);
  const id = await saveNoticeImage(c.env.DB, bytes, c.var.deps.now());
  return c.text(`![](/notices/images/${id})`);
});
