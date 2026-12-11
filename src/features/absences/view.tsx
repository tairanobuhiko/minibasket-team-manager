import { ABSENCE_LABEL, type AbsenceKind, GENDER_LABEL, type Gender } from "../../types";
import { ChildIcon } from "../families/icons";
import { type Child, listChildren } from "../families/repo";
import { listPracticesBetween, type Practice } from "../practices/repo";
import { type AbsenceRow, effectiveAbsences, isEligibleForPractice, isPastContactLimit } from "./logic";
import { listAbsenceRecords } from "./repo";

const KINDS: AbsenceKind[] = ["absent", "late", "early"];
/** 一覧を男女に分けるときの順（家庭タブの学年ごとの人数の表と同じ） */
const GENDERS: Gender[] = ["boy", "girl"];

/** 欠席を選んでいるときだけ、同じ日の練習も欠席になるという案内を出す */
const SAMEDAY_SCRIPT = `document.querySelectorAll("form[data-sameday]").forEach(function (form) {
  var note = form.querySelector(".sameday-note");
  form.addEventListener("change", function () {
    var picked = form.querySelector('input[name="kind"]:checked');
    note.hidden = !picked || picked.value !== "absent";
  });
});`;

/** 練習の枠の詳細に出す「欠席・遅刻・早退」の欄 */
export async function AbsenceSection(props: { db: D1Database; practice: Practice; familyId: number; now: Date }) {
  const { db, practice, familyId, now } = props;
  const [children, records, sameDay] = await Promise.all([
    listChildren(db),
    listAbsenceRecords(db, practice.id),
    listPracticesBetween(db, practice.date, practice.date),
  ]);
  // 同じ日のほかの練習のうち、その子が対象のもの（欠席はここにも連動する）
  const othersFor = (ch: Child) => sameDay.filter((q) => q.id !== practice.id && isEligibleForPractice(ch, q));
  const timesOf = (ps: Practice[]) => ps.map((q) => `${q.startTime}〜${q.endTime}`).join("と");
  const rows = effectiveAbsences(practice, children, records);
  const count = (k: AbsenceKind) => rows.filter((r) => r.kind === k).length;
  const mine = children.filter((ch) => ch.familyId === familyId && isEligibleForPractice(ch, practice));
  const rowOf = (childId: number): AbsenceRow | undefined => rows.find((r) => r.child.id === childId);
  const attending = children.filter((ch) => isEligibleForPractice(ch, practice) && rowOf(ch.id)?.kind !== "absent");

  return (
    <>
      <h2>欠席の連絡</h2>
      <div class="stats">
        {KINDS.map((k) => (
          <div class="stat">
            <span class="num">{count(k)}</span>
            <span class="label">{ABSENCE_LABEL[k]}</span>
          </div>
        ))}
      </div>
      {rows.length > 0 && (
        <div class="table-wrap">
          {/* 男子と女子で列の位置がずれないよう、1 つの表に見出しの行を入れる */}
          <table class="absences">
            {GENDERS.map((g) => {
              const group = rows.filter((r) => r.child.gender === g);
              return (
                group.length > 0 && (
                  <>
                    <tr>
                      <th colspan={3} class="group">{`${GENDER_LABEL[g]}（${group.length}人）`}</th>
                    </tr>
                    {group.map((r) => (
                      <tr>
                        <td>
                          <span class="person">
                            <ChildIcon child={r.child} />
                            {r.child.nameKana}
                          </span>
                        </td>
                        <td>{ABSENCE_LABEL[r.kind]}</td>
                        <td>{r.memo}</td>
                      </tr>
                    ))}
                  </>
                )
              );
            })}
          </table>
        </div>
      )}

      {mine.length > 0 && (
        <>
          <h2>自分の家庭の連絡</h2>
          {isPastContactLimit(practice, now) && (
            <p class="warn">開始 30 分前を過ぎたら、当番へ LINE で直接連絡してください（ここへの登録もしておいてください）。</p>
          )}
          {mine.map((ch) => {
            const current = rowOf(ch.id);
            const others = othersFor(ch);
            return (
              <div class="card">
                <div>
                  <strong>{ch.nameKana}</strong>{" "}
                  <span class="chips">
                    <span class={current ? "chip gray" : "chip"}>{current ? ABSENCE_LABEL[current.kind] : "参加"}</span>
                  </span>
                  {current?.memo && <div class="muted">{current.memo}</div>}
                </div>
                {current ? (
                  <form method="post" action={`/practices/${practice.id}/absences/${ch.id}/cancel`}>
                    {current.kind === "absent" && others.length > 0 && <p class="muted">同じ日のほかの練習の欠席も取り消します。</p>}
                    <button type="submit" class="secondary">
                      取り消して参加にする
                    </button>
                  </form>
                ) : (
                  <form method="post" action={`/practices/${practice.id}/absences`} data-sameday={others.length > 0 ? "" : undefined}>
                    <input type="hidden" name="child_id" value={String(ch.id)} />
                    <div class="choices">
                      {KINDS.map((k, i) => (
                        <label>
                          <input type="radio" name="kind" value={k} checked={i === 0} />
                          {ABSENCE_LABEL[k]}
                        </label>
                      ))}
                    </div>
                    {others.length > 0 && (
                      <p class="muted sameday-note">「欠席」で連絡すると、同じ日の {timesOf(others)} の練習も欠席になります。</p>
                    )}
                    <input name="memo" placeholder="ひとこと（例: 13時に着きます）" />
                    <p>
                      <button type="submit">連絡する</button>
                    </p>
                  </form>
                )}
              </div>
            );
          })}
          {mine.some((ch) => othersFor(ch).length > 0) && <script dangerouslySetInnerHTML={{ __html: SAMEDAY_SCRIPT }} />}
        </>
      )}

      <h2>参加予定（{attending.length}人）</h2>
      {attending.length === 0 ? (
        <p class="muted">参加予定の子はいません。</p>
      ) : (
        <div class="card">
          {GENDERS.map((g) => {
            const group = attending.filter((ch) => ch.gender === g);
            return (
              group.length > 0 && (
                <>
                  <div class="group">{`${GENDER_LABEL[g]}（${group.length}人）`}</div>
                  {group.map((ch) => {
                    const kind = rowOf(ch.id)?.kind;
                    return (
                      <div class="person">
                        <ChildIcon child={ch} />
                        <span>
                          {ch.nameKana}
                          {kind && <span class="muted">（{ABSENCE_LABEL[kind]}）</span>}
                        </span>
                      </div>
                    );
                  })}
                </>
              )
            );
          })}
        </div>
      )}
    </>
  );
}
