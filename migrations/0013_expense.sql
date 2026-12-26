-- Bản chép của Excel trong D1. Excel vẫn là sổ chính. Xem docs/adr/0006.
-- Mỗi dòng Excel một dòng: `w-…` là khoản bot ghi (cùng mã với entry_event), `x-…` là dòng gõ tay.
CREATE TABLE IF NOT EXISTS expense (
  entry_id    TEXT PRIMARY KEY,
  year        INTEGER NOT NULL,
  month       INTEGER NOT NULL,
  category    TEXT    NOT NULL,
  description TEXT    NOT NULL,
  serial      REAL,
  amount      REAL    NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS expense_month ON expense (year, month);

-- Nguyên bản từng sheet tháng, cho các lệnh xem. `address` rỗng = file không có sheet này.
CREATE TABLE IF NOT EXISTS sheet_copy (
  year         INTEGER NOT NULL,
  month        INTEGER NOT NULL,
  address      TEXT    NOT NULL,
  values_json  TEXT    NOT NULL,
  ctag         TEXT,
  synced_at    INTEGER NOT NULL,
  touched_at   INTEGER NOT NULL DEFAULT 0,
  candidate    TEXT,
  candidate_at INTEGER,
  PRIMARY KEY (year, month)
);

-- Lần gần nhất hỏi OneDrive xem file của năm có đổi không. `since` = lúc thấy `ctag` này lần đầu.
CREATE TABLE IF NOT EXISTS book_state (
  year       INTEGER PRIMARY KEY,
  ctag       TEXT    NOT NULL,
  since      INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);

-- Mỗi phút tìm chỗ sửa tay chưa báo: không có chỉ mục thì lần nào cũng quét cả nhật ký.
CREATE INDEX IF NOT EXISTS entry_event_action ON entry_event (action, id);
