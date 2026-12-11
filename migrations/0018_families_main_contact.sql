-- 家庭のメイン窓口の保護者（任意）。1 家庭に 1 人だけにするため、保護者の表ではなく家庭の表に持つ。
-- 保護者の登録が消えたら、決まっていない状態（NULL）に戻す。ほかの家庭へ移った人は、アプリの側でメイン窓口として扱わない
ALTER TABLE families ADD COLUMN main_contact_guardian_id INTEGER REFERENCES guardians(id) ON DELETE SET NULL;
