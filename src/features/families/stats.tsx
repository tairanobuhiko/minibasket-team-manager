import { gradeOf } from "../../lib/time";
import type { Child } from "./repo";

export type MemberStats = {
  total: number;
  boys: number;
  girls: number;
  byGrade: { grade: number; boys: number; girls: number }[];
  /** 新 1 年生として先に登録した子（まだ数えない） */
  beforeEntry: number;
};

/** その日の時点で 1〜6 年の子を在籍部員として、男女別・学年別に数える */
export function memberStats(children: Child[], date: string): MemberStats {
  const byGrade = [1, 2, 3, 4, 5, 6].map((grade) => ({ grade, boys: 0, girls: 0 }));
  let beforeEntry = 0;
  for (const ch of children) {
    const g = gradeOf(ch.graduationYear, date);
    if (g < 1) beforeEntry++;
    if (g < 1 || g > 6) continue;
    if (ch.gender === "boy") byGrade[g - 1].boys++;
    else byGrade[g - 1].girls++;
  }
  const boys = byGrade.reduce((n, r) => n + r.boys, 0);
  const girls = byGrade.reduce((n, r) => n + r.girls, 0);
  return { total: boys + girls, boys, girls, byGrade, beforeEntry };
}

/** 「家庭と子ども」の画面の、開閉できる在籍部員の欄 */
export function MemberStatsSection(props: { stats: MemberStats }) {
  const s = props.stats;
  return (
    <details class="members">
      <summary>
        <span>
          {`在籍部員 ${s.total}人`}{" "}
          <span class="chips">
            <span class="chip">{`男子 ${s.boys}`}</span>
            <span class="chip">{`女子 ${s.girls}`}</span>
          </span>
        </span>
      </summary>
      <div class="table-wrap">
        <table>
          <tr>
            <th>学年</th>
            <th>男子</th>
            <th>女子</th>
            <th>計</th>
          </tr>
          {s.byGrade.map((r) => (
            <tr>
              <td>{`${r.grade}年`}</td>
              <td>{r.boys}</td>
              <td>{r.girls}</td>
              <td>{r.boys + r.girls}</td>
            </tr>
          ))}
          <tr>
            <th>合計</th>
            <th>{s.boys}</th>
            <th>{s.girls}</th>
            <th>{s.total}</th>
          </tr>
        </table>
      </div>
      {s.beforeEntry > 0 && <p class="muted">{`ほかに入団前 ${s.beforeEntry}人（4 月から数えます）`}</p>}
    </details>
  );
}
