-- Trang người dùng chọn không cần vân tay (src/web/lock.ts, docs/adr/0007). Không có dòng = trang đó có khoá.
-- Bot tự tạo bảng này khi cần (ensureWebTables).
CREATE TABLE IF NOT EXISTS web_lock_free (
  chat_id INTEGER NOT NULL,
  page    TEXT NOT NULL,
  PRIMARY KEY (chat_id, page)
);
