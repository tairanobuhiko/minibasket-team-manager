-- 世話人からのお知らせ。常設（pinned = 1）でなければ、最後に直してから 365 日で自動で消す
CREATE TABLE notices (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  -- LINE のノートにも詳しく書いたか
  line_note INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_notices_updated_at ON notices(updated_at);

-- だれ（LINE アカウント）がどのお知らせを開いたか。お知らせや保護者を消すと一緒に消える
CREATE TABLE notice_reads (
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, guardian_id)
);
