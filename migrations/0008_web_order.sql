-- Thứ tự các nút ghi nhanh người dùng đã kéo trên trang web (src/web/entry.ts). Chỉ lưu id băm của
-- từng nút, không lưu mô tả hay số tiền. Bot tự tạo bảng này khi cần (ensureWebTables).
CREATE TABLE IF NOT EXISTS web_order (
  chat_id INTEGER PRIMARY KEY,
  ids     TEXT    NOT NULL
);
