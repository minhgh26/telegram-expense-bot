-- Tờ biên lai đang chờ người dùng xem lại trên trang web (src/web/slips.ts, docs/adr/0004).
-- Xác nhận hay xoá thì mất cả dòng, gồm cả ảnh. Quá 30 ngày chưa xem thì chỉ mất ảnh.
-- `entry` NULL = AI chưa đọc xong; `next_at` = sớm nhất lúc nào được đọc (lại).
-- Bot tự tạo bảng này khi cần (ensureWebTables).
CREATE TABLE IF NOT EXISTS web_slip (
  id         TEXT PRIMARY KEY,
  chat_id    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  image      TEXT,
  thumb      TEXT,
  entry      TEXT,
  error      TEXT,
  tries      INTEGER NOT NULL DEFAULT 0,
  next_at    INTEGER NOT NULL DEFAULT 0
);
