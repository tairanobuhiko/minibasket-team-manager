-- 学年の範囲のほかに、試合ごとに個別に対象へ加えた子ども（ユニフォームメンバーなど）。
-- 試合や子どもを消すと一緒に消える
CREATE TABLE game_extra_children (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  PRIMARY KEY (game_id, child_id)
);
