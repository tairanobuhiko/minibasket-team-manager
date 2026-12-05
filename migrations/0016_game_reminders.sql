-- 回答の締め切りの前のリマインドを、どの段階まで送ったか。同じ段階で 2 回送らないため。試合を消すと一緒に消える
-- hours は締め切りの何時間前の段階か（10、8、4、1）
CREATE TABLE game_reminders (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  hours INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (game_id, hours)
);
