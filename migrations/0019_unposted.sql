-- Các khoản người dùng đánh dấu "chưa bút toán" trên trang web. Không có dòng = đã bút toán.
-- Bot tự tạo bảng này khi cần (src/unposted.ts); hai câu lệnh phải giống nhau.
CREATE TABLE IF NOT EXISTS unposted (
  entry_id  TEXT    PRIMARY KEY,
  marked_at INTEGER NOT NULL
);
