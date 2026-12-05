-- 家庭（表示名は当番表と同じ苗字。同じ苗字は「大野（く）」のように区別する）
CREATE TABLE families (
  id INTEGER PRIMARY KEY,
  display_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 保護者アカウント（LINE のユーザー ID だけを持つ。表示名・画像・メールは持たない）
CREATE TABLE guardians (
  id INTEGER PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  line_user_id TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'parent' CHECK (role IN ('parent', 'sewanin')),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 子ども（名前はひらがな・カタカナ。学年は卒団予定の年度から計算する）
CREATE TABLE children (
  id INTEGER PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name_kana TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('boy', 'girl')),
  graduation_year INTEGER NOT NULL
);

-- 毎週休む曜日（0 = 日曜）
CREATE TABLE child_off_weekdays (
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  PRIMARY KEY (child_id, weekday)
);

-- 練習の枠と当番
CREATE TABLE practices (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  place TEXT NOT NULL,
  division TEXT NOT NULL CHECK (division IN ('all', 'boys', 'girls')),
  duty1_family_id INTEGER REFERENCES families(id) ON DELETE SET NULL,
  duty2_family_id INTEGER REFERENCES families(id) ON DELETE SET NULL,
  bag TEXT NOT NULL DEFAULT 'none' CHECK (bag IN ('sat', 'mon', 'none')),
  bag_pickup_place TEXT NOT NULL DEFAULT '',
  bag_pickup_date TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_practices_date ON practices(date);

-- 当番交代の記録（家庭が消えても読めるよう名前を写して持つ）
CREATE TABLE duty_changes (
  id INTEGER PRIMARY KEY,
  practice_id INTEGER NOT NULL REFERENCES practices(id) ON DELETE CASCADE,
  from_name TEXT NOT NULL,
  to_name TEXT NOT NULL,
  changed_by_name TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

-- 練習の欠席連絡（attend は「毎週の休みを今回は取り消す」印）
CREATE TABLE absences (
  practice_id INTEGER NOT NULL REFERENCES practices(id) ON DELETE CASCADE,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('absent', 'late', 'early', 'attend')),
  memo TEXT NOT NULL DEFAULT '',
  created_by_guardian_id INTEGER REFERENCES guardians(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (practice_id, child_id)
);

-- 試合（締め切りは日本時間の YYYY-MM-DDTHH:MM）
CREATE TABLE games (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  meet_time TEXT NOT NULL,
  end_time TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL,
  dress TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  target_division TEXT NOT NULL CHECK (target_division IN ('all', 'boys', 'girls')),
  grade_min INTEGER NOT NULL DEFAULT 1,
  grade_max INTEGER NOT NULL DEFAULT 6,
  deadline TEXT NOT NULL
);
CREATE INDEX idx_games_date ON games(date);

CREATE TABLE game_child_answers (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_id, child_id)
);

CREATE TABLE game_family_answers (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  escort TEXT NOT NULL CHECK (escort IN ('mother', 'father', 'both', 'none', 'undecided')),
  car TEXT NOT NULL CHECK (car IN ('yes', 'no', 'undecided')),
  seats INTEGER NOT NULL DEFAULT 0 CHECK (seats >= 0),
  memo TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_id, family_id)
);

CREATE TABLE videos (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  youtube_url TEXT NOT NULL
);

-- 招待（トークンは SHA-256 で保存）
CREATE TABLE invites (
  id INTEGER PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

-- ログイン状態（セッション ID は SHA-256 で保存）
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
