-- だれ（LINE アカウント）がどのお知らせをお気に入りにしたか。お知らせや保護者を消すと一緒に消える
CREATE TABLE notice_favorites (
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, guardian_id)
);
