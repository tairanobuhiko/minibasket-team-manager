-- お知らせに載せる画像。スマホの中で長い辺 1280px の JPEG に作り直してから送る。
-- 送った時点ではどのお知らせにも付かず（notice_id が NULL）、お知らせを保存したときに本文に入っている画像を付ける。
-- 付かないまま 1 日たった画像は毎日の掃除で消す。お知らせを消すと一緒に消える
CREATE TABLE notice_images (
  id INTEGER PRIMARY KEY,
  notice_id INTEGER REFERENCES notices(id) ON DELETE CASCADE,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notice_images_notice_id ON notice_images(notice_id);
