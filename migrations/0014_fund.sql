-- Kiểm quỹ (/quy): số dư thật từng lần nhập và tin nhắc hằng tuần. Các mốc ngày là serial ngày Excel.
-- Bot tự tạo hai bảng này khi cần (src/fund.ts); câu lệnh ở hai nơi phải giống nhau.
CREATE TABLE IF NOT EXISTS fund_check (
  day        INTEGER PRIMARY KEY,
  balances   TEXT    NOT NULL,
  paid       TEXT    NOT NULL,
  day_flow   TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fund_reminder (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  chat_id      INTEGER NOT NULL,
  reminded_for INTEGER
);
