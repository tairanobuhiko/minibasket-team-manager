-- 試合ごとに車出しを聞くかどうか。登録済みの試合は聞く（1）のままにする
ALTER TABLE games ADD COLUMN ask_car INTEGER NOT NULL DEFAULT 1;
