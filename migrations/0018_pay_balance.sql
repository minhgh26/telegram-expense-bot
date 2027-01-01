-- Nợ cũ của một nguồn trả sau tính đến trước ngày serial, đặt bằng "/han <nguồn> nợ <số>".
-- Bot tự tạo bảng này khi cần (ensurePayDue trong src/db.ts); hai câu lệnh phải giống nhau.
-- serial là serial ngày Excel. amount âm được: ngân hàng báo ít hơn số đã ghi trong ngày đó.
CREATE TABLE IF NOT EXISTS pay_balance (
  source TEXT    PRIMARY KEY,
  serial INTEGER NOT NULL,
  amount INTEGER NOT NULL
);
