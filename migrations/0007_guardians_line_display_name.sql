-- LINE の表示名（ログインのたびに書き換える）。世話人の家庭の画面にだけ出す。
-- まだ受け取っていない人（この列を足す前にログインした人）は NULL
ALTER TABLE guardians ADD COLUMN line_display_name TEXT;
