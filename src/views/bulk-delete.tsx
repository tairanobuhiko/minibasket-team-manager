import type { Child } from "hono/jsx";

/** 一覧のカードの左に置く、まとめて削除するための選ぶ欄 */
export function PickBox(props: { id: number; label: string }) {
  return (
    <label class="pick">
      <input type="checkbox" name="ids" value={String(props.id)} aria-label={props.label} />
    </label>
  );
}

/**
 * 一覧の上に置く「すべて選ぶ」の欄。名前を持たないので、削除の送信には入らない。
 * 動かすには、フォームの後ろに PICK_ALL_SCRIPT を置く
 */
export function PickAll(props: { label: string }) {
  return (
    <label class="pick-all">
      <input type="checkbox" id="pick-all" />
      {props.label}
    </label>
  );
}

/**
 * 「すべて選ぶ」を押すと、同じフォームの選ぶ欄（name="ids"）をすべて選ぶか、すべて外す。
 * 選ぶ欄を 1 つずつ押したときは、全部なら「すべて選ぶ」にチェックを付け、一部なら「一部を選んでいる」の印（indeterminate）にする。
 * 開いたときにも一度合わせる（戻るで戻って、選んだ状態が残っているときのため）
 */
export const PICK_ALL_SCRIPT = `(function(){var all=document.getElementById("pick-all");if(!all)return;var boxes=Array.prototype.slice.call(all.form.querySelectorAll('input[name="ids"]'));function sync(){var n=boxes.filter(function(b){return b.checked;}).length;all.checked=n>0&&n===boxes.length;all.indeterminate=n>0&&n<boxes.length;}all.addEventListener("change",function(){var on=all.checked;boxes.forEach(function(b){b.checked=on;});all.indeterminate=false;});boxes.forEach(function(b){b.addEventListener("change",sync);});sync();})();`;

/** 一覧の下に置く「選んだ予定を削除する」ボタン（押すと確認の画面に進む）。フォームの送り先に #bulk-error を付けると、エラーのときにこの位置まで下がる */
export function BulkDeleteButton(props: { error?: string }) {
  return (
    <>
      {props.error && (
        <p class="error" id="bulk-error">
          {props.error}
        </p>
      )}
      <p>
        <button type="submit" class="danger-outline">
          選んだ予定を削除する
        </button>
      </p>
    </>
  );
}

/** 確認の画面のカードに添える、その予定と一緒に消える記録の件数の印（0 件の記録は出さない） */
export function LinkChips(props: { counts: [label: string, n: number][] }) {
  const shown = props.counts.filter(([, n]) => n > 0);
  if (shown.length === 0) return null;
  return (
    <div class="meta">
      <span class="chips">
        {shown.map(([label, n]) => (
          <span class="chip alert">{`${label} ${n} 件`}</span>
        ))}
      </span>
    </div>
  );
}

/** まとめて削除する前の確認の画面の中身 */
export function BulkDeleteConfirm(props: {
  heading: string;
  /** 一緒に消える記録（例: 「欠席の連絡 1 件」） */
  links: string[];
  action: string;
  backHref: string;
  ids: number[];
  hidden?: Record<string, string>;
  children?: Child;
}) {
  return (
    <>
      <p>
        <a href={props.backHref} class="button back">
          一覧に戻る
        </a>
      </p>
      <h1>{props.heading}</h1>
      <div class="warn">
        <p>削除すると元に戻せません。次の記録も一緒に消えます。</p>
        <ul>
          {props.links.map((l) => (
            <li>{l}</li>
          ))}
        </ul>
      </div>
      {props.children}
      <form method="post" action={props.action}>
        {props.ids.map((id) => (
          <input type="hidden" name="ids" value={String(id)} />
        ))}
        {Object.entries(props.hidden ?? {}).map(([k, v]) => (
          <input type="hidden" name={k} value={v} />
        ))}
        <div class="actions">
          <button type="submit" class="danger">
            削除する
          </button>
          <a href={props.backHref} class="button secondary">
            戻る
          </a>
        </div>
      </form>
    </>
  );
}
