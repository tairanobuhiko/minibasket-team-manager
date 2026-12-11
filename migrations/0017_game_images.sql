-- 試合の案内に載せる画像（トーナメント表やタイムテーブルなど）。お知らせの画像と同じく、スマホの中で長い辺 1280px の JPEG に作り直してから送る。
-- 送った時点ではどの試合にも付かず（game_id が NULL）、試合を保存したときに付ける。並びは送った順（id の順）。
-- 付かないまま 1 日たった画像は毎日の掃除で消す。試合を消すと一緒に消える
CREATE TABLE game_images (
  id INTEGER PRIMARY KEY,
  game_id INTEGER REFERENCES games(id) ON DELETE CASCADE,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_game_images_game_id ON game_images(game_id);
