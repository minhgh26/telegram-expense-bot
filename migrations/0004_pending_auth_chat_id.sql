-- #27: /reauth nhớ chat id của tài khoản đã gõ, để OAuth callback báo kết quả về đúng chỗ.
-- Nullable: bản ghi chờ đang có (không chat id) vẫn đọc được, callback báo về id đầu tiên.
ALTER TABLE pending_auth ADD COLUMN chat_id INTEGER;
