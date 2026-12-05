-- 通知の宛先（端末ごと）。ブラウザーが通知を受け取る設定をしたときに作る。保護者を消すと一緒に消える
-- endpoint は通知を配る仕組み（Apple、Google など）の URL、p256dh と auth は中身を暗号化するための端末の鍵
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX push_subscriptions_guardian ON push_subscriptions (guardian_id);
