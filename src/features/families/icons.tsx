import { type Context, Hono } from "hono";
import { currentUser } from "../../auth/session";
import type { AppEnv } from "../../env";
import { readForm } from "../../lib/form";
import { type Child, deleteChildIcon, getChild, getChildIcon, saveChildIcon } from "./repo";

/** 画面で 256px 四方に縮めた JPEG は 20〜30KB ほど。縮めずに送られた画像を断るための上限 */
export const MAX_ICON_BYTES = 100 * 1024;

/** JPEG の先頭は FF D8 FF で始まる */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** 子どもの丸い画像。画像がなければ名前の 1 文字目を出す */
export function ChildIcon(props: { child: Child; large?: boolean }) {
  const { child, large } = props;
  const cls = large ? "icon large" : "icon";
  if (!child.iconVersion) {
    return (
      <span class={`${cls} none`} aria-hidden="true">
        {child.nameKana.slice(0, 1)}
      </span>
    );
  }
  return (
    <img
      class={cls}
      src={`/children/${child.id}/icon?v=${encodeURIComponent(child.iconVersion)}`}
      alt=""
      loading="lazy"
    />
  );
}

/** 写真を選ぶと、ブラウザの中で中央を正方形に切り取り、256px 四方の JPEG に作り直してから送る */
const UPLOAD_SCRIPT = `
document.querySelectorAll("[data-icon-upload]").forEach(function (box) {
  var input = box.querySelector("input[type=file]");
  var preview = box.querySelector("img.preview");
  var save = box.querySelector("button.save");
  var msg = box.querySelector(".msg");
  var blob = null;
  function load(file) {
    return new Promise(function (ok, ng) {
      var img = new Image();
      img.onload = function () { ok(img); };
      img.onerror = ng;
      img.src = URL.createObjectURL(file);
    });
  }
  input.addEventListener("change", async function () {
    msg.textContent = "";
    save.hidden = true;
    preview.hidden = true;
    blob = null;
    var file = input.files[0];
    if (!file) return;
    try {
      var img = await load(file);
      var s = Math.min(img.naturalWidth, img.naturalHeight);
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 256, 256);
      blob = await new Promise(function (r) { canvas.toBlob(r, "image/jpeg", 0.85); });
      if (!blob) throw new Error("toBlob");
      preview.src = URL.createObjectURL(blob);
      preview.hidden = false;
      save.hidden = false;
    } catch (e) {
      msg.textContent = "この写真は読み込めませんでした。別の写真を選んでください。";
    }
  });
  save.addEventListener("click", async function () {
    save.disabled = true;
    msg.textContent = "登録しています…";
    var body = new FormData();
    body.append("icon", blob, "icon.jpg");
    try {
      var res = await fetch(box.getAttribute("data-icon-upload"), { method: "POST", body: body });
      if (res.ok) { location.reload(); return; }
      msg.textContent = await res.text();
    } catch (e) {
      msg.textContent = "通信できませんでした。電波のよいところでもう一度押してください。";
    }
    save.disabled = false;
  });
});`;

/** 家庭の画面の、子どもごとの画像の登録欄 */
export function IconUploader(props: { child: Child }) {
  const { child } = props;
  return (
    <div class="icon-upload" data-icon-upload={`/family/children/${child.id}/icon`}>
      <label>
        画像
        <input type="file" accept="image/*" />
      </label>
      <p class="muted">お当番さんが顔・名前を覚えやすくする目的で、なるべく顔のアップショットの設定をお願いいたします。</p>
      <img class="icon large preview" alt="登録する画像の見本" hidden />
      <p class="msg muted" aria-live="polite" />
      <button type="button" class="save" hidden>
        この画像で登録する
      </button>
    </div>
  );
}

export function IconUploadScript() {
  return <script dangerouslySetInnerHTML={{ __html: UPLOAD_SCRIPT }} />;
}

/** ログインした人向け: 画像の表示と、自分の家庭の子の画像の登録・削除 */
export const iconRoutes = new Hono<AppEnv>();

iconRoutes.get("/children/:id/icon", async (c) => {
  const data = await getChildIcon(c.env.DB, Number(c.req.param("id")));
  if (!data) return c.notFound();
  return c.body(data, 200, {
    "content-type": "image/jpeg",
    // ログインした人だけの画像なので、途中の共有の場所には残さない。URL に更新日時が付くので、長めに持ってよい
    "cache-control": "private, max-age=86400",
  });
});

async function ownChild(c: Context<AppEnv>) {
  const child = await getChild(c.env.DB, Number(c.req.param("id")));
  if (!child || child.familyId !== currentUser(c).familyId) return null;
  return child;
}

iconRoutes.post("/family/children/:id/icon", async (c) => {
  const child = await ownChild(c);
  if (!child) return c.text("自分の家庭の子どもだけ登録できます。", 403);
  const file = (await readForm(c)).icon;
  if (!(file instanceof File) || file.type !== "image/jpeg") return c.text("画像を選び直してください。", 400);
  if (file.size > MAX_ICON_BYTES) return c.text("画像が大きすぎます。画面を開き直して、もう一度選んでください。", 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isJpeg(bytes)) return c.text("画像を選び直してください。", 400);
  await saveChildIcon(c.env.DB, child.id, bytes, c.var.deps.now());
  return c.text("ok");
});

iconRoutes.post("/family/children/:id/icon/delete", async (c) => {
  const child = await ownChild(c);
  if (!child) return c.text("自分の家庭の子どもだけ変更できます。", 403);
  await deleteChildIcon(c.env.DB, child.id);
  return c.redirect("/family");
});

/** 世話人向け: 不適切な画像を消す（登録はできない） */
export const iconAdminRoutes = new Hono<AppEnv>();

iconAdminRoutes.post("/children/:id/icon/delete", async (c) => {
  const child = await getChild(c.env.DB, Number(c.req.param("id")));
  if (!child) return c.notFound();
  await deleteChildIcon(c.env.DB, child.id);
  return c.redirect(`/admin/families/${child.familyId}`);
});
