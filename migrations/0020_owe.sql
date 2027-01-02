-- Các khoản chi người dùng đánh dấu "đang nợ" trên trang web. Không có dòng = không ai nợ.
-- who rỗng = không ghi tên; amount NULL = nợ cả khoản; refund_id = khoản tiền hoàn ở Thu nhập khi đã trả.
-- Bot tự tạo bảng này khi cần (src/owe.ts); hai câu lệnh phải giống nhau.
CREATE TABLE IF NOT EXISTS owe (
  entry_id TEXT PRIMARY KEY, who TEXT NOT NULL, amount INTEGER, refund_id TEXT, marked_at INTEGER NOT NULL
);
