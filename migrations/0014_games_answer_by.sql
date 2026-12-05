-- 回答のしかた。child は子どもごとに出欠を聞く（試合）、family は家庭ごとに可否を聞く（お手伝いの募集など）
-- 試合の表を作り直すと、参照している回答が一緒に消えるので、列を足すだけにする
ALTER TABLE games ADD COLUMN answer_by TEXT NOT NULL DEFAULT 'child' CHECK (answer_by IN ('child', 'family'));
-- 家庭ごとに聞くときの家庭の ○△×。子どもごとの試合では NULL（引率と車出しだけを入れる）
ALTER TABLE game_family_answers ADD COLUMN answer TEXT CHECK (answer IN ('yes', 'maybe', 'no'));
