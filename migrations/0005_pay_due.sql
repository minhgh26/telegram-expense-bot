-- Ngày chốt sao kê và hạn trả của từng nguồn trả sau, đặt bằng /han.
-- Bot tự tạo bảng này khi cần (ensurePayDue trong src/db.ts); hai câu lệnh phải giống nhau.
CREATE TABLE IF NOT EXISTS pay_due (
  source       TEXT    PRIMARY KEY,
  cutoff_day   INTEGER NOT NULL,
  due_day      INTEGER NOT NULL,
  chat_id      INTEGER NOT NULL,
  reminded_for INTEGER
);
