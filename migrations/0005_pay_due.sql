-- Ngày chốt sao kê, hạn trả và mốc đã trả của từng nguồn trả sau, đặt bằng /han.
-- Bot tự tạo bảng này khi cần (ensurePayDue trong src/db.ts); hai câu lệnh phải giống nhau.
-- Đúng một trong hai cột due_day / free_days có giá trị. Các mốc là serial ngày Excel.
CREATE TABLE IF NOT EXISTS pay_due (
  source             TEXT    PRIMARY KEY,
  cutoff_day         INTEGER NOT NULL,
  due_day            INTEGER,
  free_days          INTEGER,
  chat_id            INTEGER NOT NULL,
  paid_through       INTEGER NOT NULL,
  reminded_for       INTEGER,
  month_reminded_for INTEGER
);
