-- Số ảnh biên lai đã gửi cho AI trong ngày (giờ UTC, cùng lúc Cloudflare tính lại lượt miễn phí).
-- Chỉ có con số, không có ảnh hay nội dung ảnh (src/web/photo.ts).
-- Bot tự tạo bảng này khi cần (ensureWebTables).
CREATE TABLE IF NOT EXISTS web_photo (
  day TEXT PRIMARY KEY,
  n   INTEGER NOT NULL
);
