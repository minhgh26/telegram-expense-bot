-- Khoá trang web bằng vân tay (src/web/lock.ts, docs/adr/0007).
-- web_lock: phiên này mở tới lúc nào, đề bài đang chờ ký, và vân tay của máy này.
-- web_passkey: khoá công khai của từng máy. Vân tay không bao giờ rời máy.
-- web_lock_rule: số phút đã đặt; -1 = tắt khoá, không có dòng = mặc định 5 phút.
-- Bot tự tạo các bảng này khi cần (ensureWebTables).
CREATE TABLE IF NOT EXISTS web_lock (
  token_hash      TEXT PRIMARY KEY,
  open_until      INTEGER NOT NULL,
  challenge       TEXT,
  challenge_until INTEGER,
  passkey         TEXT
);
CREATE TABLE IF NOT EXISTS web_passkey (
  id         TEXT PRIMARY KEY,
  chat_id    INTEGER NOT NULL,
  public_key TEXT NOT NULL,
  alg        INTEGER NOT NULL,
  counter    INTEGER NOT NULL,
  transports TEXT NOT NULL,
  device     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS web_lock_rule (
  chat_id INTEGER PRIMARY KEY,
  minutes INTEGER NOT NULL
);
