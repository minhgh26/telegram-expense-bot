-- Thiết bị và vị trí của từng phiên trang web, cho lệnh /web ls (src/web/session.ts). Để bảng riêng
-- thay vì thêm cột: bot tự tạo bảng lúc chạy, mà SQLite không có ADD COLUMN IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS web_device (
  token_hash TEXT PRIMARY KEY,
  device     TEXT NOT NULL
);
