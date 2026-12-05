-- 係（roster = 当番表係）。係のない人は NULL。役割（保護者、世話人）とは別に持つ
-- 保護者の表を作り直すと、参照しているログイン状態や既読の記録が一緒に消えるので、列を足すだけにする
ALTER TABLE guardians ADD COLUMN job TEXT CHECK (job IN ('roster'));
