-- ============================================
-- 為併團 (groups) 加上人數上限欄位
-- NULL = 沒上限（私人團/客製團才會 NULL）
-- ============================================
ALTER TABLE groups ADD COLUMN IF NOT EXISTS max_guests INT;
