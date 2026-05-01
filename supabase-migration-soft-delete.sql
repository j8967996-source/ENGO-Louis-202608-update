-- =============================================================
-- Migration: Soft delete for bookings & groups
-- 目的: 誤刪可救回 (Supabase DB 還有資料, 手動 UPDATE 把 deleted_at 設回 NULL 就復活)
-- guides 已有 active 旗標, 不重複加
-- =============================================================

ALTER TABLE bookings   ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE groups     ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- partial index: 只索引「沒被刪」的, 列表頁查詢更快
CREATE INDEX IF NOT EXISTS idx_bookings_active ON bookings(start_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_groups_active   ON groups(start_date)   WHERE deleted_at IS NULL;

-- =============================================================
-- 復活誤刪的 booking/group:
--   UPDATE bookings SET deleted_at = NULL WHERE id = '...';
--   UPDATE groups   SET deleted_at = NULL WHERE id = '...';
-- =============================================================
