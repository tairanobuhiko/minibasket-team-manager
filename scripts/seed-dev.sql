-- 手元で試すための見本データ（本番では使わない）
-- 使い方: npx wrangler d1 execute minibasket --local --file scripts/seed-dev.sql
-- 何度流しても同じ状態になるよう、先に手元のデータを消す（家庭を消すと子ども・保護者・回答なども一緒に消える）
DELETE FROM sessions;
DELETE FROM invites;
DELETE FROM videos;
DELETE FROM notices;
DELETE FROM games;
DELETE FROM practices;
DELETE FROM families;

INSERT INTO families (id, display_name) VALUES (1, 'たいら'), (2, 'おおの'), (3, '桜井');

INSERT INTO children (family_id, name_kana, gender, graduation_year) VALUES
  (1, 'たいら うみ', 'girl', 2028),
  (1, 'たいら そら', 'boy', 2030),
  (2, 'おおの なつ', 'girl', 2027),
  (3, 'さくらい ショー', 'girl', 2029);

-- 世話人（id = 1）と保護者、当番表係（id = 3）。開発用ログインは /dev/login/1、/dev/login/2、/dev/login/3
-- たいらと桜井には 2 人目の保護者（id = 4、5）を入れ、メイン窓口が決まっていない状態にしておく（家庭タブに注意が出る）
INSERT INTO guardians (id, family_id, line_user_id, role, job, line_display_name) VALUES
  (1, 1, 'U-dev-sewanin', 'sewanin', NULL, 'たいら'),
  (2, 2, 'U-dev-parent', 'parent', NULL, 'おおの'),
  (3, 3, 'U-dev-roster', 'parent', 'roster', 'さくらい母'),
  (4, 1, 'U-dev-sewanin2', 'parent', NULL, 'たいら妻'),
  (5, 3, 'U-dev-parent2', 'parent', NULL, 'さくらい父');

INSERT INTO child_off_weekdays (child_id, weekday) VALUES (4, 1);

INSERT INTO practices (date, start_time, end_time, place, division, duty1_family_id, duty2_family_id, bag, bag_pickup_place, bag_pickup_date) VALUES
  ('2026-12-05', '12:00', '14:45', 'みなみ小', 'all', 3, 2, 'sat', 'みなみ小', '2026-11-29'),
  ('2026-12-06', '09:00', '11:30', 'みなみ小', 'girls', 1, 3, 'sat', 'みなみ小', '2026-12-05'),
  ('2026-12-07', '16:00', '18:15', 'みなみ小', 'all', 2, 1, 'mon', 'みなみ小', '2026-11-30');

INSERT INTO games (title, date, meet_time, end_time, place, dress, items, notes, target_division, grade_min, grade_max, deadline) VALUES
  ('練習試合', '2027-01-10', '08:45', '17:30', '〇〇市立第一小学校', '白ユニフォームの上に白のチームTシャツ', '緑ユニフォーム、ビブス、水筒、昼食',
   '引率の方は会場準備・片付けをお願いします。
途中で抜ける方は世話人に声をかけてください。', 'girls', 1, 6, '2026-12-20T20:00');
