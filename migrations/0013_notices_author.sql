-- お知らせを投稿した家庭と、最後に直した家庭（本文の画面に表示名を出す）。一度も直していなければ更新した家庭は NULL
-- 前からあるお知らせはだれが投稿したか分からないので NULL のまま。家庭を消すと NULL に戻し、名前を出さない
-- お知らせの表を作り直すと、参照している既読やお気に入り、画像が一緒に消えるので、列を足すだけにする
ALTER TABLE notices ADD COLUMN created_by_family_id INTEGER REFERENCES families(id) ON DELETE SET NULL;
ALTER TABLE notices ADD COLUMN updated_by_family_id INTEGER REFERENCES families(id) ON DELETE SET NULL;
