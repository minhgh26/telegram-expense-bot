-- Đăng nhập trang web (src/web/session.ts). Bot tự tạo các bảng này khi cần (ensureWebTables);
-- hai nơi phải giống nhau. Chỉ lưu SHA-256 của mã và của cookie, không bao giờ lưu bản gốc.
CREATE TABLE IF NOT EXISTS web_code (
  chat_id    INTEGER PRIMARY KEY,
  code_hash  TEXT    NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS web_session (
  token_hash TEXT    PRIMARY KEY,
  chat_id    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);

-- Id của các lần bấm Lưu đã nhận, để gửi lại sau khi rớt mạng không ghi thành hai dòng.
CREATE TABLE IF NOT EXISTS web_entry (
  id         TEXT    PRIMARY KEY,
  created_at INTEGER NOT NULL
);
