-- Nhật ký chỉ thêm, không sửa, không xoá: mỗi thao tác với một khoản là một dòng. Xem docs/adr/0005.
CREATE TABLE IF NOT EXISTS entry_event (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id     TEXT,
  chat_id      INTEGER NOT NULL,
  action       TEXT    NOT NULL,
  detail       TEXT,
  created_at   INTEGER NOT NULL
);

-- Khoá ghi Excel: mỗi lúc chỉ một lượt chạy được sửa file.
CREATE TABLE IF NOT EXISTS excel_lock (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  owner   TEXT    NOT NULL,
  expires INTEGER NOT NULL
);
