-- バッグを受け取る当番（1 か 2）。当番表で名前の前に ○ が付いた当番。受け取る当番がなければ NULL。
-- 家庭ではなく当番の枠の番号で持つので、当番を交代すると受取も新しい家庭に移る
ALTER TABLE practices ADD COLUMN bag_receiver_slot INTEGER CHECK (bag_receiver_slot IN (1, 2));

-- これまでの貼り付けでは、○ をメモに「○: 名前」と残していた（○ の行はメモのいちばん後ろ）。
-- その名前が当番 1 か当番 2 の家庭の表示名と合えば、受け取る当番にする。
-- かっこの全角と半角、空白の違いは同じとみなす（貼り付けのときの名前の比べ方に合わせる）。
-- 名前が合わない枠（もう交代した枠など）は、メモをそのまま残す
UPDATE practices SET bag_receiver_slot = 1
WHERE bag_receiver_slot IS NULL AND instr(memo, '○: ') > 0
  AND EXISTS (
    SELECT 1 FROM families f WHERE f.id = practices.duty1_family_id
      AND replace(replace(replace(replace(f.display_name, '（', '('), '）', ')'), ' ', ''), '　', '')
        = replace(replace(replace(replace(substr(practices.memo, instr(practices.memo, '○: ') + 3), '（', '('), '）', ')'), ' ', ''), '　', '')
  );

UPDATE practices SET bag_receiver_slot = 2
WHERE bag_receiver_slot IS NULL AND instr(memo, '○: ') > 0
  AND EXISTS (
    SELECT 1 FROM families f WHERE f.id = practices.duty2_family_id
      AND replace(replace(replace(replace(f.display_name, '（', '('), '）', ')'), ' ', ''), '　', '')
        = replace(replace(replace(replace(substr(practices.memo, instr(practices.memo, '○: ') + 3), '（', '('), '）', ')'), ' ', ''), '　', '')
  );

-- 置き換えた枠のメモから「○: 名前」と、その前の区切りの「 / 」を消す
UPDATE practices SET memo = rtrim(substr(memo, 1, instr(memo, '○: ') - 1), ' /')
WHERE bag_receiver_slot IS NOT NULL AND instr(memo, '○: ') > 0;
