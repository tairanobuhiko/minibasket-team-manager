-- 下書き（draft = 1 なら保護者に出さない）と、初めて投稿した日時。下書きに戻して投稿し直しても、投稿した日時は最初のまま
ALTER TABLE notices ADD COLUMN draft INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notices ADD COLUMN published_at TEXT;
UPDATE notices SET published_at = created_at;
