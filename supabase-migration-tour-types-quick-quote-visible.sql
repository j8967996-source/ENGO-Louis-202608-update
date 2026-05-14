-- =============================================================
-- Migration: tour_types 加 show_in_quick_quote 欄位
-- =============================================================
--
-- 用途:
--   快速報價 (/sales-tools/quote 快速模式) 只顯示「套裝行程」型 tour_types,
--   而非一日遊 (Day-PVT/Day-S) 或舊套餐 (Classic/Ocean).
--   但這些 tour_types 在 booking 開單時可能仍要可選, 所以不能 active=false.
--   → 加獨立 flag 控制「在快速報價是否顯示」.
--
-- 預設 TRUE = 新建的 tour_type 自動顯示在快速報價.
-- =============================================================

ALTER TABLE tour_types
  ADD COLUMN IF NOT EXISTS show_in_quick_quote BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN tour_types.show_in_quick_quote IS '是否顯示在 /sales-tools/quote 快速報價的團型選單. FALSE = 隱藏 (booking 等其他頁面照常可選).';

-- Seed: 把目前確認不在快速報價顯示的 4 個 code 設成 FALSE
UPDATE tour_types
SET show_in_quick_quote = FALSE
WHERE code IN ('CLASSIC', 'DAY-PVT', 'DAY-S', 'OCEAN');
