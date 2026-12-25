-- Các nút ghi nhanh người dùng tự thêm hoặc đã xoá trên trang web (src/web/entry.ts).
-- entry: khoản tự thêm, dạng JSON; NULL = khoản bot tự rút ra từ nhật ký, chỉ có mặt ở đây vì đã bị xoá.
-- hidden = 1: đã kéo vào thùng rác. Giữ dòng lại để "Lấy lại" được và để bot không tự đưa ra lần nữa.
-- Bot tự tạo bảng này khi cần (ensureWebTables).
CREATE TABLE IF NOT EXISTS web_quick (
  chat_id INTEGER NOT NULL,
  id      TEXT    NOT NULL,
  entry   TEXT,
  hidden  INTEGER NOT NULL,
  PRIMARY KEY (chat_id, id)
);
