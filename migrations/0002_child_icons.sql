-- 子どものアイコン画像（任意）。256px 四方の JPEG を画面で作ってから送る
CREATE TABLE child_icons (
  child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);
