-- Trang web đọc nhật ký theo từng khoản (src/history.ts).
CREATE INDEX IF NOT EXISTS entry_event_by_entry ON entry_event (entry_id);
