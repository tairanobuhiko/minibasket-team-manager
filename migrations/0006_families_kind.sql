-- 家庭の種類。member = 部員の家庭、coach = コーチ（子どもを登録しない。当番やお知らせの既読の数から外す）。
-- 将来ほかの種類（スタッフなど）を足せるよう、値の確かめはアプリの側で行う
ALTER TABLE families ADD COLUMN kind TEXT NOT NULL DEFAULT 'member';
